/**
 * yearly-recap.js - the controller of the standalone "Block Recap" page (`blockyrecap.html`).
 *
 * Reference: `js/business/YearlyRecapManager.js` (window, personal counters, global fetch),
 * `settings/config.json` (`yearlyRecap`) and `minecard.backend/src/yearlyRecapService.ts` (the
 * precomputed community row).
 *
 * The page boots only what it reads: the database, the configuration and the translations. It never
 * starts the router, the header or a game view, and it never writes the yearly counters (the
 * baseline belongs to the boot of the game, see `App.startMainApp()`).
 *
 * Its clock is the SYSTEM one, not the trusted clock of `DateSyncManager`: an anchor that comes from
 * a previous page load is deliberately frozen there (this page never runs the network
 * synchronization of the game boot), while what the page shows - a countdown and a season - must
 * keep moving. Nothing is granted here (no quota, no reset), and the game menu reveals its own
 * seasonal entry on the same clock.
 *
 * The profile header reads the level through `TrophyManager.getSummary()`, which keeps its normal
 * persistence: a trophy reached outside the game is saved like it would be at the next game boot.
 * The page also caches the public identity of the top friends, so a return visit costs no network
 * read.
 *
 * States:
 *   - closed: the current instant is outside the window and its preview, so the page explains
 *     when it opens;
 *   - preview: `aheadPreviewDays` shows the year and a countdown, never a statistic;
 *   - no account: the personal tab explains how to create one, while Global stays readable;
 *   - shared: a `?user=…` link reads one public personal recap, with its own year picker;
 *   - open: the year picker and the two tabs are shown for the local account.
 */

import storageRepository from './models/StorageRepository.js';
import accountManager from './business/AccountManager.js';
import configLoader from './utils/ConfigLoader.js';
import i18n from './utils/I18n.js';
import themeManager from './utils/ThemeManager.js';
import boosterManager from './business/BoosterManager.js';
import miningManager from './business/MiningManager.js';
import friendshipManager from './business/FriendshipManager.js';
import profileManager from './business/ProfileManager.js';
import titleManager, { TitleManager } from './business/TitleManager.js';
import trophyManager from './business/TrophyManager.js';
import socialManager, { safeSocialAssetPath } from './business/SocialManager.js';
import yearlyRecapManager, { YearlyRecapManager } from './business/YearlyRecapManager.js';
import promoManager from './business/PromoManager.js';
import { CardPrint } from './UI/components/CardPrint.js';
import Toast from './UI/components/Toast.js';
import { getRarityLabel } from './classes/Card.js';
import {
  buildRecapShareImage,
  recapImageFileName,
  saveRecapImage,
} from './yearly-recap-image.js';
import { RecapIntro } from './yearly-recap-intro.js';
import {
  yearPeriod,
  recapPageKey,
  favoriteEntriesForYear,
  rarityBars,
  layoutBars,
  totalCardsOfSets,
  favoriteMetaText,
  devCards,
  buildMinecardsDev,
  giftCodesForPage,
  minecardsSharePayload,
} from './yearly-recap-minecards.js';

/** Page state: the schedule, the available years, the selected year and the active tab. */
const state = {
  schedule: null,
  years: [],
  year: null,
  openYear: null,
  tab: 'personal',
  /** @type {{from: string, to: string}|null} Period of the personal panel, restored after Global. */
  personalPeriod: null,
  /** @type {Map<number, object>} Global answers already fetched, per year. */
  globalCache: new Map(),
  /** @type {object|null} Stored account, kept for the duration of the page. */
  account: null,
  /** @type {string|null} UUID of a shared recap opened from the URL. */
  sharedUser: null,
  /** @type {object|null} Preview of the next recap, before its real window. */
  preview: null,
  /** @type {number|null} Interval of the preview countdown. */
  countdownTimer: null,
  /** @type {boolean} True while the selected year only shows its countdown. */
  waiting: false,
  /** @type {object|null} Stored profile (name, avatar, title). */
  profile: null,
  /** @type {string} Title sentence in the active language. */
  profileTitle: '',
  /** @type {object|null} Level object returned by `TrophyManager`. */
  level: null,
  /** @type {{icon: string, photo: string, title: string, titleText: string,
   *   level: number|null, progress: number}|null} Frozen avatar/title/level of the displayed
   *   archived year, or null to show the current ones. */
  frozenIdentity: null,
  /** @type {object|null} Personal recap currently displayed. */
  personalData: null,
  /** @type {object|null} Global recap currently displayed. */
  globalData: null,
  /** @type {object|null} Minecards recap currently displayed. */
  minecardsData: null,
  /** @type {Array<object>} Gift codes loaded for the displayed year. */
  yearlyCodes: [],
  /** @type {number} Bumped on every year change, so a stale render can be ignored. */
  renderGeneration: 0,
  /** @type {Map<string, string>} Localized block names of the displayed global recap. */
  globalBlockNames: new Map(),
  /** @type {Array<{uuid: string, xp: number}>} Ranked friends of the displayed year. */
  friendEntries: [],
  /** @type {Record<string, {username: string, avatar: string}>} Public friend identities. */
  friendProfiles: {},
  /** @type {boolean} True while a PNG is being prepared. */
  downloadBusy: false,
  /** @type {boolean} True while a public share is being published. */
  shareBusy: false,
};

/** `localStorage` key of the animation switch (read before the first paint in the HTML). */
const ANIMATION_STORAGE_KEY = 'mc_recap_animations';

/** `sessionStorage` key of the visit in which the count-up introduction already played. */
const INTRO_SEEN_STORAGE_KEY = 'mc_recap_intro_seen';

/** Cached set names, filled once per page. */
let setNames = new Map();

/** Cached favourite card answers of `data/yearly_data/favorite_cards.json`. */
let favoriteCardsPromise = null;

/** Cached gift code answers of `data/codes/yearly_recap.json`. */
let yearlyRecapCodesPromise = null;

/** Focused element restored when the version popup closes. */
let versionModalReturnFocus = null;

/** Count-up introduction of the personal tab, created on its first use. */
let recapIntro = null;

/**
 * Queries one element of the page.
 *
 * @param {string} selector - CSS selector.
 * @returns {HTMLElement|null} The element.
 */
function find(selector) {
  return document.querySelector(selector);
}

/**
 * Tells whether an asynchronous render still belongs to the selected year and its generation.
 *
 * @param {number} year - Year the render started for.
 * @param {number} [generation=state.renderGeneration] - Generation captured when it started.
 * @returns {boolean} True when the render may still write the page.
 */
function isCurrentYear(year, generation = state.renderGeneration) {
  return state.year === year && state.renderGeneration === generation;
}

/**
 * Empties every piece of data and panel of the previously selected year at once.
 *
 * Called as soon as the year picker changes, so an old recap, minecards tab or gift code can never
 * be shown or exported while the new year is still loading.
 *
 * @returns {void}
 */
function clearYearData() {
  state.personalData = null;
  state.frozenIdentity = null;
  state.globalData = null;
  state.minecardsData = null;
  state.yearlyCodes = [];
  state.personalPeriod = null;
  state.friendEntries = [];
  state.friendProfiles = {};
  state.globalBlockNames = new Map();
  [
    '[data-recap-kpis]',
    '[data-recap-highlight-side]',
    '[data-recap-boosters-bars]',
    '[data-recap-picks-bars]',
    '[data-recap-trades-bars]',
    '[data-recap-podium]',
    '[data-recap-honors-list]',
    '[data-recap-global-kpis]',
    '[data-recap-global-trades]',
    '[data-recap-global-boosters]',
    '[data-recap-global-picks]',
    '[data-recap-global-minepicks]',
    '[data-recap-global-blocks]',
    '[data-recap-minecards-kpis]',
    '[data-recap-minecards-sets]',
    '[data-recap-minecards-favorites]',
    '[data-recap-minecards-dev]',
    '[data-recap-minecards-timeline]',
  ].forEach((selector) => {
    const element = find(selector);
    if (element) element.textContent = '';
  });
  [
    '[data-recap-minecards-favorites-section]',
    '[data-recap-minecards-dev-section]',
    '[data-recap-minecards-timeline-section]',
  ].forEach((selector) => {
    const element = find(selector);
    if (element) element.hidden = true;
  });
  const friends = find('[data-recap-friends]');
  if (friends) friends.hidden = true;
  const boosters = find('[data-recap-boosters]');
  if (boosters) boosters.textContent = '0';
  const generated = find('[data-recap-global-generated]');
  if (generated) {
    generated.hidden = true;
    generated.textContent = '';
  }
  const globalStatus = find('[data-recap-global-status]');
  if (globalStatus) {
    globalStatus.hidden = true;
    globalStatus.textContent = '';
  }
  const minecardsStatus = find('[data-recap-minecards-status]');
  if (minecardsStatus) {
    minecardsStatus.hidden = true;
    minecardsStatus.textContent = '';
  }
  document.querySelectorAll('[data-recap-gift]').forEach((slot) => {
    slot.textContent = '';
    slot.hidden = true;
  });
  updateDownloadButton();
}

/**
 * Formats a whole number for the active language.
 *
 * @param {number} value - Number to print.
 * @returns {string} The formatted number.
 */
function formatNumber(value) {
  return new Intl.NumberFormat(i18n.getLang?.() ?? undefined).format(
    Math.max(0, Math.trunc(Number(value) || 0))
  );
}

/**
 * Formats one UTC day for the active language.
 *
 * @param {string} day - `YYYY-MM-DD`.
 * @returns {string} The readable day, or the raw day when it cannot be read.
 */
function formatDay(day) {
  const text = typeof day === 'string' ? day.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  try {
    return i18n.formatUtcDay(text);
  } catch {
    return text;
  }
}

/**
 * Formats a server timestamp.
 *
 * @param {string} iso - ISO timestamp.
 * @returns {string} The readable date, or an empty string.
 */
