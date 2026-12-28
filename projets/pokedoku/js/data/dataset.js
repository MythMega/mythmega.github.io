import { TYPE_COLORS, TYPE_FR, TYPE_IDS, TYPE_ORDER } from './types.js';

export function normalizeSearch(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseMeasure(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value == null || value === '') return null;
  const parsed = Number.parseFloat(String(value).replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function toStats(raw) {
  return {
    hp: Number(raw?.hp) || 0,
    atk: Number(raw?.atk) || 0,
    def: Number(raw?.def) || 0,
    spa: Number(raw?.spe_atk) || 0,
    spd: Number(raw?.spe_def) || 0,
    spe: Number(raw?.vit) || 0
  };
}

function toTypeId(name) {
  if (TYPE_IDS[name]) return TYPE_IDS[name];
  const lower = String(name ?? '').toLowerCase();
  return TYPE_ORDER.includes(lower) ? lower : null;
}

export function buildDataset(entries) {
  const pokemons = [];
  const byType = new Map(TYPE_ORDER.map((id) => [id, []]));
  const usedIds = new Set();
  // Regional forms reuse the dex number, so they get an id of their own.
  let nextId = Math.max(...entries.map((entry) => Number(entry?.pokedex_id) || 0)) + 1;

  for (const entry of entries) {
    if (!entry || !entry.stats || !Array.isArray(entry.types) || entry.types.length === 0) continue;

    const types = [...new Set(entry.types.map(toTypeId).filter(Boolean))];
    if (types.length === 0) continue;

    const stats = toStats(entry.stats);

    const nameFr = entry.name?.fr || entry.name?.en || `#${entry.pokedex_id}`;
    const nameEn = entry.name?.en || entry.name?.fr || `#${entry.pokedex_id}`;

    const dex = Number(entry.pokedex_id);
    let id = dex;
    if (!Number.isFinite(dex) || usedIds.has(dex)) id = nextId++;
    usedIds.add(id);

    const pokemon = {
      id,
      dex,
      fr: nameFr,
      en: nameEn,
      gen: Number(entry.generation) || 1,
      types,
      stats,
      total: stats.hp + stats.atk + stats.def + stats.spa + stats.spd + stats.spe,
      weight: parseMeasure(entry.weight),
      height: parseMeasure(entry.height),
      hasEvolution: Boolean(entry.has_evolution),
      isEvolved: Boolean(entry.is_evolved),
      sprite: entry.sprites?.regular || '',
      shiny: entry.sprites?.shiny || '',
      gmax: entry.sprites?.gmax?.regular || '',
      gmaxShiny: entry.sprites?.gmax?.shiny || '',
      hasGmax: Boolean(entry.sprites?.gmax?.regular),
      isMega: Boolean(entry.is_mega),
      form: null,
      isRegional: Boolean(entry.is_regional_form),
      region: entry.region || null,
      // A Pokémon and its Mega forms share one use in the grid.
      lockId: id,
      search: normalizeSearch(`${entry.pokedex_id} ${nameFr} ${nameEn}`)
    };

    pokemons.push(pokemon);
    for (const type of types) byType.get(type).push(pokemon);

    for (const mega of Array.isArray(entry.mega) ? entry.mega : []) {
      const megaTypes = [...new Set((mega?.types ?? []).map(toTypeId).filter(Boolean))];
      if (megaTypes.length === 0 || !mega.sprite) continue;

      const megaFr = mega.name?.fr || nameFr;
      const megaEn = mega.name?.en || megaFr;
      const megaStats = toStats(mega.stats ?? entry.stats);
      const megaPokemon = {
        id: nextId++,
        dex,
        fr: megaFr,
        en: megaEn,
        gen: pokemon.gen,
        types: megaTypes,
        stats: megaStats,
        total: megaStats.hp + megaStats.atk + megaStats.def + megaStats.spa + megaStats.spd + megaStats.spe,
        weight: null,
        height: null,
        hasEvolution: false,
        isEvolved: pokemon.isEvolved,
        sprite: mega.sprite,
        shiny: mega.sprite,
        gmax: '',
        gmaxShiny: '',
        hasGmax: false,
        isMega: true,
        form: mega.form ?? null,
        isRegional: false,
        region: null,
        lockId: id,
        search: normalizeSearch(`${dex} ${megaFr} ${megaEn} mega`)
      };

      pokemons.push(megaPokemon);
      for (const type of megaTypes) byType.get(type).push(megaPokemon);
    }
  }

  pokemons.sort((a, b) => a.dex - b.dex || a.id - b.id);

  const types = TYPE_ORDER
    .filter((id) => (byType.get(id)?.length ?? 0) > 0)
    .map((id) => ({
      id,
      fr: TYPE_FR[id],
      icon: `./assets/types/${id}.png`,
      color: TYPE_COLORS[id] || '#8a8a8a',
      count: byType.get(id).length
    }));

  return {
    pokemons,
    types,
    byType,
    byId: new Map(pokemons.map((pokemon) => [pokemon.id, pokemon]))
  };
}

export async function loadDataset(baseUrl = './dataset/') {
  const response = await fetch(`${baseUrl}data.json`);

  if (!response.ok) {
    throw new Error(`Dataset unavailable (${response.status})`);
  }

  return buildDataset(await response.json());
}
