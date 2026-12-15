// Add facing jigsaw pairs on the shared faces between adjacent pieces.
(() => {
  const App = (window.MCSM ||= {});
  const { Structure, NBT } = App;

  const ORIENT = {
    parent: { 0: ['east_up', 'west_up'], 1: ['up_north', 'down_north'], 2: ['south_up', 'north_up'] },
    child: { 0: ['west_up', 'east_up'], 1: ['down_north', 'up_north'], 2: ['north_up', 'south_up'] }
  };

  function jigsawNbt(name, target, pool, finalState) {
    return NBT.compound({
      id: NBT.string('minecraft:jigsaw'),
      name: NBT.string(name),
      target: NBT.string(target),
      pool: NBT.string(pool),
      final_state: NBT.string(finalState),
      joint: NBT.string('aligned'),
      placement_priority: NBT.int(0),
      selection_priority: NBT.int(0)
    });
  }

  function candidates(size, axis) {
    const t0 = axis === 0 ? 1 : 0;
    const t1 = axis === 2 ? 1 : 2;
    const r0 = size[t0], r1 = size[t1];
    const c0 = Math.floor(r0 / 2), c1 = Math.floor(r1 / 2);
    const list = [[c0, c1]];
    for (let a = 0; a < r0; a++) for (let b = 0; b < r1; b++) {
      if (a === c0 && b === c1) continue;
      list.push([a, b]);
    }
    return { t0, t1, list };
  }

  App.Jigsaw = {
    inject(cut, domain) {
      const used = new Map();
      for (const p of cut.pieces) used.set(p, new Set());
      const links = [];

      for (const child of cut.pieces) {
        const parent = child.parent;
        if (!parent) continue;
        const [dx, dy, dz] = child.dir;
        const axis = dx !== 0 ? 0 : (dy !== 0 ? 1 : 2);
        const sign = dx !== 0 ? dx : (dy !== 0 ? dy : dz);
        const posIndex = sign > 0 ? 0 : 1;
        const pSize = parent.size, cSize = child.size;
        const pBoundary = sign > 0 ? pSize[axis] - 1 : 0;
        const cBoundary = sign > 0 ? 0 : cSize[axis] - 1;
        const sharedSize = [0, 0, 0];
        for (let a = 0; a < 3; a++) sharedSize[a] = Math.min(pSize[a], cSize[a]);
        const { t0, t1, list } = candidates(sharedSize, axis);
        const pUsed = used.get(parent), cUsed = used.get(child);

        let chosen = null;
        for (const [a, b] of list) {
          const pPos = [0, 0, 0], cPos = [0, 0, 0];
          pPos[axis] = pBoundary; cPos[axis] = cBoundary;
          pPos[t0] = cPos[t0] = a;
          pPos[t1] = cPos[t1] = b;
          const pk = Structure.index(parent.structure, ...pPos);
          const ck = Structure.index(child.structure, ...cPos);
          if (pUsed.has(pk) || cUsed.has(ck)) continue;
          chosen = { pPos, cPos, pk, ck };
          break;
        }
        if (!chosen) continue;
        const { pPos, cPos, pk, ck } = chosen;
        pUsed.add(pk); cUsed.add(ck);

        const finalParent = Structure.get(parent.structure, ...pPos);
        const finalChild = Structure.get(child.structure, ...cPos);
        const linkName = `${domain}:lien_${parent.name}_${child.name}`;
        const childPool = `${domain}:${child.name}_pool`;
        const pOrient = ORIENT.parent[axis][posIndex];
        const cOrient = ORIENT.child[axis][posIndex];

        replaceBlock(parent.structure, pPos, `minecraft:jigsaw[orientation=${pOrient}]`,
          jigsawNbt(`${domain}:${parent.name}`, linkName, childPool, finalParent));
        replaceBlock(child.structure, cPos, `minecraft:jigsaw[orientation=${cOrient}]`,
          jigsawNbt(linkName, 'minecraft:empty', 'minecraft:empty', finalChild));
        links.push({ from: parent.name, to: child.name, link: linkName, pool: childPool });
      }
      return { links, maxDepth: cut.maxDepth };
    }
  };

  function replaceBlock(structure, pos, state, nbt) {
    const [x, y, z] = pos;
    Structure.set(structure, x, y, z, state);
    structure.blockEntities = structure.blockEntities.filter(be => !(be.x === x && be.y === y && be.z === z));
    structure.blockEntities.push({ x, y, z, nbt });
  }
})();
