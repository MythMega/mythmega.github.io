/**
 * YearlyRecapManager - the data behind the "Block Recap" page (`blockyrecap.html`).
 *
 * Reference: `settings/config.json` (`yearlyRecap`), `js/business/AccountManager.js` (statistics,
 * mining, Mine Pick and trade states), `js/yearly-recap.js` (the page) and the worker route
 * `GET /yearlyrecap?year=…` (`minecard.backend/src/yearlyRecapService.ts`).
 *
 * WINDOW
 *   The page is a seasonal page: it opens at `startMonth`/`startDay` and closes at the end of
 *   `endMonth`/`endDay` (December 6 to 31 by default). The year that is open is the year whose
 *   window contains the current trusted UTC instant, so a window that runs into the next year
 *   (December 20 to January 5) keeps showing the recap of the year it opened for.
 *
 * YEARS
 *   `firstYear` is the first recap that can exist (2026, "year 0"). A year unlocks at the start of
 *   its own window, which is why December 2026 only lists 2026 and December 2027 lists 2026 and
 *   2027. The picker defaults to the highest available year.
 *
 * PERSONAL COUNTERS
 *   The save only carries running totals, never a history per year. The manager therefore keeps
 *   two things in `user_state["yearlyRecap"]`:
 *     - `baseline`: the counters at the first launch of the current year, so the recap of that year
 *       is `current - baseline`;
 *     - `archives`: the recap of the previous years, frozen when the baseline is replaced, so a
 *       past year never depends on today's totals.
 *   The first year (2026) gets a zero baseline: the counters of a save that predates the feature
 *   all belong to it, so its recap reads every counter of the account. A later year with no
 *   baseline starts at what the save holds now, never at zero, so it cannot inherit the previous
 *   years.
 *
 *   The baseline is written by `App.startMainApp()` at boot, never by the page: the page is only
 *   reachable in December, and a baseline taken then would already contain the whole year.
 *
 * GLOBAL COUNTERS
 *   The community totals are precomputed by the worker (one row per year in its `yearlyrecap` table)
 *   and read with a plain public GET: the page never aggregates production data per visit. A missing
 *   row is a normal answer while the year has not been published yet, not an error.
 *
 * BEST FRIENDS
 *   The friendship XP per UUID is part of the same baseline, so the page can rank the friends who
 *   gained the most XP during the year without a new ledger. Their public name and avatar are
 *   fetched at most once a month and kept in `profiles`, because a yearly page must not ask the
 *   worker for the same five players on every visit.
 *
 * OPENED YEARS
 *   `openedYears` lists the recap years the player actually opened on their own account: the page
 *   records the year once the personal recap is displayed (`recordOpenedYear`). The Blocky Recap
 *   trophies of `data/trophies/yearly.json` are unlocked from that list, so the save carries the
 *   proof of the visit like any other trophy source.
 */

import configLoader from '../utils/ConfigLoader.js';
import storageRepository from '../models/StorageRepository.js';
import i18n from '../utils/I18n.js';
import accountManager, { USER_STATE_KEYS } from './AccountManager.js';
import socialManager, { SOCIAL_API_BASE_URL } from './SocialManager.js';
import profileManager from './ProfileManager.js';
import titleManager, { TitleManager } from './TitleManager.js';
import trophyManager from './TrophyManager.js';
import friendshipManager from './FriendshipManager.js';
import { withApiEnvironment } from '../utils/ApiEnvironment.js';

/** How long a cached friend name and avatar are reused before one refresh (30 days). */
const PROFILE_CACHE_MS = 30 * 24 * 60 * 60 * 1000;

/** Additive numeric counters of a recap (a year's value is current minus baseline). */
const ADDITIVE_FIELDS = Object.freeze([
  'boosters',
  'godpacks',
  'draws',
  'likesSent',
  'likesReceived',
  'crafts',
  'quests',
  'days',
  'cardsSold',
  'sparksEarned',
  'sparksSpent',
  'picks',
  'blocks',
  'trades',
  'tradeSparks',
]);

/** Counters that read as a maximum, never as a sum (a peak is not a yearly delta). */
const PEAK_FIELDS = Object.freeze(['friendsPeak', 'bestfriendXp']);

/** Map counters, per key. */
const MAP_FIELDS = Object.freeze([
  'boostersBySet',
  'drawsByRarity',
  'picksByRarity',
  'blocksByKind',
  'tradesByRarity',
  'friendXp',
  'cardsDrawn',
]);

/**
 * Reads a counter as a non-negative whole number.
 *
 * @param {unknown} value - Stored value.
 * @returns {number} The counter.
 */
