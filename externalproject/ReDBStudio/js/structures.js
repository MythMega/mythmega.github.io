// Readers for .schem (Sponge v2/v3), Litematica .litematic and vanilla .nbt structures.
// Based on the structure readers from the mclabs project.

const T = {
    END: 0, BYTE: 1, SHORT: 2, INT: 3, LONG: 4, FLOAT: 5, DOUBLE: 6,
    BYTE_ARRAY: 7, STRING: 8, LIST: 9, COMPOUND: 10, INT_ARRAY: 11, LONG_ARRAY: 12,
};

class NBTReader {
    constructor(bytes) {
        this.bytes = bytes;
        this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        this.pos = 0;
        this.decoder = new TextDecoder();
    }
    need(n) {
        if (this.pos + n > this.bytes.length) throw new Error('Unexpected end of NBT data');
    }
    u8() { this.need(1); return this.bytes[this.pos++]; }
    i8() { this.need(1); return this.view.getInt8(this.pos++); }
    i16() { this.need(2); const v = this.view.getInt16(this.pos); this.pos += 2; return v; }
    u16() { this.need(2); const v = this.view.getUint16(this.pos); this.pos += 2; return v; }
    i32() { this.need(4); const v = this.view.getInt32(this.pos); this.pos += 4; return v; }
    i64() { this.need(8); const v = this.view.getBigInt64(this.pos); this.pos += 8; return v; }
    f32() { this.need(4); const v = this.view.getFloat32(this.pos); this.pos += 4; return v; }
    f64() { this.need(8); const v = this.view.getFloat64(this.pos); this.pos += 8; return v; }
    str() {
        const len = this.u16();
        this.need(len);
        const s = this.decoder.decode(this.bytes.subarray(this.pos, this.pos + len));
        this.pos += len;
        return s;
    }
    payload(type) {
        switch (type) {
            case T.BYTE: return { t: T.BYTE, v: this.i8() };
            case T.SHORT: return { t: T.SHORT, v: this.i16() };
            case T.INT: return { t: T.INT, v: this.i32() };
            case T.LONG: return { t: T.LONG, v: this.i64() };
            case T.FLOAT: return { t: T.FLOAT, v: this.f32() };
            case T.DOUBLE: return { t: T.DOUBLE, v: this.f64() };
            case T.BYTE_ARRAY: {
                const n = this.i32();
                if (n < 0) throw new Error('Invalid byte array');
                this.need(n);
                const a = this.bytes.slice(this.pos, this.pos + n);
                this.pos += n;
                return { t: T.BYTE_ARRAY, v: a };
            }
            case T.STRING: return { t: T.STRING, v: this.str() };
            case T.LIST: {
                const itemType = this.u8();
                const n = this.i32();
                if (n < 0) throw new Error('Invalid list length');
                const items = [];
                if (itemType !== T.END) for (let i = 0; i < n; i++) items.push(this.payload(itemType));
                return { t: T.LIST, itemType, items };
            }
            case T.COMPOUND: {
                const v = {};
                for (;;) {
                    const t = this.u8();
                    if (t === T.END) break;
                    const name = this.str();
                    v[name] = this.payload(t);
                }
                return { t: T.COMPOUND, v };
            }
            case T.INT_ARRAY: {
                const n = this.i32();
                if (n < 0) throw new Error('Invalid int array');
                this.need(n * 4);
                const arr = new Int32Array(n);
                for (let i = 0; i < n; i++) arr[i] = this.view.getInt32(this.pos + i * 4);
                this.pos += n * 4;
                return { t: T.INT_ARRAY, v: arr };
            }
            case T.LONG_ARRAY: {
                const n = this.i32();
                if (n < 0) throw new Error('Invalid long array');
                this.need(n * 8);
                const arr = new Array(n);
                for (let i = 0; i < n; i++) arr[i] = this.view.getBigInt64(this.pos + i * 8);
                this.pos += n * 8;
                return { t: T.LONG_ARRAY, v: arr };
            }
            default:
                throw new Error('Unknown NBT tag: ' + type);
        }
    }
    namedRoot() {
        const type = this.u8();
        if (type !== T.COMPOUND) throw new Error('NBT root must be a compound');
        const name = this.str();
        return { name, value: this.payload(type) };
    }
}

const isGzip = (bytes) => bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

async function gunzip(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function parseNBTRoot(bytes) {
    const raw = isGzip(bytes) ? await gunzip(bytes) : bytes;
    return new NBTReader(raw).namedRoot();
}

// Block state helpers

const AIR = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air', 'minecraft:structure_void']);

function parseState(state) {
    const raw = String(state).trim();
    let name = raw;
    let propsRaw = '';
    const start = raw.indexOf('[');
    if (start >= 0) {
        name = raw.slice(0, start);
        propsRaw = raw.slice(start + 1, raw.endsWith(']') ? raw.length - 1 : raw.length);
    }
    name = name.trim().toLowerCase();
    if (!name.includes(':')) name = 'minecraft:' + name;
    const props = new Map();
    if (propsRaw) {
        for (const part of propsRaw.split(',')) {
            const eq = part.indexOf('=');
            if (eq < 0) continue;
            props.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
        }
    }
    return { name, props };
}

function canonical(state) {
    const { name, props } = parseState(state);
    if (!props.size) return name;
    const keys = [...props.keys()].sort();
    return `${name}[${keys.map(k => `${k}=${props.get(k)}`).join(',')}]`;
}

const isAir = (state) => AIR.has(parseState(state).name);

// NBT helpers

const comp = (tag) => (tag && tag.t === T.COMPOUND ? tag.v : {});
const text = (tag) => (tag && typeof tag.v === 'string' ? tag.v : '');
const num = (tag, fallback = 0) => (tag && (typeof tag.v === 'number' || typeof tag.v === 'bigint') ? Number(tag.v) : fallback);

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
    if (!keys.length) return canonical(name);
    return canonical(name + '[' + keys.map(k => `${k}=${text(props[k])}`).join(',') + ']');
}

