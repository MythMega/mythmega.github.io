const LEVEL_STORAGE_KEY = 'pokedoku.level';

// Same as settings/levels.json, only if the fetch fails.
const FALLBACK_TIERS = [
  { min: 1, max: 9, grid_size: [{ Size: 3, Percent: 100 }] },
  {
    min: 10,
    max: 19,
    grid_size: [{ Size: 3, Percent: 50 }, { Size: 4, Percent: 50 }]
  },
  {
    min: 20,
    max: 29,
    grid_size: [{ Size: 3, Percent: 25 }, { Size: 4, Percent: 25 }, { Size: 5, Percent: 50 }]
  },
  {
    min: 30,
    max: 39,
    grid_size: [{ Size: 4, Percent: 15 }, { Size: 5, Percent: 65 }, { Size: 6, Percent: 20 }]
  },
  {
    min: 40,
    max: 49,
    grid_size: [{ Size: 4, Percent: 5 }, { Size: 5, Percent: 45 }, { Size: 6, Percent: 50 }]
  },
  {
    min: 50,
    max: 99,
    grid_size: [{ Size: 5, Percent: 50 }, { Size: 6, Percent: 50 }]
  },
  {
    min: 100,
    max: null,
    grid_size: [{ Size: 5, Percent: 33 }, { Size: 6, Percent: 33 }, { Size: 7, Percent: 34 }]
  }
];

export async function loadLevels(url = './settings/levels.json') {
  try {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Levels unavailable (${response.status})`);
    const tiers = await response.json();
    if (!Array.isArray(tiers) || tiers.length === 0) throw new Error('Levels config is empty');
    return tiers;
  } catch (error) {
    console.warn(error);
    return FALLBACK_TIERS;
  }
}

export function tierForLevel(tiers, level) {
  const list = Array.isArray(tiers) && tiers.length > 0 ? tiers : FALLBACK_TIERS;
  return list.find((tier) => (
    level >= tier.min && (tier.max == null || level <= tier.max)
  )) ?? list[list.length - 1];
}

export function sizeForLevel(tiers, level, rng = Math.random) {
  const entries = tierForLevel(tiers, level)?.grid_size ?? [];
  if (entries.length === 0) return 3;

  const total = entries.reduce((sum, entry) => sum + (Number(entry.Percent) || 0), 0);
  let roll = rng() * (total || 1);

  for (const entry of entries) {
    roll -= Number(entry.Percent) || 0;
    if (roll < 0) return Number(entry.Size) || 3;
  }

  return Number(entries.at(-1).Size) || 3;
}

export function readLastLevel() {
  try {
    const value = Number.parseInt(localStorage.getItem(LEVEL_STORAGE_KEY) ?? '0', 10);
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch (error) {
    return 0;
  }
}

export function writeLastLevel(level) {
  try {
    localStorage.setItem(LEVEL_STORAGE_KEY, String(level));
  } catch (error) {
    /* storage can be blocked */
  }
}

export function todayKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function dailySeed(date = new Date()) {
  return `pokedoku-daily-${todayKey(date)}`;
}

const CUSTOM_STORAGE_KEY = 'pokedoku.custom';

// Free-play setup: a first visit gets every family and the nuzlock on.
export function readCustomConfig(families) {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(CUSTOM_STORAGE_KEY) ?? 'null');
  } catch (error) {
    saved = null;
  }

  const kept = Array.isArray(saved?.families)
    ? families.filter((family) => saved.families.includes(family))
    : families;

  return {
    families: kept.length > 0 ? kept : families,
    nuzlock: typeof saved?.nuzlock === 'boolean' ? saved.nuzlock : true
  };
}

export function writeCustomConfig(activeFamilies, nuzlock) {
  try {
    localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify({
      families: [...activeFamilies],
      nuzlock
    }));
  } catch (error) {
    /* storage can be blocked */
  }
}

const DAILY_STORAGE_KEY = 'pokedoku.daily';

// The daily of the day keeps its Pokémon, so closing the tab does not throw the run away.
// A given-up daily also keeps its filled cells, so the day stays closed.
export function readDaily(date = new Date()) {
  try {
    const saved = JSON.parse(localStorage.getItem(DAILY_STORAGE_KEY) ?? 'null');
    if (saved?.key !== todayKey(date) || !Array.isArray(saved.placements)) return null;
    return {
      placements: saved.placements,
      revealed: Array.isArray(saved.revealed) ? saved.revealed : []
    };
  } catch (error) {
    return null;
  }
}

export function writeDaily(placements, revealed = [], date = new Date()) {
  try {
    localStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify({
      key: todayKey(date),
      placements,
      revealed
    }));
  } catch (error) {
    /* storage can be blocked */
  }
}

export function clearDaily() {
  try {
    localStorage.removeItem(DAILY_STORAGE_KEY);
  } catch (error) {
    /* storage can be blocked */
  }
}
