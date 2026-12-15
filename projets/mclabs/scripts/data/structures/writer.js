// Writers for .nbt structures, .schem (Sponge v2) and .litematic (v6).
(() => {
  const App = (window.MCSM ||= {});
  const { NBT, State, Structure, BitArray } = App;
  const T = NBT.T;

  function stateTag(state) {
    const { name, props } = State.parse(state);
    const obj = { Name: NBT.string(name) };
    if (props.size) {
      const p = {};
      for (const k of [...props.keys()].sort()) p[k] = NBT.string(props.get(k));
      obj.Properties = NBT.compound(p);
    }
    return NBT.compound(obj);
  }

  function fullPalette(s) {
    return ['minecraft:air', ...s.palette];
  }

  function buildStructureNbt(s) {
    const [sx, sy, sz] = s.size;
    const palette = fullPalette(s).map(stateTag);
    const beMap = new Map();
    for (const be of s.blockEntities) {
      const [x, y, z] = [be.x, be.y, be.z];
      if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) continue;
      beMap.set(Structure.index(s, x, y, z), be);
    }
    const blocks = [];
    for (const [key, id] of s.blocks) {
      const [x, y, z] = Structure.coords(s, key);
      const obj = {
        pos: NBT.list(T.INT, [NBT.int(x), NBT.int(y), NBT.int(z)]),
        state: NBT.int(id + 1)
      };
      const be = beMap.get(key);
      if (be && be.nbt) obj.nbt = be.nbt;
      blocks.push(NBT.compound(obj));
    }
    const root = NBT.compound({
      size: NBT.list(T.INT, [NBT.int(sx), NBT.int(sy), NBT.int(sz)]),
      palette: NBT.list(T.COMPOUND, palette),
      blocks: NBT.list(T.COMPOUND, blocks),
      entities: NBT.list(T.COMPOUND, s.entities || []),
      DataVersion: NBT.int(s.dataVersion || 3953)
    });
    return NBT.stringify(root, '');
  }

  function buildSchem(s) {
    const [sx, sy, sz] = s.size;
    const states = fullPalette(s);
    const paletteObj = {};
    states.forEach((st, i) => { paletteObj[st] = NBT.int(i); });
    const total = sx * sy * sz;
    const data = [];
    const pushVar = v => {
      let value = v;
      do {
        let b = value & 0x7f;
        value >>>= 7;
        if (value > 0) b |= 0x80;
        data.push(b);
      } while (value > 0);
    };
    for (let i = 0; i < total; i++) {
      const id = s.blocks.get(i);
      pushVar(id === undefined ? 0 : id + 1);
    }
    const entities = s.blockEntities.map(be => {
      const n = be.nbt && be.nbt.v ? { ...be.nbt.v } : {};
      const id = n.id && typeof n.id.v === 'string' ? n.id.v : 'minecraft:chest';
      delete n.id;
      return NBT.compound({
        Id: NBT.string(id),
        Pos: NBT.list(T.INT, [NBT.int(be.x), NBT.int(be.y), NBT.int(be.z)]),
        Data: NBT.compound(n)
      });
    });
    const root = NBT.compound({
      Version: NBT.int(2),
      DataVersion: NBT.int(s.dataVersion || 3953),
      Width: NBT.int(sx),
      Height: NBT.int(sy),
      Length: NBT.int(sz),
      PaletteMax: NBT.int(states.length),
      Palette: NBT.compound(paletteObj),
      BlockData: NBT.byteArray(Uint8Array.from(data)),
      BlockEntities: NBT.list(T.COMPOUND, entities)
    });
    return NBT.stringify(root, 'Schematic');
  }

  function buildLitematic(s) {
    const [sx, sy, sz] = s.size;
    const states = fullPalette(s);
    const total = sx * sy * sz;
    const values = new Int32Array(total);
    for (let i = 0; i < total; i++) {
      const id = s.blocks.get(i);
      values[i] = id === undefined ? 0 : id + 1;
    }
    const bits = Math.max(2, BitArray.bitsNeeded(states.length));
    const longs = BitArray.write(values, bits);
    const tiles = s.blockEntities.map(be => NBT.compound({
      pos: NBT.list(T.INT, [NBT.int(be.x), NBT.int(be.y), NBT.int(be.z)]),
      nbt: be.nbt
    }));
    const region = NBT.compound({
      Position: NBT.compound({ x: NBT.int(0), y: NBT.int(0), z: NBT.int(0) }),
      Size: NBT.compound({ x: NBT.int(sx), y: NBT.int(sy), z: NBT.int(sz) }),
      BlockStatePalette: NBT.list(T.COMPOUND, states.map(stateTag)),
      BlockStates: NBT.longArray(longs),
      TileEntities: NBT.list(T.COMPOUND, tiles),
      Entities: NBT.list(T.COMPOUND, [])
    });
    const now = BigInt(Date.now());
    const root = NBT.compound({
      MinecraftDataVersion: NBT.int(s.dataVersion || 3953),
      Version: NBT.int(6),
      Metadata: NBT.compound({
        Name: NBT.string('MCStructManager'),
        Author: NBT.string(''),
        Description: NBT.string(''),
        EnclosingSize: NBT.compound({ x: NBT.int(sx), y: NBT.int(sy), z: NBT.int(sz) }),
        RegionCount: NBT.int(1),
        TotalBlocks: NBT.int(s.blocks.size),
        TotalVolume: NBT.int(total),
        TimeCreated: NBT.long(now),
        TimeModified: NBT.long(now)
      }),
      Regions: NBT.compound({ Main: region })
    });
    return NBT.stringify(root, '');
  }

  App.Writer = {
    EXT: { nbt: '.nbt', schem: '.schem', litematic: '.litematic' },
    raw(s, format) {
      if (format === 'nbt') return buildStructureNbt(s);
      if (format === 'schem') return buildSchem(s);
      if (format === 'litematic') return buildLitematic(s);
      throw new Error('Unsupported format: ' + format);
    },
    async encode(s, format) {
      return NBT.gzip(this.raw(s, format));
    }
  };
})();