// Litematica compact bit packing (bits span longs continuously)

function bitsNeeded(count) {
    if (count <= 1) return 0;
    return 32 - Math.clz32(count - 1);
}

function readBitArray(longs, bits, count) {
    const out = new Int32Array(count);
    if (!count || !bits) return out;
    const words = new Uint32Array(longs.length * 2 + 2);
    for (let i = 0; i < longs.length; i++) {
        const u = BigInt.asUintN(64, BigInt(longs[i]));
        words[2 * i] = Number(u & 0xffffffffn);
        words[2 * i + 1] = Number((u >> 32n) & 0xffffffffn);
    }
    const mask = bits >= 32 ? 0xffffffff : (1 << bits) - 1;
    for (let i = 0; i < count; i++) {
        const start = i * bits;
        const wi = Math.floor(start / 32);
        const shift = start - wi * 32;
        let v = words[wi] >>> shift;
        if (shift + bits > 32) v |= words[wi + 1] << (32 - shift);
        out[i] = (v & mask) >>> 0;
    }
    return out;
}

// Format readers

function readNbt(c, blocks) {
    const palette = (c.palette && c.palette.items ? c.palette.items : []).map(stateFromEntry);
    for (const blockTag of c.blocks && c.blocks.items ? c.blocks.items : []) {
        const bc = comp(blockTag);
        const pos = intList(bc.pos);
        if (!pos) continue;
        const state = palette[num(bc.state, 0)];
        if (!state || isAir(state)) continue;
        blocks.push({ x: pos[0], y: pos[1], z: pos[2], state });
    }
    return 'nbt';
}

function readSchem(c, blocks) {
    const blocksComp = comp(c.Blocks);
    const paletteTag = comp(blocksComp.Palette);
    const palette = [];
    for (const [stateStr, idTag] of Object.entries(Object.keys(paletteTag).length ? paletteTag : comp(c.Palette))) {
        palette[num(idTag, 0)] = canonical(stateStr);
    }
    const W = num(c.Width), H = num(c.Height), L = num(c.Length);
    const data = (blocksComp.Data && blocksComp.Data.v) || (c.BlockData && c.BlockData.v) || new Uint8Array(0);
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
        if (!state || isAir(state)) continue;
        const x = i % W;
        const rest = (i - x) / W;
        const z = rest % L;
        const y = (rest - z) / L;
        blocks.push({ x, y, z, state });
    }
    return 'schem';
}

function readLitematic(c, blocks) {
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
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    for (const r of regions) {
        minX = Math.min(minX, r.x); minY = Math.min(minY, r.y); minZ = Math.min(minZ, r.z);
    }
    if (!regions.length) { minX = minY = minZ = 0; }

    for (const r of regions) {
        const palette = (r.rc.BlockStatePalette && r.rc.BlockStatePalette.items ? r.rc.BlockStatePalette.items : []).map(stateFromEntry);
        const longs = r.rc.BlockStates && r.rc.BlockStates.v ? r.rc.BlockStates.v : [];
        const count = r.w * r.h * r.l;
        const bits = Math.max(2, bitsNeeded(palette.length));
        const ids = readBitArray(longs, bits, count);
        const ox = r.x - minX, oy = r.y - minY, oz = r.z - minZ;
        for (let i = 0; i < count; i++) {
            const state = palette[ids[i]];
            if (!state || isAir(state)) continue;
            const x = i % r.w;
            const rest = (i - x) / r.w;
            const z = rest % r.l;
            const y = (rest - z) / r.l;
            blocks.push({ x: ox + x, y: oy + y, z: oz + z, state });
        }
    }
    return 'litematic';
}

/**
 * Parse a structure file (.schem, .litematic or .nbt).
 * Returns { format, size, blocks: [{x, y, z, state}] }. Air blocks and entities are ignored.
 */
async function parseStructure(bytes, filename = '') {
    const root = await parseNBTRoot(bytes);
    const c = root.value.v;
    const blocks = [];
    let format;

    if (c.Regions && c.Regions.t === T.COMPOUND) {
        format = readLitematic(c, blocks);
    } else {
        const schem = c.Schematic && c.Schematic.t === T.COMPOUND ? comp(c.Schematic) : c;
        if (schem.Width && schem.Height && schem.Length && (schem.Blocks || schem.BlockData)) {
            format = readSchem(schem, blocks);
        } else if (c.blocks && c.palette && c.size) {
            format = readNbt(c, blocks);
        } else {
            throw new Error('Unsupported structure file: ' + filename);
        }
    }

    let maxX = 0, maxY = 0, maxZ = 0;
    for (const b of blocks) {
        if (b.x + 1 > maxX) maxX = b.x + 1;
        if (b.y + 1 > maxY) maxY = b.y + 1;
        if (b.z + 1 > maxZ) maxZ = b.z + 1;
    }

    return { format, size: [maxX, maxY, maxZ], blocks };
}

export { parseStructure, parseState, canonical, isAir };
