// Remove empty outer layers: crop to the bounding box of non-air blocks.
(() => {
  const App = (window.MCSM ||= {});
  const { Structure, Format } = App;
  App.Trim = {
    run(structure) {
      const [sx, sy, sz] = structure.size;
      const before = [sx, sy, sz];
      if (structure.blocks.size === 0) {
        return { structure, before, after: [...before], removed: [0, 0, 0], changed: false };
      }
      let minX = sx, minY = sy, minZ = sz, maxX = -1, maxY = -1, maxZ = -1;
      for (const key of structure.blocks.keys()) {
        const [x, y, z] = Structure.coords(structure, key);
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      const after = [maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1];
      const removed = [before[0] - after[0], before[1] - after[1], before[2] - after[2]];
      const changed = removed.some(v => v > 0);
      if (!changed) {
        return { structure, before, after: [...before], removed, changed: false };
      }
      const out = Structure.create(after);
      out.palette = structure.palette;
      out.paletteMap = structure.paletteMap;
      out.dataVersion = structure.dataVersion;
      out.format = structure.format;
      for (const [key, id] of structure.blocks) {
        const [x, y, z] = Structure.coords(structure, key);
        out.blocks.set(Structure.index(out, x - minX, y - minY, z - minZ), id);
      }
      for (const be of structure.blockEntities) {
        const x = be.x - minX, y = be.y - minY, z = be.z - minZ;
        if (x < 0 || y < 0 || z < 0 || x >= after[0] || y >= after[1] || z >= after[2]) continue;
        out.blockEntities.push({ x, y, z, nbt: be.nbt });
      }
      out.entities = (structure.entities || []).slice();
      return { structure: out, before, after, removed, changed: true };
    }
  };
})();
