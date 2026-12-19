/**
 * yearly-recap-minecards.js - pure model shared by the Minecards tab and its exported picture.
 *
 * The DOM (`js/yearly-recap.js`) and the canvas (`js/yearly-recap-image.js`) draw the same sets,
 * favourite cards, developer corner and gift codes. Keeping the transformations here, with no DOM
 * or canvas dependency, guarantees that both sides always agree on the numbers, the ordering and
 * the labels: a new layout or a new gift-code rule only has to be changed once.
 */

import { getRarityLabel } from './classes/Card.js';

/**
 * Reads one localized text map for the given language.
 *
 * @param {unknown} map - Localized map (`{fr, en}`, lowercase or uppercase keys).
 * @param {string} [lang='fr'] - Active language code.
 * @param {string} [fallback=''] - Text used when no translation exists.
 * @returns {string} The readable text.
 */
export function localizedText(map, lang = 'fr', fallback = '') {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return fallback;
  const active = String(lang ?? 'fr').toLowerCase();
  for (const candidate of [active, 'fr', 'en']) {
    const value = map[candidate] ?? map[candidate.toUpperCase()];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  const first = Object.values(map).find((value) => typeof value === 'string' && value.trim() !== '');
  return first ? first.trim() : fallback;
}

/**
 * Returns the January 1st to December 31st period of one year.
 *
 * @param {number} year - Calendar year.
 * @returns {{from: string, to: string}} The covered days.
 */
export function yearPeriod(year) {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

/**
 * Maps a gift code page name to the key of its recap panel.
 *
 * @param {unknown} page - Page name written in `data/codes/yearly_recap.json`.
 * @returns {string} `perso`, `global`, `minecards`, or an empty string when unknown.
 */
export function recapPageKey(page) {
  const normalized = typeof page === 'string' ? page.trim().toLowerCase() : '';
  if (normalized === 'perso' || normalized === 'personal') return 'perso';
  if (normalized === 'global' || normalized === 'minecards') return normalized;
  return '';
}

/**
 * Lists the ranked favourite-card keys of one year, highest rank first, five at most.
 *
 * @param {unknown} rows - Parsed content of `data/yearly_data/favorite_cards.json`.
 * @param {number} year - Selected year.
 * @returns {Array<{rank: number, key: string}>} The ranked card keys.
 */
export function favoriteEntriesForYear(rows, year) {
  const list = Array.isArray(rows) ? rows : [];
  const row = list.find((entry) => entry && Number(entry.Year) === year);
  const raw = row?.FavoriteCards;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];

  return Object.entries(raw)
    .filter(([, value]) => typeof value === 'string' && value.trim() !== '')
    .sort(([left], [right]) => {
      const leftRank = Number(String(left).replace(/\D/g, '')) || 0;
      const rightRank = Number(String(right).replace(/\D/g, '')) || 0;
      return leftRank - rightRank;
    })
    .slice(0, 5)
    .map(([rankKey, key], position) => ({
      rank: Number(String(rankKey).replace(/\D/g, '')) || position + 1,
      key: key.trim(),
    }));
}

/**
 * Lists the non-empty rarities of one set, lowest rarity first.
 *
 * @param {Record<string, number>|null|undefined} map - Counts per rarity.
 * @param {(key: string) => string} translate - Translation resolver.
 * @returns {Array<{rarity: number, label: string, value: number}>} The rarity bars.
 */
export function rarityBars(map, translate) {
  return Object.entries(map ?? {})
    .map(([rarity, value]) => ({
      rarity: Number(rarity),
      label: getRarityLabel(Number(rarity), translate),
      value: Math.max(0, Math.trunc(Number(value) || 0)),
    }))
    .filter((entry) => Number.isInteger(entry.rarity) && entry.value > 0)
    .sort((left, right) => left.rarity - right.rarity);
}

/**
 * Lists the non-empty layouts of one set.
 *
 * @param {{classic?: number, fullart?: number}|null|undefined} layouts - Counts per layout.
 * @param {(key: string) => string} translate - Translation resolver.
 * @returns {Array<{label: string, value: number}>} The layout bars.
 */
export function layoutBars(layouts, translate) {
  return [
    {
      label: translate('recap.minecards.layout.classic'),
      value: Math.max(0, Math.trunc(Number(layouts?.classic) || 0)),
    },
    {
      label: translate('recap.minecards.layout.fullart'),
      value: Math.max(0, Math.trunc(Number(layouts?.fullart) || 0)),
    },
  ].filter((entry) => entry.value > 0);
}

/**
 * Sums the cards of every set released in the year.
 *
 * @param {Array<{total?: number}>|null|undefined} sets - Set statistics.
 * @returns {number} The total number of cards.
 */
export function totalCardsOfSets(sets) {
  return (Array.isArray(sets) ? sets : []).reduce(
    (sum, set) => sum + Math.max(0, Math.trunc(Number(set?.total) || 0)),
    0
  );
}

/**
 * Builds the metadata line of one favourite card (rarity, number, layout).
 *
 * @param {{rarity?: number|null, index?: string, style?: string}} favorite - Favourite card.
 * @param {(key: string) => string} translate - Translation resolver.
 * @returns {string} The pieces joined by ` · `.
 */
export function favoriteMetaText(favorite, translate) {
  const pieces = [];
  if (Number.isInteger(favorite?.rarity)) {
    pieces.push(getRarityLabel(favorite.rarity, translate));
  }
  if (favorite?.index) pieces.push(favorite.index);
  if (favorite?.style) {
    pieces.push(
      translate(
        favorite.style === 'fullart'
          ? 'recap.minecards.layout.fullart'
          : 'recap.minecards.layout.classic'
      )
    );
  }
  return pieces.join(' · ');
}

/**
 * Builds the four cards of the developer corner, identical on the page and in the picture.
 *
 * @param {object|null|undefined} dev - Developer statistics.
 * @param {(key: string) => string} translate - Translation resolver.
 * @param {(value: unknown) => string} formatNumber - Number formatter.
 * @returns {Array<{label: string, value: string, hint: string}>} The cards, in display order.
 */
export function devCards(dev, translate, formatNumber) {
  return [
    {
      label: translate('recap.minecards.dev.majorVersions'),
      value: formatNumber(dev?.majorVersions),
      hint: '',
    },
    {
      label: translate('recap.minecards.dev.majorChanges'),
      value: `${formatNumber(dev?.majorImportant)} (${formatNumber(dev?.majorTotal)})`,
      hint: translate('recap.minecards.dev.majorHint'),
    },
    {
      label: translate('recap.minecards.dev.patchVersions'),
      value: formatNumber(dev?.patchVersions),
      hint: '',
    },
    {
      label: translate('recap.minecards.dev.patchImportant'),
      value: `${formatNumber(dev?.patchImportant)} (${formatNumber(dev?.patchTotal)})`,
      hint: translate('recap.minecards.dev.patchHint'),
    },
  ];
}

/**
 * Builds the developer statistics and the major-version timeline of one year from the changelog.
 *
 * @param {Array<object>} versions - Normalized changelog versions.
 * @param {number} year - Selected year.
 * @param {string} [lang='fr'] - Active language code.
 * @returns {{majorVersions: number, majorImportant: number, majorTotal: number,
 *   patchVersions: number, patchImportant: number, patchTotal: number,
 *   timeline: Array<{id: number, version: string, title: string, date: string,
 *   importantNotes: Array<{text: string}>}>}} The developer block.
 */
export function buildMinecardsDev(versions, year, lang = 'fr') {
  const inYear = (Array.isArray(versions) ? versions : [])
    .filter((version) => typeof version?.date === 'string' && version.date.startsWith(`${year}-`));
  const timeline = [];
  let majorImportant = 0;
  let majorTotal = 0;
  let patchVersions = 0;
  let patchImportant = 0;
  let patchTotal = 0;

  inYear.forEach((version) => {
    const notes = Array.isArray(version.notes) ? version.notes : [];
    const importantNotes = notes
      .filter((note) => note?.important === true)
      .map((note) => ({ text: localizedText(note.text, lang) }))
      .filter((note) => note.text !== '');
    majorTotal += notes.length;
    majorImportant += notes.filter((note) => note?.important === true).length;

    const patches = (Array.isArray(version.patches) ? version.patches : [])
      .filter((patch) => !patch?.date || patch.date.startsWith(`${year}-`));
    patchVersions += patches.length;
    patches.forEach((patch) => {
      const changes = Array.isArray(patch?.changes) ? patch.changes : [];
      patchTotal += changes.length;
      patchImportant += changes.filter((change) => change?.important === true).length;
    });

    timeline.push({
      id: Number.isInteger(version.id) ? version.id : timeline.length + 1,
      version: version.version,
      title: localizedText(version.title, lang, version.version),
      date: version.date,
      importantNotes,
    });
  });

  timeline.sort((left, right) => left.date.localeCompare(right.date) || left.id - right.id);

  return {
    majorVersions: inYear.length,
    majorImportant,
    majorTotal,
    patchVersions,
    patchImportant,
    patchTotal,
    timeline,
  };
}

/**
 * Lists the distinct gift codes of one page for one year, keeping their declaration order.
 *
 * Codes are compared case-insensitively, so a duplicated code is never printed or copied twice.
 *
 * @param {unknown} entries - Parsed content of `data/codes/yearly_recap.json`.
 * @param {number} year - Selected year.
 * @param {string} page - Page key (`perso`, `global` or `minecards`).
 * @returns {Array<string>} The gift codes, trimmed and deduplicated.
 */
export function giftCodesForPage(entries, year, page) {
  const pageKey = recapPageKey(page);
  if (pageKey === '') return [];
  const seen = new Set();
  const codes = [];
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    if (!entry || Number(entry.Year) !== year) return;
    if (recapPageKey(entry.Page) !== pageKey) return;
    if (typeof entry.Code !== 'string') return;
    const code = entry.Code.trim();
    if (code === '') return;
    const key = code.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    codes.push(code);
  });
  return codes;
}

