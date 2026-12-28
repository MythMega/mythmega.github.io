export const STATS = [
  { key: 'hp', label: 'stat.hp', full: 'statFull.hp' },
  { key: 'atk', label: 'stat.atk', full: 'statFull.atk' },
  { key: 'def', label: 'stat.def', full: 'statFull.def' },
  { key: 'spa', label: 'stat.spa', full: 'statFull.spa' },
  { key: 'spd', label: 'stat.spd', full: 'statFull.spd' },
  { key: 'spe', label: 'stat.spe', full: 'statFull.spe' }
];

// Below seven rows a grid never repeats a family.
export const FAMILIES = ['stat', 'weight', 'height', 'gen', 'region', 'evolution', 'gimmick'];

const GENERATIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const REGIONS = ['galar', 'hisui', 'paldea'];
const EVOLUTION_FLAGS = ['basic', 'evolved', 'hasEvo', 'noEvo'];
const GIMMICKS = ['any', 'gmax', 'mega'];

// What each family can produce; criteria.json picks the usable ones.
const VARIANTS = {
  stat: [...STATS.map((stat) => stat.key), 'total'],
  weight: ['any'],
  height: ['any'],
  gen: GENERATIONS.map(String),
  region: ['any', ...REGIONS],
  evolution: EVOLUTION_FLAGS,
  gimmick: GIMMICKS
};

export const DEFAULT_VARIANTS = VARIANTS;

// Thresholds are multiples of 5 so the labels stay round.
const STAT_RANGES = {
  1: {
    hp: { gt: [70, 100], lt: [40, 55] },
    atk: { gt: [70, 90], lt: [40, 55] },
    def: { gt: [65, 90], lt: [40, 55] },
    spa: { gt: [65, 90], lt: [40, 55] },
    spd: { gt: [65, 90], lt: [40, 55] },
    spe: { gt: [65, 90], lt: [40, 55] }
  },
  2: {
    hp: { gt: [95, 120], lt: [35, 50] },
    atk: { gt: [90, 115], lt: [35, 50] },
    def: { gt: [85, 110], lt: [35, 50] },
    spa: { gt: [85, 110], lt: [35, 50] },
    spd: { gt: [85, 110], lt: [35, 50] },
    spe: { gt: [85, 115], lt: [35, 50] }
  },
  3: {
    hp: { gt: [115, 150], lt: [30, 45] },
    atk: { gt: [110, 140], lt: [30, 45] },
    def: { gt: [105, 140], lt: [30, 45] },
    spa: { gt: [105, 140], lt: [30, 45] },
    spd: { gt: [105, 140], lt: [30, 45] },
    spe: { gt: [105, 140], lt: [30, 45] }
  }
};

const TOTAL_RANGES = {
  1: { gt: [400, 460], lt: [350, 400] },
  2: { gt: [480, 540], lt: [360, 420] },
  3: { gt: [540, 600], lt: [350, 400] }
};

const WEIGHT_RANGES = {
  1: { gt: [50, 110], lt: [10, 30] },
  2: { gt: [100, 200], lt: [10, 25] },
  3: { gt: [200, 500], lt: [5, 20] }
};

const HEIGHT_CHOICES = {
  1: { gt: [1, 1.2, 1.5, 2], lt: [0.5, 0.7, 0.8, 1] },
  2: { gt: [1.5, 2, 2.5], lt: [0.4, 0.5, 0.6] },
  3: { gt: [2.5, 3, 4, 5], lt: [0.2, 0.3, 0.4, 0.5] }
};

function pick(list, rng) {
  return list[Math.floor(rng() * list.length)];
}

function randomMultipleOf5([min, max], rng) {
  const first = Math.ceil(min / 5) * 5;
  const last = Math.floor(max / 5) * 5;
  const steps = Math.max(0, Math.round((last - first) / 5));
  return first + 5 * Math.floor(rng() * (steps + 1));
}

// family -> variants the random may use
export function parseCriteria(config) {
  const pool = {};

  for (const family of FAMILIES) {
    const entry = config?.[family];
    pool[family] = entry
      ? VARIANTS[family].filter((variant) => entry[variant] === true)
      : DEFAULT_VARIANTS[family].slice();
  }

  return pool;
}

export async function loadCriteria(url = './settings/criteria.json') {
  try {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Criteria unavailable (${response.status})`);
    return parseCriteria(await response.json());
  } catch (error) {
    console.warn(error);
    return parseCriteria(null);
  }
}

export function makeCriterion(family, tier = 1, rng = Math.random, variants = DEFAULT_VARIANTS[family] ?? []) {
  if (variants.length === 0) return null;

  const level = STAT_RANGES[tier] ? tier : 1;
  const variant = pick(variants, rng);

  if (family === 'stat') {
    const op = rng() < 0.5 ? 'gt' : 'lt';
    const range = variant === 'total' ? TOTAL_RANGES[level][op] : STAT_RANGES[level][variant][op];
    const value = randomMultipleOf5(range, rng);
    if (variant === 'total') return { id: `total:${op}:${value}`, family, kind: 'total', op, value };
    return { id: `stat:${variant}:${op}:${value}`, family, kind: 'stat', stat: variant, op, value };
  }

  if (family === 'weight' || family === 'height') {
    const op = rng() < 0.5 ? 'gt' : 'lt';
    const value = family === 'weight'
      ? randomMultipleOf5(WEIGHT_RANGES[level][op], rng)
      : pick(HEIGHT_CHOICES[level][op], rng);
    return { id: `${family}:${op}:${value}`, family, kind: family, op, value };
  }

  if (family === 'gen') {
    return { id: `gen:${variant}`, family, kind: 'gen', value: Number(variant) };
  }

  if (family === 'region') {
    return { id: `region:${variant}`, family, kind: 'region', value: variant };
  }

  if (family === 'evolution') {
    return { id: `evo:${variant}`, family, kind: 'flag', flag: variant };
  }

  return { id: `gimmick:${variant}`, family, kind: 'gimmick', value: variant };
}

function compare(value, op, threshold) {
  return op === 'gt' ? value > threshold : value < threshold;
}

export function matchesCriterion(pokemon, criterion) {
  // A Mega form only fits a Gimmick row.
  if (pokemon.isMega && criterion.kind !== 'gimmick') return false;

  switch (criterion.kind) {
    case 'stat':
      return compare(pokemon.stats[criterion.stat], criterion.op, criterion.value);
    case 'total':
      return compare(pokemon.total, criterion.op, criterion.value);
    case 'weight':
      return pokemon.weight != null && compare(pokemon.weight, criterion.op, criterion.value);
    case 'height':
      return pokemon.height != null && compare(pokemon.height, criterion.op, criterion.value);
    case 'gen':
      return pokemon.gen === criterion.value;
    case 'flag':
      if (criterion.flag === 'basic') return !pokemon.isEvolved;
      if (criterion.flag === 'evolved') return pokemon.isEvolved;
      if (criterion.flag === 'hasEvo') return pokemon.hasEvolution;
      if (criterion.flag === 'noEvo') return !pokemon.hasEvolution;
      return false;
    case 'region':
      if (criterion.value === 'any') return pokemon.isRegional;
      return pokemon.region === criterion.value;
    case 'gimmick':
      if (criterion.value === 'mega') return pokemon.isMega;
      if (criterion.value === 'gmax') return pokemon.hasGmax;
      return pokemon.isMega || pokemon.hasGmax;
    default:
      return false;
  }
}