function formatTimestamp(iso) {
  if (typeof iso !== 'string' || iso === '') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(i18n.getLang?.() ?? undefined, { dateStyle: 'medium' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Returns the day before one `YYYY-MM-DD` day.
 *
 * The worker stores an EXCLUSIVE end (`until`), while the page prints the last day that is really
 * counted: showing the exclusive bound would claim one extra day of data.
 *
 * @param {string} day - `YYYY-MM-DD`.
 * @returns {string} The previous day, or the input when it cannot be read.
 */
function previousDay(day) {
  const time = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(time)) return day;
  return new Date(time - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Writes the period shown under the hero title.
 *
 * @param {{from: string, to: string}|null} period - Actual days covered, or null to clear it.
 * @returns {void}
 */
function setPeriod(period) {
  const element = find('[data-recap-period]');
  if (!element) return;
  if (!period || !period.from || !period.to) {
    element.textContent = '';
    return;
  }
  if (period.from === period.to) {
    element.textContent = i18n.t('recap.period.single', { date: formatDay(period.from) });
    return;
  }
  element.textContent = i18n.t('recap.period', {
    from: formatDay(period.from),
    to: formatDay(period.to),
  });
}

/**
 * Reads the display name of every extension once.
 *
 * @returns {Promise<Map<string, string>>} Set id -> name (empty when the catalogue cannot load).
 */
async function loadSetNames() {
  if (setNames.size > 0) return setNames;
  try {
    const listed = await boosterManager.listBoosterSets();
    setNames = new Map(listed.map((set) => [set.setId, set.name || set.setId]));
  } catch (error) {
    console.warn('[YearlyRecap] The set names could not be read.', error);
    setNames = new Map();
  }
  return setNames;
}

/**
 * Fetches one optional yearly JSON file.
 *
 * @param {string} path - Path relative to the application root.
 * @returns {Promise<unknown>} The parsed JSON.
 * @throws {Error} When the request fails, answers a non-2xx status or is not valid JSON.
 */
async function fetchYearlyJson(path) {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Unable to fetch "${path}" (HTTP ${response.status}).`);
  return response.json();
}

/**
 * Loads the community favourite cards of every year, once per page.
 *
 * @returns {Promise<Array<object>>} The file entries (empty when it cannot be read).
 */
async function loadFavoriteCardsData() {
  if (!favoriteCardsPromise) {
    favoriteCardsPromise = fetchYearlyJson('data/yearly_data/favorite_cards.json')
      .then((payload) => (Array.isArray(payload) ? payload : []))
      .catch((error) => {
        console.warn('[YearlyRecap] The favourite cards could not be read.', error);
        return [];
      });
  }
  return favoriteCardsPromise;
}

/**
 * Loads the yearly recap gift codes, once per page.
 *
 * @returns {Promise<Array<object>>} The file entries (empty when it cannot be read).
 */
async function loadYearlyRecapCodes() {
  if (!yearlyRecapCodesPromise) {
    yearlyRecapCodesPromise = fetchYearlyJson('data/codes/yearly_recap.json')
      .then((payload) => (Array.isArray(payload) ? payload : []))
      .catch((error) => {
        console.warn('[YearlyRecap] The yearly gift codes could not be read.', error);
        return [];
      });
  }
  return yearlyRecapCodesPromise;
}

/**
 * Finds one card by its collection key in the booster and promo catalogues.
 *
 * @param {unknown} key - Collection key (`<id>_<layout>`).
 * @returns {Promise<object|null>} The card, or null when no catalogue declares it.
 */
async function findFavoriteCard(key) {
  if (typeof key !== 'string' || key.trim() === '') return null;
  let card = null;
  try {
    card = await boosterManager.getCardByKey(key);
  } catch (error) {
    console.warn(`[YearlyRecap] The card "${key}" could not be read from the boosters.`, error);
  }
  if (!card) {
    try {
      card = await promoManager.getCardByKey(key);
    } catch (error) {
      console.warn(`[YearlyRecap] The card "${key}" could not be read from the promos.`, error);
    }
  }
  return card;
}

/**
 * Builds the set statistics of one year from `settings/cardsets.json` and the booster catalogues.
 *
 * @param {number} year - Selected year.
 * @returns {Promise<Array<{id: string, name: string, releaseDate: string, total: number,
 *   rarity: Record<string, number>, layouts: {classic: number, fullart: number}}>>} The sets
 *   released in the year, oldest first.
 */
async function buildMinecardsSets(year) {
  const cardSets = await configLoader.getCardSets();
  const released = cardSets
    .filter((set) => typeof set.releaseDate === 'string' && set.releaseDate.startsWith(`${year}-`))
    .sort((left, right) =>
      left.releaseDate.localeCompare(right.releaseDate) || left.id.localeCompare(right.id)
    );

  try {
    await boosterManager.init();
  } catch (error) {
    console.warn('[YearlyRecap] The booster catalogues could not be loaded.', error);
  }

  return released.map((set) => {
    const loaded = boosterManager.getLoadedSet(set.id);
    const cards = Array.isArray(loaded?.cards) ? loaded.cards : [];
    const rarity = {};
    const layouts = { classic: 0, fullart: 0 };
    cards.forEach((card) => {
      const value = Number(card?.rarity);
      if (Number.isInteger(value) && value >= 1 && value <= 6) {
        rarity[value] = (rarity[value] ?? 0) + 1;
      }
      if (card?.style === 'fullart') layouts.fullart += 1;
      else layouts.classic += 1;
    });
    return {
      id: set.id,
      name: loaded?.name || set.id,
      releaseDate: set.releaseDate,
      total: cards.length,
      rarity,
      layouts,
    };
  });
}

/**
 * Builds the five favourite cards of one year, with their localized names and artwork paths.
 *
 * @param {number} year - Selected year.
 * @returns {Promise<Array<{rank: number, key: string, name: string, image: string,
 *   rarity: number|null, style: string, index: string, set: string, card: object|null}>>} The
 *   ranked cards, highest first.
 */
async function buildMinecardsFavorites(year) {
  const list = await loadFavoriteCardsData();
  const entries = favoriteEntriesForYear(list, year);
  if (entries.length === 0) return [];

  const lang = i18n.getLang() ?? 'fr';
  const cards = await Promise.all(entries.map((entry) => findFavoriteCard(entry.key)));
  return entries
    .map((entry, position) => {
      const card = cards[position];
      const name = card ? card.getName(lang) : entry.key;
      const image = card && typeof card.illustration === 'string'
        ? i18n.resolveImagePath(card.illustration, lang)
        : '';
      return {
        rank: entry.rank,
        key: entry.key,
        name,
        image,
        rarity: Number.isInteger(card?.rarity) ? card.rarity : null,
        style: typeof card?.style === 'string' ? card.style : '',
        index: typeof card?.index === 'string' ? card.index : entry.key,
        set: typeof card?.set === 'string' ? card.set : '',
        card,
      };
    })
    .sort((left, right) => left.rank - right.rank);
}

/**
 * Builds one KPI card.
 *
 * @param {string} label - Translated label.
 * @param {string|number} value - Displayed value (already formatted when a string).
 * @param {string|null} [hint] - Detail written under the label, such as a part of the value.
 * @returns {HTMLElement} The card.
 */
function buildKpi(label, value, hint = null) {
  const card = document.createElement('article');
  card.className = 'recap-kpi';

  const amount = document.createElement('strong');
  amount.className = 'recap-kpi__value';
  amount.textContent = typeof value === 'number' ? formatNumber(value) : String(value);

  const name = document.createElement('span');
  name.className = 'recap-kpi__label';
  name.textContent = label;

  card.append(amount, name);
  if (hint) {
    const detail = document.createElement('span');
    detail.className = 'recap-kpi__hint';
    detail.textContent = hint;
    card.appendChild(detail);
  }
  return card;
}

/**
 * Builds one friend of the podium or of the honours list.
 *
 * The podium prints the friendship XP gained this year under the pseudo; an honourable mention
 * prints it in parentheses beside the pseudo, where a compact row has room for it.
 *
 * @param {{uuid: string, xp: number}} entry - Ranked friend.
 * @param {{username: string, avatar: string}|undefined} profile - Cached public identity.
 * @param {number} [place=0] - Podium place (1 to 3), 0 for an honourable mention.
 * @param {boolean} [honor=false] - True for the 4th and 5th rows.
 * @returns {HTMLElement} The card.
 */
function buildFriendCard(entry, profile, place = 0, honor = false) {
  const card = document.createElement('div');
  card.className = honor ? 'recap-honor' : 'recap-podium__slot';
  if (place > 0) card.dataset.place = String(place);

  const person = document.createElement('div');
  person.className = 'recap-friend';

  const avatar = document.createElement('span');
  avatar.className = 'recap-friend__avatar';
  const name = profile?.username || i18n.t('recap.friends.unknown');
  const initial = document.createElement('span');
  initial.className = 'recap-friend__initial';
  initial.textContent = (name || '?').slice(0, 1).toUpperCase();
  avatar.appendChild(initial);

  const path = safeSocialAssetPath(profile?.avatar);
  if (path !== '') {
    const image = document.createElement('img');
    image.className = 'recap-friend__photo';
    image.src = i18n.resolveImagePath(path);
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => image.remove());
    avatar.appendChild(image);
  }

  const label = document.createElement('span');
  label.className = 'recap-friend__name';
  label.textContent = name;

  const score = document.createElement('span');
  score.className = honor
    ? 'recap-friend__score recap-friend__score--inline'
    : 'recap-friend__score';
  score.textContent = honor
    ? i18n.t('recap.friends.honorScore', { xp: formatNumber(entry.xp) })
    : i18n.t('recap.friends.score', { xp: formatNumber(entry.xp) });

  person.append(avatar, label, score);
  card.appendChild(person);

  if (!honor && place > 0) {
    const step = document.createElement('span');
    step.className = 'recap-podium__step';
    step.setAttribute('aria-hidden', 'true');
    card.appendChild(step);
  }
  return card;
}

/**
 * Draws the five friends who gained the most friendship XP during the year.
 *
 * @param {Record<string, number>} friendXp - XP gained per friend, from the yearly baseline.
 * @param {number} nowMs - Trusted instant, used by the profile cache.
 * @param {Record<string, {username: string, avatar: string}>|null} [knownProfiles=null] - Public
 *   identities carried by a shared document, so a visitor needs no social read.
 * @returns {Promise<{entries: Array<{uuid: string, xp: number}>, profiles: Record<string, object>}>}
 *   The ranking and the public identities, reused by the share picture.
 */
async function renderFriends(friendXp, nowMs, knownProfiles = null) {
  const section = find('[data-recap-friends]');
  const podium = find('[data-recap-podium]');
  const honorsBlock = find('[data-recap-honors]');
  const honors = find('[data-recap-honors-list]');
  if (!section || !podium || !honorsBlock || !honors) {
    return { entries: [], profiles: {} };
  }

  const entries = Object.entries(friendXp ?? {})
    .map(([uuid, xp]) => ({ uuid, xp: Math.max(0, Math.trunc(Number(xp) || 0)) }))
    .filter((entry) => entry.xp > 0)
    .sort((left, right) => right.xp - left.xp)
    .slice(0, 5);

  podium.textContent = '';
  honors.textContent = '';
  honorsBlock.hidden = true;
  if (entries.length === 0) {
    section.hidden = true;
    return { entries: [], profiles: {} };
  }

  const profiles = knownProfiles ?? (await yearlyRecapManager.getFriendProfiles(
    entries.map((entry) => entry.uuid),
    nowMs
  ));
  section.hidden = false;

  const top = entries.slice(0, 3);
  // The center of the podium is the winner: DOM order is second, first, third, and CSS keeps that
  // reading order while the first place gets the tallest step.
  [top[1], top[0], top[2]].filter(Boolean).forEach((entry) => {
    const place = top.findIndex((candidate) => candidate.uuid === entry.uuid) + 1;
    podium.appendChild(buildFriendCard(entry, profiles[entry.uuid], place));
  });

  const rest = entries.slice(3);
  if (rest.length > 0) {
    honorsBlock.hidden = false;
    rest.forEach((entry) => {
      honors.appendChild(buildFriendCard(entry, profiles[entry.uuid], 0, true));
    });
  }
  return { entries, profiles };
}

/**
 * Reads whether the looping animations are enabled.
 *
 * @returns {boolean} True unless the player explicitly turned them off.
 */
function animationsEnabled() {
  try {
    return window.localStorage.getItem(ANIMATION_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

/**
 * Applies the animation preference to the page and its switch.
 *
 * @param {boolean} enabled - Whether the loops should run.
 * @returns {void}
 */
function applyAnimations(enabled) {
  document.documentElement.dataset.recapAnimations = enabled ? 'on' : 'off';
  const toggle = find('[data-recap-animations-toggle]');
  if (toggle) toggle.checked = enabled;
}

/**
 * Wires the bottom-right animation switch, on by default.
 *
 * @returns {void}
 */
function initAnimations() {
  const enabled = animationsEnabled();
  applyAnimations(enabled);
  const toggle = find('[data-recap-animations-toggle]');
  if (!toggle) return;
  toggle.addEventListener('change', () => {
    const next = toggle.checked;
    applyAnimations(next);
    try {
      window.localStorage.setItem(ANIMATION_STORAGE_KEY, next ? 'on' : 'off');
    } catch (error) {
      console.warn('[YearlyRecap] The animation preference could not be stored.', error);
    }
  });
}

/**
 * Reads whether the count-up introduction already played during this visit.
 *
 * The mark lives in `sessionStorage`: a reload keeps it, so refreshing the page does not replay the
 * introduction, while a new tab or a new browser session starts a new visit and plays it again.
 *
 * @returns {boolean} True when the introduction already played.
 */
function introSeenThisVisit() {
  try {
    return window.sessionStorage.getItem(INTRO_SEEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Remembers that the introduction played, for the rest of the visit.
 *
 * @returns {void}
 */
function markIntroSeen() {
  try {
    window.sessionStorage.setItem(INTRO_SEEN_STORAGE_KEY, '1');
  } catch (error) {
    console.warn('[YearlyRecap] The visit could not be remembered.', error);
  }
}

/**
 * Returns the count-up introduction, created on its first use.
 *
 * @returns {RecapIntro|null} The introduction, or null when the page has no overlay.
 */
function getRecapIntro() {
  if (recapIntro) return recapIntro;
  const root = find('[data-recap-intro]');
  if (!root) return null;
  recapIntro = new RecapIntro(root, { format: formatNumber });
  return recapIntro;
}

/**
 * Lists the statistics the introduction tells one by one, in the order the year is told.
 *
 * Each step carries a picture from the game assets and its own accent colour, so no two steps look
 * alike.
 *
 * @param {object|null} recap - Personal recap of the displayed year.
 * @returns {Array<{question: string, label: string, labelText?: string, value: number,
 *   image: string, invert?: boolean, accent: string}>} The steps, as translation keys, plain
 *   counts, asset paths and CSS colours.
 */
function personalIntroSteps(recap) {
  const counters = recap?.counters ?? {};
  const count = (value) => Math.max(0, Math.trunc(Number(value) || 0));
  // The best friend is the first of the ranking the page drew: its pseudo replaces the generic
  // label under the number.
  const best = state.friendEntries[0];
  const bestName = best ? state.friendProfiles[best.uuid]?.username ?? '' : '';
  return [
    {
      question: 'recap.intro.question.days',
      label: 'recap.personal.kpi.days',
      value: count(counters.days),
      image: 'assets/img/calendar.svg',
      // This icon is drawn black for the light surfaces: the overlay is always dark.
      invert: true,
      accent: '#67e8f9',
    },
    {
      question: 'recap.intro.question.blocks',
      label: 'recap.personal.kpi.blocks',
      value: count(counters.blocks),
      image: 'assets/img/minepick_dark.png',
      accent: '#ffb03b',
    },
    {
      question: 'recap.intro.question.boosters',
      label: 'recap.personal.boosters',
      value: count(counters.boosters),
      image: 'assets/img/booster.png',
      accent: '#4cc9f0',
    },
    {
      question: 'recap.intro.question.godpacks',
      label: 'recap.personal.kpi.godpacks',
      value: count(counters.godpacks),
      image: 'assets/img/bonus_booster_dark.png',
      accent: '#ffd166',
    },
    {
      question: 'recap.intro.question.picks',
      label: 'recap.personal.kpi.picks',
      value: count(counters.picks),
      image: 'assets/img/binders.png',
      // Black line art, like the calendar: it needs the inverted filter on the dark overlay.
      invert: true,
      accent: '#8bd17c',
    },
    {
      question: 'recap.intro.question.crafts',
      label: 'recap.personal.kpi.crafts',
      value: count(counters.crafts),
      image: 'assets/img/craft/empty_table.webp',
      accent: '#c7a17a',
    },
    {
      question: 'recap.intro.question.quests',
      label: 'recap.personal.kpi.quests',
      value: count(counters.quests),
      image: 'assets/img/trophy/default.webp',
      accent: '#ffd166',
    },
    {
      question: 'recap.intro.question.trades',
      label: 'recap.personal.kpi.trades',
      value: count(counters.trades),
      image: 'assets/img/wanderingtrader.png',
      accent: '#b388ff',
    },
    {
      question: 'recap.intro.question.likes',
      label: 'recap.personal.kpi.likes',
      value: count(counters.likesSent),
      image: 'assets/img/heart.svg',
      accent: '#ff6a9c',
    },
    {
      question: 'recap.intro.question.cards',
      label: 'recap.personal.kpi.cards',
      value: count(counters.distinctCards),
      image: 'assets/img/card_back.webp',
      accent: '#7ee081',
    },
    {
      question: 'recap.intro.question.friend',
      label: 'recap.personal.kpi.friend',
      labelText: bestName,
      value: count(counters.bestfriendXp),
      image: 'assets/img/social.svg',
      invert: true,
      accent: '#ff9f6b',
    },
  ];
}

/**
 * Plays the count-up introduction over the personal tab.
 *
 * @param {object|null} recap - Recap to tell.
 * @returns {Promise<void>} Resolves once the page is revealed.
 */
async function playPersonalIntro(recap) {
  const intro = getRecapIntro();
  if (!intro || !recap) return;
  // The switch of the dock also mutes the introduction: a player who asked for calm gets the page
  // directly. The chart is still available from the Replay button, which then prints each value.
  await intro.play(personalIntroSteps(recap), {
    year: state.year,
    animate: animationsEnabled(),
  });
}

/**
 * Starts the opening introduction, once per visit and for the local account only.
 *
 * A shared link is someone else's recap, so its visitor gets the page and no introduction. A player
 * who turned the animations off keeps the page as it is; the Replay button still tells the year,
 * without motion.
 *
 * @param {object|null} recap - Personal recap to tell.
 * @returns {void}
 */
function startIntroOnce(recap) {
  if (state.sharedUser !== null || !animationsEnabled() || introSeenThisVisit()) return;
  if (!getRecapIntro()) return;
  markIntroSeen();
  void playPersonalIntro(recap);
}

/**
 * Shows the Replay button of the dock only for the local account, and only when the personal tab has
 * something to tell.
 *
 * @returns {void}
 */
function updateReplayButton() {
  const button = find('[data-recap-replay]');
  if (!button) return;
  // A shared link is someone else's recap: the visitor is never offered its introduction.
  button.hidden = state.sharedUser !== null || !state.personalData?.recap;
}

/**
 * Wires the Replay button of the dock.
 *
 * @returns {void}
 */
function initReplayButton() {
  const button = find('[data-recap-replay]');
  if (!button) return;
  button.addEventListener('click', () => {
    if (state.sharedUser !== null || !state.personalData?.recap) return;
    void playPersonalIntro(state.personalData.recap);
  });
  updateReplayButton();
}

/**
 * Returns the avatar path of a stored profile.
 *
 * @param {object|null} profile - Stored profile.
 * @returns {string} The icon path, the legacy photo URL, or an empty string.
 */
function profileAvatarPath(profile) {
  if (!profile) return '';
  if (typeof profile.icon === 'string' && profile.icon !== '') return profile.icon;
  return typeof profile.photo === 'string' ? profile.photo : '';
}

/**
 * Resolves the worn title in the active language.
 *
 * @returns {Promise<void>} Resolves once `state.profileTitle` is up to date.
 */
async function refreshProfileTitle() {
  const id = typeof state.profile?.title === 'string' ? state.profile.title.trim() : '';
  const fallback = typeof state.profile?.titleText === 'string' ? state.profile.titleText.trim() : '';
  if (id === '') {
    state.profileTitle = fallback;
    return;
  }
  try {
    const title = await titleManager.getTitle(id);
    state.profileTitle = title ? TitleManager.titleText(title, i18n.getLang()) : fallback;
  } catch (error) {
    console.warn(`[YearlyRecap] The title "${id}" could not be read.`, error);
    state.profileTitle = fallback;
  }
}

/**
 * Normalizes a frozen identity read from an archived year.
 *
 * Missing fields stay empty so the display and the share fall back to the current values. The
 * pseudo is never part of the identity.
 *
 * @param {unknown} raw - Identity carried by an archived recap.
 * @returns {{icon: string, photo: string, title: string, titleText: string,
 *   level: number|null, progress: number}|null} The identity, or null when it carries nothing.
 */
function normalizeFrozenIdentity(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const icon = typeof raw.icon === 'string' ? raw.icon.trim() : '';
  const photo = typeof raw.photo === 'string' ? raw.photo.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const titleText = typeof raw.titleText === 'string' ? raw.titleText.trim() : '';
  const level = Number.isInteger(raw.level) && raw.level > 0 ? raw.level : null;
  const progress = level === null
    ? 0
    : Math.max(0, Math.min(Number(raw.progress) || 0, 1));
  if (icon === '' && photo === '' && title === '' && titleText === '' && level === null) {
    return null;
  }
  return { icon, photo, title, titleText, level, progress };
}

/**
 * Resolves the frozen title in the active language.
 *
 * @returns {Promise<void>} Resolves once `state.frozenIdentity.titleText` is up to date.
 */
async function refreshFrozenTitle() {
  const frozen = state.frozenIdentity;
  if (!frozen || frozen.title === '') return;
  try {
    const title = await titleManager.getTitle(frozen.title);
    if (title) frozen.titleText = TitleManager.titleText(title, i18n.getLang());
  } catch (error) {
    console.warn(`[YearlyRecap] The title "${frozen.title}" could not be read.`, error);
  }
}

/**
 * Sets the frozen identity of the displayed year, then redraws the header.
 *
 * @param {unknown} raw - Identity of the displayed archived recap, or null.
 * @returns {Promise<void>} Resolves once the header is redrawn.
 */
async function setFrozenIdentity(raw) {
  state.frozenIdentity = normalizeFrozenIdentity(raw);
  await refreshFrozenTitle();
  renderProfileHeader();
}

/**
 * Returns the identity the header and the exported picture must show.
 *
 * The pseudo is always the current one. The avatar, the title and the level come from the frozen
 * identity of an archived year when present, and fall back to the current values otherwise.
 *
 * @returns {{avatar: string, titleText: string, level: object|null}} The displayed identity.
 */
function effectiveProfileIdentity() {
  const frozen = state.frozenIdentity;
  const frozenAvatar = frozen ? (frozen.icon || frozen.photo) : '';
  const avatar = frozenAvatar !== '' ? frozenAvatar : profileAvatarPath(state.profile);
  const frozenTitle = frozen && (frozen.title !== '' || frozen.titleText !== '')
    ? frozen.titleText
    : '';
  const titleText = frozenTitle !== '' ? frozenTitle : state.profileTitle;
  const level = frozen && frozen.level !== null
    ? { level: frozen.level, progress: frozen.progress }
    : state.level;
  return { avatar, titleText, level };
}

/**
 * Draws the profile header: avatar, level ring, pseudo and title.
 *
 * @returns {void}
 */
function renderProfileHeader() {
  const section = find('[data-recap-profile]');
  if (!section) return;
  if (!state.profile) {
    section.hidden = true;
    return;
  }

  const profile = state.profile;
  const display = effectiveProfileIdentity();
  const name = (typeof profile.name === 'string' ? profile.name.trim() : '') ||
    i18n.t('recap.profile.anonymous');
  const photo = display.avatar;
  const nameElement = find('[data-recap-profile-name]');
  const titleElement = find('[data-recap-profile-title]');
  const image = find('[data-recap-profile-photo]');
  const initial = find('[data-recap-profile-initial]');
  const ring = find('[data-recap-profile-ring]');
  const levelElement = find('[data-recap-profile-level]');

  if (nameElement) nameElement.textContent = name;
  if (titleElement) {
    titleElement.textContent = display.titleText;
    titleElement.hidden = display.titleText === '';
  }

  if (image && initial) {
    if (photo !== '') {
      if (image.getAttribute('src') !== photo) image.src = photo;
      image.alt = name;
      image.hidden = false;
      initial.hidden = true;
      image.onerror = () => {
        image.hidden = true;
        initial.hidden = false;
      };
    } else {
      image.hidden = true;
      image.removeAttribute('src');
      initial.hidden = false;
    }
    initial.textContent = name.slice(0, 1).toUpperCase();
  }

  const level = display.level;
  if (ring && levelElement) {
    if (level && Number.isInteger(level.level)) {
      const progress = Math.max(0, Math.min(Math.round((Number(level.progress) || 0) * 100), 100));
      ring.style.setProperty('--recap-level-progress', `${progress}%`);
      ring.setAttribute('role', 'img');
      ring.setAttribute('aria-label', i18n.t('recap.profile.level', { level: level.level }));
      levelElement.textContent = String(level.level);
      levelElement.hidden = false;
    } else {
      ring.style.setProperty('--recap-level-progress', '0%');
      ring.removeAttribute('role');
      ring.removeAttribute('aria-label');
      levelElement.hidden = true;
    }
  }

  section.hidden = false;
}

/**
 * Loads the profile and the level, then draws the header.
 *
 * @returns {Promise<void>} Resolves once the header is ready (a failure leaves it hidden).
 */
async function loadProfileHeader() {
  try {
    state.profile = await profileManager.getProfile();
  } catch (error) {
    console.warn('[YearlyRecap] The profile could not be read.', error);
    state.profile = { name: '', icon: '', photo: '', title: '' };
  }
  await refreshProfileTitle();
  try {
    const trophies = await trophyManager.getSummary();
    state.level = trophies.level ?? null;
  } catch (error) {
    console.warn('[YearlyRecap] The player level could not be read.', error);
    state.level = null;
  }
  renderProfileHeader();
}

/**
 * Fills the bottom-right language combobox.
 *
 * @returns {Promise<void>} Resolves once the options exist.
 */
async function initLanguageSelect() {
  const select = find('[data-recap-lang-select]');
  if (!select) return;
  let options = [];
  try {
    options = await i18n.getLanguageOptions();
  } catch (error) {
    console.warn('[YearlyRecap] The language options could not be read.', error);
    options = i18n.getAvailableLangs().map((code) => ({ code, label: code.toUpperCase() }));
  }
  select.textContent = '';
  options.forEach(({ code, label }) => {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = label;
    select.appendChild(option);
  });
  select.value = i18n.getLang() ?? '';
  select.addEventListener('change', () => {
    void changeLanguage(select.value);
  });
}

/**
 * Switches the recap language, then redraws every dynamic label.
 *
 * The choice is deliberately session-only: the page always opens in the language stored by the
 * MineCards account, and changing it here must not rewrite the game's own preference.
 *
 * @param {string} code - Language code.
 * @returns {Promise<void>} Resolves once the page is redrawn.
 */
async function changeLanguage(code) {
  if (!code || code === i18n.getLang()) return;
  const select = find('[data-recap-lang-select]');
  if (select) select.disabled = true;
  try {
    await i18n.setLang(code, { mirror: false });
    await refreshProfileTitle();
    await refreshFrozenTitle();
    renderProfileHeader();
    await renderYear();
    if (select) select.value = i18n.getLang() ?? code;
  } catch (error) {
    console.warn(`[YearlyRecap] The language "${code}" could not be applied.`, error);
  } finally {
    if (select) select.disabled = false;
  }
}

/**
 * Shows one status line above the panels.
 *
 * @param {string} message - Message to display (empty hides the line).
 * @returns {void}
 */
function showStatus(message) {
  const status = find('[data-recap-status]');
  if (!status) return;
  status.hidden = message === '';
  status.textContent = message;
}

/**
 * Stops the preview countdown, if one is running.
 *
 * @returns {void}
 */
function stopCountdown() {
  if (state.countdownTimer !== null) {
    window.clearInterval(state.countdownTimer);
    state.countdownTimer = null;
  }
}

/**
 * Formats a remaining duration as `JJ:HH:MM:SS`.
 *
 * @param {number} remainingMs - Milliseconds left.
 * @returns {string} The countdown text.
 */
function formatCountdown(remainingMs) {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(days)}:${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Starts the countdown to the real opening of a previewed year.
 *
 * The page reloads at zero so the first request of the open window is a normal load, with the
 * personal and global data of the year instead of a stale preview.
 *
 * @param {number} target - Opening instant, in milliseconds.
 * @returns {void}
 */
function startCountdown(target) {
  stopCountdown();
  const clock = find('[data-recap-countdown]');
  const tick = () => {
    const remaining = target - Date.now();
    if (clock) clock.textContent = formatCountdown(remaining);
    if (remaining <= 0) {
      stopCountdown();
      window.location.reload();
    }
  };
  tick();
  state.countdownTimer = window.setInterval(tick, 1000);
}

/**
 * Reads whether one year is inside its real window.
 *
 * @param {number} year - Year to test.
 * @returns {boolean} True when the data of the year may be shown.
 */
function isYearOpen(year) {
  if (!Number.isInteger(year) || !state.schedule) return false;
  const now = Date.now();
  const window = YearlyRecapManager.getWindowForYear(state.schedule, year);
  return now >= window.start && now <= window.end;
}

/**
 * Shows the preview of one year: the year and a timer, never a statistic.
 *
 * @param {number} year - Previewed year.
 * @returns {void}
 */
function showWait(year) {
  const wait = find('[data-recap-wait]');
  const tabs = find('.recap-tabs');
  const profile = find('[data-recap-profile]');
  const title = find('[data-recap-wait-title]');
  const text = find('[data-recap-wait-text]');
  const window = YearlyRecapManager.getWindowForYear(state.schedule, year);
  state.waiting = true;
  state.personalData = null;
  state.globalData = null;
  state.minecardsData = null;
  state.yearlyCodes = [];
  state.personalPeriod = null;
  state.friendEntries = [];
  state.friendProfiles = {};
  stopCountdown();
  if (wait) wait.hidden = false;
  if (tabs) tabs.hidden = true;
  // The pseudo, avatar and title are personal data too: the preview shows the year only.
  if (profile) profile.hidden = true;
  document.querySelectorAll('[data-recap-panel]').forEach((panel) => {
    panel.hidden = true;
  });
  setPeriod(null);
  if (title) title.textContent = i18n.t('recap.wait.title', { year });
  if (text) {
    text.textContent = i18n.t('recap.wait.text', {
      date: formatDay(new Date(window.start).toISOString().slice(0, 10)),
    });
  }
  updateDownloadButton();
  startCountdown(window.start);
}

/**
 * Leaves the preview state and restores the tabs and buttons.
 *
 * @returns {void}
 */
function hideWait() {
  if (!state.waiting) return;
  const wait = find('[data-recap-wait]');
  const tabs = find('.recap-tabs');
  const download = find('[data-recap-download]');
  state.waiting = false;
  stopCountdown();
  if (wait) wait.hidden = true;
  if (tabs) tabs.hidden = false;
  if (download) download.hidden = false;
  if (state.profile) renderProfileHeader();
  document.querySelectorAll('[data-recap-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.recapPanel !== state.tab;
  });
  updateDownloadButton();
}

/**
 * Reads the optional shared recipient and year from the page URL.
 *
 * @returns {{user: string, year: number|null}|null} The request, or null when the URL is not a
 *   valid share link. `year` is null when the parameter is absent and NaN when it is not a
 *   four-digit year: the resolver must be able to tell "no choice" from "invalid choice".
 */
function readSharedRequest() {
  const params = new URLSearchParams(window.location.search);
  const user = (params.get('user') ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(user)) {
    return null;
  }
  const rawYear = params.get('year') ?? params.get('yeah');
  if (rawYear === null) return { user, year: null };
  return { user, year: /^[0-9]{4}$/.test(rawYear) ? Number(rawYear) : Number.NaN };
}

/**
 * Enables the share button only when the active tab has data to export.
 *
 * @returns {void}
 */
function updateDownloadButton() {
  const button = find('[data-recap-download]');
  if (!button) return;
  const ready = !state.waiting && (
    state.tab === 'personal'
      ? Boolean(state.personalData)
      : state.tab === 'global'
        ? Boolean(state.globalData)
        : Boolean(state.minecardsData)
  );
  button.hidden = state.waiting;
  button.disabled = state.downloadBusy || !ready;
  button.setAttribute('aria-busy', String(state.downloadBusy));
  button.title = ready ? '' : i18n.t('recap.download.empty');
  if (!state.downloadBusy) {
    const label = button.querySelector('[data-i18n="recap.download.label"]');
    if (label) label.textContent = i18n.t('recap.download.label');
  }
  updateShareButton();
}

/**
 * Enables the public Share button only for a local personal recap.
 *
 * A visitor of a shared link can download the picture but cannot republish someone else's stats,
 * and the global tab has nothing private to publish, so the button is hidden or disabled there.
 *
 * @returns {void}
 */
function updateShareButton() {
  const button = find('[data-recap-share]');
  if (!button) return;
  const sharedVisitor = state.sharedUser !== null;
  // After 31 December the year is frozen: the archived page stays readable and downloadable, but
  // the Share button can no longer publish anything.
  const windowOpen = Boolean(
    state.schedule && YearlyRecapManager.canShareYear(state.schedule, state.year, Date.now())
  );
  const ready = !sharedVisitor && !state.waiting && windowOpen && state.tab === 'personal' &&
    Boolean(state.personalData) && Boolean(state.account);
  button.hidden = sharedVisitor || state.waiting;
  button.disabled = state.shareBusy || !ready;
  button.setAttribute('aria-busy', String(state.shareBusy));
  button.title = ready ? '' : i18n.t(windowOpen ? 'recap.share.empty' : 'recap.share.closed');
  const label = button.querySelector('[data-recap-share-label]');
  if (label) {
    label.textContent = i18n.t(state.shareBusy ? 'recap.share.loading' : 'recap.share.label');
  }
}

/**
 * Builds the complete stats document of the personal Share button.
 *
 * It carries what the page displays: the current pseudo, the year, the avatar, title and level of
 * the year (frozen ones for an archived year, else current), every counter and the ranked friends.
 * The worker adds its own year and timestamp.
 *
 * @returns {object|null} The document, or null when there is nothing to share.
 */
function buildSharedStats() {
  const recap = state.personalData?.recap;
  if (!recap || !state.account || state.personalData?.year !== state.year) return null;
  // Same builder as the background share at boot (`YearlyRecapManager`), so the Share button and
  // the automatic publication send the same document.
  return YearlyRecapManager.buildSharedStatsDocument({
    year: state.year,
    period: recap.period ?? null,
    counters: recap.counters ?? {},
    profile: state.profile ?? {},
    profileTitle: state.profileTitle,
    level: state.level ?? null,
    identity: state.frozenIdentity,
    friends: state.friendEntries.slice(0, 5).map((entry) => ({
      uuid: entry.uuid,
      name: state.friendProfiles[entry.uuid]?.username || i18n.t('recap.friends.unknown'),
      avatar: state.friendProfiles[entry.uuid]?.avatar || '',
      xp: entry.xp,
    })),
    stars: state.personalData?.stars,
  });
}

/**
 * Builds the public URL of one shared recap.
 *
 * `yeah` is the parameter written by the first version of the link; the page and the worker accept
 * it as an alias of `year`, so old links keep working.
 *
 * @param {string} uuid - Player UUID.
 * @param {number} year - Shared year.
 * @returns {string} The absolute URL to copy.
 */
function buildSharedUrl(uuid, year) {
  const url = new URL('blockyrecap.html', window.location.href);
  url.hash = '';
  url.searchParams.set('user', uuid);
  url.searchParams.set('yeah', String(year));
  return url.toString();
}

/**
 * Copies text with the asynchronous clipboard API, with a selection fallback.
 *
 * @param {string} text - Text to copy.
 * @returns {Promise<void>} Resolves once the browser accepted the copy.
 */
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('Clipboard unavailable');
}

/**
 * Publishes the active personal recap and copies its public link.
 *
 * @returns {Promise<void>} Resolves once the share is stored (or the error is shown).
 */
async function shareActiveRecap() {
  if (state.shareBusy) return;
  if (!state.schedule ||
    !YearlyRecapManager.canShareYear(state.schedule, state.year, Date.now())) {
    showStatus(i18n.t('recap.share.closed'));
    updateShareButton();
    return;
  }
  const stats = buildSharedStats();
  const uuid = typeof state.account?.uuid === 'string' ? state.account.uuid : '';
  if (!stats || uuid === '') {
    showStatus(i18n.t('recap.share.empty'));
    return;
  }

  state.shareBusy = true;
  updateShareButton();
  showStatus('');
  try {
    const authCode = await socialManager.ensureAuthCode();
    if (!authCode) {
      showStatus(i18n.t('recap.share.error'));
      return;
    }
    const answer = await yearlyRecapManager.sharePersonalRecap(
      uuid,
      authCode,
      state.year,
      stats
    );
    if (answer.status !== 'ok') {
      showStatus(i18n.t('recap.share.error'));
      return;
    }
    await copyText(buildSharedUrl(uuid, state.year));
    // The inline line stays for a reader coming back to the page; the toast is the immediate,
    // visible confirmation that the clipboard now holds the link.
    showStatus(i18n.t('recap.share.ready'));
    Toast.success('recap.share.copied');
  } catch (error) {
    console.error('[YearlyRecap] The recap could not be shared.', error);
    showStatus(i18n.t('recap.share.error'));
  } finally {
    state.shareBusy = false;
    updateShareButton();
  }
}

/**
 * Wires the Share button.
 *
 * @returns {void}
 */
function initShareButton() {
  const button = find('[data-recap-share]');
  if (!button) return;
  button.addEventListener('click', () => {
    void shareActiveRecap();
  });
  updateShareButton();
}

/**
 * Builds the data of the personal share picture.
 *
 * @returns {object|null} Export data, or null when the tab has nothing to export.
 */
function personalShareData() {
  const recap = state.personalData?.recap;
  if (!recap) return null;
  const profile = state.profile ?? {};
  const display = effectiveProfileIdentity();
  return {
    tab: 'personal',
    giftCodes: giftCodesForPage(state.yearlyCodes, state.year, 'perso'),
    year: state.year,
    period: recap.period ?? null,
    profile: {
      name: (typeof profile.name === 'string' ? profile.name.trim() : '') ||
        i18n.t('recap.profile.anonymous'),
      title: display.titleText || i18n.t('recap.profile.noTitle'),
      avatar: display.avatar,
    },
    level: display.level,
    counters: recap.counters ?? {},
    // The five friends of the page: the podium takes the first three, the honourable mentions the
    // two others. The public avatar travels with each one so the picture shows the same photos as
    // the page; an older shared document without profiles falls back to the initial of the name.
    friends: state.friendEntries.slice(0, 5).map((entry) => {
      const identity = state.friendProfiles[entry.uuid] ?? null;
      const path = safeSocialAssetPath(identity?.avatar);
      return {
        name: identity?.username || i18n.t('recap.friends.unknown'),
        xp: entry.xp,
        avatar: path === '' ? '' : i18n.resolveImagePath(path),
      };
    }),
  };
}

/**
 * Builds the data of the global share picture.
 *
 * @returns {object|null} Export data, or null when the tab has nothing to export.
 */
function globalShareData() {
  const recap = state.globalData;
  if (!recap) return null;
  return {
    tab: 'global',
    year: state.year,
    period: recap.period && recap.period.from && recap.period.to
      ? { from: recap.period.from, to: previousDay(recap.period.to) }
      : null,
    recap,
    blockNames: state.globalBlockNames,
    giftCodes: giftCodesForPage(state.yearlyCodes, state.year, 'global'),
  };
}

/**
 * Builds the data of the Minecards share picture.
 *
 * @returns {object|null} Export data, or null when the tab has nothing to export.
 */
function minecardsShareData() {
  const data = state.minecardsData;
  if (!data || data.year !== state.year) return null;
  const giftCodes = giftCodesForPage(state.yearlyCodes, state.year, 'minecards');
  return minecardsSharePayload(data, state.year, giftCodes);
}

/**
 * Renders and downloads the picture of the active tab.
 *
 * @returns {Promise<void>} Resolves once the download started (or the error is shown).
 */
async function downloadActiveRecap() {
  if (state.downloadBusy) return;
  const data = state.tab === 'personal'
    ? personalShareData()
    : state.tab === 'global'
      ? globalShareData()
      : minecardsShareData();
  if (!data) {
    showStatus(i18n.t('recap.download.empty'));
    return;
  }

  state.downloadBusy = true;
  updateDownloadButton();
  const button = find('[data-recap-download]');
  const label = button?.querySelector('[data-i18n="recap.download.label"]');
  if (label) label.textContent = i18n.t('recap.download.loading');
  showStatus('');
  try {
    const blob = await buildRecapShareImage(data);
    saveRecapImage(blob, recapImageFileName(data));
    showStatus(i18n.t('recap.download.ready'));
  } catch (error) {
    console.error('[YearlyRecap] The share image could not be created.', error);
    showStatus(i18n.t('recap.download.error'));
  } finally {
    state.downloadBusy = false;
    updateDownloadButton();
  }
}

/**
 * Wires the download button.
 *
 * @returns {void}
 */
function initDownloadButton() {
  const button = find('[data-recap-download]');
  if (!button) return;
  button.addEventListener('click', () => {
    void downloadActiveRecap();
  });
  updateDownloadButton();
}

/**
 * Renders a list of labeled bars.
 *
 * @param {HTMLElement|null} container - Bar list.
 * @param {Array<{label: string, value: number, rarity?: number}>} entries - Bars, already sorted.
 * @param {string} emptyKey - Translation shown when there is nothing to draw.
 * @returns {void}
 */
function renderBars(container, entries, emptyKey) {
  if (!container) return;
  container.textContent = '';
  if (entries.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'recap-empty';
    empty.textContent = i18n.t(emptyKey);
    container.appendChild(empty);
    return;
  }

  const max = Math.max(...entries.map((entry) => entry.value), 1);
  entries.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'recap-bar';
    if (Number.isInteger(entry.rarity)) row.dataset.rarity = String(entry.rarity);

    const header = document.createElement('div');
    header.className = 'recap-bar__header';
    const label = document.createElement('span');
    label.className = 'recap-bar__label';
    label.textContent = entry.label;
    const value = document.createElement('span');
    value.className = 'recap-bar__value';
    value.textContent = formatNumber(entry.value);
    header.append(label, value);

    const track = document.createElement('div');
    track.className = 'recap-bar__track';
    const fill = document.createElement('div');
    fill.className = 'recap-bar__fill';
    fill.style.width = `${Math.max(2, (entry.value / max) * 100)}%`;
    track.appendChild(fill);

    row.append(header, track);
    container.appendChild(row);
  });
}

/**
 * Turns a `{ rarity: count }` map into sorted bar entries.
 *
 * @param {Record<string, number>} map - Counts per rarity.
 * @returns {Array<{label: string, value: number, rarity: number}>} The bars, highest first.
 */
function rarityEntries(map) {
  return Object.entries(map ?? {})
    .map(([key, value]) => ({
      rarity: Number(key),
      label: getRarityLabel(Number(key), (translationKey) => i18n.t(translationKey)),
      value: Math.max(0, Math.trunc(Number(value) || 0)),
    }))
    .filter((entry) => Number.isInteger(entry.rarity) && entry.value > 0)
    .sort((left, right) => right.value - left.value);
}

/**
 * Turns a `{ setId: count }` map into sorted bar entries.
 *
 * @param {Record<string, number>} map - Counts per extension.
 * @returns {Array<{label: string, value: number}>} The bars, highest first.
 */
function setEntries(map) {
  return Object.entries(map ?? {})
    .map(([id, value]) => ({
      label: setNames.get(id) ?? id,
      value: Math.max(0, Math.trunc(Number(value) || 0)),
    }))
    .filter((entry) => entry.value > 0)
    .sort((left, right) => right.value - left.value);
}

/**
 * Turns a `{ blockId: count }` map into sorted bar entries.
 *
 * @param {Record<string, number>} map - Counts per block kind.
 * @param {Map<string, string>} names - Block id -> localized name.
 * @returns {Array<{label: string, value: number}>} The bars, highest first.
 */
function blockEntries(map, names) {
  return Object.entries(map ?? {})
    .map(([id, value]) => {
      const fallback = id.split('.').pop() || id;
      const label = names.get(id) ?? fallback.charAt(0).toUpperCase() + fallback.slice(1);
      return { label, value: Math.max(0, Math.trunc(Number(value) || 0)) };
    })
    .filter((entry) => entry.value > 0)
    .sort((left, right) => right.value - left.value);
}

/**
 * Shows a gate (closed page or missing account) and hides the seasonal content.
 *
 * @param {'closed'|'noAccount'|'sharedMissing'} kind - Why the page cannot show a recap.
 * @returns {void}
 */
function showGate(kind) {
  const season = find('[data-recap-season]');
  const gate = find('[data-recap-gate]');
  const title = find('[data-recap-gate-title]');
  const text = find('[data-recap-gate-text]');
  const cta = find('[data-recap-gate-cta]');
  if (season) season.hidden = true;
  if (gate) gate.hidden = false;

  if (kind === 'noAccount') {
    if (title) title.textContent = i18n.t('recap.noAccount.title');
    if (text) text.textContent = i18n.t('recap.noAccount.text');
    if (cta) cta.textContent = i18n.t('recap.noAccount.cta');
    return;
  }

  if (kind === 'sharedMissing') {
    if (title) title.textContent = i18n.t('recap.shared.missingTitle');
    if (text) text.textContent = i18n.t('recap.shared.missingText');
    if (cta) cta.textContent = i18n.t('recap.noAccount.cta');
    return;
  }

  const now = Date.now();
  const currentYear = new Date(now).getUTCFullYear();
  const year = Math.max(currentYear, state.schedule?.firstYear ?? currentYear);
  const window = YearlyRecapManager.getWindowForYear(state.schedule, year);
  if (title) title.textContent = i18n.t('recap.closed.title');
  if (text) {
    text.textContent = i18n.t('recap.closed.text', {
      start: formatDay(new Date(window.start).toISOString().slice(0, 10)),
      end: formatDay(new Date(window.end).toISOString().slice(0, 10)),
    });
  }
  if (cta) cta.textContent = i18n.t('recap.closed.cta');
}


/**
 * Draws the set statistics of the Minecards tab: new sets and new cards, then for each set its
 * cards by rarity and by layout.
 *
 * @param {Array<object>} sets - Sets released in the selected year.
 * @returns {void}
 */
function renderMinecardsSets(sets) {
  const kpis = find('[data-recap-minecards-kpis]');
  if (kpis) {
    const totalCards = totalCardsOfSets(sets);
    kpis.textContent = '';
    kpis.append(
      buildKpi(i18n.t('recap.minecards.kpi.sets'), sets.length),
      buildKpi(i18n.t('recap.minecards.kpi.cards'), totalCards)
    );
  }

  const container = find('[data-recap-minecards-sets]');
  if (!container) return;
  container.textContent = '';
  if (sets.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'recap-empty';
    empty.textContent = i18n.t('recap.minecards.sets.empty');
    container.appendChild(empty);
    return;
  }

  sets.forEach((set) => {
    const article = document.createElement('article');
    article.className = 'recap-set';

    const header = document.createElement('header');
    header.className = 'recap-set__header';
    const title = document.createElement('h3');
    title.className = 'recap-set__name';
    title.textContent = set.name;
    const id = document.createElement('span');
    id.className = 'recap-set__id';
    id.textContent = set.id;
    const meta = document.createElement('p');
    meta.className = 'recap-set__meta';
    meta.textContent = `${i18n.t('recap.minecards.sets.released', {
      date: formatDay(set.releaseDate),
    })} · ${i18n.t('recap.minecards.sets.cards', { count: formatNumber(set.total) })}`;
    header.append(title, id, meta);

    const groups = document.createElement('div');
    groups.className = 'recap-set__groups';

    const rarityGroup = document.createElement('section');
    rarityGroup.className = 'recap-set__group';
    const rarityTitle = document.createElement('h4');
    rarityTitle.className = 'recap-set__group-title';
    rarityTitle.textContent = i18n.t('recap.minecards.rarityTitle');
    const rarityList = document.createElement('div');
    rarityList.className = 'recap-bars';
    const rarityRows = rarityBars(set.rarity, (key) => i18n.t(key));
    renderBars(rarityList, rarityRows, 'recap.minecards.sets.empty');
    rarityGroup.append(rarityTitle, rarityList);

    const layoutGroup = document.createElement('section');
    layoutGroup.className = 'recap-set__group';
    const layoutTitle = document.createElement('h4');
    layoutTitle.className = 'recap-set__group-title';
    layoutTitle.textContent = i18n.t('recap.minecards.layoutTitle');
    const layoutList = document.createElement('div');
    layoutList.className = 'recap-bars';
    const layoutRows = layoutBars(set.layouts, (key) => i18n.t(key));
    renderBars(layoutList, layoutRows, 'recap.minecards.sets.empty');
    layoutGroup.append(layoutTitle, layoutList);

    groups.append(rarityGroup, layoutGroup);
    article.append(header, groups);
    container.appendChild(article);
  });
}

/**
 * Draws the community favourite cards: the first one built dynamically, the four others as images.
 *
 * @param {Array<object>} favorites - Ranked favourite cards.
 * @returns {void}
 */
function renderMinecardsFavorites(favorites) {
  const container = find('[data-recap-minecards-favorites]');
  if (!container) return;
  container.textContent = '';
  if (favorites.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'recap-empty';
    empty.textContent = i18n.t('recap.minecards.favorites.empty');
    container.appendChild(empty);
    return;
  }

  const [top, ...others] = favorites;
  const feature = document.createElement('article');
  feature.className = 'recap-favorite-feature';

  const cardBox = document.createElement('div');
  cardBox.className = 'recap-favorite-feature__card';
  if (top.card) {
    const print = new CardPrint();
    print.className = 'recap-favorite-feature__print';
    print.setCard(top.card, { lang: i18n.getLang() });
    cardBox.appendChild(print);
  } else if (top.image) {
    const image = document.createElement('img');
    image.className = 'recap-favorite-feature__image';
    image.src = top.image;
    image.alt = top.name;
    image.decoding = 'async';
    cardBox.appendChild(image);
  } else {
    const fallback = document.createElement('span');
    fallback.className = 'recap-favorite__fallback';
    fallback.textContent = top.name;
    cardBox.appendChild(fallback);
  }

  const info = document.createElement('div');
  info.className = 'recap-favorite-feature__info';
  const badge = document.createElement('span');
  badge.className = 'recap-favorite__rank';
  badge.textContent = i18n.t('recap.minecards.favorites.rank', { rank: top.rank });
  const name = document.createElement('h3');
  name.className = 'recap-favorite-feature__name';
  name.textContent = top.name;
  const meta = document.createElement('p');
  meta.className = 'recap-favorite-feature__meta';
  meta.textContent = favoriteMetaText(top, (key) => i18n.t(key));
  info.append(badge, name, meta);
  feature.append(cardBox, info);
  container.appendChild(feature);

  if (others.length === 0) return;
  const grid = document.createElement('div');
  grid.className = 'recap-favorites';
  others.forEach((favorite) => {
    const figure = document.createElement('figure');
    figure.className = 'recap-favorite';
    const art = document.createElement('div');
    art.className = 'recap-favorite__art';
    if (favorite.image) {
      const image = document.createElement('img');
      image.className = 'recap-favorite__image';
      image.src = favorite.image;
      image.alt = favorite.name;
      image.loading = 'lazy';
      image.decoding = 'async';
      art.appendChild(image);
    } else {
      const fallback = document.createElement('span');
      fallback.className = 'recap-favorite__fallback';
      fallback.textContent = favorite.name;
      art.appendChild(fallback);
    }
    const caption = document.createElement('figcaption');
    caption.className = 'recap-favorite__caption';
    const rank = document.createElement('span');
    rank.className = 'recap-favorite__rank';
    rank.textContent = i18n.t('recap.minecards.favorites.rank', { rank: favorite.rank });
    const label = document.createElement('span');
    label.className = 'recap-favorite__name';
    label.textContent = favorite.name;
    label.title = favorite.name;
    caption.append(rank, label);
    figure.append(art, caption);
    grid.appendChild(figure);
  });
  container.appendChild(grid);
}

/**
 * Draws the developer corner: major versions, important changes with their totals, patch versions
 * and important patch notes with their totals.
 *
 * @param {object} dev - Developer block built from the changelog.
 * @returns {void}
 */
function renderMinecardsDev(dev) {
  const container = find('[data-recap-minecards-dev]');
  if (!container) return;
  container.textContent = '';
  const entries = devCards(dev, (key) => i18n.t(key), formatNumber);
  entries.forEach((entry) => {
    const card = document.createElement('article');
    card.className = 'recap-minecards__dev-card';
    const value = document.createElement('strong');
    value.className = 'recap-minecards__dev-value';
    value.textContent = entry.value;
    const label = document.createElement('span');
    label.className = 'recap-minecards__dev-label';
    label.textContent = entry.label;
    card.append(value, label);
    if (entry.hint) {
      const hint = document.createElement('span');
      hint.className = 'recap-minecards__dev-hint';
      hint.textContent = entry.hint;
      card.appendChild(hint);
    }
    container.appendChild(card);
  });
}

/**
 * Draws the timeline of the major versions of the year. Each button opens the version popup.
 *
 * @param {Array<object>} timeline - Timeline entries, oldest first.
 * @returns {void}
 */
function renderMinecardsTimeline(timeline) {
  const list = find('[data-recap-minecards-timeline]');
  const empty = find('[data-recap-minecards-timeline-empty]');
  if (!list) return;
  list.textContent = '';
  if (empty) {
    empty.hidden = timeline.length > 0;
    if (timeline.length === 0) empty.textContent = i18n.t('recap.minecards.timeline.empty');
  }
  timeline.forEach((entry) => {
    const item = document.createElement('li');
    item.className = 'recap-timeline__entry';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'recap-timeline__button';
    const dot = document.createElement('span');
    dot.className = 'recap-timeline__dot';
    dot.setAttribute('aria-hidden', 'true');
    const content = document.createElement('span');
    content.className = 'recap-timeline__content';
    const title = document.createElement('span');
    title.className = 'recap-timeline__name';
    title.textContent = entry.title || entry.version;
    const date = document.createElement('span');
    date.className = 'recap-timeline__date';
    date.textContent = formatDay(entry.date);
    content.append(title, date);
    button.append(dot, content);
    button.addEventListener('click', () => openVersionModal(entry, button));
    item.appendChild(button);
    list.appendChild(item);
  });
}

/**
 * Opens the popup of one major version and lists its important changes (patch notes excluded).
 *
 * @param {object} entry - Timeline entry of the version.
 * @param {HTMLElement|null} [trigger=null] - Element focused when the popup closes.
 * @returns {void}
 */
function openVersionModal(entry, trigger = null) {
  const modal = find('[data-recap-version-modal]');
  if (!modal) return;
  versionModalReturnFocus = trigger ?? document.activeElement;
  const version = modal.querySelector('[data-recap-version-modal-version]');
  const title = modal.querySelector('[data-recap-version-modal-title]');
  const date = modal.querySelector('[data-recap-version-modal-date]');
  const list = modal.querySelector('[data-recap-version-modal-list]');
  if (version) {
    version.textContent = i18n.t('recap.minecards.version.eyebrow', { version: entry.version });
  }
  if (title) title.textContent = entry.title || entry.version;
  if (date) date.textContent = formatDay(entry.date);
  if (list) {
    list.textContent = '';
    const notes = Array.isArray(entry.importantNotes) ? entry.importantNotes : [];
    if (notes.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'recap-modal__empty';
      empty.textContent = i18n.t('recap.minecards.version.empty');
      list.appendChild(empty);
    } else {
      notes.forEach((note) => {
        const item = document.createElement('li');
        item.className = 'recap-modal__item';
        item.textContent = note.text;
        list.appendChild(item);
      });
    }
  }
  modal.hidden = false;
  modal.classList.add('is-open');
  const close = modal.querySelector('.recap-modal__close');
  if (close instanceof HTMLElement) close.focus();
}

/**
 * Closes the version popup and gives the focus back to its timeline button.
 *
 * @returns {void}
 */
function closeVersionModal() {
  const modal = find('[data-recap-version-modal]');
  if (!modal || modal.hidden) return;
  modal.classList.remove('is-open');
  modal.hidden = true;
  const target = versionModalReturnFocus;
  versionModalReturnFocus = null;
  if (target instanceof HTMLElement && target.isConnected) target.focus();
}

/**
 * Wires the version popup close button, backdrop and Escape key.
 *
 * @returns {void}
 */
function initVersionModal() {
  const modal = find('[data-recap-version-modal]');
  if (!modal) return;
  modal.addEventListener('click', (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest('[data-recap-version-close]')) {
      closeVersionModal();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modal.hidden) closeVersionModal();
  });
}

/**
 * Renders the Minecards tab of one year: sets and cards, favourite cards, developer corner,
 * major-version timeline and the panel's gift code.
 *
 * @param {number} year - Selected year.
 * @returns {Promise<void>} Resolves once the panel is drawn (or the error is shown).
 */
async function renderMinecards(year, generation = state.renderGeneration) {
  if (!Number.isInteger(year) || !isCurrentYear(year, generation)) return;
  const status = find('[data-recap-minecards-status]');
  const kpis = find('[data-recap-minecards-kpis]');
  const setsContainer = find('[data-recap-minecards-sets]');
  const favoritesSection = find('[data-recap-minecards-favorites-section]');
  const favoritesContainer = find('[data-recap-minecards-favorites]');
  const devSection = find('[data-recap-minecards-dev-section]');
  const devContainer = find('[data-recap-minecards-dev]');
  const timelineSection = find('[data-recap-minecards-timeline-section]');
  const timelineList = find('[data-recap-minecards-timeline]');
  const timelineEmpty = find('[data-recap-minecards-timeline-empty]');

  state.minecardsData = null;
  updateDownloadButton();
  if (kpis) kpis.textContent = '';
  if (status) {
    status.hidden = true;
    status.textContent = '';
  }
  if (setsContainer) setsContainer.textContent = '';
  if (favoritesContainer) favoritesContainer.textContent = '';
  if (devContainer) devContainer.textContent = '';
  if (timelineList) timelineList.textContent = '';
  if (timelineEmpty) timelineEmpty.hidden = true;
  [favoritesSection, devSection, timelineSection].forEach((section) => {
    if (section) section.hidden = true;
  });
  if (state.tab === 'minecards') setPeriod(yearPeriod(year));

  try {
    const [sets, favorites, versions] = await Promise.all([
      buildMinecardsSets(year),
      buildMinecardsFavorites(year),
      configLoader.getChangelog().catch((error) => {
        console.warn('[YearlyRecap] The changelog could not be read.', error);
        return [];
      }),
    ]);
    if (!isCurrentYear(year, generation)) return;
    const dev = buildMinecardsDev(versions, year, i18n.getLang() ?? 'fr');
    state.minecardsData = { year, sets, favorites, dev };
    renderMinecardsSets(sets);
    if (favoritesSection) favoritesSection.hidden = false;
    renderMinecardsFavorites(favorites);
    if (devSection) devSection.hidden = false;
    renderMinecardsDev(dev);
    if (timelineSection) timelineSection.hidden = false;
    renderMinecardsTimeline(dev.timeline);
    updateDownloadButton();
  } catch (error) {
    if (!isCurrentYear(year, generation)) return;
    console.error('[YearlyRecap] The Minecards recap could not be loaded.', error);
    if (status) {
      status.hidden = false;
      status.textContent = i18n.t('recap.minecards.error');
    }
    updateDownloadButton();
  }
}

/**
 * Draws the gift code block of every recap panel for the selected year.
 *
 * @param {number} year - Selected year.
 * @returns {Promise<void>} Resolves once every block is drawn.
 */
async function renderGiftCodes(year, generation = state.renderGeneration) {
  const entries = await loadYearlyRecapCodes();
  if (!isCurrentYear(year, generation)) return;
  state.yearlyCodes = Array.isArray(entries) ? entries : [];
  document.querySelectorAll('[data-recap-gift]').forEach((slot) => {
    const pageKey = recapPageKey(slot.dataset.recapGift);
    slot.textContent = '';
    const codes = giftCodesForPage(state.yearlyCodes, year, pageKey);
    if (codes.length === 0) {
      slot.hidden = true;
      return;
    }
    slot.hidden = false;
    codes.forEach((code) => {
      const row = document.createElement('div');
      row.className = 'recap-gift__row';
      const label = document.createElement('span');
      label.className = 'recap-gift__label';
      label.textContent = i18n.t('recap.gift.label');
      const value = document.createElement('code');
      value.className = 'recap-gift__code';
      value.textContent = code;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recap-gift__copy';
      button.textContent = i18n.t('recap.gift.copy');
      button.setAttribute('aria-label', i18n.t('recap.gift.copyAria', { code }));
      button.addEventListener('click', async () => {
        try {
          await copyText(code);
          button.textContent = i18n.t('recap.gift.copied');
          Toast.success('recap.gift.copied');
          window.setTimeout(() => {
            if (button.isConnected) button.textContent = i18n.t('recap.gift.copy');
          }, 1800);
        } catch (error) {
          console.warn('[YearlyRecap] The gift code could not be copied.', error);
        }
      });
      row.append(label, value, button);
      slot.appendChild(row);
    });
  });
}

/**
 * Switches the visible tab.
 *
 * @param {'personal'|'global'|'minecards'} tab - Requested tab.
 * @returns {void}
 */
function setTab(tab) {
  if (state.waiting) return;
  state.tab = tab === 'global' ? 'global' : tab === 'minecards' ? 'minecards' : 'personal';
  document.querySelectorAll('[data-recap-tab]').forEach((button) => {
    const active = button.dataset.recapTab === state.tab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('[data-recap-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.recapPanel !== state.tab;
  });
  setPeriod(
    state.tab === 'personal'
      ? state.personalPeriod
      : state.tab === 'minecards'
        ? yearPeriod(state.year)
        : null
  );
  updateDownloadButton();
  if (state.tab === 'global') void renderGlobal(state.year);
  if (state.tab === 'minecards') void renderMinecards(state.year);
}

/**
 * Renders the personal tab of a shared link, without a local account.
 *
 * The public document carries everything the page displays, so the visitor only needs the worker
 * read. Its profile replaces the local one for the header; the regular drawing code then runs with
 * the shared counters and friend identities.
 *
 * @param {number} year - Shared year.
 * @returns {Promise<void>} Resolves once the panel is drawn.
 */
async function renderSharedPersonal(year, generation = state.renderGeneration) {
  const highlight = find('.recap-highlight');
  const kpis = find('[data-recap-kpis]');
  const sections = find('.recap-sections');
  const friends = find('[data-recap-friends]');
  const empty = find('[data-recap-personal-empty]');
  const answer = await yearlyRecapManager.getSharedRecap(state.sharedUser, year);
  if (!isCurrentYear(year, generation)) return;
  state.frozenIdentity = null;
  if (answer.status !== 'ok') {
    state.profile = null;
    state.level = null;
    state.profileTitle = '';
    renderProfileHeader();
    if (highlight) highlight.hidden = true;
    if (kpis) kpis.textContent = '';
    if (sections) sections.hidden = true;
    if (friends) friends.hidden = true;
    setPeriod(null);
    if (empty) {
      empty.hidden = false;
      empty.textContent = i18n.t(
        answer.status === 'missing' ? 'recap.shared.missing' : 'recap.shared.error'
      );
    }
    updateDownloadButton();
    return;
  }

  const stats = answer.stats ?? {};
  const profile = stats.profile && typeof stats.profile === 'object' ? stats.profile : {};
  state.profile = {
    name: typeof profile.name === 'string' ? profile.name : '',
    icon: typeof profile.icon === 'string' ? profile.icon : '',
    photo: typeof profile.photo === 'string' ? profile.photo : '',
    title: typeof profile.title === 'string' ? profile.title : '',
    titleText: typeof profile.titleText === 'string' ? profile.titleText : '',
  };
  state.level = Number.isInteger(profile.level)
    ? { level: profile.level, progress: Number(profile.progress) || 0 }
    : null;
  await refreshProfileTitle();
  if (!isCurrentYear(year, generation)) return;
  renderProfileHeader();

  const counters = YearlyRecapManager.normalizeCounters(stats.counters);
  const friendXp = {};
  const profiles = {};
  (Array.isArray(stats.friends) ? stats.friends : []).slice(0, 5).forEach((friend, index) => {
    if (!friend || typeof friend !== 'object') return;
    const uuid = typeof friend.uuid === 'string' && friend.uuid.trim() !== ''
      ? friend.uuid.trim()
      : `shared-${index}`;
    const xp = Math.max(0, Math.trunc(Number(friend.xp) || 0));
    if (xp > 0) friendXp[uuid] = xp;
    profiles[uuid] = {
      username: typeof friend.name === 'string' ? friend.name : '',
      avatar: typeof friend.avatar === 'string' ? safeSocialAssetPath(friend.avatar) : '',
    };
  });
  counters.friendXp = friendXp;
  const period = stats.period && typeof stats.period.from === 'string' &&
    typeof stats.period.to === 'string'
    ? { from: stats.period.from, to: stats.period.to }
    : null;
  await renderPersonal(
    year,
    {
      recap: { year, source: 'shared', counters, period },
      stars: Math.max(0, Math.trunc(Number(stats.stars) || 0)),
      profiles,
    },
    generation
  );
}

/**
 * Renders the personal tab of one year.
 *
 * @param {number} year - Selected year.
 * @param {{recap: object, stars?: number, profiles?: Record<string, object>}|null} [provided=null] -
 *   A shared document to draw instead of the local save.
 * @returns {Promise<void>} Resolves once the panel is drawn.
 */
/**
 * Marks one year's own recap as opened, which unlocks its Blocky Recap trophy.
 *
 * Only the account's own recap counts: a shared link shows another player's year and a preview year
 * shows a countdown, not a recap. The trophy is persisted silently, like every trophy reached
 * outside the game (see `TrophyManager.getSummary`); the header level is refreshed when the year
 * was recorded for the first time.
 *
 * @param {number} year - Recap year displayed by the page.
 * @returns {Promise<void>} Resolves once the year is recorded and the trophy evaluated.
 */
async function markRecapOpened(year) {
  if (state.sharedUser || !state.account || !Number.isInteger(year)) return;
  try {
    const changed = await yearlyRecapManager.recordOpenedYear(year);
    if (!changed) return;
    const summary = await trophyManager.getSummary();
    state.level = summary.level ?? null;
    renderProfileHeader();
  } catch (error) {
    console.warn('[YearlyRecap] The recap trophy could not be unlocked.', error);
  }
}

/**
 * Draws the personal tab of one year.
 *
 * @param {number} year - Selected year.
 * @param {object|null} [provided=null] - Recap already read by the caller, when any.
 * @param {number} [generation] - Render generation (guards stale asynchronous draws).
 * @returns {Promise<void>} Resolves once the tab is drawn.
 */
async function renderPersonal(year, provided = null, generation = state.renderGeneration) {
  if (!isCurrentYear(year, generation)) return;
  const highlight = find('.recap-highlight');
  const kpis = find('[data-recap-kpis]');
  const sections = find('.recap-sections');
  const friends = find('[data-recap-friends]');
  const empty = find('[data-recap-personal-empty]');
  state.personalData = null;
  updateReplayButton();
  state.friendEntries = [];
  state.friendProfiles = {};
  updateDownloadButton();

  if (provided === null && state.sharedUser) {
    await renderSharedPersonal(year, generation);
    return;
  }
  if (provided === null && !state.account) {
    if (highlight) highlight.hidden = true;
    if (kpis) kpis.textContent = '';
    if (sections) sections.hidden = true;
    if (friends) friends.hidden = true;
    setPeriod(null);
    if (empty) {
      empty.hidden = false;
      empty.textContent = i18n.t('recap.noAccount.personal');
    }
    return;
  }

  const now = Date.now();
  const recap = provided?.recap ?? await yearlyRecapManager.getPersonalRecap(year, {
    firstYear: state.schedule.firstYear,
    openYear: state.openYear,
    nowMs: now,
  });
  if (!isCurrentYear(year, generation)) return;
  state.personalPeriod = recap.period ?? null;

  // The avatar, the title and the level of an archived year are frozen beside its counters; the
  // pseudo stays the current one. Without frozen data the header keeps the current values.
  await setFrozenIdentity(provided === null ? recap.identity ?? null : null);
  if (!isCurrentYear(year, generation)) return;

  if (recap.source === 'before-account') {
    if (highlight) highlight.hidden = true;
    if (kpis) kpis.textContent = '';
    if (sections) sections.hidden = true;
    if (friends) friends.hidden = true;
    setPeriod(null);
    if (empty) {
      empty.hidden = false;
      const created = formatDay(String(recap.accountCreatedAt ?? '').slice(0, 10));
      empty.textContent = i18n.t('recap.personal.beforeAccount', { date: created, year });
    }
    return;
  }

  if (recap.source === 'missing') {
    if (highlight) highlight.hidden = true;
    if (kpis) kpis.textContent = '';
    if (sections) sections.hidden = true;
    if (friends) friends.hidden = true;
    setPeriod(null);
    if (empty) {
      empty.hidden = false;
      empty.textContent = i18n.t('recap.personal.unavailable');
    }
    return;
  }

  // The recap of this year is really displayed for the account: record the opening, and unlock
  // the Blocky Recap trophy that goes with it.
  await markRecapOpened(year);
  if (!isCurrentYear(year, generation)) return;

  const counters = recap.counters;
  setPeriod(recap.period);
  if (highlight) highlight.hidden = false;
  if (sections) sections.hidden = false;
  if (empty) {
    empty.hidden = true;
    empty.textContent = '';
  }

  const boosters = find('[data-recap-boosters]');
  if (boosters) boosters.textContent = formatNumber(counters.boosters);

  const side = find('[data-recap-highlight-side]');
  if (side) {
    side.textContent = '';
    [
      [i18n.t('recap.personal.kpi.blocks'), counters.blocks],
      [i18n.t('recap.personal.kpi.trades'), counters.trades],
      [i18n.t('recap.personal.kpi.godpacks'), counters.godpacks],
    ].forEach(([label, value]) => {
      const row = document.createElement('p');
      row.className = 'recap-highlight__row';
      const name = document.createElement('span');
      name.textContent = label;
      const amount = document.createElement('strong');
      amount.textContent = formatNumber(value);
      row.append(name, amount);
      side.appendChild(row);
    });
  }

  let stars = Math.max(0, Math.trunc(Number(provided?.stars) || 0));
  if (provided === null) {
    try {
      const tiers = await friendshipManager.getTiers();
      stars = friendshipManager.describeXp(counters.bestfriendXp, tiers).stars;
    } catch (error) {
      console.warn('[YearlyRecap] The friendship tiers could not be read.', error);
    }
  }

  if (kpis) {
    kpis.textContent = '';
    [
      ['recap.personal.kpi.blocks', counters.blocks],
      ['recap.personal.kpi.trades', counters.trades],
      ['recap.personal.kpi.likes', counters.likesSent],
      ['recap.personal.kpi.godpacks', counters.godpacks],
      ['recap.personal.kpi.cards', counters.distinctCards],
      ['recap.personal.kpi.draws', counters.draws],
      ['recap.personal.kpi.crafts', counters.crafts],
      ['recap.personal.kpi.quests', counters.quests],
      ['recap.personal.kpi.sparks', counters.sparksEarned],
      ['recap.personal.kpi.picks', counters.picks],
      ['recap.personal.kpi.days', counters.days],
      [
        'recap.personal.kpi.friend',
        stars > 0 ? i18n.t('recap.personal.stars', { stars }) : '0',
      ],
    ].forEach(([key, value]) => {
      kpis.appendChild(buildKpi(i18n.t(key), value));
    });
  }

  await loadSetNames();
  if (!isCurrentYear(year, generation)) return;
  renderBars(find('[data-recap-boosters-bars]'), setEntries(counters.boostersBySet), 'recap.personal.empty');
  renderBars(find('[data-recap-picks-bars]'), rarityEntries(counters.picksByRarity), 'recap.personal.empty');
  renderBars(find('[data-recap-trades-bars]'), rarityEntries(counters.tradesByRarity), 'recap.personal.empty');
  const ranking = await renderFriends(counters.friendXp, now, provided?.profiles ?? null);
  if (!isCurrentYear(year, generation)) return;
  state.friendEntries = ranking.entries;
  state.friendProfiles = ranking.profiles;
  state.personalData = { recap, stars, year };
  updateDownloadButton();
  updateReplayButton();

  startIntroOnce(recap);
}

/**
 * Renders the global tab of one year, from the precomputed worker row.
 *
 * @param {number} year - Selected year.
 * @returns {Promise<void>} Resolves once the panel is drawn.
 */
async function renderGlobal(year, generation = state.renderGeneration) {
  if (!Number.isInteger(year) || !isCurrentYear(year, generation)) return;
  const status = find('[data-recap-global-status]');
  const kpis = find('[data-recap-global-kpis]');
  const generated = find('[data-recap-global-generated]');
  const sections = [
    find('[data-recap-global-trades]'),
    find('[data-recap-global-boosters]'),
    find('[data-recap-global-picks]'),
    find('[data-recap-global-minepicks]'),
    find('[data-recap-global-blocks]'),
  ];

  state.globalData = null;
  state.globalBlockNames = new Map();
  updateDownloadButton();
  if (kpis) kpis.textContent = '';
  sections.forEach((container) => {
    if (container) container.textContent = '';
  });
  if (generated) generated.hidden = true;
  if (state.tab === 'global') setPeriod(null);

  let answer = state.globalCache.get(year);
  if (!answer) {
    state.globalCache.set(year, null);
    answer = await yearlyRecapManager.getGlobalRecap(year);
    if (!isCurrentYear(year, generation)) return;
    state.globalCache.set(year, answer);
  }

  if (!answer || answer.status !== 'ok') {
    if (status) {
      status.hidden = false;
      status.textContent = i18n.t(
        answer?.status === 'missing' ? 'recap.global.missing' : 'recap.global.error',
        { year }
      );
    }
    return;
  }

  if (status) {
    status.hidden = true;
    status.textContent = '';
  }

  const recap = answer.recap;
  state.globalData = recap;
  if (state.tab === 'global') {
    setPeriod(
      recap.period && recap.period.from && recap.period.to
        ? { from: recap.period.from, to: previousDay(recap.period.to) }
        : null
    );
  }
  const users = recap.users ?? {};
  const trades = recap.trades ?? {};
  const likes = recap.likes ?? {};
  const boosters = recap.boosters ?? {};
  const picks = recap.friendPicks ?? {};
  const minePicks = recap.minePicks && typeof recap.minePicks === 'object' ? recap.minePicks : null;
  const blocks = recap.blocks && typeof recap.blocks === 'object' ? recap.blocks : null;
  const points = recap.points && typeof recap.points === 'object' ? recap.points : null;
  const trophies = recap.trophies && typeof recap.trophies === 'object' ? recap.trophies : null;

  // The godpacks are a part of the booster total, not a seventh count: they are written in the
  // booster tile, like the line under the grid of the exported picture. A row published before the
  // counter existed carries no `godpacks`, so the detail is left out instead of printed as zero;
  // republishing the year (`tools/yearly_recap.bat`) adds it. Six tiles also keep ONE row of the
  // grid, whatever the count of counters becomes.
  const godpacks = Number.isFinite(Number(boosters.godpacks))
    ? Math.max(0, Math.trunc(Number(boosters.godpacks)))
    : null;

  if (kpis) {
    const tiles = [
      ['recap.global.users', Math.trunc(Number(users.total) || 0)],
      ['recap.global.newUsers', Math.trunc(Number(users.new) || 0)],
      ['recap.global.trades', Math.trunc(Number(trades.total) || 0)],
      ['recap.global.likes', Math.trunc(Number(likes.sent) || 0)],
      [
        'recap.global.boosters',
        Math.trunc(Number(boosters.total) || 0),
        godpacks === null
          ? null
          : i18n.t('recap.global.godpacksLine', { count: formatNumber(godpacks) }),
      ],
      ['recap.global.picks', Math.trunc(Number(picks.total) || 0)],
    ];
    // The counters read from the saves (and the points of the profile cards) were added after
    // the first publications: an older row has none of them, and the tiles are left out rather
    // than printed as zero. Republishing the year adds them.
    if (minePicks) tiles.push(['recap.global.minePicks', Math.trunc(Number(minePicks.total) || 0)]);
    if (blocks) tiles.push(['recap.global.blocks', Math.trunc(Number(blocks.total) || 0)]);
    if (points) tiles.push(['recap.global.points', Math.trunc(Number(points.total) || 0)]);
    if (trophies) tiles.push(['recap.global.trophies', Math.trunc(Number(trophies.total) || 0)]);
    tiles.forEach(([key, value, hint]) => {
      kpis.appendChild(buildKpi(i18n.t(key), value, hint ?? null));
    });
  }

  await loadSetNames();
  if (!isCurrentYear(year, generation)) return;
  let blockNames = new Map();
  if (blocks && blocks.byKind && Object.keys(blocks.byKind).length > 0) {
    try {
      const list = await miningManager.listBlocks(i18n.getLang?.() === 'en' ? 'en' : 'fr');
      blockNames = new Map(list.map((block) => [block.id, block.name]));
    } catch (error) {
      console.warn('[YearlyRecap] The block names could not be read.', error);
    }
  }
  if (!isCurrentYear(year, generation)) return;
  state.globalBlockNames = blockNames;
  const setBars = setEntries(boosters.bySet);
  renderBars(sections[0], rarityEntries(trades.byRarity), 'recap.global.noData');
  renderBars(sections[1], setBars, 'recap.global.noData');
  renderBars(sections[2], rarityEntries(picks.byRarity), 'recap.global.noData');
  renderBars(sections[3], rarityEntries(minePicks?.byRarity), 'recap.global.noData');
  renderBars(sections[4], blockEntries(blocks?.byKind, blockNames), 'recap.global.noData');

  if (generated) {
    const date = formatTimestamp(recap.generatedAt);
    if (date) {
      generated.hidden = false;
      generated.textContent = i18n.t('recap.global.generated', { date });
    }
  }
  updateDownloadButton();
  console.info(`[YearlyRecap] Global recap of ${year} rendered.`);
}

/**
 * Updates the hero and draws both tabs for the selected year.
 *
 * @returns {Promise<void>} Resolves once the personal tab is drawn (the global one follows its tab).
 */
async function renderYear() {
  if (!Number.isInteger(state.year)) return;
  const year = state.year;
  const generation = ++state.renderGeneration;
  const yearLabel = find('[data-recap-year]');
  if (yearLabel) yearLabel.textContent = String(year);

  showStatus('');

  if (!state.sharedUser && state.preview?.year === year && !isYearOpen(year)) {
    showWait(year);
    return;
  }
  hideWait();

  await renderGiftCodes(year, generation);
  if (!isCurrentYear(year, generation)) return;
  await renderPersonal(year, null, generation);
  if (!isCurrentYear(year, generation)) return;
  state.globalCache.delete(year);
  state.minecardsData = null;
  if (state.tab === 'global') await renderGlobal(year, generation);
  if (state.tab === 'minecards') await renderMinecards(year, generation);
}

/**
 * Fills the year picker, oldest first, with `selectedYear` selected when it is valid;
 * otherwise the highest year is selected.
 *
 * @param {number|null} [selectedYear=null] - Year to preselect.
 * @returns {void}
 */
function fillYears(selectedYear = null) {
  const select = find('[data-recap-year-select]');
  if (!select) return;
  select.textContent = '';
  state.years.forEach((year) => {
    const option = document.createElement('option');
    option.value = String(year);
    option.textContent = String(year);
    select.appendChild(option);
  });
  const highest = state.years[state.years.length - 1] ?? null;
  state.year = Number.isInteger(selectedYear) ? selectedYear : highest;
  if (state.year !== null) select.value = String(state.year);
}

/**
 * Wires the year picker and the two tab buttons.
 *
 * @returns {void}
 */
function bindSeasonControls() {
  document.querySelectorAll('[data-recap-tab]').forEach((button) => {
    button.addEventListener('click', () => setTab(button.dataset.recapTab));
  });
  const select = find('[data-recap-year-select]');
  if (select) {
    select.addEventListener('change', () => {
      const selected = Number(select.value);
      if (!Number.isInteger(selected)) return;
      state.year = selected;
      state.renderGeneration += 1;
      clearYearData();
      void renderYear();
    });
  }
}

/**
 * Boots the page.
 *
 * @returns {Promise<void>} Resolves once the page is drawn (a failure shows its own message).
 */
async function boot() {
  try {
    await storageRepository.open();
    await configLoader.load();
    await themeManager.init();

    // The language of the game account is the default of the page. Reading it before `I18n.init`
    // avoids a first paint in the browser language followed by a visible switch.
    const account = await accountManager.getAccount().catch((error) => {
      console.warn('[YearlyRecap] The account could not be read.', error);
      return null;
    });
    state.account = account;
    let appLanguage = null;
    if (account) {
      try {
        const settings = await accountManager.getSettings();
        appLanguage = settings.lang;
      } catch (error) {
        console.warn('[YearlyRecap] The account language could not be read.', error);
      }
    }

    await i18n.init(appLanguage);
    i18n.applyToDom();
    initAnimations();
    await initLanguageSelect();
    initDownloadButton();
    initShareButton();
    initReplayButton();
    initVersionModal();

    state.schedule = await yearlyRecapManager.getSchedule();
    const now = Date.now();
    const { open, preview } = YearlyRecapManager.getSeasonState(state.schedule, now);
    state.preview = preview;
    state.openYear = open?.year ?? null;
    const shared = readSharedRequest();

    if (shared) {
      state.sharedUser = shared.user;
      const answer = await yearlyRecapManager.getSharedYears(shared.user);
      if (answer.status !== 'ok' || answer.years.length === 0) {
        showGate('sharedMissing');
        return;
      }
      state.years = answer.years;
      // A cross-year window keeps showing the year it opened for in January; outside a window,
      // the calendar year is the only sensible fallback. The manager owns that rule, so the page
      // and its tests cannot drift apart.
      const resolvedYear = YearlyRecapManager.resolveSharedYearAt(
        shared.year,
        state.years,
        state.schedule,
        now
      );
      // The fallback year can be absent from the published ones: keep it in the picker so the
      // displayed year and the selected option cannot diverge.
      if (!state.years.includes(resolvedYear)) {
        state.years.push(resolvedYear);
        state.years.sort((left, right) => left - right);
      }
      fillYears(resolvedYear);
      const season = find('[data-recap-season]');
      if (season) season.hidden = false;
      bindSeasonControls();
      await renderYear();
      console.info('[YearlyRecap] Shared recap ready.');
      return;
    }

    // Outside an open window and its preview, the page still shows the completed years: the menu
    // entry leaves on 1 January, but the button at the bottom of the Statistics page keeps opening
    // the recap of the year that just ended (its archive is frozen by the next game boot).
    state.years = open || preview
      ? YearlyRecapManager.getVisibleYears(state.schedule, now)
      : YearlyRecapManager.getReadableYears(state.schedule, now);
    if (state.years.length === 0) {
      showGate('closed');
      return;
    }

    if (account) await loadProfileHeader();
    // While December is still open, the page keeps showing that year: the next year only enters
    // the picker for players who want to see its countdown early.
    fillYears(open?.year);
    const season = find('[data-recap-season]');
    if (season) season.hidden = false;
    bindSeasonControls();

    await renderYear();
    console.info('[YearlyRecap] Ready.');
  } catch (error) {
    console.error('[YearlyRecap] The page could not be loaded.', error);
    const status = find('[data-recap-status]');
    const season = find('[data-recap-season]');
    if (season) season.hidden = false;
    if (status) {
      status.hidden = false;
      status.textContent = i18n.t('recap.error');
    }
  }
}

void boot();