/**
 * Builds the payload of the Minecards share picture from the loaded tab data.
 *
 * @param {object} data - Loaded Minecards data (`{year, sets, favorites, dev}`).
 * @param {number} year - Selected year.
 * @param {Array<string>} giftCodes - Gift codes displayed on the page.
 * @returns {object} The export data handed to `buildRecapShareImage()`.
 */
export function minecardsSharePayload(data, year, giftCodes) {
  return {
    tab: 'minecards',
    year,
    period: yearPeriod(year),
    sets: data.sets,
    favorites: data.favorites.map((favorite) => ({
      rank: favorite.rank,
      name: favorite.name,
      image: favorite.image,
      rarity: favorite.rarity,
      style: favorite.style,
      index: favorite.index,
    })),
    dev: {
      majorVersions: data.dev.majorVersions,
      majorImportant: data.dev.majorImportant,
      majorTotal: data.dev.majorTotal,
      patchVersions: data.dev.patchVersions,
      patchImportant: data.dev.patchImportant,
      patchTotal: data.dev.patchTotal,
      timeline: data.dev.timeline.map((entry) => ({
        version: entry.version,
        title: entry.title,
        date: entry.date,
      })),
    },
    giftCodes: Array.isArray(giftCodes) ? giftCodes : [],
  };
}
