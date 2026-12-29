/**
 * data.mjs - The rules of the game data: the card catalogues, every file that names a card, and the
 * settings that price them.
 *
 * A card is one `Index` printed in one `Layout` (`classic` or `fullart`). That pair is the identity
 * of an impression, because the collection key is built from it (`Card.uniqueKey`): the same index
 * may exist once per layout, never twice in the same one, in any catalogue. A duplicate silently
 * merges two cards into one entry no screen can show, which is why it is a rule and not a review.
 *
 * The rest follows the same line: a file naming a card, a trophy, an icon or a resource must name
 * one that exists, and the settings must agree with the data they describe. Directories are read
 * from `settings/config.json`, like the game reads them; the shape of each file is described in
 * `.docs/projet/04-donnees-et-configuration.md`.
 */

import { ILLAGER_QUEST_TYPES as QUEST_TYPE_BY_KEY } from '../../../js/business/IllagerQuestTypes.js';

/** Settings files read by more than one rule below. */
const CONFIG_FILE = 'settings/config.json';
const CARDSETS_FILE = 'settings/cardsets.json';
const CODES_FILE = 'settings/codes.json';
const YEARLY_RECAP_CODES_FILE = 'data/codes/yearly_recap.json';
const MINING_FILE = 'settings/mining.json';
const DAILY_REWARDS_FILE = 'settings/daily_connect_rewards.json';
const DAILY_QUESTS_FILE = 'settings/dailyquest.json';
const CHANGELOG_FILE = 'settings/changelog.json';
const RARITY_FILE = 'settings/defaultRarity.json';
const PINNED_OFFERS_FILE = 'data/shop/pinned_offers.json';
const ILLAGER_CURRENCIES_FILE = 'data/illager_shop/illager_currencies.json';
const ILLAGER_SHOP_FILE = 'data/illager_shop/illager_shop.json';

/** Print layouts a card may declare. */
const LAYOUTS = new Set(['classic', 'fullart']);

/** Requirement layouts of a trophy: `any` accepts either printing. */
const REQUIREMENT_LAYOUTS = new Set(['any', 'classic', 'fullart']);

const TROPHY_RARITIES = new Set(['bronze', 'silver', 'gold', 'diamond', 'emerald']);

/** A calendar day, as every date of the project is written. */
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Reward kinds a redeem code understands. */
const REWARD_TYPES = new Set([
  'Booster',
  'Bundle',
  'Card',
  'Sparks',
  'Currency',
  'CustomCurrency',
  // An item of the inventory (the Ender Pearl): the quantity is the number of items.
  'Pearl',
]);

/** Reward kinds a trade of the Illager Shop understands. */
const ILLAGER_REWARD_TYPES = new Set(['Sparks', 'Ultima', 'Card', 'Booster']);

/** Modes a daily connection chapter can run in (`DailyRewardManager.DAILY_REWARD_MODES`). */
const DAILY_REWARD_MODES = new Set(['progressive', 'defined']);

/**
 * Objectives an Illager quest can ask for.
 *
 * The list lives in `js/business/IllagerQuestTypes.js`, the single copy the game, this rule and the
 * admin data editor all read: adding a type there is enough.
 */
const ILLAGER_QUEST_TYPES = new Set(Object.values(QUEST_TYPE_BY_KEY));

/** Reward kinds that draw their card at claim time, with a list or a filter of printings. */
const RANDOM_CARD_TYPES = new Set(['randomcard-list', 'randomcard-filter']);

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** True for a string that still holds something once trimmed. */
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Reads the `Label` of a daily quest entry, like the game reads it: one non-empty name per
 * lower-case language code.
 *
 * @param {unknown} raw - `Label` of the entry.
 * @returns {Record<string, string>} The names, empty when the field is absent or malformed.
 */
function dailyQuestLabels(raw) {
  const labels = {};
  if (!isRecord(raw)) return labels;
  Object.entries(raw).forEach(([language, value]) => {
    const code = typeof language === 'string' ? language.trim().toLowerCase() : '';
    const text = typeof value === 'string' ? value.trim() : '';
    if (code !== '' && text !== '') labels[code] = text;
  });
  return labels;
}

/**
 * Identity of one daily quest entry.
 *
 * A type is unique in the pool, except `CustomWebsiteOpen`: the same objective may be listed
 * several times, each entry opening its own page with its own title. Those entries are told apart
 * by their `Label`, so two entries with the same title stay duplicates.
 *
 * @param {string} type - Quest type.
 * @param {Record<string, string>} labels - Normalized `Label` of the entry.
 * @returns {string} The entry key, empty when a `CustomWebsiteOpen` has no title.
 */
function dailyQuestKey(type, labels) {
  if (type !== QUEST_TYPE_BY_KEY.CUSTOM_WEBSITE_OPEN) return type;
  const entries = Object.keys(labels)
    .sort()
    .map((code) => `${code}=${labels[code].toLowerCase()}`);
  return entries.length === 0 ? '' : `${type}|${entries.join('&')}`;
}

const isIntegerBetween = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/**
 * The languages a record is translated in: `Name_FR` and `Desc_EN` give `['EN', 'FR']`.
 *
 * @param {object} record - Object to read.
 * @param {string} prefix - Field name without its language (`Name`, `Desc`).
 * @returns {string[]} The language codes, sorted.
 */
function localisedLanguages(record, prefix) {
  return Object.keys(record)
    .filter((key) => key.startsWith(`${prefix}_`) && /^[A-Z]{2,3}$/.test(key.slice(prefix.length + 1)))
    .map((key) => key.slice(prefix.length + 1))
    .sort();
}

/**
 * Line of a fragment in a text, or the line it was searched from when it is not found.
 *
 * A diagnostic has to point at the entry it talks about, and `JSON.parse` loses positions: each
 * caller therefore looks its fragment up from the block it already located (`from`), so a value
 * repeated in two entries still points at the right one.
 *
 * @param {string} text - Raw content of the file.
 * @param {string} needle - Fragment to look for, quotes included.
 * @param {number} [from=0] - Offset to start the search from.
 * @returns {number} The 1-based line number.
 */
function lineAt(text, needle, from = 0) {
  const index = isFilled(needle) ? text.indexOf(needle, from) : -1;
  const offset = index >= 0 ? index : Math.max(0, from);
  if (offset <= 0) return 1;
  return text.slice(0, offset).split('\n').length;
}

/** Reads a JSON file, or null: `data/json` already reports the ones that do not parse. */
function readOrNull(context, file) {
  try {
    return context.readJsonValue(file);
  } catch (error) {
    return null;
  }
}

/** Directories and paths the game reads from `settings/config.json`, with the code's fallbacks. */
function readPaths(context) {
  const config = readOrNull(context, CONFIG_FILE);
  const root = isRecord(config) ? config : {};
  const boosters = isRecord(root.boosters) ? root.boosters : {};
  const promos = isRecord(root.promos) ? root.promos : {};
  const trophies = isRecord(root.trophies) ? root.trophies : {};
  const profileIcons = isRecord(root.profileIcons) ? root.profileIcons : {};
  const titles = isRecord(root.titles) ? root.titles : {};
  const path = (value, fallback) => (isFilled(value) ? value : fallback);
  return {
    boosters: path(boosters.directory, 'data/boosters'),
    promos: path(promos.directory, 'data/promo_cards'),
    trophies: path(trophies.directory, 'data/trophies'),
    iconFile: path(profileIcons.unlockablePath, 'data/icon.json'),
    iconsDirectory: path(profileIcons.directory, 'data/profile_icons'),
    titlesDirectory: path(titles.directory, 'data/titles'),
    titlesFile: path(titles.defaultPath, 'settings/default_titles.json'),
  };
}

/** The `.json` files of a project directory, without their directory, in alphabetical order. */
function listJsonFiles(context, directory) {
  return context
    .listDirectory(directory)
    .filter((name) => name.endsWith('.json'))
    .sort();
}

/** Every card catalogue, with the set its file name stands for (`data/boosters/A1.json` is `A1`). */
function listCatalogues(context) {
  const { boosters, promos } = readPaths(context);
  const found = [];
  listJsonFiles(context, boosters).forEach((name) => {
    found.push({ file: `${boosters}/${name}`, setId: name.slice(0, -'.json'.length), kind: 'booster' });
  });
  listJsonFiles(context, promos).forEach((name) => {
    found.push({ file: `${promos}/${name}`, setId: name.slice(0, -'.json'.length), kind: 'promo' });
  });
  return found;
}

/** Cards of a catalogue: `Cards` for a booster, `Card` for a promo (`Card.fromAnySchema`). */
function readCards(context, catalogue) {
  const root = readOrNull(context, catalogue.file);
  if (!isRecord(root)) return null;
  if (Array.isArray(root.Cards)) return root.Cards;
  if (Array.isArray(root.Card)) return root.Card;
  return null;
}

/** Fragment that finds a card in its catalogue; `Path` is what tells two printings of an index apart. */
function cardNeedle(card) {
  if (isRecord(card) && isFilled(card.Path)) return `"Path": ${JSON.stringify(card.Path)}`;
  if (isRecord(card) && typeof card.Index === 'string') return `"Index": ${JSON.stringify(card.Index)}`;
  return '"Index"';
}

/** Every declared index, with the layouts it is printed in. */
function readCardIndex(context) {
  const index = new Map();
  listCatalogues(context).forEach((catalogue) => {
    const cards = readCards(context, catalogue);
    if (cards === null) return;
    cards.forEach((card) => {
      if (!isRecord(card) || typeof card.Index !== 'string') return;
      if (!index.has(card.Index)) index.set(card.Index, new Set());
      if (typeof card.Layout === 'string') index.get(card.Index).add(card.Layout);
    });
  });
  return index;
}

/**
 * Validates the `Data` of a random card reward (`RandomCard-List`, `RandomCard-Filter`).
 *
 * The two shapes are the ones `js/business/RandomCardReward.js` reads: a list of printings named by
 * their collection key (`<Index>_<layout>`), or the criteria of a filter. A malformed field is
 * reported instead of silently widening the reward, which is what the game does at runtime (a field
 * it cannot read is dropped).
 *
 * @param {unknown} data - `Data` of the reward.
 * @param {Set<string>} keys - Collection keys (`<id>_<layout>`) every catalogue prints.
 * @param {(message: string) => void} fail - Reporter of the entry.
 * @returns {void}
 */
function checkRandomCardData(data, keys, fail) {
  if (!isRecord(data)) {
    fail('a random card reward needs a Data object');
    return;
  }

  if (data.ListCard !== undefined) {
    if (!Array.isArray(data.ListCard)) {
      fail('Data.ListCard must be an array of card keys');
    } else {
      data.ListCard.forEach((entry) => {
        if (!isFilled(entry)) {
          fail(`Data.ListCard holds ${JSON.stringify(entry)}, expected a card key`);
          return;
        }
        const key = entry.trim();
        const separator = key.lastIndexOf('_');
        const cardIndex = separator > 0 ? key.slice(0, separator) : '';
        const layout = separator > 0 ? key.slice(separator + 1) : '';
        if (cardIndex === '' || layout === '') {
          fail(`Data.ListCard entry ${JSON.stringify(key)} is not \"<Index>_<layout>\"`);
          return;
        }
        if (!keys.has(`${cardIndex}_${layout}`)) {
          fail(`Data.ListCard entry ${JSON.stringify(key)} names no printing any catalogue declares`);
        }
      });
    }
  }

  if (data.Rarities !== undefined) {
    const rarities = Array.isArray(data.Rarities) ? data.Rarities : [data.Rarities];
    rarities.forEach((rarity) => {
      if (!isIntegerBetween(rarity, 1, 6)) {
        fail(`Data.Rarities holds ${JSON.stringify(rarity)}, expected an integer from 1 to 6`);
      }
    });
  }

  if (data.layouts !== undefined) {
    const layouts = Array.isArray(data.layouts) ? data.layouts : [data.layouts];
    layouts.forEach((layout) => {
      const normalized = isFilled(layout) ? layout.trim().toLowerCase() : '';
      if (normalized !== 'normal' && !LAYOUTS.has(normalized)) {
        fail(`Data.layouts holds ${JSON.stringify(layout)}, expected classic, fullart or normal`);
      }
    });
  }

  if (data.Sets !== undefined) {
    const sets = Array.isArray(data.Sets) ? data.Sets : [data.Sets];
    sets.forEach((set) => {
      if (!isFilled(set)) {
        fail(`Data.Sets holds ${JSON.stringify(set)}, expected an extension id`);
      }
    });
  }

  if (data.DefaultLayout !== undefined) {
    const normalized = isFilled(data.DefaultLayout) ? data.DefaultLayout.trim().toLowerCase() : '';
    if (normalized !== 'normal' && !LAYOUTS.has(normalized)) {
      fail(`Data.DefaultLayout is ${JSON.stringify(data.DefaultLayout)}, expected classic or fullart`);
    }
  }
}

