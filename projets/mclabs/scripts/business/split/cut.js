// Cut a structure into 48-cube tiles and order them as a BFS tree.
(() => {
  const App = (window.MCSM ||= {});
  const { Structure, Formats, Format } = App;
  const MAX = 48;
  const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

  App.Split = {
    MAX,
    cut(structure, sourceName = '') {
      const [sx, sy, sz] = structure.size;
      const fits = sx <= MAX && sy <= MAX && sz <= MAX;
      const gx = Math.max(1, Math.ceil(sx / MAX));
      const gy = Math.max(1, Math.ceil(sy / MAX));
      const gz = Math.max(1, Math.ceil(sz / MAX));
      const tiles = new Map();
      const tileKey = (ix, iy, iz) => ix + gx * (iz + gz * iy);

      for (let iy = 0; iy < gy; iy++) {
        for (let iz = 0; iz < gz; iz++) {
          for (let ix = 0; ix < gx; ix++) {
            const origin = [ix * MAX, iy * MAX, iz * MAX];
            const size = [
              Math.min(MAX, sx - origin[0]),
              Math.min(MAX, sy - origin[1]),
              Math.min(MAX, sz - origin[2])
            ];
            const piece = Structure.create(size);
            piece.palette = structure.palette;
            piece.paletteMap = structure.paletteMap;
            piece.dataVersion = structure.dataVersion;
            piece.format = 'nbt';
            const info = { ix, iy, iz, origin, size, structure: piece, name: '', parent: null, dir: null, depth: 0 };
            tiles.set(tileKey(ix, iy, iz), info);
          }
        }
      }

      for (const [key, id] of structure.blocks) {
        const [x, y, z] = Structure.coords(structure, key);
        const ix = Math.floor(x / MAX), iy = Math.floor(y / MAX), iz = Math.floor(z / MAX);
        const info = tiles.get(tileKey(ix, iy, iz));
        if (!info) continue;
        const lx = x - info.origin[0], ly = y - info.origin[1], lz = z - info.origin[2];
        info.structure.blocks.set(Structure.index(info.structure, lx, ly, lz), id);
      }
      for (const be of structure.blockEntities) {
        const ix = Math.floor(be.x / MAX), iy = Math.floor(be.y / MAX), iz = Math.floor(be.z / MAX);
        const info = tiles.get(tileKey(ix, iy, iz));
        if (!info) continue;
        info.structure.blockEntities.push({
          x: be.x - info.origin[0], y: be.y - info.origin[1], z: be.z - info.origin[2], nbt: be.nbt
        });
      }

      const root = tiles.get(tileKey(0, 0, 0));
      const queue = [root];
      const visited = new Set([root]);
      const ordered = [];
      while (queue.length) {
        const cur = queue.shift();
        ordered.push(cur);
        for (const [dx, dy, dz] of DIRS) {
          const nx = cur.ix + dx, ny = cur.iy + dy, nz = cur.iz + dz;
          if (nx < 0 || ny < 0 || nz < 0 || nx >= gx || ny >= gy || nz >= gz) continue;
          const next = tiles.get(tileKey(nx, ny, nz));
          if (!next || visited.has(next)) continue;
          visited.add(next);
          next.parent = cur;
          next.dir = [dx, dy, dz];
          next.depth = cur.depth + 1;
          queue.push(next);
        }
      }

      ordered.forEach((piece, i) => {
        piece.name = fits ? Format.sanitize(Formats.base(sourceName)) : 'part_' + String(i).padStart(3, '0');
      });

      const maxDepth = ordered.reduce((m, p) => Math.max(m, p.depth), 0);
      return { fits, grid: [gx, gy, gz], pieces: ordered, maxDepth };
    }
  };
})();
