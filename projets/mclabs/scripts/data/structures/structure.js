// Internal sparse structure model. Index is x + sx * (z + sz * y), air is implicit.
(() => {
  const App = (window.MCSM ||= {});
  App.Structure = {
    create(size = [0, 0, 0]) {
      return {
        size: [size[0] | 0, size[1] | 0, size[2] | 0],
        palette: [],
        paletteMap: new Map(),
        blocks: new Map(),
        blockEntities: [],
        entities: [],
        dataVersion: 3953,
        format: null
      };
    },
    volume(s) {
      return s.size[0] * s.size[1] * s.size[2];
    },
    index(s, x, y, z) {
      const [sx, , sz] = s.size;
      return x + sx * (z + sz * y);
    },
    coords(s, i) {
      const [sx, , sz] = s.size;
      const x = i % sx;
      const rest = (i - x) / sx;
      const z = rest % sz;
      const y = (rest - z) / sz;
      return [x, y, z];
    },
    intern(s, state) {
      const canonical = App.State.canonical(state);
      let id = s.paletteMap.get(canonical);
      if (id === undefined) {
        id = s.palette.length;
        s.palette.push(canonical);
        s.paletteMap.set(canonical, id);
      }
      return id;
    },
    set(s, x, y, z, state) {
      const [sx, sy, sz] = s.size;
      if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return;
      const key = this.index(s, x, y, z);
      if (App.State.isAir(state)) {
        s.blocks.delete(key);
      } else {
        s.blocks.set(key, this.intern(s, state));
      }
    },
    get(s, x, y, z) {
      const [sx, sy, sz] = s.size;
      if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return 'minecraft:air';
      const id = s.blocks.get(this.index(s, x, y, z));
      return id === undefined ? 'minecraft:air' : s.palette[id];
    }
  };
})();
