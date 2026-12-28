import { DEFAULT_VARIANTS, FAMILIES, matchesCriterion, makeCriterion } from '../data/criteria.js';

export const DIFFICULTIES = {
  3: { size: 3, tier: 1, minPerCell: 3, trap: true, repeatFamilies: false },
  4: { size: 4, tier: 2, minPerCell: 3, trap: true, repeatFamilies: false },
  5: { size: 5, tier: 2, minPerCell: 3, trap: true, repeatFamilies: false },
  6: { size: 6, tier: 3, minPerCell: 3, trap: true, repeatFamilies: false },
  7: { size: 7, tier: 3, minPerCell: 1, trap: false, repeatFamilies: true },
  8: { size: 8, tier: 3, minPerCell: 1, trap: false, repeatFamilies: true },
  9: { size: 9, tier: 3, minPerCell: 1, trap: false, repeatFamilies: true }
};

export function shuffled(list, rng = Math.random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// One id per cell, or null when nothing fits.
// lockKey gives the use a Pokémon takes: a Mega form shares the use of its base Pokémon.
export function findMatching(graph, forbidden = new Set(), rng = Math.random, lockKey = (id) => id) {
  const owner = new Map();
  const assignment = new Array(graph.length).fill(null);
  const candidates = graph.map((list) => shuffled(list.filter((id) => !forbidden.has(lockKey(id))), rng));

  function assign(cell, seen) {
    for (const id of candidates[cell]) {
      const key = lockKey(id);
      if (seen.has(key)) continue;
      seen.add(key);
      const other = owner.get(key);
      if (other === undefined || assign(other, seen)) {
        owner.set(key, cell);
        assignment[cell] = id;
        return true;
      }
    }
    return false;
  }

  for (const cell of shuffled(graph.map((_, i) => i), rng)) {
    if (!assign(cell, new Set())) return null;
  }

  return assignment;
}

// The losing cell: three candidates that also fit elsewhere.
function trapAt(cells, index) {
  const candidates = cells[index];
  if (candidates.length !== 3) return null;

  const spots = candidates.map((id) => {
    const found = [];
    cells.forEach((cell, other) => {
      if (other !== index && cell.includes(id)) found.push(other);
    });
    return found;
  });

  const owner = new Map();

  function place(candidate, seen) {
    for (const cell of spots[candidate]) {
      if (seen.has(cell)) continue;
      seen.add(cell);
      if (!owner.has(cell) || place(owner.get(cell), seen)) {
        owner.set(cell, candidate);
        return true;
      }
    }
    return false;
  }

  for (let i = 0; i < candidates.length; i += 1) {
    if (!place(i, new Set())) return null;
  }

  return {
    index,
    placements: [...owner].map(([cell, candidate]) => ({ cell, id: candidates[candidate] }))
  };
}

function findTrap(cells) {
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i].length !== 3) continue;
    const trap = trapAt(cells, i);
    if (trap) return trap;
  }
  return null;
}

function fitsEveryType(dataset, types, criterion, minimum) {
  return types.every((type) => {
    let found = 0;
    for (const pokemon of dataset.byType.get(type.id) ?? []) {
      if (!matchesCriterion(pokemon, criterion)) continue;
      found += 1;
      if (found >= minimum) return true;
    }
    return false;
  });
}

// Up to six draws, and it has to fit every column.
function tryCriterion(family, dataset, types, config, rng, variants) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const criterion = makeCriterion(family, config.tier, rng, variants[family]);
    if (criterion && fitsEveryType(dataset, types, criterion, config.minPerCell)) return criterion;
  }
  return null;
}

function chooseCriteria(dataset, types, config, rng, variants) {
  const families = shuffled(FAMILIES.filter((family) => variants[family]?.length), rng);
  const used = new Set();
  const criteria = [];

  for (let row = 0; row < config.size; row += 1) {
    let options = families.filter((family) => !used.has(family));

    if (options.length === 0) {
      if (!config.repeatFamilies) return null;
      options = families;
    }

    const criterion = options
      .map((family) => tryCriterion(family, dataset, types, config, rng, variants))
      .find(Boolean);

    if (!criterion) return null;
    used.add(criterion.family);
    criteria.push(criterion);
  }

  return criteria;
}

export function generateGrid(dataset, size, rng = Math.random, variants = DEFAULT_VARIANTS) {
  const config = DIFFICULTIES[size];
  if (!config) throw new Error(`Unknown difficulty: ${size}`);

  let fallback = null;

  for (let attempt = 0; attempt < (size > 6 ? 4000 : 1200); attempt += 1) {
    if (dataset.types.length < size) return null;

    const types = shuffled(dataset.types, rng).slice(0, size);
    const criteria = chooseCriteria(dataset, types, config, rng, variants);
    if (!criteria) continue;

    const cells = [];
    let usable = true;

    for (const criterion of criteria) {
      for (const type of types) {
        const ids = (dataset.byType.get(type.id) ?? [])
          .filter((pokemon) => matchesCriterion(pokemon, criterion))
          .map((pokemon) => pokemon.id);

        if (ids.length < config.minPerCell) {
          usable = false;
          break;
        }

        cells.push(ids);
      }
      if (!usable) break;
    }

    if (!usable) continue;

    const lockKey = (id) => dataset.byId.get(id)?.lockId ?? id;
    const solution = findMatching(cells, new Set(), rng, lockKey);
    if (!solution) continue;

    const grid = { size, tier: config.tier, types, criteria, cells, solution, trap: null };
    if (config.trap) {
      const trap = findTrap(cells);
      if (trap) return { ...grid, trap };
    }

    fallback ??= grid;
  }

  return fallback;
}