/**
 * Collection keys of every printing the catalogues declare (`<id>_<layout>`).
 *
 * The `id` is the one the collection stores (`Card.normalizeIndexToId`): an `Index` written
 * `SERIE-A1 / W001` becomes `SERIE-A1 _ W001`, which is the key a random card list names.
 *
 * @param {object} context - Linter context.
 * @returns {Set<string>} The printable keys.
 */
function readCardKeySet(context) {
  const keys = new Set();
  listCatalogues(context).forEach((catalogue) => {
    const cards = readCards(context, catalogue);
    if (cards === null) return;
    cards.forEach((card) => {
      if (!isRecord(card) || !isFilled(card.Index) || !isFilled(card.Layout)) return;
      const id = card.Index
        .split('/')
        .map((part) => part.trim())
        .filter((part) => part !== '')
        .join(' _ ');
      keys.add(`${id}_${card.Layout}`);
    });
  });
  return keys;
}

/** The sets declared by `settings/cardsets.json`, or null when the file lists none. */
function readSets(context) {
  const root = readOrNull(context, CARDSETS_FILE);
  if (!isRecord(root) || !Array.isArray(root.sets)) return null;
  return root.sets.filter(isRecord);
}

/** Language codes of the dictionaries (`['fr', 'en']`). */
function readLanguages(context) {
  const config = readOrNull(context, CONFIG_FILE);
  const languages = isRecord(config) ? config.languages : null;
  if (!Array.isArray(languages)) return [];
  return languages.map((entry) => (isRecord(entry) ? entry.code : null)).filter(isFilled);
}

/**
 * Reads a day of the daily reward chapters in either order.
 *
 * `settings/daily_connect_rewards.json` writes `DD-MM-YYYY` (the shape it was authored in) while
 * every other setting writes `YYYY-MM-DD`; the game accepts both, so the linter must too.
 *
 * @param {unknown} value - Raw value.
 * @returns {string|null} The day in `YYYY-MM-DD`, or null when it is not a real day.
 */
function parseDailyDay(value) {
  if (!isFilled(value)) return null;
  const french = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value.trim());
  const day = french ? `${french[3]}-${french[2]}-${french[1]}` : value.trim();
  return isDay(day) ? day : null;
}

/**
 * Parses a changelog day, accepting the `DD-MM-YYYY` form of the file and `YYYY-MM-DD`.
 *
 * Mirrors `ConfigLoader.normalizeChangelogDay()` so a day the loader would drop is reported by the
 * linter instead of silently disappearing from the page.
 *
 * @param {unknown} value - Raw `Date` of a version or patch.
 * @returns {string|null} The day in `YYYY-MM-DD`, or null when it is missing or not a real day.
 */
function parseChangelogDay(value) {
  if (!isFilled(value)) return null;
  const text = value.trim();
  const yearFirst = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const dayFirst = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  let year;
  let month;
  let day;
  if (yearFirst) [, year, month, day] = yearFirst;
  else if (dayFirst) [, day, month, year] = dayFirst;
  else return null;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return isDay(iso) ? iso : null;
}

