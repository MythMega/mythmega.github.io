// Readers for vanilla .nbt structures, Sponge .schem and Litematica .litematic.
(() => {
  const App = (window.MCSM ||= {});
  const { NBT, State, Structure, BitArray } = App;
  const T = NBT.T;

  const comp = tag => (tag && tag.t === T.COMPOUND ? tag.v : {});
  const text = tag => (tag && typeof tag.v === 'string' ? tag.v : '');
  const num = (tag, fallback = 0) => (tag && typeof tag.v === 'number' ? tag.v : fallback);

  function intList(tag) {
    if (!tag) return null;
    if (tag.t === T.INT_ARRAY) return Array.from(tag.v);
    if (tag.t === T.LIST) return tag.items.map(t => num(t, 0));
    return null;
  }

  function stateFromEntry(entry) {
    const c = comp(entry);
    let name = text(c.Name) || text(c.name) || text(c.id) || 'minecraft:air';
    if (!name.includes(':')) name = 'minecraft:' + name;
    const props = comp(c.Properties || c.properties);
    const keys = Object.keys(props).sort();
    if (!keys.length) return State.canonical(name);
    return State.canonical(name + '[' + keys.map(k => `${k}=${text(props[k])}`).join(',') + ']');
  }

  function readNbt(root) {
    const c = root.v;
    const sizeTag = intList(c.size) || [0, 0, 0];
    const s = Structure.create(sizeTag);
    s.format = 'nbt';
    s.dataVersion = num(c.DataVersion, 3953);
    const palette = (c.palette && c.palette.items ? c.palette.items : []).map(stateFromEntry);
    for (const blockTag of c.blocks && c.blocks.items ? c.blocks.items : []) {
      const bc = comp(blockTag);
      const pos = intList(bc.pos);
      if (!pos) continue;
      const state = palette[num(bc.state, 0)] || 'minecraft:air';
      Structure.set(s, pos[0], pos[1], pos[2], state);
      if (bc.nbt && bc.nbt.t === T.COMPOUND) {
        s.blockEntities.push({ x: pos[0], y: pos[1], z: pos[2], nbt: bc.nbt });
      }
    }
    if (c.entities && c.entities.t === T.LIST) s.entities = c.entities.items.slice();
    return s;
  }

  function readSchem(c) {
    // Sponge v3 nests palette, data and block entities under Blocks; v2 keeps them at root.
    const blocks = comp(c.Blocks);
    const paletteTag = comp(blocks.Palette);
    const W = num(c.Width), H = num(c.Height), L = num(c.Length);
    const s = Structure.create([W, H, L]);
    s.format = 'schem';
    s.dataVersion = num(c.DataVersion, 3953);
    const palette = [];
    for (const [stateStr, idTag] of Object.entries(Object.keys(paletteTag).length ? paletteTag : comp(c.Palette))) {
      palette[num(idTag, 0)] = State.canonical(stateStr);
    }
    const data = (blocks.Data && blocks.Data.v) || (c.BlockData && c.BlockData.v) || new Uint8Array(0);
    let pos = 0;
    const total = W * H * L;
    for (let i = 0; i < total; i++) {
      let value = 0;
      let factor = 1;
      let b = 0;
      do {
        if (pos >= data.length) break;
        b = data[pos++];
        value += (b & 0x7f) * factor;
        factor *= 128;
      } while (b & 0x80);
      const state = palette[value];
      if (!state || State.isAir(state)) continue;
      const x = i % W;
      const rest = (i - x) / W;
      const z = rest % L;
      const y = (rest - z) / L;
      Structure.set(s, x, y, z, state);
    }
    const beList = blocks.BlockEntities && blocks.BlockEntities.items ? blocks.BlockEntities : c.BlockEntities;
    for (const beTag of beList && beList.items ? beList.items : []) {
      const bc = comp(beTag);
      const p = intList(bc.Pos) || intList(bc.pos) || [0, 0, 0];
      const dataComp = comp(bc.Data || bc.data || bc.nbt);
      const id = text(bc.Id) || text(bc.id) || 'minecraft:chest';
      s.blockEntities.push({ x: p[0], y: p[1], z: p[2], nbt: NBT.compound({ ...dataComp, id: NBT.string(id) }) });
    }
    return s;
  }

  function readLitematic(root) {
    const c = root.v;
    const regions = [];
    for (const [name, tag] of Object.entries(comp(c.Regions))) {
      const rc = comp(tag);
      const p = comp(rc.Position), sz = comp(rc.Size);
      let x = num(p.x), y = num(p.y), z = num(p.z);
      let w = num(sz.x), h = num(sz.y), l = num(sz.z);
      // Negative sizes extend from the stored corner; normalise to a min corner.
      if (w < 0) { x += w + 1; w = -w; }
      if (h < 0) { y += h + 1; h = -h; }
      if (l < 0) { z += l + 1; l = -l; }
      regions.push({ name, rc, x, y, z, w, h, l });
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const r of regions) {
      minX = Math.min(minX, r.x); minY = Math.min(minY, r.y); minZ = Math.min(minZ, r.z);
      maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); maxZ = Math.max(maxZ, r.z + r.l);
    }
    if (!regions.length) { minX = minY = minZ = maxX = maxY = maxZ = 0; }
    const s = Structure.create([maxX - minX, maxY - minY, maxZ - minZ]);
    s.format = 'litematic';
    s.dataVersion = num(c.MinecraftDataVersion, 3953);

    for (const r of regions) {
      const palette = (r.rc.BlockStatePalette && r.rc.BlockStatePalette.items ? r.rc.BlockStatePalette.items : []).map(stateFromEntry);
      const longs = r.rc.BlockStates && r.rc.BlockStates.v ? r.rc.BlockStates.v : [];
      const count = r.w * r.h * r.l;
      const bits = Math.max(2, BitArray.bitsNeeded(palette.length));
      const ids = BitArray.read(longs, bits, count);
      const ox = r.x - minX, oy = r.y - minY, oz = r.z - minZ;
      for (let i = 0; i < count; i++) {
        const state = palette[ids[i]];
        if (!state || State.isAir(state)) continue;
        const x = i % r.w;
        const rest = (i - x) / r.w;
        const z = rest % r.l;
        const y = (rest - z) / r.l;
        Structure.set(s, ox + x, oy + y, oz + z, state);
      }
      for (const tileTag of r.rc.TileEntities && r.rc.TileEntities.items ? r.rc.TileEntities.items : []) {
        const tc = comp(tileTag);
        const p = intList(tc.pos) || [num(tc.x), num(tc.y), num(tc.z)];
        let nbt;
        if (tc.nbt && tc.nbt.t === T.COMPOUND) {
          nbt = tc.nbt;
        } else {
          const copy = { ...tc };
          delete copy.pos; delete copy.x; delete copy.y; delete copy.z;
          nbt = NBT.compound(copy);
        }
        s.blockEntities.push({ x: ox + p[0], y: oy + p[1], z: oz + p[2], nbt });
      }
    }
    return s;
  }

  App.Reader = {
    fromRoot(root, filename = '') {
      const c = root.v;
      if (c.Regions && c.Regions.t === T.COMPOUND) return readLitematic(root);
      const schem = c.Schematic && c.Schematic.t === T.COMPOUND ? comp(c.Schematic) : c;
      if (schem.Width && schem.Height && schem.Length && (schem.Blocks || schem.BlockData)) return readSchem(schem);
      if (c.blocks && c.palette && c.size) return readNbt(root);
      throw new Error('Unsupported structure file: ' + filename);
    },
    async parse(bytes, filename = '') {
      const parsed = await NBT.parseAsync(bytes);
      return this.fromRoot(parsed.value, filename);
    },
    async parseFile(file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return this.parse(bytes, file.name);
    }
  };
})();
