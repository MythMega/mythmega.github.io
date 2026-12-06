import os
import struct
import zlib
import bpy
import bmesh
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
INPUT_GLB = os.path.join(SCRIPT_DIR, "boostermodel.glb")
OUTPUT_GLB = os.path.join(SCRIPT_DIR, "boostermodel_clean.glb")
CROPPED_NORM_PNG = os.path.join(SCRIPT_DIR, "cropped_normal.png")
DEBUG_NORM_PNG = os.path.join(SCRIPT_DIR, "debug_normal_cropped.png")

IMG_W = 1077.0
IMG_H = 711.0
X_MIN, X_MAX = 348, 720
Y_MIN, Y_MAX = 10, 700


def log(msg):
    print(f"[FIXBOOSTER] {msg}", flush=True)


def write_rgb_png(filepath, arr_rgba_top_down):
    """Écrit un PNG RGB 8-bit standard en pur Python (sans dépendance)."""
    h, w, _ = arr_rgba_top_down.shape
    rgb = np.clip(np.round(arr_rgba_top_down[..., :3] * 255.0), 0, 255).astype(np.uint8)

    # Chaque ligne commence par l'octet de filtre 0 (None)
    raw_rows = bytearray()
    for y in range(h):
        raw_rows.append(0)
        raw_rows.extend(rgb[y].tobytes())

    def chunk(tag, data):
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)

    ihdr = struct.pack("!IIBBBBB", w, h, 8, 2, 0, 0, 0)  # 8-bit RGB
    idat = zlib.compress(bytes(raw_rows), level=6)

    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", idat)
        + chunk(b"IEND", b"")
    )
    with open(filepath, "wb") as f:
        f.write(png_bytes)


u_min = X_MIN / IMG_W
u_max = X_MAX / IMG_W
v_low = 1.0 - (Y_MAX / IMG_H)
v_high = 1.0 - (Y_MIN / IMG_H)
span_u = u_max - u_min
span_v = v_high - v_low

log(f"Start | INPUT={INPUT_GLB} | OUTPUT={OUTPUT_GLB}")

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=INPUT_GLB)

norm_targets = []
for mat in bpy.data.materials:
    nt = getattr(mat, "node_tree", None)
    if not nt:
        continue
    for node in nt.nodes:
        if node.type == "NORMAL_MAP" and node.inputs["Color"].is_linked:
            src_node = node.inputs["Color"].links[0].from_node
            if src_node.type == "TEX_IMAGE" and src_node.image:
                norm_targets.append((mat, src_node, node))

log(f"norm_targets count = {len(norm_targets)}")

if norm_targets:
    base_img = norm_targets[0][1].image
    w, h = base_img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    base_img.pixels.foreach_get(buf)
    # En Blender, y=0 est en bas ; src_arr[0] est la ligne du bas
    src_arr = buf.reshape((h, w, 4))

    px_x0 = max(0, min(w - 1, int(round(X_MIN * w / IMG_W))))
    px_x1 = max(px_x0 + 1, min(w, int(round(X_MAX * w / IMG_W))))
    px_y0 = max(0, min(h - 1, int(round((IMG_H - Y_MAX) * h / IMG_H))))
    px_y1 = max(px_y0 + 1, min(h, int(round((IMG_H - Y_MIN) * h / IMG_H))))

    # Recadrage bas->haut (pour Blender)
    cropped_bl = np.ascontiguousarray(src_arr[px_y0:px_y1, px_x0:px_x1, :])
    cropped_bl[..., 3] = 1.0
    crop_h, crop_w, _ = cropped_bl.shape

    # Version haut->bas pour le PNG de debug visuel
    cropped_td = np.ascontiguousarray(cropped_bl[::-1, :, :])
    write_rgb_png(DEBUG_NORM_PNG, cropped_td)
    log(
        f"Debug PNG pur Python écrit : {DEBUG_NORM_PNG} "
        f"(size={os.path.getsize(DEBUG_NORM_PNG)} octets, {crop_w}x{crop_h})"
    )

    # Création d'une image Blender propre, sauvegarde sur disque puis rechargement + pack_all
    tmp_img = bpy.data.images.new(
        name="CroppedNormalTemp", width=crop_w, height=crop_h, alpha=True, is_data=True
    )
    tmp_img.pixels.foreach_set(cropped_bl.ravel())
    tmp_img.colorspace_settings.name = "Non-Color"
    tmp_img.filepath_raw = CROPPED_NORM_PNG
    tmp_img.file_format = "PNG"
    tmp_img.save_render(CROPPED_NORM_PNG) if hasattr(tmp_img, "save_render") else None
    # Écrit aussi via le PNG brut si nécessaire
    write_rgb_png(CROPPED_NORM_PNG, cropped_td)

    loaded_norm = bpy.data.images.load(CROPPED_NORM_PNG, check_existing=False)
    loaded_norm.colorspace_settings.name = "Non-Color"
    log(
        f"Image rechargée depuis disque : '{loaded_norm.name}', "
        f"size={tuple(loaded_norm.size)}, colorspace={loaded_norm.colorspace_settings.name}"
    )

    for mat, tex_node, norm_node in norm_targets:
        old_img = tex_node.image
        tex_node.image = loaded_norm
        log(
            f"Mat '{mat.name}' : '{tex_node.name}' changé de "
            f"'{old_img.name if old_img else None}' vers '{loaded_norm.name}'"
        )

    bpy.ops.file.pack_all()
    log(f"pack_all() exécuté | loaded_norm.packed={bool(loaded_norm.packed_file)}")

for obj in bpy.context.scene.objects:
    if obj.type != "MESH":
        continue
    log(f"Processing mesh '{obj.name}' (faces={len(obj.data.polygons)})")
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.verify()

    flipped = 0
    for f in bm.faces:
        is_back = f.normal.y < -0.3
        if is_back:
            flipped += 1
        for l in f.loops:
            u, v = l[uv_layer].uv.x, l[uv_layer].uv.y
            nu = (u - u_min) / span_u if span_u != 0 else u
            nv = (v - v_low) / span_v if span_v != 0 else v
            if is_back:
                nu = 1.0 - nu
            l[uv_layer].uv = (nu, nv)

    log(f"Flipped back faces: {flipped}")
    bmesh.update_edit_mesh(obj.data)
    bpy.ops.object.mode_set(mode="OBJECT")

log("Exporting GLB...")
bpy.ops.export_scene.gltf(
    filepath=OUTPUT_GLB,
    export_format="GLB",
    export_texcoords=True,
    export_normals=True,
    export_materials="EXPORT",
    use_selection=False,
)
log(
    f"GLB exported: exists={os.path.exists(OUTPUT_GLB)}, "
    f"size={os.path.getsize(OUTPUT_GLB) if os.path.exists(OUTPUT_GLB) else 0}"
)