/** True for a day that exists, not just for one written `YYYY-MM-DD`. */
function isDay(value) {
  if (!isFilled(value) || !DAY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Validates the optional `Animate` field of a card entry.
 *
 * The field freezes one layer of the card the game builds, so a mistake in it is invisible: a
 * misspelt key or a quoted `"false"` leaves the layer moving, exactly as if the field were absent.
 * That silence is why the shape is a rule: the two documented layers, real booleans only, and a
 * `null` value accepted because `Card.normalizeAnimate` reads it as "keep the animation".
 *
 * @param {unknown} value - Raw `Animate` of the entry.
 * @param {string} label - Prefix of the messages ("card #3").
 * @param {(message: string, severity?: string) => void} fail - Reporter of the calling rule.
 * @returns {void}
 */
export function checkAnimateField(value, label, fail) {
  if (value === undefined || value === null) return;
  if (!isRecord(value)) {
    fail(`${label} Animate must be an object with only Background and Underlay`);
    return;
  }
  Object.keys(value).forEach((key) => {
    if (key !== 'Background' && key !== 'Underlay') {
      fail(`${label} Animate has an unknown key "${key}" (only Background and Underlay are read)`);
      return;
    }
    if (typeof value[key] !== 'boolean') {
      fail(`${label} Animate.${key} must be a boolean (received: ${JSON.stringify(value[key])})`);
    }
  });
}

/**
 * Validates `data/trophies/yearly.json`: the Blocky Recap trophies, one entry per year.
 *
 * A yearly trophy is unlocked by opening the recap of its year: a missing `Year` or a year that is
 * not four digits could never match, so the entry must be rejected at build time. `HideIfUnobtained`
 * accepts a boolean or null, like the collection trophies.
 *
 * @param {object} context - Linter context.
 * @param {string} file - Path of the yearly file.
 * @param {unknown[]} entries - Parsed array of trophy entries.
 * @returns {void}
 */
function checkYearlyTrophies(context, file, entries) {
  const text = context.readText(file);
  const names = new Set();

  entries.forEach((trophy, position) => {
    if (!isRecord(trophy)) {
      context.report({ file, line: 1, column: 1, message: `yearly trophy #${position + 1} is not an object` });
      return;
    }
    const name = isFilled(trophy.Name) ? trophy.Name.trim() : '';
    const line = name === '' ? 1 : lineAt(text, `"Name": ${JSON.stringify(trophy.Name)}`);
    const fail = (message, severity) => context.report({ file, line, column: 1, message, severity });

    if (name === '') fail(`yearly trophy #${position + 1} has no Name`);
    else if (names.has(name)) fail(`yearly trophy "${name}" is declared twice`);
    else names.add(name);

    if (!TROPHY_RARITIES.has(trophy.Rarity)) {
      fail(`yearly trophy "${name}" rarity ${JSON.stringify(trophy.Rarity)} is not bronze, silver, gold, diamond or emerald`);
    }
    if (!Number.isInteger(trophy.Year) || trophy.Year < 1000 || trophy.Year > 9999) {
      fail(`yearly trophy "${name}" Year ${JSON.stringify(trophy.Year)} is not a four-digit year`);
    }
    if (!isFilled(trophy.Icon)) fail(`yearly trophy "${name}" has no Icon`);
    if (trophy.Experience !== undefined && trophy.Experience !== null) {
      if (!Number.isFinite(trophy.Experience) || trophy.Experience < 0) {
        fail(`yearly trophy "${name}" Experience ${JSON.stringify(trophy.Experience)} is not a non-negative number`);
      }
    }
    if (
      trophy.HideIfUnobtained !== undefined &&
      trophy.HideIfUnobtained !== null &&
      typeof trophy.HideIfUnobtained !== 'boolean'
    ) {
      fail(
        `yearly trophy "${name}" HideIfUnobtained ${JSON.stringify(trophy.HideIfUnobtained)} is not true, false or null`
      );
    }
  });
}

export default [
  {
    id: 'data/card-catalogue',
    summary: 'A card is complete, and its index, layout and image path agree.',
    severity: 'error',
    /** Walks every catalogue, card by card. */
    run(context) {
      const config = readOrNull(context, CONFIG_FILE);
      const defaultLang =
        isRecord(config) && typeof config.defaultLang === 'string' ? config.defaultLang.toUpperCase() : '';

      listCatalogues(context).forEach((catalogue) => {
        const cards = readCards(context, catalogue);
        if (cards === null) {
          context.report({
            file: catalogue.file,
            line: 1,
            column: 1,
            message: 'no "Cards" (booster) or "Card" (promo) array: the catalogue declares no card',
          });
          return;
        }
        if (cards.length === 0) {
          // An EMPTY promo catalogue is deliberate: it is the placeholder written for a
          // declared series with no promo card yet. A booster catalogue is what the set
          // is made of, so only that one can never be empty.
          if (catalogue.kind !== 'promo') {
            context.report({ file: catalogue.file, line: 1, column: 1, message: 'the catalogue is empty' });
          }
          return;
        }

        const text = context.readText(catalogue.file);
        const prefix = `${catalogue.kind === 'promo' ? 'PROMO' : 'SERIE'}-${catalogue.setId} / `;

        cards.forEach((card, position) => {
          const label = `card #${position + 1}`;
          if (!isRecord(card)) {
            context.report({
              file: catalogue.file,
              line: lineAt(text, '"Index"'),
              column: 1,
              message: `${label} is not an object`,
            });
            return;
          }

          const line = lineAt(text, cardNeedle(card));
          const fail = (message, severity) =>
            context.report({ file: catalogue.file, line, column: 1, message, severity });

          const index = card.Index;
          const named = isFilled(index);
          if (!named) {
            fail(`${label} has no Index`);
          } else if (!index.startsWith(prefix) || index.slice(prefix.length).trim() === '') {
            fail(`${label} index "${index}" does not start with "${prefix}"`);
          }

          const layout = card.Layout;
          const knownLayout = typeof layout === 'string' && LAYOUTS.has(layout);
          if (!knownLayout) {
            fail(`${label} layout ${JSON.stringify(layout)} is not "classic" or "fullart"`);
          }

          if (!isIntegerBetween(card.Rarity, 1, 6)) {
            fail(`${label} rarity ${JSON.stringify(card.Rarity)} is not an integer from 1 to 6`);
          }
          if (!isFilled(card.Style)) fail(`${label} has no Style`);

          const path = card.Path;
          if (!isFilled(path)) {
            fail(`${label} has no Path`);
          } else {
            if (!path.includes('<lang>')) fail(`${label} path has no <lang> placeholder`);
            if (knownLayout && named) {
              const base = `${index.replace(/\s*\/\s*/, ' _ ')}_${layout}`;
              const actual = path.slice(path.lastIndexOf('/') + 1);
              // The illustrations were migrated to WebP; a catalogue that still names the PNG file
              // is accepted as well, so a catalogue can be converted card by card.
              if (actual !== `${base}.webp` && actual !== `${base}.png`) {
                fail(
                  `${label} path "${actual}" does not match its index and layout ("${base}.webp")`
                );
              }
            }
          }

          const nameLangs = localisedLanguages(card, 'Name');
          const descLangs = localisedLanguages(card, 'Desc');
          if (nameLangs.length === 0) fail(`${label} has no Name_XX`);
          if (defaultLang !== '' && !nameLangs.includes(defaultLang)) {
            fail(`${label} has no Name_${defaultLang} for the default language`);
          }
          if (nameLangs.join() !== descLangs.join()) {
            fail(
              `${label} declares names in [${nameLangs.join(', ')}] but descriptions in [${descLangs.join(', ')}]`
            );
          }
          nameLangs.forEach((code) => {
            if (!isFilled(card[`Name_${code}`])) fail(`${label} has an empty Name_${code}`);
          });
          descLangs.forEach((code) => {
            if (!isFilled(card[`Desc_${code}`])) fail(`${label} has an empty Desc_${code}`);
          });

          ['Background', 'Underlay'].forEach((field) => {
            const value = card[field];
            // An absent backdrop is a card the game draws without one; a relative one is a picture
            // that will not load from another page of the site, hence a warning rather than an error.
            if (value === undefined || value === null) return;
            if (typeof value !== 'string') {
              fail(`${label} ${field} must be a string`, 'warning');
              return;
            }
            if (value.trim() === '') return;
            if (!/^https?:\/\//.test(value)) {
              fail(`${label} ${field} is not an absolute http(s) URL`, 'warning');
            }
          });

          checkAnimateField(card.Animate, label, fail);
        });
      });
    },
  },
  {
    id: 'data/card-unique',
    summary: 'One index is printed at most once per layout, in every catalogue.',
    severity: 'error',
    /** Keeps the first declaration, so a later one is reported against it. */
    run(context) {
      /** First declaration of each printing, `${Index}|${Layout}`. */
      const declared = new Map();

      listCatalogues(context).forEach((catalogue) => {
        const cards = readCards(context, catalogue);
        if (cards === null) return;
        const text = context.readText(catalogue.file);

        cards.forEach((card) => {
          if (!isRecord(card) || typeof card.Index !== 'string' || typeof card.Layout !== 'string') return;
          const key = `${card.Index}|${card.Layout}`;
          const line = lineAt(text, cardNeedle(card));
          const first = declared.get(key);
          if (first) {
            context.report({
              file: catalogue.file,
              line,
              column: 1,
              message: `index "${card.Index}" is already printed in layout "${card.Layout}" (${first.file}:${first.line})`,
            });
            return;
          }
          declared.set(key, { file: catalogue.file, line });
        });
      });
    },
  },
  {
    id: 'data/card-references',
    summary: 'A code, a pinned offer or a trophy requirement points at a card that exists.',
    severity: 'error',
    /** Reads the card index once, then every file that names a card. */
    run(context) {
      const cards = readCardIndex(context);

      const codes = readOrNull(context, CODES_FILE);
      if (Array.isArray(codes)) {
        const text = context.readText(CODES_FILE);
        codes.forEach((entry) => {
          if (!isRecord(entry) || !Array.isArray(entry.Rewards)) return;
          const block = isFilled(entry.Code) ? text.indexOf(`"Code": ${JSON.stringify(entry.Code)}`) : 0;
          entry.Rewards.forEach((reward) => {
            if (!isRecord(reward) || reward.RewardType !== 'Card') return;
            const itemId = reward.ItemId;
            const line = lineAt(text, `"ItemId": ${JSON.stringify(itemId)}`, Math.max(0, block));
            if (typeof itemId !== 'string' || !cards.has(itemId)) {
              context.report({
                file: CODES_FILE,
                line,
                column: 1,
                message: `code "${entry.Code}" rewards card "${itemId}", which no catalogue declares`,
              });
              return;
            }
            const preferred = reward.PreferedLayout;
            if (preferred === undefined || preferred === null) return;
            const wanted = String(preferred).trim().toLowerCase();
            const layout = wanted === 'normal' ? 'classic' : wanted;
            const layoutLine = lineAt(text, `"PreferedLayout": ${JSON.stringify(preferred)}`, Math.max(0, block));
            if (!LAYOUTS.has(layout)) {
              context.report({
                file: CODES_FILE,
                line: layoutLine,
                column: 1,
                message: `code "${entry.Code}" prefers layout "${preferred}", expected "classic", "fullart" or null`,
              });
              return;
            }
            if (!cards.get(itemId).has(layout)) {
              context.report({
                file: CODES_FILE,
                line: layoutLine,
                column: 1,
                severity: 'warning',
                message: `code "${entry.Code}" prefers the "${layout}" printing of "${itemId}", which does not exist (the first printing is used instead)`,
              });
            }
          });
        });
      }

      const offers = readOrNull(context, PINNED_OFFERS_FILE);
      if (Array.isArray(offers)) {
        const text = context.readText(PINNED_OFFERS_FILE);
        offers.forEach((offer) => {
          if (!isRecord(offer) || !isRecord(offer.Card)) return;
          const index = offer.Card.Index;
          if (typeof index !== 'string' || !cards.has(index)) {
            context.report({
              file: PINNED_OFFERS_FILE,
              line: lineAt(text, `"Index": ${JSON.stringify(index)}`),
              column: 1,
              message: `pinned offer ${JSON.stringify(offer.OfferID)} points at "${index}", which no catalogue declares`,
            });
          }
        });
      }

      const { trophies } = readPaths(context);
      listJsonFiles(context, trophies).forEach((name) => {
        const file = `${trophies}/${name}`;
        const root = readOrNull(context, file);
        if (!isRecord(root) || !Array.isArray(root.TrophyList)) return;
        const text = context.readText(file);

        root.TrophyList.forEach((trophy) => {
          if (!isRecord(trophy) || !isRecord(trophy.Requirements)) return;
          const requirement = trophy.Requirements;
          const type = isFilled(requirement.Type) ? requirement.Type.trim().toLowerCase() : 'any';
          const items = Array.isArray(requirement.Items) ? requirement.Items : [];
          const block = isFilled(trophy.Name) ? text.indexOf(`"Name": ${JSON.stringify(trophy.Name)}`) : 0;

          items.forEach((item) => {
            if (typeof item !== 'string') return;
            const line = lineAt(text, `"${item}"`, Math.max(0, block));
            if (!cards.has(item)) {
              context.report({
                file,
                line,
                column: 1,
                message: `trophy "${trophy.Name}" requires "${item}", which no catalogue declares`,
              });
              return;
            }
            if (type !== 'classic' && type !== 'fullart') return;
            if (!cards.get(item).has(type)) {
              context.report({
                file,
                line,
                column: 1,
                message: `trophy "${trophy.Name}" requires the "${type}" printing of "${item}", which does not exist`,
              });
            }
          });
        });
      });
    },
  },
  {
    id: 'data/codes',
    summary: 'A redeem code is unique, its rewards are known, and its availability window is valid.',
    severity: 'error',
    files: (relativePath) => relativePath === CODES_FILE,
    /** The run is already restricted to one file, so it reads it directly. */
    run(context) {
      const codes = readOrNull(context, CODES_FILE);
      if (!Array.isArray(codes)) return;

      const sets = readSets(context);
      const setIds = new Set((sets ?? []).map((set) => set.id));
      const text = context.readText(CODES_FILE);
      // The printings of every catalogue, for the card keys a random card list may name.
      const cardKeys = readCardKeySet(context);
      /** Normalized code, to the spelling that declared it first. */
      const seen = new Map();

      codes.forEach((entry, position) => {
        if (!isRecord(entry)) {
          context.report({
            file: CODES_FILE,
            line: 1,
            column: 1,
            message: `code entry #${position + 1} is not an object`,
          });
          return;
        }

        const code = entry.Code;
        const line = lineAt(text, `"Code": ${JSON.stringify(code)}`);
        const fail = (message) => context.report({ file: CODES_FILE, line, column: 1, message });

        if (!isFilled(code)) {
          fail(`code entry #${position + 1} has no Code`);
        } else {
          // The RedeemManager compares case-insensitively: two spellings of one code would grant
          // two different rewards for the same word typed by the player.
          const first = seen.get(code.trim().toUpperCase());
          if (first) {
            context.report({
              file: CODES_FILE,
              line,
              column: 1,
              message: `code "${code}" is declared twice (same code as "${first}", case notwithstanding)`,
            });
          } else {
            seen.set(code.trim().toUpperCase(), code);
          }
        }

        if (entry.Repeatable !== undefined && typeof entry.Repeatable !== 'boolean') {
          fail(`code "${code}" Repeatable must be a boolean`);
        }

        const rewards = entry.Rewards;
        if (!Array.isArray(rewards) || rewards.length === 0) {
          fail(`code "${code}" declares no Rewards`);
        } else {
          rewards.forEach((reward) => {
            if (!isRecord(reward)) {
              fail(`code "${code}" holds a reward that is not an object`);
              return;
            }
            // A reward is spelled either with the fields of a code (`RewardType`, `Quantity`) or
            // with the ones of a daily chapter (`Type`, `Qte`, `Data`), which is how a random card
            // is written. Both are accepted, exactly like `RedeemManager.resolveRewards()` does.
            const type = reward.RewardType ?? reward.Type;
            const quantity = reward.Quantity ?? reward.Qte;
            if (typeof type === 'string' && RANDOM_CARD_TYPES.has(type.trim().toLowerCase())) {
              checkRandomCardData(reward.Data, cardKeys, fail);
            } else if (!REWARD_TYPES.has(type)) {
              fail(`code "${code}" has reward type ${JSON.stringify(type)}, expected Booster, Bundle, Card, Sparks, Pearl or a random card`);
            } else if (type === 'Booster' && !setIds.has(reward.ItemId)) {
              fail(`code "${code}" rewards booster "${reward.ItemId}", which is not a set of ${CARDSETS_FILE}`);
            }
            if (!Number.isInteger(quantity) || quantity <= 0) {
              fail(`code "${code}" rewards ${JSON.stringify(quantity)} ${type}(s), expected a positive integer`);
            }
          });
        }

        const availability = entry.Availabilities;
        if (availability === undefined || availability === null) return;
        if (!isRecord(availability)) {
          fail(`code "${code}" Availabilities must be null or an object`);
          return;
        }
        const start = availability.StartDate;
        const end = availability.EndDate;
        if (start !== undefined && start !== null && !isDay(start)) {
          fail(`code "${code}" StartDate ${JSON.stringify(start)} is not a YYYY-MM-DD day`);
        }
        if (end !== undefined && end !== null && !isDay(end)) {
          fail(`code "${code}" EndDate ${JSON.stringify(end)} is not a YYYY-MM-DD day`);
        }
        if (isDay(start) && isDay(end) && start > end) {
          fail(`code "${code}" is available from ${start} to ${end}: the window is empty`);
        }
      });
    },
  },
  {
    id: 'data/yearly-recap-codes',
    summary: 'A yearly recap gift code exists and is valid for the whole December of its year.',
    severity: 'error',
    files: (relativePath) => relativePath === YEARLY_RECAP_CODES_FILE,
    /** The run is already restricted to one file, so it reads it and `settings/codes.json` directly. */
    run(context) {
      const entries = readOrNull(context, YEARLY_RECAP_CODES_FILE);
      if (!Array.isArray(entries)) return;
      const codes = readOrNull(context, CODES_FILE);
      if (!Array.isArray(codes)) return;

      const byCode = new Map();
      codes.forEach((entry) => {
        if (!isRecord(entry) || !isFilled(entry.Code)) return;
        byCode.set(entry.Code.trim().toUpperCase(), entry);
      });

      const pages = new Set(['perso', 'global', 'minecards']);
      const text = context.readText(YEARLY_RECAP_CODES_FILE);
      entries.forEach((entry, position) => {
        if (!isRecord(entry)) {
          context.report({
            file: YEARLY_RECAP_CODES_FILE,
            line: 1,
            column: 1,
            message: `yearly recap code entry #${position + 1} is not an object`,
          });
          return;
        }
        const code = entry.Code;
        const line = lineAt(text, `"Code": ${JSON.stringify(code)}`);
        const fail = (message) =>
          context.report({ file: YEARLY_RECAP_CODES_FILE, line, column: 1, message });

        const year = entry.Year;
        if (!Number.isInteger(year) || year < 1000 || year > 9999) {
          fail(`code entry #${position + 1} has Year ${JSON.stringify(year)}, expected a four-digit year`);
          return;
        }
        if (!isFilled(entry.Page)) {
          fail(`code "${code}" has no Page`);
        } else if (!pages.has(entry.Page.trim().toLowerCase())) {
          fail(
            `code "${code}" targets page ${JSON.stringify(entry.Page)}, expected Perso, Global or Minecards`
          );
        }
        if (!isFilled(code)) {
          fail(`code entry #${position + 1} has no Code`);
          return;
        }

        const descriptor = byCode.get(code.trim().toUpperCase());
        if (!descriptor) {
          fail(`code "${code}" is not declared in ${CODES_FILE}`);
          return;
        }
        const availability = isRecord(descriptor.Availabilities) ? descriptor.Availabilities : null;
        const first = `${year}-12-01`;
        const last = `${year}-12-31`;
        if (!availability) {
          fail(`code "${code}" has no availability window in ${CODES_FILE}; it must cover ${first} to ${last}`);
          return;
        }
        const start = availability.StartDate;
        const end = availability.EndDate;
        if (!isDay(start)) {
          fail(`code "${code}" needs a real StartDate on or before ${first}`);
        } else if (start > first) {
          fail(`code "${code}" starts on ${start}, after ${first}`);
        }
        if (!isDay(end)) {
          fail(`code "${code}" needs a real EndDate after ${last} (the end day is exclusive)`);
        } else if (end <= last) {
          fail(`code "${code}" ends on ${end}, before or on ${last} (the end day is exclusive)`);
        }
      });
    },
  },
  {
    id: 'data/sets',
    summary: 'A set is declared once, its catalogue exists, and its release date is a real day.',
    severity: 'error',
    /** The declared sets first (the only thing that may name a missing catalogue), then the catalogues. */
    run(context) {
      const sets = readSets(context);
      const { boosters, promos } = readPaths(context);
      if (sets === null) {
        context.report({
          file: CARDSETS_FILE,
          line: 1,
          column: 1,
          message: 'no "sets" array: the game would load no extension at all',
        });
        return;
      }

      const text = context.readText(CARDSETS_FILE);
      /** Declared set, by id. */
      const declared = new Map();

      sets.forEach((set) => {
        const id = set.id;
        const line = isFilled(id) ? lineAt(text, `"id": ${JSON.stringify(id)}`) : 1;
        const fail = (message) => context.report({ file: CARDSETS_FILE, line, column: 1, message });

        if (!isFilled(id) || !/^[A-Za-z0-9_-]+$/.test(id)) {
          fail(`set id ${JSON.stringify(id)} must be a non-empty name (letters, digits, "_" or "-")`);
          return;
        }
        if (declared.has(id)) {
          fail(`set "${id}" is declared twice`);
          return;
        }
        declared.set(id, set);

        if (!context.exists(`${boosters}/${id}.json`)) {
          fail(`set "${id}" has no catalogue (${boosters}/${id}.json)`);
        }

        const releaseDate = set.releaseDate;
        if (releaseDate !== undefined && releaseDate !== null && !isDay(releaseDate)) {
          fail(`set "${id}" releaseDate ${JSON.stringify(releaseDate)} is not a YYYY-MM-DD day`);
        }

        if (set.promo !== undefined && typeof set.promo !== 'boolean') {
          fail(`set "${id}" promo must be a boolean`);
        }
        // A set declaring promos before their file exists is normal: those cards arrive with the
        // release. The reverse is not - the game only loads a promo file its set points at.
        if (set.promo !== true && context.exists(`${promos}/${id}.json`)) {
          fail(`set "${id}" has promo cards (${promos}/${id}.json) but is not declared with "promo": true`);
        }
      });

      listCatalogues(context)
        .filter((catalogue) => catalogue.kind === 'booster')
        .forEach((catalogue) => {
          const file = catalogue.file;
          if (!declared.has(catalogue.setId)) {
            context.report({
              file: CARDSETS_FILE,
              line: 1,
              column: 1,
              message: `${file} declares the cards of "${catalogue.setId}", which this file does not list`,
            });
          }

          const root = readOrNull(context, file);
          if (!isRecord(root)) return;
          if (!isFilled(root.Name)) {
            context.report({ file, line: 1, column: 1, message: 'the set has no display Name' });
          }
          if (root.ID !== undefined && !Number.isInteger(root.ID)) {
            context.report({ file, line: 1, column: 1, message: 'the set ID must be an integer' });
          }
          if (root.Serie !== undefined && root.Serie !== catalogue.setId) {
            context.report({
              file,
              line: lineAt(context.readText(file), `"Serie": ${JSON.stringify(root.Serie)}`),
              column: 1,
              message: `"Serie" is "${root.Serie}", expected "${catalogue.setId}"`,
            });
          }
        });
    },
  },
  {
    id: 'data/trophies',
    summary: 'The trophy catalogue, the icons and the titles it unlocks agree with each other.',
    severity: 'error',
    /** Trophies, then the icons and the titles: the later two must name trophies the first declared. */
    run(context) {
      const paths = readPaths(context);
      const languages = readLanguages(context);
      /** Trophy names of each extension, by set id. */
      const trophyNames = new Map();

      listJsonFiles(context, paths.trophies).forEach((name) => {
        const setId = name.slice(0, -'.json'.length);
        const file = `${paths.trophies}/${name}`;
        const root = readOrNull(context, file);
        // The Blocky Recap trophies are a plain array (`yearly.json`); every other trophy file is a
        // per-extension object carrying a `TrophyList`.
        if (Array.isArray(root)) {
          if (setId === 'yearly') checkYearlyTrophies(context, file, root);
          else {
            context.report({
              file,
              line: 1,
              column: 1,
              message: 'a trophy file is an object with a TrophyList (only yearly.json is an array)',
            });
          }
          return;
        }
        if (!isRecord(root)) return;
        const text = context.readText(file);

        if (root.Booster !== undefined && root.Booster !== setId) {
          context.report({
            file,
            line: lineAt(text, `"Booster": ${JSON.stringify(root.Booster)}`),
            column: 1,
            message: `"Booster" is "${root.Booster}", expected "${setId}"`,
          });
        }

        const list = Array.isArray(root.TrophyList) ? root.TrophyList : null;
        if (list !== null && list.length === 0) {
          // An EMPTY list is deliberate: it is the placeholder `tools/sync_catalogs.py`
          // writes for a set whose collection trophies are not written yet.
          return;
        }
        if (list === null) {
          context.report({ file, line: 1, column: 1, message: 'the set declares no TrophyList' });
          return;
        }

        const names = new Set();
        list.forEach((trophy, position) => {
          if (!isRecord(trophy)) {
            context.report({ file, line: 1, column: 1, message: `trophy #${position + 1} is not an object` });
            return;
          }
          const trophyName = isFilled(trophy.Name) ? trophy.Name.trim() : '';
          const line = trophyName === '' ? 1 : lineAt(text, `"Name": ${JSON.stringify(trophy.Name)}`);
          const fail = (message, severity) => context.report({ file, line, column: 1, message, severity });

          if (trophyName === '') fail(`trophy #${position + 1} has no Name`);
          else if (names.has(trophyName)) fail(`trophy "${trophyName}" is declared twice`);
          else names.add(trophyName);

          if (!TROPHY_RARITIES.has(trophy.Rarity)) {
            fail(`trophy "${trophyName}" rarity ${JSON.stringify(trophy.Rarity)} is not bronze, silver, gold, diamond or emerald`);
          }

          const requirement = trophy.Requirements;
          if (!isRecord(requirement)) {
            fail(`trophy "${trophyName}" has no Requirements`);
          } else {
            const requirementType = isFilled(requirement.RequirementType)
              ? requirement.RequirementType.trim().toLowerCase()
              : '';
            if (requirementType !== 'cardlist') {
              fail(
                `trophy "${trophyName}" requirement type ${JSON.stringify(requirement.RequirementType)} is ignored by the game (only "CardList" is read)`,
                'warning'
              );
            }
            const type = isFilled(requirement.Type) ? requirement.Type.trim().toLowerCase() : 'any';
            if (!REQUIREMENT_LAYOUTS.has(type)) {
              fail(`trophy "${trophyName}" requirement Type ${JSON.stringify(requirement.Type)} is not any, classic or fullart`);
            }
            if (!Array.isArray(requirement.Items) || requirement.Items.length === 0) {
              fail(`trophy "${trophyName}" requires no card`);
            }
          }

          if (!isFilled(trophy.Icon)) fail(`trophy "${trophyName}" has no Icon`);
          if (trophy.Experience !== undefined && trophy.Experience !== null) {
            if (!Number.isFinite(trophy.Experience) || trophy.Experience < 0) {
              fail(`trophy "${trophyName}" Experience ${JSON.stringify(trophy.Experience)} is not a non-negative number`);
            }
          }
          // `HideIfUnobtained` hides the trophy until it is earned: only a boolean or null is read,
          // a quoted `"false"` would silently keep the medal visible.
          if (
            trophy.HideIfUnobtained !== undefined &&
            trophy.HideIfUnobtained !== null &&
            typeof trophy.HideIfUnobtained !== 'boolean'
          ) {
            fail(
              `trophy "${trophyName}" HideIfUnobtained ${JSON.stringify(trophy.HideIfUnobtained)} is not true, false or null`
            );
          }
        });

        trophyNames.set(setId, names);
      });

      const icons = readOrNull(context, paths.iconFile);
      const iconNames = new Set();
      if (icons !== null && !Array.isArray(icons)) {
        context.report({ file: paths.iconFile, line: 1, column: 1, message: 'the icon catalogue must be an array' });
      } else if (Array.isArray(icons)) {
        const text = context.readText(paths.iconFile);
        icons.forEach((icon, position) => {
          if (!isRecord(icon)) {
            context.report({ file: paths.iconFile, line: 1, column: 1, message: `icon #${position + 1} is not an object` });
            return;
          }
          const name = isFilled(icon.name) ? icon.name.trim() : '';
          const line = name === '' ? 1 : lineAt(text, `"name": ${JSON.stringify(icon.name)}`);
          if (name === '') {
            context.report({ file: paths.iconFile, line, column: 1, message: `icon #${position + 1} has no name` });
          } else if (iconNames.has(name)) {
            context.report({ file: paths.iconFile, line, column: 1, message: `icon "${name}" is declared twice` });
          } else {
            iconNames.add(name);
          }
          if (!isFilled(icon.file)) {
            context.report({ file: paths.iconFile, line, column: 1, message: `icon "${name}" has no file` });
          }
        });
      }

      listJsonFiles(context, paths.iconsDirectory).forEach((name) => {
        const setId = name.slice(0, -'.json'.length);
        const file = `${paths.iconsDirectory}/${name}`;
        const root = readOrNull(context, file);
        if (!isRecord(root)) return;
        const text = context.readText(file);
        const known = trophyNames.get(setId);

        if (root.Booster !== undefined && root.Booster !== setId) {
          context.report({
            file,
            line: lineAt(text, `"Booster": ${JSON.stringify(root.Booster)}`),
            column: 1,
            message: `"Booster" is "${root.Booster}", expected "${setId}"`,
          });
        }

        const list = Array.isArray(root.CollectionTrophy) ? root.CollectionTrophy : [];
        list.forEach((entry) => {
          if (!isRecord(entry)) return;
          const trophyName = entry.CollectionTrophy;
          const line = lineAt(text, `"CollectionTrophy": ${JSON.stringify(trophyName)}`);
          if (!isFilled(trophyName)) {
            context.report({ file, line, column: 1, message: 'an entry names no CollectionTrophy' });
            return;
          }
          if (!known) {
            context.report({
              file,
              line,
              column: 1,
              severity: 'warning',
              message: `${paths.trophies}/${setId}.json does not exist yet: the icons of "${trophyName}" cannot be unlocked`,
            });
          } else if (!known.has(trophyName)) {
            context.report({
              file,
              line,
              column: 1,
              message: `collection trophy "${trophyName}" is not declared in ${paths.trophies}/${setId}.json`,
            });
          }

          const unlocked = Array.isArray(entry.UnlockedIcon) ? entry.UnlockedIcon : [];
          if (unlocked.length === 0) {
            context.report({ file, line, column: 1, message: `trophy "${trophyName}" unlocks no icon` });
          }
          unlocked.forEach((iconName) => {
            if (typeof iconName === 'string' && !iconNames.has(iconName)) {
              context.report({
                file,
                line,
                column: 1,
                message: `icon "${iconName}" is not declared in ${paths.iconFile}`,
              });
            }
          });
        });
      });

      /** Title id, to the file that declares it (level titles and trophy titles share the namespace). */
      const titleIds = new Map();

      /** Builds the checker of one file: its titles exist once and are translated everywhere. */
      const titleChecker = (file) => (id, titleText, label, line) => {
        if (!isFilled(id)) {
          context.report({ file, line, column: 1, message: `${label} has no id` });
        } else if (titleIds.has(id)) {
          context.report({ file, line, column: 1, message: `title "${id}" is already declared in ${titleIds.get(id)}` });
        } else {
          titleIds.set(id, file);
        }
        if (!isRecord(titleText)) {
          context.report({ file, line, column: 1, message: `${label} has no text` });
          return;
        }
        languages.forEach((code) => {
          if (!isFilled(titleText[code])) {
            context.report({ file, line, column: 1, message: `${label} has no "${code}" text` });
          }
        });
      };

      const defaultTitles = readOrNull(context, paths.titlesFile);
      if (Array.isArray(defaultTitles)) {
        const text = context.readText(paths.titlesFile);
        const check = titleChecker(paths.titlesFile);
        defaultTitles.forEach((title, position) => {
          if (!isRecord(title)) {
            context.report({
              file: paths.titlesFile,
              line: 1,
              column: 1,
              message: `title #${position + 1} is not an object`,
            });
            return;
          }
          const label = `level title ${JSON.stringify(title.id)}`;
          const line = lineAt(text, `"id": ${JSON.stringify(title.id)}`);
          check(title.id, title.text, label, line);
          if (!Number.isInteger(title.requiredLevel) || title.requiredLevel < 1) {
            context.report({
              file: paths.titlesFile,
              line,
              column: 1,
              message: `${label} requiredLevel ${JSON.stringify(title.requiredLevel)} is not a positive integer`,
            });
          }
        });
      }

      listJsonFiles(context, paths.titlesDirectory).forEach((name) => {
        const setId = name.slice(0, -'.json'.length);
        const file = `${paths.titlesDirectory}/${name}`;
        const root = readOrNull(context, file);
        if (!isRecord(root)) return;
        const text = context.readText(file);
        const known = trophyNames.get(setId);
        const check = titleChecker(file);

        if (root.Booster !== undefined && root.Booster !== setId) {
          context.report({
            file,
            line: lineAt(text, `"Booster": ${JSON.stringify(root.Booster)}`),
            column: 1,
            message: `"Booster" is "${root.Booster}", expected "${setId}"`,
          });
        }

        const list = Array.isArray(root.CollectionTitle) ? root.CollectionTitle : [];
        list.forEach((entry) => {
          if (!isRecord(entry)) return;
          const trophyName = entry.CollectionTrophy;
          const line = lineAt(text, `"CollectionTrophy": ${JSON.stringify(trophyName)}`);
          if (!isFilled(trophyName)) {
            context.report({ file, line, column: 1, message: 'an entry names no CollectionTrophy' });
            return;
          }
          if (!known) {
            context.report({
              file,
              line,
              column: 1,
              severity: 'warning',
              message: `${paths.trophies}/${setId}.json does not exist yet: the titles of "${trophyName}" cannot be unlocked`,
            });
          } else if (!known.has(trophyName)) {
            context.report({
              file,
              line,
              column: 1,
              message: `collection trophy "${trophyName}" is not declared in ${paths.trophies}/${setId}.json`,
            });
          }

          const unlocked = Array.isArray(entry.UnlockedTitle) ? entry.UnlockedTitle : [];
          if (unlocked.length === 0) {
            context.report({ file, line, column: 1, message: `trophy "${trophyName}" unlocks no title` });
          }
          unlocked.forEach((title) => {
            if (!isRecord(title)) {
              context.report({ file, line, column: 1, message: `a title of "${trophyName}" is not an object` });
              return;
            }
            check(title.id, title.text, `title ${JSON.stringify(title.id)}`, line);
          });
        });
      });
    },
  },
  {
    id: 'data/economy',
    summary: 'The Sparks, the shop and the mine price the same resources.',
    severity: 'error',
    /** The configuration first, then the files that pay with what it prices. */
    run(context) {
      const config = readOrNull(context, CONFIG_FILE);
      if (!isRecord(config)) return;
      const configText = context.readText(CONFIG_FILE);

      const sparks = isRecord(config.sparks) ? config.sparks : {};
      ['sellPrice', 'buyPrice'].forEach((field) => {
        const prices = sparks[field];
        const line = lineAt(configText, `"${field}"`);
        if (!isRecord(prices)) {
          context.report({
            file: CONFIG_FILE,
            line,
            column: 1,
            message: `sparks.${field} must map a rarity (1-6) to a price`,
          });
          return;
        }
        for (let rarity = 1; rarity <= 6; rarity += 1) {
          if (!Number.isInteger(prices[rarity]) || prices[rarity] < 0) {
            context.report({
              file: CONFIG_FILE,
              line,
              column: 1,
              message: `sparks.${field}["${rarity}"] must be a non-negative integer`,
            });
          }
        }
      });
      if (!Number.isInteger(sparks.boosterReward) || sparks.boosterReward < 0) {
        context.report({
          file: CONFIG_FILE,
          line: lineAt(configText, '"boosterReward"'),
          column: 1,
          message: 'sparks.boosterReward must be a non-negative integer',
        });
      }

      const mining = readOrNull(context, MINING_FILE);
      const miningText = mining === null ? '' : context.readText(MINING_FILE);
      /** Resources the mine actually gives, so a price can be compared to something. */
      const resources = new Set();
      if (isRecord(mining) && Array.isArray(mining.Blocks)) {
        mining.Blocks.forEach((block) => {
          if (!isRecord(block) || !Array.isArray(block.Rewards)) return;
          block.Rewards.forEach((reward) => {
            if (isRecord(reward) && isFilled(reward.Type)) resources.add(reward.Type);
          });
        });
      }

      const shop = isRecord(config.shop) ? config.shop : {};
      const itemsValues = isRecord(shop.itemsValues) ? shop.itemsValues : null;
      const itemsLine = lineAt(configText, '"itemsValues"');
      if (itemsValues === null) {
        context.report({
          file: CONFIG_FILE,
          line: itemsLine,
          column: 1,
          message: 'shop.itemsValues must map a mined resource to its value',
        });
      } else {
        Object.keys(itemsValues).forEach((item) => {
          if (!Number.isInteger(itemsValues[item]) || itemsValues[item] <= 0) {
            context.report({
              file: CONFIG_FILE,
              line: itemsLine,
              column: 1,
              message: `shop.itemsValues["${item}"] must be a positive integer`,
            });
          }
          // Nothing to compare against when the mine could not be read at all: `data/json` reports
          // that once instead of one failure per priced resource.
          if (resources.size > 0 && !resources.has(item)) {
            context.report({
              file: CONFIG_FILE,
              line: itemsLine,
              column: 1,
              message: `shop.itemsValues prices "${item}", which no block of ${MINING_FILE} rewards: no offer could ever be paid with it`,
            });
          }
        });
      }

      const rarityValues = isRecord(shop.rarityValues) ? shop.rarityValues : {};
      const shopOffers = isRecord(shop.offers) ? shop.offers : {};
      const offersLine = lineAt(configText, '"offers"');
      const rarityLine = lineAt(configText, '"rarityValues"');

      Object.keys(shopOffers).forEach((rarity) => {
        if (!isIntegerBetween(Number(rarity), 1, 6)) {
          context.report({
            file: CONFIG_FILE,
            line: offersLine,
            column: 1,
            message: `shop.offers["${rarity}"] must be a card rarity (1-6)`,
          });
        }
        if (!Number.isInteger(shopOffers[rarity]) || shopOffers[rarity] <= 0) {
          context.report({
            file: CONFIG_FILE,
            line: offersLine,
            column: 1,
            message: `shop.offers["${rarity}"] must be a positive integer`,
          });
        }
        if (!Object.prototype.hasOwnProperty.call(rarityValues, rarity)) {
          context.report({
            file: CONFIG_FILE,
            line: offersLine,
            column: 1,
            message: `shop.offers sells rarity ${rarity} but shop.rarityValues prices no such rarity`,
          });
        }
      });

      Object.keys(rarityValues).forEach((rarity) => {
        if (!isIntegerBetween(Number(rarity), 1, 6)) {
          context.report({
            file: CONFIG_FILE,
            line: rarityLine,
            column: 1,
            message: `shop.rarityValues["${rarity}"] must be a card rarity (1-6)`,
          });
        }
        if (!Number.isInteger(rarityValues[rarity]) || rarityValues[rarity] <= 0) {
          context.report({
            file: CONFIG_FILE,
            line: rarityLine,
            column: 1,
            message: `shop.rarityValues["${rarity}"] must be a positive integer`,
          });
        }
      });

      const pinnedOffers = readOrNull(context, PINNED_OFFERS_FILE);
      if (pinnedOffers !== null && !Array.isArray(pinnedOffers)) {
        context.report({
          file: PINNED_OFFERS_FILE,
          line: 1,
          column: 1,
          message: 'the pinned offers must be an array',
        });
      } else if (Array.isArray(pinnedOffers)) {
        const text = context.readText(PINNED_OFFERS_FILE);
        const seenIds = new Set();
        pinnedOffers.forEach((offer, position) => {
          if (!isRecord(offer)) {
            context.report({
              file: PINNED_OFFERS_FILE,
              line: 1,
              column: 1,
              message: `pinned offer #${position + 1} is not an object`,
            });
            return;
          }

          const label = `pinned offer ${JSON.stringify(offer.OfferID)}`;
          const line = lineAt(text, `"OfferID": ${JSON.stringify(offer.OfferID)}`);
          const fail = (message) => context.report({ file: PINNED_OFFERS_FILE, line, column: 1, message });

          if (!Number.isInteger(offer.OfferID) || offer.OfferID <= 0) {
            fail(`pinned offer #${position + 1} has no positive integer OfferID`);
          } else if (seenIds.has(offer.OfferID)) {
            fail(`${label} is declared twice`);
          } else {
            seenIds.add(offer.OfferID);
          }

          if (!Number.isInteger(offer.MaxUse) || offer.MaxUse <= 0) {
            fail(`${label} MaxUse must be a positive integer`);
          }

          const price = offer.Price;
          if (!isRecord(price) || Object.keys(price).length === 0) {
            fail(`${label} has no Price`);
          } else {
            Object.keys(price).forEach((item) => {
              if (!Number.isInteger(price[item]) || price[item] <= 0) {
                fail(`${label} prices "${item}" at ${JSON.stringify(price[item])}, expected a positive integer`);
              }
              if (itemsValues && !Object.prototype.hasOwnProperty.call(itemsValues, item)) {
                fail(`${label} asks for "${item}", which shop.itemsValues does not price`);
              }
            });
          }

          const period = offer.Period;
          if (period === undefined || period === null) return;
          if (!isRecord(period)) {
            fail(`${label} Period must be an object`);
            return;
          }
          const start = period.Min;
          const end = period.Max;
          if (start !== undefined && start !== null && !isDay(start)) {
            fail(`${label} starts on ${JSON.stringify(start)}, which is not a YYYY-MM-DD day`);
          }
          if (end !== undefined && end !== null && !isDay(end)) {
            fail(`${label} ends on ${JSON.stringify(end)}, which is not a YYYY-MM-DD day`);
          }
          if (isDay(start) && isDay(end) && start > end) {
            fail(`${label} is sold from ${start} to ${end}: the window is empty`);
          }
        });
      }

      if (!isRecord(mining)) return;

      const blocks = Array.isArray(mining.Blocks) ? mining.Blocks : null;
      if (blocks === null || blocks.length === 0) {
        context.report({ file: MINING_FILE, line: 1, column: 1, message: 'the mine declares no Blocks' });
      } else {
        const seenIds = new Set();
        blocks.forEach((block, position) => {
          if (!isRecord(block)) {
            context.report({ file: MINING_FILE, line: 1, column: 1, message: `block #${position + 1} is not an object` });
            return;
          }

          const id = block.ID;
          const line = isFilled(id) ? lineAt(miningText, `"ID": ${JSON.stringify(id)}`) : 1;
          const label = `block ${JSON.stringify(id)}`;
          const fail = (message) => context.report({ file: MINING_FILE, line, column: 1, message });

          if (!isFilled(id)) {
            fail(`block #${position + 1} has no ID`);
          } else if (seenIds.has(id)) {
            fail(`${label} is declared twice`);
          } else {
            seenIds.add(id);
          }
          if (!Number.isFinite(block.Weight) || block.Weight <= 0) fail(`${label} Weight must be a positive number`);
          if (!Number.isInteger(block.Hardness) || block.Hardness <= 0) {
            fail(`${label} Hardness must be a positive integer`);
          }
          // Only the languages the block already declares: a missing one falls back to the default
          // language at runtime, and this rule is not a translation checklist.
          localisedLanguages(block, 'Name').forEach((code) => {
            if (!isFilled(block[`Name_${code}`])) fail(`${label} has an empty Name_${code}`);
          });

          const rewards = block.Rewards;
          if (!Array.isArray(rewards) || rewards.length === 0) {
            fail(`${label} gives nothing`);
            return;
          }
          rewards.forEach((reward) => {
            if (!isRecord(reward)) {
              fail(`${label} holds a reward that is not an object`);
              return;
            }
            if (!isFilled(reward.Type)) fail(`${label} holds a reward without Type`);
            if (reward.Chance !== undefined && reward.Chance !== null) {
              if (!Number.isFinite(reward.Chance) || reward.Chance <= 0 || reward.Chance > 1) {
                fail(
                  `${label} reward ${JSON.stringify(reward.Type)} Chance ${JSON.stringify(reward.Chance)} is not a number from 0 (excluded) to 1`
                );
              }
            }
            const range = reward.Range;
            if (range === undefined || range === null) return;
            if (!isRecord(range) || !Number.isInteger(range.Min) || !Number.isInteger(range.Max)) {
              fail(`${label} reward ${JSON.stringify(reward.Type)} Range must declare integer Min and Max`);
            } else if (range.Min < 0 || range.Max < range.Min) {
              fail(`${label} reward ${JSON.stringify(reward.Type)} Range ${range.Min}-${range.Max} is not a valid interval`);
            }
          });
        });
      }

      const cracks = Array.isArray(mining.Cracks) ? mining.Cracks : null;
      if (cracks === null || cracks.length === 0) {
        context.report({ file: MINING_FILE, line: 1, column: 1, message: 'the mine declares no Cracks' });
        return;
      }

      const cracksLine = lineAt(miningText, '"Cracks"');
      let broken = -1;
      cracks.forEach((crack, position) => {
        const fail = (message) => context.report({ file: MINING_FILE, line: cracksLine, column: 1, message });
        const range = isRecord(crack) ? crack.Range : null;
        if (!isRecord(range) || !Number.isInteger(range.Min) || !Number.isInteger(range.Max)) {
          fail(`crack #${position + 1} must declare integer Min and Max`);
          return;
        }
        if (range.Min < 0 || range.Max < range.Min) {
          fail(`crack #${position + 1} range ${range.Min}-${range.Max} is not a valid interval`);
        }
        if (range.Min <= broken) {
          fail(`crack #${position + 1} starts at ${range.Min}, inside the previous range (ends at ${broken})`);
        }
        broken = Math.max(broken, range.Max);
      });
      // The cracks are the shares of the block: an incomplete table leaves a part nobody can break.
      if (broken !== 100) {
        context.report({
          file: MINING_FILE,
          line: cracksLine,
          column: 1,
          severity: 'warning',
          message: `the crack ranges end at ${broken}, expected 100 (the share of the block broken)`,
        });
      }
    },
  },
  {
    id: 'data/rarity-table',
    summary: 'A rarity table draws real rarities with weights that add up to 1.',
    severity: 'error',
    /** Each table, whatever its name: a new draw is one more key. */
    run(context) {
      const table = readOrNull(context, RARITY_FILE);
      if (!isRecord(table)) return;
      const text = context.readText(RARITY_FILE);

      Object.keys(table).forEach((key) => {
        if (key.startsWith('_')) return;
        const buckets = table[key];
        const line = lineAt(text, `"${key}"`);
        const fail = (message, severity) => context.report({ file: RARITY_FILE, line, column: 1, message, severity });

        if (!Array.isArray(buckets) || buckets.length === 0) {
          fail(`"${key}" must be a non-empty array of { rarity, weight }`);
          return;
        }

        let total = 0;
        buckets.forEach((bucket) => {
          if (!isRecord(bucket)) {
            fail(`"${key}" holds an entry that is not an object`);
            return;
          }
          if (!isIntegerBetween(bucket.rarity, 1, 6)) {
            fail(`"${key}" draws rarity ${JSON.stringify(bucket.rarity)}, expected an integer from 1 to 6`);
          }
          if (!Number.isFinite(bucket.weight) || bucket.weight <= 0 || bucket.weight > 1) {
            fail(
              `"${key}" gives rarity ${JSON.stringify(bucket.rarity)} the weight ${JSON.stringify(bucket.weight)}, expected a number from 0 (excluded) to 1`
            );
            return;
          }
          total += bucket.weight;
        });

        if (Math.abs(total - 1) > 0.001) {
          fail(`"${key}" weights add up to ${Number(total.toFixed(6))}, expected 1`, 'warning');
        }
      });
    },
  },
  {
    id: 'data/daily-rewards',
    summary: 'A daily connection chapter has a real window, and every day gives a reward the game can hand out.',
    severity: 'error',
    files: (relativePath) => relativePath === DAILY_REWARDS_FILE,
    /**
     * The file is read once: the rules of a `Day` only make sense against the whole chapter (two
     * entries for the same day, two chapters wearing the same `UniqueID`), and the rewards are
     * checked against what the rest of the game already declares (the resources of the mine and the
     * cards of every catalogue).
     */
    run(context) {
      const chapters = readOrNull(context, DAILY_REWARDS_FILE);
      if (chapters === null) return;
      const text = context.readText(DAILY_REWARDS_FILE);

      if (!Array.isArray(chapters)) {
        context.report({
          file: DAILY_REWARDS_FILE,
          line: 1,
          column: 1,
          message: 'the file must hold an array of chapters',
        });
        return;
      }

      const index = readCardIndex(context);
      // The collection keys a random card list may name (`<id>_<layout>`).
      const cardKeys = readCardKeySet(context);
      const resources = new Set();
      const mining = readOrNull(context, MINING_FILE);
      if (isRecord(mining) && Array.isArray(mining.Blocks)) {
        mining.Blocks.forEach((block) => {
          if (!isRecord(block) || !Array.isArray(block.Rewards)) return;
          block.Rewards.forEach((reward) => {
            if (isRecord(reward) && isFilled(reward.Type)) resources.add(reward.Type.trim().toLowerCase());
          });
        });
      }

      const chapterIds = new Map();
      const uniqueIds = new Map();

      chapters.forEach((chapter, position) => {
        if (!isRecord(chapter)) {
          context.report({
            file: DAILY_REWARDS_FILE,
            line: 1,
            column: 1,
            message: `chapter #${position + 1} is not an object`,
          });
          return;
        }

        const id = isFilled(chapter.ID) ? chapter.ID.trim() : '';
        const chapterLine = isFilled(id)
          ? lineAt(text, `"ID": ${JSON.stringify(chapter.ID)}`)
          : 1;
        const fail = (message, severity) =>
          context.report({ file: DAILY_REWARDS_FILE, line: chapterLine, column: 1, message, severity });

        if (id === '') {
          fail(`chapter #${position + 1} has no ID`);
        } else if (chapterIds.has(id)) {
          fail(`chapter "${id}" is declared twice (same ID as the chapter on line ${chapterIds.get(id)})`);
        } else {
          chapterIds.set(id, chapterLine);
        }
        if (!isFilled(chapter.RewardListName)) {
          fail(`chapter "${id}" has no RewardListName`);
        }

        // "progressive" hands out the NEXT reward of the run, "defined" the reward of the CALENDAR
        // day: a day the player misses is lost. An unknown mode falls back to progressive in the
        // game, which would quietly turn a defined chapter into a forgiving one.
        if (chapter.Mode !== undefined) {
          const mode = String(chapter.Mode).trim().toLowerCase();
          if (!DAILY_REWARD_MODES.has(mode)) {
            fail(`chapter "${id}" Mode ${JSON.stringify(chapter.Mode)} is not "progressive" or "defined"`);
          }
        }
        if (chapter.HiddenBeforeUnlock !== undefined && typeof chapter.HiddenBeforeUnlock !== 'boolean') {
          fail(
            `chapter "${id}" HiddenBeforeUnlock ${JSON.stringify(chapter.HiddenBeforeUnlock)} is not a boolean`
          );
        }
        // The banner of the board: a local file of the project, or the absolute URL of one.
        if (chapter.Image !== undefined) {
          const image = isFilled(chapter.Image) ? chapter.Image.trim() : '';
          if (image === '') {
            fail(`chapter "${id}" has an empty Image`);
          } else if (!/^(https?:)?\/\//i.test(image) && !context.exists(image)) {
            fail(`chapter "${id}" Image "${image}" does not exist in the project`);
          }
        }

        // The window is inclusive on both ends, so a one-day chapter is legal (Start === End).
        const start = chapter.Dates?.Start;
        const end = chapter.Dates?.End;
        const startDay = parseDailyDay(start);
        const endDay = parseDailyDay(end);
        if (!startDay) {
          fail(`chapter "${id}" Dates.Start ${JSON.stringify(start)} is not a real day (DD-MM-YYYY or YYYY-MM-DD)`);
        }
        if (!endDay) {
          fail(`chapter "${id}" Dates.End ${JSON.stringify(end)} is not a real day (DD-MM-YYYY or YYYY-MM-DD)`);
        }
        if (startDay && endDay && startDay > endDay) {
          fail(`chapter "${id}" is open from ${startDay} to ${endDay}: the window is empty`);
        }

        const days = chapter.Days;
        if (!Array.isArray(days) || days.length === 0) {
          fail(`chapter "${id}" declares no Days`);
          return;
        }

        const seenDays = new Set();
        let fallbackCount = 0;
        let highest = 0;

        days.forEach((entry, dayPosition) => {
          if (!isRecord(entry)) {
            fail(`chapter "${id}": day entry #${dayPosition + 1} is not an object`);
            return;
          }

          const day = entry.Day;
          const dayLine = Number.isInteger(day)
            ? lineAt(text, `"Day": ${day}`, text.indexOf(`"ID": ${JSON.stringify(chapter.ID)}`) + 1)
            : chapterLine;
          const failDay = (message, severity) =>
            context.report({ file: DAILY_REWARDS_FILE, line: dayLine, column: 1, message, severity });

          if (day === null || day === undefined) {
            fallbackCount += 1;
            if (fallbackCount > 1) {
              failDay(`chapter "${id}" declares more than one fallback day ("Day": null), only the first is used`);
            }
          } else if (!Number.isInteger(day) || day <= 0) {
            failDay(`chapter "${id}" has a Day of ${JSON.stringify(day)}, expected a positive integer or null`);
          } else {
            if (seenDays.has(day)) {
              failDay(`chapter "${id}" declares day ${day} twice`);
            }
            seenDays.add(day);
            highest = Math.max(highest, day);
          }

          checkReward(
            entry.Reward,
            `chapter "${id}" day ${day === null || day === undefined ? 'fallback' : day}`,
            failDay
          );

          if (entry.ReplacementRewardIfClaimed !== undefined) {
            checkReward(
              entry.ReplacementRewardIfClaimed,
              `the replacement of chapter "${id}" day ${day === null || day === undefined ? 'fallback' : day}`,
              failDay
            );
          }

          const unique = entry.Unique === true;
          const uniqueId = isFilled(entry.UniqueID) ? entry.UniqueID.trim() : '';

          if (entry.Unique !== undefined && typeof entry.Unique !== 'boolean') {
            failDay(`chapter "${id}" day ${day}: Unique must be a boolean`);
          }
          if (unique) {
            // A unique reward needs its identity (it is what the save remembers) AND a fallback for
            // the next chapters: without one, the day would be unclaimable forever.
            if (uniqueId === '') {
              failDay(`chapter "${id}" day ${day}: a Unique reward needs a UniqueID`);
            } else if (uniqueIds.has(uniqueId)) {
              failDay(`UniqueID "${uniqueId}" is already used on line ${uniqueIds.get(uniqueId)}`);
            } else {
              uniqueIds.set(uniqueId, dayLine);
            }
            if (entry.ReplacementRewardIfClaimed === undefined) {
              failDay(
                `chapter "${id}" day ${day}: a Unique reward must declare ReplacementRewardIfClaimed, otherwise the day cannot be claimed a second time`
              );
            }
          } else if (uniqueId !== '') {
            failDay(`chapter "${id}" day ${day}: UniqueID is declared without Unique: true`);
          }
        });

        // A hole in the numbering is not fatal (the fallback entry covers it) but it is almost
        // always a typo: the day is skipped without anybody noticing.
        for (let day = 1; day <= highest; day += 1) {
          if (!seenDays.has(day)) {
            fail(`chapter "${id}" has no day ${day}: the fallback reward would fill that gap`, 'warning');
          }
        }
      });

      /**
       * Validates one reward object.
       *
       * @param {unknown} reward - `Reward` (or `ReplacementRewardIfClaimed`) of a day.
       * @param {string} label - Where the reward lives, for the message.
       * @param {(message: string, severity?: string) => void} fail - Reporter of the entry.
       * @returns {void}
       */
      function checkReward(reward, label, fail) {
        if (!isRecord(reward)) {
          fail(`${label}: the reward is missing or is not an object`);
          return;
        }
        if (!isFilled(reward.Type)) {
          fail(`${label}: the reward has no Type`);
          return;
        }
        if (!Number.isInteger(reward.Qte) || reward.Qte <= 0) {
          fail(`${label}: the reward gives ${JSON.stringify(reward.Qte)}, expected a positive integer`);
        }

        const type = reward.Type.trim().toLowerCase();
        if (type === 'sparks' || type === 'booster' || type === 'bundle') return;
        // An inventory item (the Ender Pearl) is named by its own type: it is not a resource of the
        // mine, so it must be accepted before the resource check below.
        if (
          type === 'ender pearl' ||
          type === 'ender_pearl' ||
          type === 'enderpearl' ||
          type === 'pearl' ||
          type === 'golden pickaxe' ||
          type === 'golden_pickaxe' ||
          type === 'goldenpickaxe'
        ) {
          return;
        }
        if (RANDOM_CARD_TYPES.has(type)) {
          checkRandomCardData(reward.Data, cardKeys, (message) => fail(`${label}: ${message}`));
          return;
        }
        if (type === 'card') {
          if (!isFilled(reward.CardID)) {
            fail(`${label}: a Card reward needs a CardID (the Index of the card)`);
            return;
          }
          if (!index.has(reward.CardID.trim())) {
            // A promo card can be announced before its catalogue entry ships (the promo file is
            // filled when the artwork is ready). The runtime keeps that day unavailable until the
            // card exists, so this is a warning, not a broken chapter.
            const severity = /^PROMO-/i.test(reward.CardID.trim()) ? 'warning' : undefined;
            fail(
              `${label}: CardID ${JSON.stringify(reward.CardID)} is not an Index any catalogue declares`,
              severity
            );
          }
          return;
        }
        // A currency of the Illager Shop is named by its ID alone: it has to be one the shop
        // declares, otherwise the day would credit a balance no screen can show.
        if (type === 'currency' || type === 'customcurrency') {
          const rawId = reward.Data ?? reward.CurrencyID ?? reward.ItemId;
          const declared = new Set();
          const currencies = readOrNull(context, ILLAGER_CURRENCIES_FILE);
          if (Array.isArray(currencies)) {
            currencies.forEach((currency) => {
              if (isRecord(currency) && isFilled(currency.ID)) declared.add(currency.ID.trim());
            });
          }
          if (typeof rawId !== 'string' || rawId.trim() === '') {
            fail(`${label}: a Currency reward needs the ID of the currency in "Data"`);
          } else if (!declared.has(rawId.trim())) {
            fail(
              `${label}: currency ${JSON.stringify(rawId)} is not declared by ${ILLAGER_CURRENCIES_FILE}`
            );
          }
          return;
        }
        // Anything else is a resource of the mine: its name must be one a block actually rewards,
        // otherwise the day would grant a quantity nobody can see in the inventory.
        if (resources.size > 0 && !resources.has(type)) {
          fail(
            `${label}: Type ${JSON.stringify(reward.Type)} is neither Sparks, Booster, Card, Currency, an inventory item nor a resource of ${MINING_FILE}`
          );
        }
      }
    },
  },
  {
    id: 'data/changelog',
    summary: 'The release notes are ordered, translated and readable by the settings page.',
    severity: 'error',
    files: (relativePath) => relativePath === CHANGELOG_FILE,
    /**
     * The settings page draws whatever the loader manages to normalize, so a broken entry does not
     * fail loudly: it simply disappears from the page. The rule checks what the page cannot - a
     * version declared twice, a missing number, a note with no kind, a text absent from a language
     * of the game - so a release note is never lost between the file and the screen.
     */
    run(context) {
      const versions = readOrNull(context, CHANGELOG_FILE);
      if (versions === null) return;
      const text = context.readText(CHANGELOG_FILE);

      if (!Array.isArray(versions)) {
        context.report({
          file: CHANGELOG_FILE,
          line: 1,
          column: 1,
          message: 'the file must hold an array of versions',
        });
        return;
      }

      const config = readOrNull(context, CONFIG_FILE);
      const languages = (Array.isArray(config?.languages) ? config.languages : [])
        .map((entry) => (entry && typeof entry.code === 'string' ? entry.code.trim().toLowerCase() : ''))
        .filter((code) => code !== '');

      const seenIds = new Map();
      const seenVersions = new Map();

      versions.forEach((version, position) => {
        if (!isRecord(version)) {
          context.report({
            file: CHANGELOG_FILE,
            line: 1,
            column: 1,
            message: `version #${position + 1} is not an object`,
          });
          return;
        }

        const id = version.Id;
        const label = isFilled(version.Version) ? version.Version.trim() : '';
        const versionLine = label !== '' ? lineAt(text, `"Version": ${JSON.stringify(version.Version)}`) : 1;
        const fail = (message, severity) =>
          context.report({ file: CHANGELOG_FILE, line: versionLine, column: 1, message, severity });

        // `Id` is what orders the page: without it, or with two entries sharing one, the versions
        // are sorted against each other and a release can jump above the next one.
        if (!Number.isInteger(id) || id <= 0) {
          fail(`version "${label || position + 1}" has an Id of ${JSON.stringify(id)}, expected a positive integer`);
        } else if (seenIds.has(id)) {
          fail(`Id ${id} is already used on line ${seenIds.get(id)}`);
        } else {
          seenIds.set(id, versionLine);
        }

        if (label === '') {
          fail(`version #${position + 1} has no Version`);
        } else if (!/^\d/.test(label)) {
          fail(`version "${label}" does not start with a number`);
        } else if (seenVersions.has(label)) {
          fail(`version "${label}" is declared twice (first on line ${seenVersions.get(label)})`);
        } else {
          seenVersions.set(label, versionLine);
        }

        // The title is shown beside the version number. It is optional for old entries, but when
        // present every language of the game must be able to read it.
        if (version.Titles !== undefined) {
          const titles = isRecord(version.Titles) ? version.Titles : null;
          if (titles === null) {
            fail(`version "${label}" has Titles that are not an object`);
          } else {
            const written = Object.entries(titles)
              .filter(([, value]) => isFilled(value))
              .map(([lang]) => lang.trim().toLowerCase());
            if (written.length === 0) {
              fail(`version "${label}": Titles has no readable title`);
            }
            languages
              .filter((code) => !written.includes(code))
              .forEach((code) => fail(`version "${label}": the title is not translated in "${code}"`, 'warning'));
          }
        }

        if (version.Notes !== undefined && !Array.isArray(version.Notes)) {
          fail(`version "${label}" has Notes that are not an array`);
          return;
        }

        (Array.isArray(version.Notes) ? version.Notes : []).forEach((note, index) => {
          const where = `version "${label}" note #${index + 1}`;
          if (!isRecord(note)) {
            fail(`${where}: the note is not an object`);
            return;
          }
          if (!isFilled(note.Type)) {
            fail(`${where}: the note has no Type`);
          }
          if (note.IsImportant !== undefined && typeof note.IsImportant !== 'boolean') {
            fail(`${where}: IsImportant must be a boolean`);
          }

          // The text is per language: a note the game cannot read in the current language would be
          // displayed as an empty line, which is worse than not being there at all.
          const translations = isRecord(note.Text) ? note.Text : null;
          if (translations === null) {
            fail(`${where}: the note has no Text object`);
            return;
          }
          const written = Object.entries(translations)
            .filter(([, value]) => isFilled(value))
            .map(([lang]) => lang.trim().toLowerCase());
          if (written.length === 0) {
            fail(`${where}: the note has no readable text`);
            return;
          }
          languages
            .filter((code) => !written.includes(code))
            .forEach((code) => fail(`${where}: the note is not translated in "${code}"`, 'warning'));
        });

        if (version.PatchUpdates !== undefined && !Array.isArray(version.PatchUpdates)) {
          fail(`version "${label}" has PatchUpdates that are not an array`);
          return;
        }
        const seenPatchIndexes = new Map();
        (Array.isArray(version.PatchUpdates) ? version.PatchUpdates : []).forEach((patch, index) => {
          const where = `version "${label}" patch #${index + 1}`;
          if (!isRecord(patch)) {
            fail(`${where}: the patch is not an object`);
            return;
          }
          if (!Number.isInteger(patch.Index) || patch.Index < 1) {
            fail(`${where}: Index must be a positive integer`);
          } else if (seenPatchIndexes.has(patch.Index)) {
            fail(
              `${where}: Index ${patch.Index} is already used by patch #${seenPatchIndexes.get(patch.Index)}`
            );
          } else {
            seenPatchIndexes.set(patch.Index, index + 1);
          }
          if (patch.Date !== undefined && parseChangelogDay(patch.Date) === null) {
            fail(`${where}: Date ${JSON.stringify(patch.Date)} is not a valid day`);
          }
          if (!Array.isArray(patch.ListChanges)) {
            fail(`${where}: ListChanges must be an array`);
            return;
          }
          patch.ListChanges.forEach((change, changeIndex) => {
            const whereChange = `${where} change #${changeIndex + 1}`;
            if (!isRecord(change)) {
              fail(`${whereChange}: the change is not an object`);
              return;
            }
            if (change.IsImportant !== undefined && typeof change.IsImportant !== 'boolean') {
              fail(`${whereChange}: IsImportant must be a boolean`);
            }
            const written = Object.entries(change)
              .filter(([key, value]) => key !== 'IsImportant' && isFilled(value))
              .map(([key]) => key.trim().toLowerCase());
            if (written.length === 0) {
              fail(`${whereChange}: the change has no readable text`);
              return;
            }
            languages
              .filter((code) => !written.includes(code))
              .forEach((code) =>
                fail(`${whereChange}: the change is not translated in "${code}"`, 'warning')
              );
          });
        });
      });
    },
  },
  {
    id: 'data/illager-shop',
    summary: 'The Illager Shop is complete, and every card, extension and currency it names exists.',
    severity: 'error',
    /** Reads the currencies, then every set of offers, offer by offer. */
    run(context) {
      const cards = readCardIndex(context);
      const paths = readPaths(context);
      const boosterIds = new Set(
        listJsonFiles(context, paths.boosters).map((name) => name.replace(/\.json$/i, ''))
      );

      const isDay = (value) =>
        typeof value === 'string' && DAY_PATTERN.test(value.trim()) && Number.isFinite(Date.parse(`${value.trim()}T00:00:00.000Z`));

      const currencyIds = new Set();
      // The manager keys the progress of a quest by its id alone: an id declared by two currencies
      // would share (and claim) the same counter.
      const questIds = new Set();
      const currencies = readOrNull(context, ILLAGER_CURRENCIES_FILE);
      if (Array.isArray(currencies)) {
        const text = context.readText(ILLAGER_CURRENCIES_FILE);
        currencies.forEach((currency, position) => {
          const label = `currency #${position + 1}`;
          if (!isRecord(currency)) {
            context.report({
              file: ILLAGER_CURRENCIES_FILE,
              line: 1,
              column: 1,
              message: `${label} is not an object`,
            });
            return;
          }
          const line = lineAt(text, isFilled(currency.ID) ? `"ID": ${JSON.stringify(currency.ID)}` : '');
          const fail = (message, severity) =>
            context.report({ file: ILLAGER_CURRENCIES_FILE, line, column: 1, message, severity });

          const id = currency.ID;
          if (!isFilled(id)) {
            fail(`${label} has no ID`);
          } else if (currencyIds.has(id)) {
            fail(`${label} declares "${id}" twice`);
          } else {
            currencyIds.add(id);
          }
          if (!isFilled(currency.Name)) fail(`${label} has no Name`);
          if (!isFilled(currency.Texture)) {
            fail(`${label} has no Texture`);
          } else if (!/^(\.\/)?assets\//.test(currency.Texture.trim())) {
            fail(`${label} texture "${currency.Texture}" is not under assets/`);
          }
          if (!isDay(currency.ExpirationDate)) {
            fail(`${label} ExpirationDate ${JSON.stringify(currency.ExpirationDate)} is not a real day (YYYY-MM-DD)`);
          }
          if (!Number.isInteger(currency.ConversionRate) || currency.ConversionRate <= 0) {
            fail(`${label} ConversionRate ${JSON.stringify(currency.ConversionRate)} is not a positive integer`);
          }

          const currencyExpiration = isDay(currency.ExpirationDate) ? currency.ExpirationDate.trim() : null;
          if (currency.Quests === undefined) return;
          if (!Array.isArray(currency.Quests)) {
            fail(`${label} Quests is not an array`);
            return;
          }
          currency.Quests.forEach((quest, questPosition) => {
            const where = `${label} quest #${questPosition + 1}`;
            if (!isRecord(quest)) {
              fail(`${where} is not an object`);
              return;
            }
            if (!isFilled(quest.ID)) {
              fail(`${where} has no ID`);
            } else if (questIds.has(quest.ID.trim())) {
              fail(`${where} declares "${quest.ID}" twice`);
            } else {
              questIds.add(quest.ID.trim());
            }
            if (!ILLAGER_QUEST_TYPES.has(quest.Type)) {
              fail(`${where} Type ${JSON.stringify(quest.Type)} is not a known quest type`);
            }
            if (!Number.isInteger(quest.RequirementsToUnlock) || quest.RequirementsToUnlock <= 0) {
              fail(
                `${where} RequirementsToUnlock ${JSON.stringify(quest.RequirementsToUnlock)} is not a positive integer`
              );
            }
            ['RewardCurrency', 'RewardSparks', 'RewardXP'].forEach((key) => {
              if (quest[key] !== undefined && (!Number.isInteger(quest[key]) || quest[key] < 0)) {
                fail(`${where} ${key} ${JSON.stringify(quest[key])} is not a non-negative integer`);
              }
            });
            if (!isDay(quest.StartDate)) {
              fail(`${where} StartDate ${JSON.stringify(quest.StartDate)} is not a real day (YYYY-MM-DD)`);
              return;
            }
            const start = quest.StartDate.trim();
            let expiration = null;
            if (quest.ExpirationDate !== undefined) {
              if (!isDay(quest.ExpirationDate)) {
                fail(
                  `${where} ExpirationDate ${JSON.stringify(quest.ExpirationDate)} is not a real day (YYYY-MM-DD)`
                );
              } else {
                expiration = quest.ExpirationDate.trim();
              }
            }
            // The expiration of the currency is the default of the quest, and its ceiling.
            if (expiration === null) expiration = currencyExpiration;
            if (currencyExpiration && start > currencyExpiration) {
              fail(`${where} starts (${start}) after its currency expires (${currencyExpiration})`);
            }
            if (expiration && start > expiration) {
              fail(`${where} starts (${start}) after it expires (${expiration})`);
            }
            if (expiration && currencyExpiration && expiration > currencyExpiration) {
              fail(`${where} expires (${expiration}) after its currency (${currencyExpiration})`);
            }
          });
        });
      }

      const sets = readOrNull(context, ILLAGER_SHOP_FILE);
      if (sets === null) return;
      if (!Array.isArray(sets) || sets.length === 0) {
        context.report({
          file: ILLAGER_SHOP_FILE,
          line: 1,
          column: 1,
          message: 'no "set of offers" array: the shop declares nothing',
        });
        return;
      }

      const text = context.readText(ILLAGER_SHOP_FILE);
      const setIds = new Set();
      sets.forEach((set, position) => {
        const label = `set #${position + 1}`;
        if (!isRecord(set)) {
          context.report({
            file: ILLAGER_SHOP_FILE,
            line: 1,
            column: 1,
            message: `${label} is not an object`,
          });
          return;
        }
        const id = set.ID;
        const line = lineAt(text, Number.isInteger(id) ? `"ID": ${id}` : '');
        const fail = (message, severity) =>
          context.report({ file: ILLAGER_SHOP_FILE, line, column: 1, message, severity });

        if (!Number.isInteger(id)) {
          fail(`${label} has no integer ID`);
        } else if (setIds.has(id)) {
          fail(`${label} declares ID ${id} twice`);
        } else {
          setIds.add(id);
        }
        if (!isFilled(set.SetName)) fail(`${label} has no SetName`);

        const window = isRecord(set.Availabilities) ? set.Availabilities : {};
        if (!isDay(window.Start) || !isDay(window.End)) {
          fail(`${label} Availabilities need a real Start and End day (YYYY-MM-DD)`);
        } else if (window.Start.trim() > window.End.trim()) {
          fail(`${label} starts (${window.Start}) after it ends (${window.End})`);
        }

        if (!isFilled(set.CurrencyUsed)) {
          fail(`${label} has no CurrencyUsed`);
        } else if (!currencyIds.has(set.CurrencyUsed)) {
          fail(`${label} is paid in "${set.CurrencyUsed}", which no currency declares`);
        }

        if (!Array.isArray(set.TradeSet) || set.TradeSet.length === 0) {
          fail(`${label} has no TradeSet`);
          return;
        }

        set.TradeSet.forEach((trade, index) => {
          const where = `${label} trade #${index + 1}`;
          if (!isRecord(trade)) {
            fail(`${where} is not an object`);
            return;
          }
          if (!Number.isInteger(trade.Price) || trade.Price <= 0) {
            fail(`${where} Price ${JSON.stringify(trade.Price)} is not a positive integer`);
          }
          if (trade.Repeatable !== undefined && typeof trade.Repeatable !== 'boolean') {
            fail(`${where} Repeatable ${JSON.stringify(trade.Repeatable)} is not a boolean`);
          }
          if (!Array.isArray(trade.Rewards) || trade.Rewards.length === 0) {
            fail(`${where} grants nothing`);
            return;
          }
          trade.Rewards.forEach((reward) => {
            if (!isRecord(reward)) {
              fail(`${where} declares a reward that is not an object`);
              return;
            }
            const type = reward.Type;
            if (!ILLAGER_REWARD_TYPES.has(type)) {
              fail(`${where} reward type ${JSON.stringify(type)} is not "Sparks", "Ultima", "Card" or "Booster"`);
              return;
            }
            if (!Number.isInteger(reward.Qte) || reward.Qte <= 0) {
              fail(`${where} reward quantity ${JSON.stringify(reward.Qte)} is not a positive integer`);
            }
            if (type === 'Card') {
              const data = reward.Data;
              const match = typeof data === 'string' ? /^(.*?)_(classic|fullart)$/i.exec(data.trim()) : null;
              const index = match ? match[1].replace(/\s*_\s*/g, ' / ').trim() : null;
              if (index === null) {
                fail(`${where} rewards card ${JSON.stringify(data)}, expected "<Index>_<layout>"`);
                return;
              }
              const printings = cards.get(index);
              if (!printings) {
                fail(`${where} rewards card "${index}", which no catalogue declares`);
                return;
              }
              const layout = match[2].toLowerCase();
              if (!printings.has(layout)) {
                fail(
                  `${where} rewards the "${layout}" printing of "${index}", which does not exist ("${[...printings].join('", "')}" do)`,
                  'warning'
                );
              }
            }
            if (type === 'Booster') {
              const data = typeof reward.Data === 'string' ? reward.Data.trim() : '';
              if (data === '') {
                fail(`${where} rewards a booster without naming its extension`);
              } else if (!boosterIds.has(data.toUpperCase()) && !boosterIds.has(data)) {
                fail(`${where} rewards a booster of "${data}", which has no catalogue in "${paths.boosters}"`);
              }
            }
          });
        });
      });
    },
  },
  {
    id: 'data/daily-quests',
    summary:
      'The daily quest pool lists known, unique objectives, every range is an integer Min ≤ Max, and at least three entries are usable.',
    severity: 'error',
    files: (relativePath) => relativePath === DAILY_QUESTS_FILE,
    /**
     * The manager drops an unusable entry with a console warning: the player then sees fewer than
     * three quests, or a type the game never counts. The file is therefore checked as a whole, and
     * every finding points at the entry it talks about.
     */
    run(context) {
      const root = readOrNull(context, DAILY_QUESTS_FILE);
      if (root === null) return;
      const text = context.readText(DAILY_QUESTS_FILE);

      /**
       * Reports one finding, with the 1-based line of its entry.
       *
       * @param {number} line - Line of the entry.
       * @param {string} message - What is wrong.
       * @returns {void}
       */
      const fail = (line, message) =>
        context.report({ file: DAILY_QUESTS_FILE, line, column: 1, message });

      if (!isRecord(root)) {
        fail(1, 'the file must hold an object with ListPossibleQuest and BlacklistedQuest');
        return;
      }

      // The manager ignores a blacklisted type without a word: it cannot be one of the three daily
      // quests, so it must not count as usable either.
      const blockedTypes = new Set(
        (Array.isArray(root.BlacklistedQuest) ? root.BlacklistedQuest : [])
          .filter((type) => typeof type === 'string')
          .map((type) => type.trim())
          .filter((type) => type !== '')
      );

      const list = root.ListPossibleQuest;
      if (!Array.isArray(list)) {
        fail(lineAt(text, '"ListPossibleQuest"'), 'ListPossibleQuest must be an array');
      } else {
        // The line of a `Quest` value: entries are read in declaration order, so each occurrence
        // is searched after the previous one and the finding points at the entry it talks about.
        const seen = new Map();
        let cursor = 0;
        let usableCount = 0;
        list.forEach((entry, position) => {
          if (!isRecord(entry)) {
            fail(lineAt(text, '"ListPossibleQuest"'), `quest #${position + 1} is not an object`);
            return;
          }

          const rawType = entry.Quest;
          const type = isFilled(rawType) ? rawType.trim() : '';
          const needle = isFilled(rawType) ? `"Quest": ${JSON.stringify(rawType)}` : '';
          const found = needle === '' ? -1 : text.indexOf(needle, cursor);
          if (found >= 0) cursor = found + needle.length;
          const entryLine =
            found >= 0 ? text.slice(0, found).split('\n').length : lineAt(text, '"ListPossibleQuest"');
          const isWebsite = type === QUEST_TYPE_BY_KEY.CUSTOM_WEBSITE_OPEN;
          const labels = dailyQuestLabels(entry.Label);
          const key = type === '' ? '' : dailyQuestKey(type, labels);
          const previous = key === '' ? null : seen.get(key);

          // A finding means the manager drops the entry, so the entry stops counting as usable.
          let usable = true;
          const problem = (message) => {
            usable = false;
            fail(entryLine, message);
          };

          if (type === '') {
            problem(`quest #${position + 1} has no Quest type`);
            return;
          }
          if (!ILLAGER_QUEST_TYPES.has(type)) {
            problem(`quest "${type}" is not a known quest type`);
          } else if (previous) {
            problem(
              isWebsite
                ? `quest "${type}" is listed twice with the same Label (same title as line ${previous.line})`
                : `quest "${type}" is listed twice (same type as line ${previous.line})`
            );
          }
          // Several CustomWebsiteOpen entries are allowed, but each one must name itself: an
          // entry without a Label would always show the generic type sentence.
          if (isWebsite && key === '') {
            problem(`quest "${type}" has no Label; its title would not change`);
          }
          if (blockedTypes.has(type)) usable = false;
          if (key !== '' && !previous) seen.set(key, { line: entryLine });

          const values = isRecord(entry.Values) ? entry.Values : null;
          if (values === null) {
            problem(`quest "${type}" has no Values object`);
            return;
          }

          [
            ['XP', values.XP],
            ['Sparks', values.Sparks],
            ['Requirements', values.Requirements],
          ].forEach(([name, range]) => {
            if (!isRecord(range)) {
              problem(`quest "${type}" has no ${name} range`);
              return;
            }
            const { Min, Max } = range;
            if (!Number.isInteger(Min) || !Number.isInteger(Max)) {
              problem(
                `quest "${type}" ${name} must be integer Min and Max (got ${JSON.stringify(Min)} and ${JSON.stringify(Max)})`
              );
              return;
            }
            if (Min < 0) {
              problem(`quest "${type}" ${name} has a negative Min (${Min})`);
            }
            if (Min > Max) {
              problem(`quest "${type}" ${name} has Min ${Min} greater than Max ${Max}`);
            }
            // The manager drops an entry whose requirement never reaches 1.
            if (name === 'Requirements' && Max < 1) {
              problem(`quest "${type}" Requirements must reach at least 1`);
            }
          });

          // The manager also drops an entry that pays neither Sparks nor XP.
          const sparks = isRecord(values.Sparks) ? values.Sparks : {};
          const xp = isRecord(values.XP) ? values.XP : {};
          if (
            Number.isInteger(sparks.Max) &&
            Number.isInteger(xp.Max) &&
            sparks.Max + xp.Max === 0
          ) {
            problem(`quest "${type}" grants no Sparks and no XP; it would be ignored`);
          }

          // A generated CustomWebsiteOpen has nothing to open without its page.
          if (type === QUEST_TYPE_BY_KEY.CUSTOM_WEBSITE_OPEN) {
            const url = typeof entry.UrlButtonGo === 'string' ? entry.UrlButtonGo.trim() : '';
            if (!/^https?:\/\//i.test(url)) {
              problem(`quest "${type}" has no http(s) UrlButtonGo; it would be ignored`);
            }
          }

          if (usable) usableCount += 1;
        });

        // The manager draws up to three different types from the pool. With fewer usable entries it
        // silently offers fewer quests, which is what this threshold prevents.
        if (usableCount < 3) {
          fail(
            lineAt(text, '"ListPossibleQuest"'),
            `the pool has ${usableCount} usable quest(s); at least 3 are required so every day offers three different quests`
          );
        }
      }

      const blacklist = root.BlacklistedQuest;
      if (!Array.isArray(blacklist)) {
        fail(lineAt(text, '"BlacklistedQuest"'), 'BlacklistedQuest must be an array of types');
        return;
      }
      const blacklistStart = Math.max(0, text.indexOf('"BlacklistedQuest"'));
      const blocked = new Map();
      let cursor = blacklistStart;
      blacklist.forEach((rawType) => {
        const type = isFilled(rawType) ? rawType.trim() : '';
        const needle = typeof rawType === 'string' ? `"${rawType}"` : '';
        const found = needle === '' ? -1 : text.indexOf(needle, cursor);
        const line = found >= 0 ? text.slice(0, found).split('\n').length : lineAt(text, '"BlacklistedQuest"');
        if (found >= 0) cursor = found + needle.length;

        if (type === '') {
          fail(line, 'BlacklistedQuest holds an entry that is not a non-empty type');
          return;
        }
        if (!ILLAGER_QUEST_TYPES.has(type)) {
          fail(line, `BlacklistedQuest names "${type}", which is not a known quest type`);
        }
        if (blocked.has(type)) {
          fail(line, `"${type}" is blacklisted twice (same type as line ${blocked.get(type)})`);
        } else {
          blocked.set(type, line);
        }
      });
    },
  },
];