function counter(value) {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * Copies a `{ key: counter }` map, dropping what is not a counter.
 *
 * @param {unknown} raw - Stored map.
 * @returns {Record<string, number>} The cleaned copy.
 */
function counters(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result = {};
  Object.entries(raw).forEach(([key, value]) => {
    if (typeof key !== 'string' || key === '') return;
    const amount = counter(value);
    if (amount > 0) result[key] = amount;
  });
  return result;
}

/**
 * Reads a `YYYY-MM-DD` day out of an ISO timestamp or a stored day.
 *
 * @param {unknown} value - Timestamp or day.
 * @returns {string} The day, or an empty string when it cannot be read.
 */
function dayOf(value) {
  if (typeof value !== 'string') return '';
  const match = value.trim().match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : '';
}

/**
 * Returns the latest of a list of days.
 *
 * @param {...string} days - `YYYY-MM-DD` days (empty strings are ignored).
 * @returns {string} The latest day, or an empty string.
 */
function latestDay(...days) {
  return days.filter(Boolean).sort().pop() ?? '';
}

/**
 * Tells whether a value is a real `YYYY-MM-DD` day inside one recap year.
 *
 * @param {unknown} value - Day to test.
 * @param {number} year - Recap year.
 * @returns {boolean} True when the day exists and belongs to the year.
 */
function isDayInYear(value, year) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (value < `${year}-01-01` || value > `${year}-12-31`) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Tells whether a counter block is the zero baseline of the launch year.
 *
 * Such a baseline is not a point in time: its counters are zero because the whole history belongs
 * to the year, so the period has to start at the account creation rather than at the capture.
 *
 * @param {object} counters - Normalized counters.
 * @returns {boolean} True when every counter and every map is empty.
 */
function isEmptyCounters(counters) {
  if (!counters || typeof counters !== 'object') return true;
  const noTotal = ADDITIVE_FIELDS.every((field) => counter(counters[field]) === 0);
  const noPeak = PEAK_FIELDS.every((field) => counter(counters[field]) === 0);
  const noMap = MAP_FIELDS.every((field) => Object.keys(counters[field] ?? {}).length === 0);
  return noTotal && noPeak && noMap && counter(counters.distinctCards) === 0;
}

/**
 * Normalizes the frozen identity of one archived year.
 *
 * The pseudo is never part of it: it always follows the current profile. Only the avatar, the
 * worn title and the level are frozen, so an archived year keeps the look it had when it ended.
 * Missing fields stay empty so the page and the share can fall back to the current values.
 *
 * @param {unknown} raw - Stored `identity` object.
 * @returns {{icon: string, photo: string, title: string, titleText: string,
 *   level: number|null, progress: number}|null} The identity, or null when it carries nothing.
 */
function normalizeIdentity(raw) {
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
 * Normalizes the cached public identities of the friends.
 *
 * @param {unknown} raw - Stored `profiles` map.
 * @returns {Record<string, {username: string, avatar: string, fetchedAt: string}>} The cache.
 */
function normalizeProfiles(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result = {};
  Object.entries(raw).forEach(([uuid, entry]) => {
    const id = typeof uuid === 'string' ? uuid.trim() : '';
    if (id === '' || !entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const username = typeof entry.username === 'string' ? entry.username.trim().slice(0, 40) : '';
    const avatar = typeof entry.avatar === 'string' ? entry.avatar.trim() : '';
    const fetchedAt = typeof entry.fetchedAt === 'string' ? entry.fetchedAt : '';
    if (username === '' && avatar === '' && fetchedAt === '') return;
    result[id] = { username, avatar, fetchedAt };
  });
  return result;
}

/**
 * Subtracts two maps, key by key, never below zero.
 *
 * @param {Record<string, number>} current - Current counters.
 * @param {Record<string, number>} baseline - Counters at the start of the year.
 * @returns {Record<string, number>} The difference, without the keys that reach zero.
 */
function subtractCounters(current, baseline) {
  const keys = new Set([...Object.keys(current ?? {}), ...Object.keys(baseline ?? {})]);
  const result = {};
  keys.forEach((key) => {
    const difference = counter(current?.[key]) - counter(baseline?.[key]);
    if (difference > 0) result[key] = difference;
  });
  return result;
}

/**
 * Builds an empty counter block.
 *
 * @returns {object} Every additive counter at zero and every map empty.
 */
function emptyCounters() {
  const empty = Object.fromEntries(ADDITIVE_FIELDS.map((field) => [field, 0]));
  PEAK_FIELDS.forEach((field) => {
    empty[field] = 0;
  });
  MAP_FIELDS.forEach((field) => {
    empty[field] = {};
  });
  empty.distinctCards = 0;
  return empty;
}

/**
 * Normalizes the recap years the player opened.
 *
 * The list is deduplicated and sorted oldest first: a year recorded twice (an older save, a
 * retried write) can never count as two trophies.
 *
 * @param {unknown} raw - Stored `openedYears`.
 * @returns {number[]} The four-digit years, oldest first.
 */
function normalizeOpenedYears(raw) {
  const years = new Set();
  (Array.isArray(raw) ? raw : []).forEach((value) => {
    const year = counter(value);
    if (year >= 1000 && year <= 9999) years.add(year);
  });
  return Array.from(years).sort((left, right) => left - right);
}

/**
 * Normalizes the stored recap bookkeeping.
 *
 * @param {unknown} raw - `user_state["yearlyRecap"]`.
 * @returns {{version: number, baseline: {year: number, capturedAt: string, counters: object}|null,
 *   archives: Record<string, {year: number, archivedAt: string, from: string, to: string,
 *   identity: {icon: string, photo: string, title: string, titleText: string,
 *   level: number|null, progress: number}|null, counters: object}>, profiles: Record<string,
 *   {username: string, avatar: string, fetchedAt: string}>, openedYears: number[]}} The state.
 */
function normalizeState(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const baseline =
    source.baseline && typeof source.baseline === 'object' && !Array.isArray(source.baseline)
      ? {
          year: counter(source.baseline.year),
          capturedAt:
            typeof source.baseline.capturedAt === 'string' ? source.baseline.capturedAt : '',
          counters: YearlyRecapManager.normalizeCounters(source.baseline.counters),
        }
      : null;

  const archives = {};
  if (source.archives && typeof source.archives === 'object' && !Array.isArray(source.archives)) {
    Object.entries(source.archives).forEach(([key, entry]) => {
      const year = counter(entry?.year) || counter(key);
      if (year <= 0 || !entry || typeof entry !== 'object') return;
      archives[String(year)] = {
        year,
        archivedAt: typeof entry.archivedAt === 'string' ? entry.archivedAt : '',
        from: dayOf(entry.from),
        to: dayOf(entry.to),
        identity: normalizeIdentity(entry.identity),
        counters: YearlyRecapManager.normalizeCounters(entry.counters),
      };
    });
  }

  return {
    version: 1,
    baseline,
    archives,
    profiles: normalizeProfiles(source.profiles),
    openedYears: normalizeOpenedYears(source.openedYears),
  };
}

export class YearlyRecapManager {
  /**
   * Reads the recap window from `settings/config.json`.
   *
   * @returns {Promise<{firstYear: number, startMonth: number, startDay: number,
   *   endMonth: number, endDay: number, aheadPreviewDays: number}>} The validated window.
   */
  async getSchedule() {
    return configLoader.getYearlyRecapSettings();
  }

  /**
   * Window of one recap year.
   *
   * @param {{startMonth: number, startDay: number, endMonth: number, endDay: number}} schedule -
   *   Validated schedule.
   * @param {number} year - Recap year.
   * @returns {{year: number, start: number, end: number}} The window, `end` inclusive to the last
   *   millisecond of its day. An end before the start runs into the next year.
   */
  static getWindowForYear(schedule, year) {
    const start = Date.UTC(year, schedule.startMonth - 1, schedule.startDay);
    let end = Date.UTC(year, schedule.endMonth - 1, schedule.endDay + 1) - 1;
    if (end < start) {
      end = Date.UTC(year + 1, schedule.endMonth - 1, schedule.endDay + 1) - 1;
    }
    return { year, start, end };
  }

  /**
   * Reads which recap year is open at one instant.
   *
   * Both the current UTC year and the previous one are tested: with a window that runs into the
   * next year, January belongs to the window opened in December.
   *
   * @param {{firstYear: number, startMonth: number, startDay: number, endMonth: number,
   *   endDay: number}} schedule - Validated schedule.
   * @param {number} nowMs - Instant to test.
   * @returns {{year: number, start: number, end: number}|null} The open window, or null.
   */
  static getOpenWindow(schedule, nowMs) {
    if (!Number.isFinite(nowMs) || nowMs <= 0) return null;
    const currentYear = new Date(nowMs).getUTCFullYear();
    const candidates = [currentYear, currentYear - 1]
      .filter((year) => year >= schedule.firstYear)
      .map((year) => YearlyRecapManager.getWindowForYear(schedule, year))
      .filter((window) => nowMs >= window.start && nowMs <= window.end);
    candidates.sort((left, right) => right.start - left.start || right.year - left.year);
    return candidates[0] ?? null;
  }

  /**
   * Reads the preview of the next recap, when its entry must already appear.
   *
   * `aheadPreviewDays` opens the year in the menu and on the page before the real window: the
   * year and a countdown are visible, but no personal or global statistic is. The preview stops
   * at `start`, where `getOpenWindow` takes over.
   *
   * @param {{firstYear: number, startMonth: number, startDay: number, endMonth: number,
   *   endDay: number, aheadPreviewDays?: number}} schedule - Validated schedule.
   * @param {number} nowMs - Instant to test.
   * @returns {{year: number, start: number, end: number, previewStart: number, daysLeft: number}|
   *   null} The preview, or null when no year is in its preview range.
   */
  static getPreviewWindow(schedule, nowMs) {
    const days = Math.trunc(Number(schedule?.aheadPreviewDays));
    if (!Number.isFinite(nowMs) || nowMs <= 0 || !Number.isFinite(days) || days <= 0) return null;
    const currentYear = new Date(nowMs).getUTCFullYear();
    const candidates = [currentYear, currentYear + 1]
      .filter((year) => year >= schedule.firstYear)
      .map((year) => YearlyRecapManager.getWindowForYear(schedule, year))
      .map((window) => ({ ...window, previewStart: window.start - days * 24 * 60 * 60 * 1000 }))
      .filter((window) => nowMs >= window.previewStart && nowMs < window.start);
    candidates.sort((left, right) => right.start - left.start || right.year - left.year);
    const preview = candidates[0];
    if (!preview) return null;
    return {
      ...preview,
      daysLeft: Math.max(1, Math.ceil((preview.start - nowMs) / (24 * 60 * 60 * 1000))),
    };
  }

  /**
   * Reads the real window and the preview at one instant.
   *
   * @param {{firstYear: number, startMonth: number, startDay: number, endMonth: number,
   *   endDay: number, aheadPreviewDays?: number}} schedule - Validated schedule.
   * @param {number} nowMs - Instant to test.
   * @returns {{open: object|null, preview: object|null}} The two seasonal states.
   */
  static getSeasonState(schedule, nowMs) {
    return {
      open: YearlyRecapManager.getOpenWindow(schedule, nowMs),
      preview: YearlyRecapManager.getPreviewWindow(schedule, nowMs),
    };
  }

  /**
   * Tells whether the personal recap of one year may be published right now.
   *
   * Sharing is part of the seasonal page, not a permanent endpoint: outside the window (including
   * its `aheadPreviewDays` countdown, which shows no data at all) nothing may be sent. Every year
   * already opened stays shareable during the window, because the picker still displays it.
   *
   * @param {{firstYear: number, startMonth: number, startDay: number, endMonth: number,
   *   endDay: number}} schedule - Validated schedule.
   * @param {number} year - Year whose recap would be published.
   * @param {number} nowMs - Trusted instant to test.
   * @returns {boolean} True when the share route may be called.
   */
  static canShareYear(schedule, year, nowMs) {
    const open = YearlyRecapManager.getOpenWindow(schedule, nowMs);
    return Boolean(
      open &&
        Number.isInteger(year) &&
        year >= schedule.firstYear &&
        year <= open.year
    );
  }

  /**
   * Years listed by the picker, oldest first.
   *
   * @param {{firstYear: number, startMonth: number, startDay: number, endMonth: number,
   *   endDay: number}} schedule - Validated schedule.
   * @param {number} nowMs - Instant to test.
   * @returns {number[]} The years whose window is already open, or an empty list when closed.
   */
  static getAvailableYears(schedule, nowMs) {
    const open = YearlyRecapManager.getOpenWindow(schedule, nowMs);
    if (!open) return [];
    const years = [];
    for (let year = schedule.firstYear; year <= open.year; year += 1) years.push(year);
    return years;
  }

  /**
   * Years listed by the page, including the year in preview before it opens.
   *
   * @param {{firstYear: number, startMonth: number, startDay: number, endMonth: number,
   *   endDay: number, aheadPreviewDays?: number}} schedule - Validated schedule.
   * @param {number} nowMs - Instant to test.
   * @returns {number[]} The visible years, oldest first.
   */
  static getVisibleYears(schedule, nowMs) {
    const years = YearlyRecapManager.getAvailableYears(schedule, nowMs);
    const preview = YearlyRecapManager.getPreviewWindow(schedule, nowMs);
    if (preview && !years.includes(preview.year)) years.push(preview.year);
    years.sort((left, right) => left - right);
    return years;
  }

  /**
   * Resolves the year requested by a shared link.
   *
   * Only a published year is kept: a malformed value, an out-of-range year or a hole between two
   * published years all fall back to `fallbackYear`. Without a parameter, the page keeps its
   * historical default, the newest published year.
   *
   * @param {number|null} requestedYear - Year read from `year`/`yeah`; null when absent, NaN when
   *   present but malformed.
   * @param {number[]} storedYears - Published years, sorted oldest to newest by `getSharedYears`.
   * @param {number} fallbackYear - Open recap year, or the calendar year outside the window.
   * @returns {number|null} The year to display, or null when no year is known.
   */
  static resolveSharedYear(requestedYear, storedYears, fallbackYear) {
    if (requestedYear === null) return storedYears[storedYears.length - 1] ?? null;
    return Number.isInteger(requestedYear) && storedYears.includes(requestedYear)
      ? requestedYear
      : fallbackYear;
  }

  /**
   * Years whose recap the page may still show once their window is over.
   *
   * The page leaves the menu on 1 January, but the button at the bottom of the Statistics page
   * keeps opening it. A year becomes readable as soon as its own window has ended (its recap is
   * frozen into `archives` by the next game boot), so the recap of the year that just ended
   * stays available all year long. Years before `firstYear` and the year whose window is still
   * open are never listed here: the open one is already carried by `getAvailableYears`.
   *
   * @param {{firstYear: number, startMonth: number, startDay: number, endMonth: number,
   *   endDay: number}} schedule - Validated schedule.
   * @param {number} nowMs - Instant to test.
   * @returns {number[]} The completed years, oldest first.
   */
  static getReadableYears(schedule, nowMs) {
    if (!Number.isFinite(nowMs) || nowMs <= 0) return [];
    const firstYear = schedule?.firstYear;
    if (!Number.isInteger(firstYear) || firstYear <= 0) return [];
    const currentYear = new Date(nowMs).getUTCFullYear();
    const years = [];
    for (let year = firstYear; year <= currentYear; year += 1) {
      const window = YearlyRecapManager.getWindowForYear(schedule, year);
      if (nowMs > window.end) years.push(year);
    }
    return years;
  }

  /**
   * Resolves the year a shared link displays, from the seasonal state of one instant.
   *
   * The page and the shared link must agree on the fallback: in January of a window that runs
   * into the next year, the recap on screen is still the one of the year the window opened for, so
   * an invalid link falls back to that year, not to the calendar year. Outside a window, the
   * calendar year is the only sensible fallback.
   *
   * @param {number|null} requestedYear - Year read from `year`/`yeah`; null when absent, NaN when
   *   present but malformed.
   * @param {number[]} storedYears - Published years, sorted oldest to newest by `getSharedYears`.
   * @param {{firstYear: number, startMonth: number, startDay: number, endMonth: number,
   *   endDay: number}} schedule - Validated schedule.
   * @param {number} nowMs - Trusted instant of the page.
   * @returns {number|null} The year to display, or null when no year is known.
   */
  static resolveSharedYearAt(requestedYear, storedYears, schedule, nowMs) {
    const open = YearlyRecapManager.getOpenWindow(schedule, nowMs);
    const fallbackYear = open?.year ?? new Date(nowMs).getUTCFullYear();
    return YearlyRecapManager.resolveSharedYear(requestedYear, storedYears, fallbackYear);
  }

  /**
   * Reads the year an account was created in.
   *
   * A missing or malformed timestamp yields null: the year guard is then skipped instead of hiding
   * a recap the save may legitimately hold.
   *
   * @param {unknown} createdAt - `account.createdAt`.
   * @returns {number|null} The UTC year, or null.
   */
  static getAccountYear(createdAt) {
    const day = dayOf(createdAt);
    if (day === '') return null;
    const year = Number(day.slice(0, 4));
    return Number.isInteger(year) && year > 0 ? year : null;
  }

  /**
   * Normalizes a stored counter block.
   *
   * @param {unknown} raw - Stored counters.
   * @returns {object} A complete counter block.
   */
  static normalizeCounters(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const result = emptyCounters();
    ADDITIVE_FIELDS.forEach((field) => {
      result[field] = counter(source[field]);
    });
    PEAK_FIELDS.forEach((field) => {
      result[field] = counter(source[field]);
    });
    MAP_FIELDS.forEach((field) => {
      result[field] = counters(source[field]);
    });
    result.distinctCards = counter(source.distinctCards);
    return result;
  }

  /**
   * Subtracts a baseline from the current counters.
   *
   * Additive counters and maps lose their baseline, a peak keeps the highest value, and the number
   * of distinct cards is a set size: today's value is the honest one for the year.
   *
   * @param {object} current - Counters now.
   * @param {object} baseline - Counters at the start of the year.
   * @returns {object} The recap counters of the year.
   */
  static subtract(current, baseline) {
    const before = YearlyRecapManager.normalizeCounters(baseline);
    const after = YearlyRecapManager.normalizeCounters(current);
    const result = emptyCounters();
    ADDITIVE_FIELDS.forEach((field) => {
      result[field] = Math.max(0, after[field] - before[field]);
    });
    PEAK_FIELDS.forEach((field) => {
      result[field] = Math.max(after[field], before[field]);
    });
    MAP_FIELDS.forEach((field) => {
      result[field] = subtractCounters(after[field], before[field]);
    });
    // A card drawn for the first time this year is what makes the year's collection distinct.
    result.distinctCards = Object.keys(result.cardsDrawn).length;
    return result;
  }

  /**
   * Reads the yearly recap bookkeeping out of the save.
   *
   * @returns {Promise<object>} The normalized state.
   */
  async readState() {
    try {
      return normalizeState(await storageRepository.getUserState(USER_STATE_KEYS.YEARLY_RECAP));
    } catch (error) {
      console.warn('[YearlyRecapManager] The recap history could not be read.', error);
      return normalizeState(null);
    }
  }

  /**
   * Reads every counter the recap displays, from the states the game already keeps.
   *
   * @returns {Promise<object>} A complete counter block.
   */
  async collectCounters() {
    const [rawStats, rawMining, rawMinePick, rawTrades, rawFriendship] = await Promise.all([
      storageRepository.getUserState(USER_STATE_KEYS.STATS),
      storageRepository.getUserState(USER_STATE_KEYS.MINING),
      storageRepository.getUserState(USER_STATE_KEYS.MINE_PICK),
      storageRepository.getUserState(USER_STATE_KEYS.TRADES),
      storageRepository.getUserState(USER_STATE_KEYS.FRIENDSHIP),
    ]);
    const stats = rawStats && typeof rawStats === 'object' ? rawStats : {};
    const mining = rawMining && typeof rawMining === 'object' ? rawMining : {};
    const minePick = rawMinePick && typeof rawMinePick === 'object' ? rawMinePick : {};
    const friendship = rawFriendship && typeof rawFriendship === 'object' ? rawFriendship : {};
    const tradeStats =
      rawTrades?.stats && typeof rawTrades.stats === 'object' ? rawTrades.stats : {};

    const tradesByRarity = {};
    if (tradeStats.byRarity && typeof tradeStats.byRarity === 'object') {
      Object.entries(tradeStats.byRarity).forEach(([rarity, row]) => {
        const completed = counter(row?.completed);
        if (completed > 0) tradesByRarity[rarity] = completed;
      });
    }

    const drawsByCard =
      stats.drawsByCard && typeof stats.drawsByCard === 'object' ? stats.drawsByCard : {};

    return YearlyRecapManager.normalizeCounters({
      boosters: counter(stats.boostersOpened),
      godpacks: counter(stats.godpacksOpened),
      boostersBySet: counters(stats.boostersOpenedBySet),
      draws: Object.values(drawsByCard).reduce((sum, value) => sum + counter(value), 0),
      drawsByRarity: counters(stats.drawsByRarity),
      cardsDrawn: counters(drawsByCard),
      distinctCards: Object.keys(drawsByCard).length,
      likesSent: counter(stats.likesSent),
      likesReceived: counter(stats.likesReceived),
      friendXp: counters(friendship.xp),
      crafts: counter(stats.itemsCrafted),
      quests: counter(stats.questsCompleted),
      days: counter(stats.daysConnected),
      cardsSold: counter(stats.cardsSold),
      sparksEarned: counter(stats.sparksEarned),
      sparksSpent: counter(stats.sparksSpent),
      friendsPeak: counter(stats.friendsPeak),
      bestfriendXp: counter(stats.bestfriend),
      picks: counter(minePick.totalPicks),
      picksByRarity: counters(minePick.picksByRarity),
      blocks: counter(mining.totalMined),
      blocksByKind: counters(mining.blocksMined),
      trades: counter(tradeStats.completed),
      tradesByRarity,
      tradeSparks: counter(tradeStats.sparksSpent),
    });
  }

  /**
   * Takes the baseline of the current year, and archives the previous one.
   *
   * Called once at boot. The archive is the difference between the counters now and the baseline of
   * the previous year; the new baseline is the counters now. A first launch in the year therefore
   * freezes the few days that already passed into that year's baseline, which is the most honest
   * reading available without a per-day ledger (and is why the call belongs to the boot rather than
   * to a page opened in December).
   *
   * @param {number} [nowMs] - Instant to use, for the tests.
   * @returns {Promise<boolean>} True when the stored bookkeeping changed.
   */
  async ensureBaseline(nowMs = Date.now()) {
    if (!Number.isFinite(nowMs) || nowMs <= 0) return false;
    const year = new Date(nowMs).getUTCFullYear();
    const state = await this.readState();
    if (state.baseline?.year === year) return false;

    const current = await this.collectCounters();
    const archives = { ...state.archives };
    const previous = state.baseline;
    // The launch year owns every counter of a save that predates the feature: its baseline is zero.
    // For a later year with no baseline, the counters of the previous years are NOT attributed to
    // it: the baseline starts at what the save holds now.
    let firstYear = year;
    try {
      firstYear = (await this.getSchedule()).firstYear;
    } catch (error) {
      console.warn('[YearlyRecapManager] The recap window could not be read.', error);
    }
    const zeroBaseline = year === firstYear;

    if (previous && previous.year > 0 && previous.year < year && !archives[String(previous.year)]) {
      // The avatar and the title of the ended year are frozen beside its counters. The pseudo is
      // left out on purpose: it always follows the current profile. The level is left out too:
      // reading it here would evaluate the whole trophy catalogue during the boot, before
      // `App.startTrophies()`; `freezeArchivedLevel` fills it once that evaluation is done.
      const identity = await this.collectIdentity({ includeLevel: false });
      archives[String(previous.year)] = {
        year: previous.year,
        archivedAt: new Date(nowMs).toISOString(),
        from: isEmptyCounters(previous.counters)
          ? `${previous.year}-01-01`
          : dayOf(previous.capturedAt) || `${previous.year}-01-01`,
        // The year ends on 31 December, even when the first boot happens in January: the period
        // of an archive must never announce a day of the next year.
        to: `${previous.year}-12-31`,
        identity,
        counters: YearlyRecapManager.subtract(current, previous.counters),
      };
    }

    const baseline = {
      year,
      capturedAt: new Date(nowMs).toISOString(),
      counters: previous || !zeroBaseline
        ? current
        : YearlyRecapManager.normalizeCounters(null),
    };

    try {
      await storageRepository.setUserState(USER_STATE_KEYS.YEARLY_RECAP, {
        version: 1,
        baseline,
        archives,
        profiles: state.profiles,
        openedYears: state.openedYears,
      });
      console.info(
        `[YearlyRecapManager] Baseline for ${year} stored${previous ? `, ${previous.year} archived` : ''}.`
      );
      return true;
    } catch (error) {
      console.warn('[YearlyRecapManager] The recap baseline could not be stored.', error);
      return false;
    }
  }

  /**
   * Reads the avatar, the worn title and the level that an archive freezes.
   *
   * The pseudo is never stored here: it always follows the current profile. A failed read falls
   * back to its empty value, so a missing field is filled by the current data at display time.
   *
   * @param {object} [options] - Collection options.
   * @param {boolean} [options.includeLevel=true] - False skips the trophy evaluation (the boot
   *   baseline uses it); the level is then null.
   * @returns {Promise<{icon: string, photo: string, title: string, titleText: string,
   *   level: number|null, progress: number}|null>} The frozen identity, or null when unreadable.
   */
  async collectIdentity({ includeLevel = true } = {}) {
    let profile = {};
    try {
      const raw = await profileManager.getProfile();
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) profile = raw;
    } catch (error) {
      console.warn('[YearlyRecapManager] The profile could not be read.', error);
    }
    const titleId = typeof profile.title === 'string' ? profile.title.trim() : '';
    let profileTitle = typeof profile.titleText === 'string' ? profile.titleText.trim() : '';
    if (titleId !== '') {
      try {
        const title = await titleManager.getTitle(titleId);
        if (title) profileTitle = TitleManager.titleText(title, i18n.getLang());
      } catch (error) {
        console.warn(`[YearlyRecapManager] The title "${titleId}" could not be read.`, error);
      }
    }
    let level = null;
    if (includeLevel) {
      try {
        const summary = await trophyManager.getSummary();
        level = summary?.level ?? null;
      } catch (error) {
        console.warn('[YearlyRecapManager] The player level could not be read.', error);
      }
    }
    return normalizeIdentity({
      icon: typeof profile.icon === 'string' ? profile.icon : '',
      photo: typeof profile.photo === 'string' ? profile.photo : '',
      title: titleId,
      titleText: profileTitle,
      level: Number.isInteger(level?.level) ? level.level : null,
      progress: Number(level?.progress) || 0,
    });
  }

  /**
   * Fills the level of the archive written during the current boot.
   *
   * `ensureBaseline` archives the ended year before the trophies are evaluated, so its identity
   * carries no level yet. Called once the boot evaluation gives the level, this completes that
   * fresh archive only: an older archive (another boot day) is never rewritten with today's level.
   *
   * @param {{level?: number, progress?: number}|null} level - Level returned by the boot evaluation.
   * @param {number} [nowMs] - Trusted instant of the boot.
   * @returns {Promise<boolean>} True when an archive was completed.
   */
  async freezeArchivedLevel(level, nowMs = Date.now()) {
    const value = Number(level?.level);
    if (!Number.isInteger(value) || value <= 0) return false;
    const progress = Math.max(0, Math.min(Number(level?.progress) || 0, 1));
    const state = await this.readState();
    const bootDay = new Date(nowMs).toISOString().slice(0, 10);
    const target = Object.values(state.archives).find(
      (archive) =>
        archive.identity !== null &&
        archive.identity.level === null &&
        dayOf(archive.archivedAt) === bootDay
    );
    if (!target) return false;
    target.identity = { ...target.identity, level: value, progress };
    try {
      await storageRepository.setUserState(USER_STATE_KEYS.YEARLY_RECAP, {
        version: 1,
        baseline: state.baseline,
        archives: state.archives,
        profiles: state.profiles,
        openedYears: state.openedYears,
      });
      return true;
    } catch (error) {
      console.warn('[YearlyRecapManager] The archived recap level could not be stored.', error);
      return false;
    }
  }

  /**
   * Reads the personal recap of one year.
   *
   * The `source` tells which counters were used, and `period` is the window those counters really
   * cover. It is not the nominal January-to-December window: a baseline taken at the first launch
   * only counts from that launch, and an account created after a year has no data for it at all.
   *
   * @param {number} year - Recap year.
   * @param {object} [options] - Reads to use.
   * @param {number|null} [options.firstYear=null] - First recap year (`yearlyRecap.firstYear`).
   * @param {number|null} [options.openYear=null] - Year whose seasonal window is open. Live
   *   counters only belong to that year (or to the current calendar year when no window is open);
   *   a finished calendar year is frozen at 31 December even inside a cross-year window.
   * @param {number} [options.nowMs] - Trusted instant, for the end of a live period.
   * @returns {Promise<{year: number, source: 'archive'|'baseline'|'first-year'|'before-account'|
   *   'missing', counters?: object, period?: {from: string, to: string},
   *   identity?: {icon: string, photo: string, title: string, titleText: string,
   *   level: number|null, progress: number}|null, accountCreatedAt?: string}>} The recap, or why it
   *   cannot be shown. `identity` is the frozen avatar/title/level of an archived year, or null.
   */
  async getPersonalRecap(year, { firstYear = null, openYear = null, nowMs = Date.now() } = {}) {
    const [state, account] = await Promise.all([
      this.readState(),
      accountManager.getAccount().catch(() => null),
    ]);
    const createdAt = typeof account?.createdAt === 'string' ? account.createdAt : '';
    const createdDay = dayOf(createdAt);
    const createdYear = YearlyRecapManager.getAccountYear(createdAt);
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;
    const today = new Date(nowMs).toISOString().slice(0, 10);
    const currentYear = new Date(nowMs).getUTCFullYear();
    // A finished calendar year is frozen: even a window that runs into January must not count
    // January activity under the year that ended. Live counters only belong to the year whose
    // seasonal window is open, or to the current calendar year when no window is open.
    const finished = year < currentYear;
    const live = !finished && (openYear === null ? year === currentYear : openYear === year);

    // An account created after the year cannot have any statistic of it. Without this guard the
    // first-year fallback would show the 2027 totals of a 2027 account under 2026.
    if (createdYear !== null && createdYear > year) {
      return { year, source: 'before-account', accountCreatedAt: createdAt };
    }

    const archived = state.archives[String(year)];
    if (archived) {
      // Archives written at a January boot used to carry the boot day as their end; clamp it so
      // the displayed period never leaves the recap year.
      const archiveTo = dayOf(archived.to) || yearEnd;
      const to = archiveTo > yearEnd ? yearEnd : archiveTo;
      const from = latestDay(dayOf(archived.from), createdDay, yearStart);
      return {
        year,
        source: 'archive',
        counters: YearlyRecapManager.normalizeCounters(archived.counters),
        period: {
          from: from > to ? to : from,
          to,
        },
        identity: normalizeIdentity(archived.identity),
      };
    }

    if (state.baseline?.year === year) {
      // A baseline gives live counters while its year is still running. Once the calendar year
      // is over, the same difference is frozen at 31 December: the archive is normally written
      // at the next boot, and until then this keeps the page and the share on the ended year.
      const current = await this.collectCounters();
      const zeroBaseline = isEmptyCounters(state.baseline.counters);
      return {
        year,
        source: 'baseline',
        counters: YearlyRecapManager.subtract(current, state.baseline.counters),
        period: {
          from: zeroBaseline
            ? latestDay(createdDay, yearStart)
            : latestDay(dayOf(state.baseline.capturedAt), createdDay, yearStart),
          to: live ? today : yearEnd,
        },
      };
    }

    // The launch year is the one every counter of the save belongs to: the game shipped in 2026, so
    // a save that has no baseline yet (the feature arrived after that save) still reads its full
    // totals here. It only applies to the LIVE year: for an older year those totals would contain
    // every year since, and no archive means the year is simply not kept.
    if (Number.isInteger(firstYear) && year === firstYear && live) {
      return {
        year,
        source: 'first-year',
        counters: await this.collectCounters(),
        period: { from: latestDay(createdDay, yearStart), to: today },
      };
    }

    return { year, source: 'missing' };
  }

  /**
   * Reads the public name and avatar of the friends, and persists what it fetched.
   *
   * The social card cache is the first source (a followed player is already stored locally). A
   * player without a cached card is fetched in ONE batched request per page, then kept in
   * `profiles` for a month: the yearly page must not ask the worker for the same five players on
   * every visit. A player who has no published card is remembered as an empty profile, so the
   * missing name does not cost a request on every load either.
   *
   * @param {string[]} uuids - Friend UUIDs to describe (at most five are used).
   * @param {number} [nowMs] - Instant of the read.
   * @returns {Promise<Record<string, {username: string, avatar: string}>>} The profiles that are
   *   known, keyed by UUID. A player with no card is simply absent.
   */
  async getFriendProfiles(uuids, nowMs = Date.now()) {
    const cleaned = Array.from(
      new Set(
        (Array.isArray(uuids) ? uuids : [])
          .map((uuid) => (typeof uuid === 'string' ? uuid.trim() : ''))
          .filter((uuid) => uuid !== '')
      )
    ).slice(0, 5);
    if (cleaned.length === 0) return {};

    const [state, social] = await Promise.all([
      this.readState(),
      socialManager.getState().catch(() => ({ cardCache: {}, cardFetchedAt: {} })),
    ]);
    const profiles = { ...state.profiles };
    const missing = [];
    let changed = false;

    cleaned.forEach((uuid) => {
      const card = social.cardCache?.[uuid];
      if (card && typeof card === 'object') {
        const username = typeof card.username === 'string' ? card.username.trim().slice(0, 40) : '';
        const avatar =
          typeof card.profile_picture_id === 'string' ? card.profile_picture_id.trim() : '';
        const current = profiles[uuid];
        if (!current || current.username !== username || current.avatar !== avatar) {
          const fetchedAt = Number(social.cardFetchedAt?.[uuid]);
          profiles[uuid] = {
            username,
            avatar,
            fetchedAt: new Date(Number.isFinite(fetchedAt) && fetchedAt > 0 ? fetchedAt : nowMs)
              .toISOString(),
          };
          changed = true;
        }
        return;
      }

      const cached = profiles[uuid];
      const fetchedAt = cached ? Date.parse(cached.fetchedAt) : NaN;
      if (!cached || !Number.isFinite(fetchedAt) || nowMs - fetchedAt > PROFILE_CACHE_MS) {
        missing.push(uuid);
      }
    });

    if (missing.length > 0) {
      try {
        const cards = await socialManager.getCardsByUuids(missing);
        const byUuid = new Map(
          (Array.isArray(cards) ? cards : [])
            .filter((card) => card && typeof card.uuid === 'string')
            .map((card) => [card.uuid, card])
        );
        missing.forEach((uuid) => {
          const card = byUuid.get(uuid);
          profiles[uuid] = {
            username: typeof card?.username === 'string' ? card.username.trim().slice(0, 40) : '',
            avatar:
              typeof card?.profile_picture_id === 'string' ? card.profile_picture_id.trim() : '',
            fetchedAt: new Date(nowMs).toISOString(),
          };
          changed = true;
        });
      } catch (error) {
        console.warn('[YearlyRecapManager] The friend profiles could not be read.', error);
      }
    }

    if (changed) await this.saveProfiles(profiles);

    const result = {};
    cleaned.forEach((uuid) => {
      const profile = profiles[uuid];
      if (profile && (profile.username !== '' || profile.avatar !== '')) {
        result[uuid] = { username: profile.username, avatar: profile.avatar };
      }
    });
    return result;
  }

  /**
   * Stores the friend profile cache without touching a baseline taken meanwhile.
   *
   * @param {Record<string, {username: string, avatar: string, fetchedAt: string}>} profiles - The
   *   cache to store.
   * @returns {Promise<void>} Resolves once the write was attempted (failures are logged).
   */
  async saveProfiles(profiles) {
    try {
      const latest = normalizeState(
        await storageRepository.getUserState(USER_STATE_KEYS.YEARLY_RECAP)
      );
      await storageRepository.setUserState(USER_STATE_KEYS.YEARLY_RECAP, {
        version: 1,
        baseline: latest.baseline,
        archives: latest.archives,
        profiles,
        openedYears: latest.openedYears,
      });
    } catch (error) {
      console.warn('[YearlyRecapManager] The friend profiles could not be stored.', error);
    }
  }

  /**
   * Records that the player opened their own recap of one year.
   *
   * The yearly trophies of `data/trophies/yearly.json` read that list, so the call is the single
   * source of the unlock. It is idempotent: an already recorded year writes nothing and returns
   * false. A malformed year is ignored rather than stored, and a failed write only logs (the recap
   * page still displays).
   *
   * @param {number} year - Recap year displayed to the player.
   * @returns {Promise<boolean>} True when the year was added to the save.
   */
  async recordOpenedYear(year) {
    const value = counter(year);
    if (value < 1000 || value > 9999) return false;
    const state = await this.readState();
    if (state.openedYears.includes(value)) return false;
    try {
      await storageRepository.setUserState(USER_STATE_KEYS.YEARLY_RECAP, {
        version: 1,
        baseline: state.baseline,
        archives: state.archives,
        profiles: state.profiles,
        openedYears: normalizeOpenedYears([...state.openedYears, value]),
      });
      console.info(`[YearlyRecapManager] Recap of ${value} marked as opened.`);
      return true;
    } catch (error) {
      console.warn('[YearlyRecapManager] The opened recap year could not be stored.', error);
      return false;
    }
  }

  /**
   * Reads the precomputed community recap of one year.
   *
   * @param {number} year - Recap year.
   * @returns {Promise<{status: 'ok', recap: object}|{status: 'missing'}|{status: 'error'}>} The
   *   recap, or why it is not shown.
   */
  async getGlobalRecap(year) {
    try {
      const headers = withApiEnvironment();
      const response = await fetch(`${SOCIAL_API_BASE_URL}/yearlyrecap?year=${year}`, {
        cache: 'no-store',
        ...(headers !== undefined ? { headers } : {}),
      });
      if (response.status === 404) return { status: 'missing' };
      if (!response.ok) return { status: 'error' };
      const payload = await response.json();
      const recap = payload?.recap ?? payload;
      if (!recap || typeof recap !== 'object' || Array.isArray(recap)) return { status: 'error' };
      return { status: 'ok', recap };
    } catch (error) {
      console.warn('[YearlyRecapManager] The global recap could not be read.', error);
      return { status: 'error' };
    }
  }

  /**
   * Open window for the current time, read from the configuration.
   *
   * @param {number} [nowMs] - Instant to test.
   * @returns {Promise<{year: number, start: number, end: number}|null>} The open window, or null.
   */
  async getOpenWindowNow(nowMs = Date.now()) {
    try {
      return YearlyRecapManager.getOpenWindow(await this.getSchedule(), nowMs);
    } catch (error) {
      console.warn('[YearlyRecapManager] The recap window could not be read.', error);
      return null;
    }
  }

  /**
   * Reads the real window and the preview from the configuration.
   *
   * @param {number} [nowMs] - Instant to test.
   * @returns {Promise<{open: object|null, preview: object|null}>} The seasonal state.
   */
  async getSeasonNow(nowMs = Date.now()) {
    try {
      return YearlyRecapManager.getSeasonState(await this.getSchedule(), nowMs);
    } catch (error) {
      console.warn('[YearlyRecapManager] The recap season could not be read.', error);
      return { open: null, preview: null };
    }
  }

  /**
   * Reads the years one player already shared.
   *
   * @param {string} uuid - Player UUID from the shared link.
   * @returns {Promise<{status: 'ok', years: number[]}|{status: 'error'}>} The available years.
   */
  async getSharedYears(uuid) {
    const clean = typeof uuid === 'string' ? uuid.trim().toLowerCase() : '';
    if (clean === '') return { status: 'error' };
    try {
      const headers = withApiEnvironment();
      const response = await fetch(
        `${SOCIAL_API_BASE_URL}/yearlyrecap/user?uuid=${encodeURIComponent(clean)}`,
        { cache: 'no-store', ...(headers !== undefined ? { headers } : {}) }
      );
      if (!response.ok) return { status: 'error' };
      const payload = await response.json();
      const years = Array.isArray(payload?.years)
        ? Array.from(
            new Set(
              payload.years
                .map((year) => Math.trunc(Number(year)))
                .filter((year) => Number.isInteger(year) && year > 0)
            )
          ).sort((left, right) => left - right)
        : [];
      return { status: 'ok', years };
    } catch (error) {
      console.warn('[YearlyRecapManager] The shared years could not be read.', error);
      return { status: 'error' };
    }
  }

  /**
   * Reads one public shared personal recap.
   *
   * @param {string} uuid - Player UUID from the shared link.
   * @param {number} year - Recap year.
   * @returns {Promise<{status: 'ok', stats: object, generatedAt?: string}|
   *   {status: 'missing'}|{status: 'error'}>} The shared document.
   */
  async getSharedRecap(uuid, year) {
    const clean = typeof uuid === 'string' ? uuid.trim().toLowerCase() : '';
    if (clean === '' || !Number.isInteger(year)) return { status: 'error' };
    try {
      const headers = withApiEnvironment();
      const response = await fetch(
        `${SOCIAL_API_BASE_URL}/yearlyrecap/user?uuid=${encodeURIComponent(clean)}&year=${year}`,
        { cache: 'no-store', ...(headers !== undefined ? { headers } : {}) }
      );
      if (response.status === 404) return { status: 'missing' };
      if (!response.ok) return { status: 'error' };
      const payload = await response.json();
      const stats = payload?.stats;
      if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return { status: 'error' };
      return {
        status: 'ok',
        stats,
        ...(typeof payload.generatedAt === 'string' ? { generatedAt: payload.generatedAt } : {}),
      };
    } catch (error) {
      console.warn('[YearlyRecapManager] The shared recap could not be read.', error);
      return { status: 'error' };
    }
  }

  /**
   * Builds the complete stats document sent by a personal recap share.
   *
   * Both the Share button of `blockyrecap.html` and the background share at boot use this builder,
   * so the two paths publish the exact same document. It carries what the page displays: the
   * current pseudo, the year, the avatar, title and level of the year (the frozen ones of an archive,
   * else the current ones), every counter and the ranked friends. The worker adds its own year and
   * timestamp.
   *
   * @param {object} data - Prepared values of the recap.
   * @param {number} data.year - Recap year.
   * @param {{from: string, to: string}|null} [data.period=null] - Period covered by the counters.
   * @param {object} [data.counters={}] - Normalized recap counters.
   * @param {object} [data.profile={}] - Stored profile (current pseudo and current avatar/title).
   * @param {string} [data.profileTitle=''] - Worn title resolved in the active language.
   * @param {{level: number, progress: number}|null} [data.level=null] - Current player level.
   * @param {{icon?: string, photo?: string, title?: string, titleText?: string,
   *   level?: number|null, progress?: number}|null} [data.identity=null] - Frozen identity of an
   *   archived year. The avatar and the level fall back to the current values field by field; the
   *   title id and its text are frozen as a pair.
   * @param {Array<{uuid: string, name: string, avatar: string, xp: number}>} [data.friends=[]] -
   *   Ranked friends, already named.
   * @param {number} [data.stars=0] - Friendship stars.
   * @returns {object} The document.
   */
  static buildSharedStatsDocument({
    year,
    period = null,
    counters = {},
    profile = {},
    profileTitle = '',
    level = null,
    identity = null,
    friends = [],
    stars = 0,
  } = {}) {
    const source = profile && typeof profile === 'object' ? profile : {};
    const frozen = normalizeIdentity(identity);
    // The pseudo is never frozen: it always follows the current profile. The avatar, the title and
    // the level come from the archive first, and fall back to the current values when absent.
    const icon = frozen && frozen.icon !== ''
      ? frozen.icon
      : (typeof source.icon === 'string' ? source.icon : '');
    const photo = frozen && frozen.photo !== ''
      ? frozen.photo
      : (typeof source.photo === 'string' ? source.photo : '');
    // The title id and its text are frozen together: a frozen id is never paired with the text of
    // the current title, nor the reverse. Only a missing frozen title (id and text both empty)
    // falls back to the current pair.
    const frozenTitle = Boolean(frozen && (frozen.title !== '' || frozen.titleText !== ''));
    const title = frozenTitle
      ? frozen.title
      : (typeof source.title === 'string' ? source.title : '');
    const currentTitleText = typeof profileTitle === 'string' ? profileTitle : '';
    const titleText = frozenTitle ? frozen.titleText : currentTitleText;
    const effectiveLevel = frozen && frozen.level !== null
      ? { level: frozen.level, progress: frozen.progress }
      : level;
    return {
      version: 1,
      year,
      period: period ?? null,
      profile: {
        name: (typeof source.name === 'string' ? source.name.trim() : '') ||
          i18n.t('recap.profile.anonymous'),
        title,
        titleText,
        icon,
        photo,
        level: Number.isInteger(effectiveLevel?.level) ? effectiveLevel.level : null,
        progress: Math.max(0, Math.min(Number(effectiveLevel?.progress) || 0, 1)),
      },
      counters: counters && typeof counters === 'object' ? counters : {},
      friends: (Array.isArray(friends) ? friends : []).slice(0, 5).map((entry) => ({
        uuid: entry?.uuid,
        name: entry?.name || i18n.t('recap.friends.unknown'),
        avatar: entry?.avatar || '',
        xp: entry?.xp,
      })),
      stars: Math.max(0, Math.trunc(Number(stars) || 0)),
    };
  }

  /**
   * Tells whether a stats document can be published under one recap year.
   *
   * The worker owns the year and the timestamp of the stored document, and refuses a body that
   * contradicts them. The client runs the same checks before any network call: the labelled year
   * must be the year it publishes, and the covered period must be a real range of that year (a
   * recap of 2026 can never announce a day of 2027, even in a window that runs into January).
   *
   * @param {object} stats - Document built for the share.
   * @param {number} year - Recap year it is published under.
   * @returns {boolean} True when the document is consistent with the year.
   */
  static isShareableStats(stats, year) {
    if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return false;
    if (!Number.isInteger(year) || year <= 0) return false;
    if (stats.year !== undefined && stats.year !== year) return false;
    if (stats.period !== undefined && stats.period !== null) {
      const { from, to } = stats.period;
      if (!isDayInYear(from, year) || !isDayInYear(to, year) || from > to) return false;
    }
    return true;
  }

  /**
   * Builds the stats document of one year's personal recap from the local save.
   *
   * Same reads as the personal tab of `blockyrecap.html`: the profile, the worn title in the game
   * language, the level, the five best friends with their public names and avatars, and the
   * friendship stars. A failed read falls back to its empty value instead of blocking the share.
   *
   * @param {number} year - Recap year.
   * @param {{period?: object, counters?: object, identity?: object|null}} recap - Personal recap
   *   returned by `getPersonalRecap`.
   * @param {number} [nowMs] - Trusted instant.
   * @returns {Promise<object>} The stats document.
   */
  async buildPersonalStats(year, recap, nowMs = Date.now()) {
    const [rawProfile, trophies] = await Promise.all([
      profileManager.getProfile().catch((error) => {
        console.warn('[YearlyRecapManager] The profile could not be read.', error);
        return { name: '', icon: '', photo: '', title: '' };
      }),
      trophyManager.getSummary().catch((error) => {
        console.warn('[YearlyRecapManager] The player level could not be read.', error);
        return null;
      }),
    ]);
    const profile =
      rawProfile && typeof rawProfile === 'object'
        ? rawProfile
        : { name: '', icon: '', photo: '', title: '' };

    let profileTitle =
      typeof profile.titleText === 'string' ? profile.titleText.trim() : '';
    const titleId = typeof profile.title === 'string' ? profile.title.trim() : '';
    if (titleId !== '') {
      try {
        const title = await titleManager.getTitle(titleId);
        if (title) profileTitle = TitleManager.titleText(title, i18n.getLang());
      } catch (error) {
        console.warn(`[YearlyRecapManager] The title "${titleId}" could not be read.`, error);
      }
    }

    const counters = YearlyRecapManager.normalizeCounters(recap?.counters);
    const entries = Object.entries(counters.friendXp ?? {})
      .map(([uuid, xp]) => ({ uuid, xp: Math.max(0, Math.trunc(Number(xp) || 0)) }))
      .filter((entry) => entry.xp > 0)
      .sort((left, right) => right.xp - left.xp || left.uuid.localeCompare(right.uuid))
      .slice(0, 5);
    let profiles = {};
    if (entries.length > 0) {
      profiles = await this.getFriendProfiles(
        entries.map((entry) => entry.uuid),
        nowMs
      ).catch((error) => {
        console.warn('[YearlyRecapManager] The friend profiles could not be read.', error);
        return {};
      });
    }
    let stars = 0;
    try {
      const tiers = await friendshipManager.getTiers();
      stars = friendshipManager.describeXp(counters.bestfriendXp, tiers).stars;
    } catch (error) {
      console.warn('[YearlyRecapManager] The friendship stars could not be read.', error);
    }

    return YearlyRecapManager.buildSharedStatsDocument({
      year,
      period: recap?.period ?? null,
      counters,
      profile,
      profileTitle,
      level: trophies?.level ?? null,
      identity: recap?.identity ?? null,
      friends: entries.map((entry) => ({
        uuid: entry.uuid,
        name: profiles[entry.uuid]?.username || i18n.t('recap.friends.unknown'),
        avatar: profiles[entry.uuid]?.avatar || '',
        xp: entry.xp,
      })),
      stars,
    });
  }

  /**
   * Publishes the personal recap of the open year in the background, at boot.
   *
   * Only an online account (one that already has its secret code) is sent: a local-only account is
   * never turned into an online one. Nothing leaves outside the real recap window (the preview
   * days show no data). The worker replaces the row of the same year, so the boot share keeps the
   * published document current without creating duplicates. Failures only log.
   *
   * @param {number} [nowMs] - Trusted instant.
   * @returns {Promise<{status: 'ok', year: number, generatedAt?: string}|
   *   {status: 'skipped', reason: 'local'|'closed'|'empty'}|{status: 'closed'}|
   *   {status: 'error', code?: number}>} The outcome of the share.
   */
  async autoSharePersonalRecap(nowMs = Date.now()) {
    try {
      const authCode = await socialManager.getAuthCode().catch(() => '');
      if (!authCode) return { status: 'skipped', reason: 'local' };
      const uuid = await accountManager.getUuid().catch(() => '');
      if (!uuid) return { status: 'skipped', reason: 'local' };
      const schedule = await this.getSchedule();
      const open = YearlyRecapManager.getOpenWindow(schedule, nowMs);
      if (!open) return { status: 'skipped', reason: 'closed' };
      const recap = await this.getPersonalRecap(open.year, {
        firstYear: schedule.firstYear,
        openYear: open.year,
        nowMs,
      });
      if (recap.source === 'missing' || recap.source === 'before-account') {
        return { status: 'skipped', reason: 'empty' };
      }
      const stats = await this.buildPersonalStats(open.year, recap, nowMs);
      const answer = await this.sharePersonalRecap(uuid, authCode, open.year, stats, nowMs);
      if (answer.status === 'ok') {
        console.info(`[YearlyRecapManager] Recap of ${open.year} shared at boot.`);
      }
      return answer;
    } catch (error) {
      console.warn('[YearlyRecapManager] The recap could not be shared at boot.', error);
      return { status: 'error' };
    }
  }

  /**
   * Publishes the personal recap of one year.
   *
   * @param {string} uuid - Authenticated player UUID.
   * @param {string} authCode - Account authentication code.
   * @param {number} year - Recap year.
   * @param {object} stats - Everything the page displays.
   * @param {number} [nowMs] - Trusted instant, for the seasonal guard and the tests.
   * @returns {Promise<{status: 'ok', year: number, generatedAt?: string}|
   *   {status: 'closed'}|{status: 'error', code?: number}>} The stored share, the seasonal refusal,
   *   or the failure.
   */
  async sharePersonalRecap(uuid, authCode, year, stats, nowMs = Date.now()) {
    const cleanUuid = typeof uuid === 'string' ? uuid.trim().toLowerCase() : '';
    const cleanCode = typeof authCode === 'string' ? authCode.trim().toUpperCase() : '';
    if (cleanUuid === '' || cleanCode === '' || !Number.isInteger(year) ||
      !YearlyRecapManager.isShareableStats(stats, year)) {
      return { status: 'error' };
    }
    try {
      const schedule = await this.getSchedule();
      if (!YearlyRecapManager.canShareYear(schedule, year, nowMs)) {
        return { status: 'closed' };
      }
      const headers = withApiEnvironment({ 'Content-Type': 'application/json' });
      const response = await fetch(`${SOCIAL_API_BASE_URL}/yearlyrecap/share`, {
        method: 'POST',
        cache: 'no-store',
        headers,
        body: JSON.stringify({ uuid: cleanUuid, auth_code: cleanCode, year, stats }),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) return { status: 'error', code: response.status };
      return {
        status: 'ok',
        year: Number(payload?.year) || year,
        ...(typeof payload?.generatedAt === 'string' ? { generatedAt: payload.generatedAt } : {}),
      };
    } catch (error) {
      console.warn('[YearlyRecapManager] The personal recap could not be shared.', error);
      return { status: 'error' };
    }
  }
}

/** Shared instance used by the menu and the recap page. */
export const yearlyRecapManager = new YearlyRecapManager();

export default yearlyRecapManager;
