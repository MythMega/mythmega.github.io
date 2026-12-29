/**
 * IllagerQuestManager - the dated quests of the Illager currencies.
 *
 * Reference: `data/illager_shop/illager_currencies.json` (each currency carries its `Quests`),
 * `js/business/IllagerShopManager.js` (the currency and its balance) and
 * `js/business/SparksManager.js` (the Sparks reward).
 *
 * WHAT THE PLAYER SEES
 *   A quest is a dated objective attached to ONE currency: reaching its requirement pays a quantity
 *   of that currency, some Sparks and some experience. The quests of a currency start on their
 *   `StartDate` and end on their own `ExpirationDate`, or on the one of the currency when the quest
 *   does not give one. A quest that is not available yet is never revealed with its requirement:
 *   the dialog only counts down to the next start.
 *
 * COUNTERS
 *   A counter starts on the first day of the quest and belongs to the quest id: a quest of a later
 *   week is a different id, so its counter starts at zero without any reset pass. The events that
 *   move a counter are the ones the rest of the app already publishes (`MINING_UPDATED`,
 *   `BOOSTER_OPENED`, `DAILY_REWARDS_UPDATED`, `CARDS_OBTAINED` from the Mine Pick) plus the flows
 *   that had no event of their own (`CARD_SOLD`, `BINDER_SHARED`, `PROFILE_CARD_EXPORTED`,
 *   `CHANGELOG_OPENED`, `TITLE_SELECTED`, `SAVE_EXPORTED`, `SAVE_UPLOADED`,
 *   `CARD_RENDER_MODE_CHANGED`) and the button of a `CustomWebsiteOpen`
 *   quest, which records its own visit. The actions that had no event of their own now publish one
 *   (`BUNDLE_USED`, `ENDER_PEARL_USED`, `GOLDEN_PICKAXE_USED`), and `CRAFT_UPDATED` and
 *   `CARDS_OBTAINED` (`source: 'purchase'`) feed the craft and card-purchase quests. The social
 *   objectives follow the same rule: `FOLLOW_ADDED`,
 *   `TRADE_COMPLETED` and `PROFILE_CARD_PUBLISHED` are published by `SocialManager`/`TradeManager`
 *   once the server accepted the action, so a refused call never moves a counter. `FRIEND_LIKED`
 *   (`LikesManager`, one event per accepted request), `FRIEND_BINDER_OPENED` (`FriendBinderDialog`),
 *   `WISHLIST_CARD_ADDED` (`WishlistManager`, an addition only) and `INFO_PAGE_OPENED` (`InfoView`)
 *   feed the like, friend-binder, wishlist and information-page objectives.
 *   The mine counter is absolute (`totalMined`): the manager keeps the last value it saw and adds
 *   only the difference, so a reload never counts a block twice.
 *
 * DAILY QUESTS
 *   Daily quests are separate from the currencies and from the dated quests: they come from
 *   `settings/dailyquest.json`, whose `ListPossibleQuest` lists every eligible objective with a
 *   `Values` block (XP, Sparks and requirement ranges), and whose `BlacklistedQuest` removes the
 *   ones the game must not offer. Every UTC day offers THREE different quests drawn from that pool,
 *   with a requirement and rewards inside the declared ranges. Each draw is seeded with
 *   `"<day>-<questNumber>"` (the 1-based number of the quest in the day) and nothing else, so every
 *   player gets the same three quests on the same day. The types are drawn WITHOUT replacement, so
 *   the three quests are always different. A daily quest lives one day: its id carries the day and
 *   its number, and tomorrow simply asks for other ids. A `CustomWebsiteOpen` entry is offered only
 *   when it declares a valid http(s) `UrlButtonGo`, and its `Label` becomes the quest name. A daily
 *   claim raises its own trophy counter (`stats.dailyQuestsCompleted`), never the classic one.
 *
 *   AN IMPOSSIBLE DAY IS NOT A QUEST: `ONLINE_DAILY_QUESTS` lists the objectives that only answer
 *   on the worker (a like, a follow, a trade, the binder of a followed player). They need the
 *   secret code a first publication creates, so a player who never published anything is left with
 *   them without a way to finish. Those entries are dropped from the pool when it is READ, so the
 *   draw of the day never asks for one. The decision is taken once per session, on the save only
 *   (no network call at boot): publishing a card later in the day changes nothing until the next
 *   load. The DATED quests of the currencies are never trimmed: they are also the tour of the
 *   online side, so a weekly objective stays even when the account cannot do it yet.
 *
 * A CLAIM IS ONE TRANSACTION: the currency, the Sparks, the XP and the claim mark are written
 * together, so a failure can never pay a reward without recording it (or the other way around).
 * The experience is stored here and added to the derived total of `TrophyManager`.
 */

import { storageRepository, STORES } from '../models/StorageRepository.js';
import eventBus, { EVENTS } from '../utils/EventBus.js';
import { truncatePercent } from '../utils/Percent.js';
import dateSyncManager from './DateSyncManager.js';
import miningManager from './MiningManager.js';
import illagerShopManager, { ILLAGER_SHOP_EVENT } from './IllagerShopManager.js';
import sparksManager, { SPARKS_SOURCES } from './SparksManager.js';
import { USER_STATE_KEYS } from './AccountManager.js';
import trophyManager from './TrophyManager.js';
import {
  DAILY_QUEST_ID_PREFIX,
  ILLAGER_QUESTS_STATE_KEY,
  normalizeQuestState,
} from './IllagerQuestState.js';
import { ILLAGER_QUEST_TYPES } from './IllagerQuestTypes.js';
import { BoosterManager } from './BoosterManager.js';
import socialManager from './SocialManager.js';
import { createSeededRandom } from '../utils/SeededRandom.js';

/**
 * Objective a quest asks the player to reach.
 *
 * The list itself lives in `js/business/IllagerQuestTypes.js`: the linter validates the data files
 * against it, so the game and the editor cannot drift away from what is accepted. Re-exported
 * here because every caller of the quest manager imports it from this module.
 */
export { ILLAGER_QUEST_TYPES };

/** Name of the event published when a quest progresses or is claimed. */
export const ILLAGER_QUESTS_EVENT = 'ILLAGER_QUESTS_UPDATED';

/** Path of the daily quest pool. */
export const DAILY_QUEST_CONFIG_PATH = 'settings/dailyquest.json';

/** Number of daily quests offered each day. */
export const DAILY_QUEST_COUNT = 3;

/**
 * Daily objectives that cannot be completed without an ONLINE account.
 *
 * Every one of them answers on the worker: a like, a follow, a trade and the binder of a followed
 * player all need the secret code a first publication creates (`SocialManager.getAuthCode()`). The
 * dated quests keep them whatever the account is, so this list only trims the daily pool. Never add
 * a type here that a player can do offline.
 */
export const ONLINE_DAILY_QUESTS = Object.freeze([
  ILLAGER_QUEST_TYPES.LIKE_FRIEND,
  ILLAGER_QUEST_TYPES.ADD_FRIEND,
  ILLAGER_QUEST_TYPES.TRADE_COMPLETE,
  ILLAGER_QUEST_TYPES.OPEN_FRIEND_BINDER,
]);

/**
 * Boosters a player opens before the "new quest" notification is allowed.
 *
 * The first minutes of a run are already full of things to read (the starters, the first pack, the
 * onboarding): announcing a dated quest there only competes with them. Nothing is lost by waiting -
 * a skipped quest is NOT marked as announced, so it is told as soon as the counter passes this
 * threshold - and the quest itself stays available the whole time.
 */
export const QUEST_ANNOUNCEMENT_MIN_BOOSTERS = 3;

/** Error codes raised by this manager. */
export const ILLAGER_QUEST_ERRORS = Object.freeze({
  NO_DAY: 'NO_DAY',
  UNKNOWN_QUEST: 'UNKNOWN_QUEST',
  NOT_AVAILABLE: 'NOT_AVAILABLE',
  INCOMPLETE: 'INCOMPLETE',
  ALREADY_CLAIMED: 'ALREADY_CLAIMED',
});

/** i18n keys of the error codes, so the view never invents its own message. */
const ERROR_MESSAGE_KEYS = Object.freeze({
  [ILLAGER_QUEST_ERRORS.NO_DAY]: 'mineblock.quests.error.day',
  [ILLAGER_QUEST_ERRORS.UNKNOWN_QUEST]: 'mineblock.quests.error.unknown',
  [ILLAGER_QUEST_ERRORS.NOT_AVAILABLE]: 'mineblock.quests.error.unavailable',
  [ILLAGER_QUEST_ERRORS.INCOMPLETE]: 'mineblock.quests.error.incomplete',
  [ILLAGER_QUEST_ERRORS.ALREADY_CLAIMED]: 'mineblock.quests.error.claimed',
});

/**
 * Returns the i18n key describing a quest error code.
 *
 * @param {unknown} code - Error code (`ILLAGER_QUEST_ERRORS`).
 * @returns {string} The translation key, falling back to the generic one.
 */
export function getIllagerQuestErrorMessageKey(code) {
  return ERROR_MESSAGE_KEYS[code] ?? 'mineblock.quests.error.generic';
}

/** UTC day written `YYYY-MM-DD`. */
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const QUEST_TYPE_VALUES = new Set(Object.values(ILLAGER_QUEST_TYPES));

/** Raised by every refused quest operation, with a stable `code`. */
export class IllagerQuestError extends Error {
  /**
   * @param {string} code - One of `ILLAGER_QUEST_ERRORS`.
   * @param {string} message - Technical message (the UI shows a translated one).
   */
  constructor(code, message) {
    super(message);
    this.name = 'IllagerQuestError';
    this.code = code;
  }
}

export class IllagerQuestManager {
  constructor() {
    /** @type {Array<object>|null} Quests read from the currencies. */
    this.quests = null;
    /** @type {Promise<void>|null} In-flight load, to de-duplicate concurrent calls. */
    this.initPromise = null;
    /** @type {boolean} Whether the progress listeners were attached. */
    this.started = false;
    /**
     * First clock synchronization attempt. Day-dependent writes wait for it: an event of the first
     * seconds (a booster opened before the network answered) must not be filed under the frozen day
     * of the previous session.
     * @type {Promise<unknown>}
     */
    this.clockReady = Promise.resolve();
    /** @type {Array<Function>} Unsubscribers of the progress listeners. */
    this.unsubscribers = [];
    /** @type {string|null} Last UTC day the availability check ran on. */
    this.lastCheckedDay = null;
    /** @type {Array<object>|null} Daily quest pool read from `settings/dailyquest.json`. */
    this.dailyPool = null;
    /** @type {Promise<void>|null} In-flight read of the daily pool. */
    this.dailyPoolPromise = null;
  }

  /**
   * Logs with the manager prefix.
   *
   * @param {...unknown} args - Values forwarded to `console.info`.
   * @returns {void}
   */
  log(...args) {
    console.info('[IllagerQuestManager]', ...args);
  }

  /**
   * Reads and normalizes the quests of every currency once per session.
   *
   * @param {object} [options] - Load options.
   * @param {boolean} [options.force=false] - Re-read the data files even when they are cached.
   * @returns {Promise<void>} Resolves once the manager is usable.
   */
  async init({ force = false } = {}) {
    if (this.quests && this.dailyPool && !force) return;
    if (this.initPromise && !force) return this.initPromise;

    this.initPromise = (async () => {
      await Promise.all([illagerShopManager.init({ force }), this.loadDailyPool(force)]);
      const quests = [];
      const seen = new Set();
      (illagerShopManager.currencies ?? []).forEach((currency) => {
        (currency.quests ?? []).forEach((raw) => {
          const quest = IllagerQuestManager.normalizeQuest(raw, currency, seen);
          if (!quest) return;
          seen.add(quest.id);
          quests.push(quest);
        });
      });
      quests.sort((left, right) => {
        if (left.start !== right.start) return left.start < right.start ? -1 : 1;
        return left.id < right.id ? -1 : 1;
      });
      this.quests = quests;
      this.log(`Ready (${quests.length} quest(s)).`);
    })();

    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  /**
   * Reads the daily quest pool once per session.
   *
   * A missing or broken file leaves the pool empty: the daily dialog then says there is nothing
   * today, instead of breaking the mine. The pool is independent of the currencies and of the
   * dated quests, so a currency can expire without taking the daily quests with it.
   *
   * @param {boolean} [force=false] - Re-read the file even when a pool is cached.
   * @returns {Promise<void>} Resolves once the pool is known.
   */
  async loadDailyPool(force = false) {
    if (this.dailyPool && !force) return;
    if (this.dailyPoolPromise && !force) return this.dailyPoolPromise;

    this.dailyPoolPromise = (async () => {
      try {
        const raw = await BoosterManager.fetchJson(DAILY_QUEST_CONFIG_PATH);
        this.dailyPool = await this.removeOnlineOnlyQuests(
          IllagerQuestManager.normalizeDailyPool(raw)
        );
      } catch (error) {
        console.warn('[IllagerQuestManager] The daily quest list could not be read.', error);
        this.dailyPool = [];
      }
      this.dailyPool?.length > 0
        ? this.log(`Daily quest pool ready (${this.dailyPool.length} quest(s)).`)
        : this.log('Daily quest pool is empty.');
    })();

    try {
      await this.dailyPoolPromise;
    } finally {
      this.dailyPoolPromise = null;
    }
  }

  /**
   * Tells whether the account can reach the worker at all.
   *
   * Read on the SAVE: the secret code exists once a trainer card was published, and a player who
   * never published one has no follow, no like, no trade and no friend binder. No network call is
   * made, so the boot pays nothing for the answer.
   *
   * @returns {Promise<boolean>} True when the account has the code the worker expects.
   */
  async hasOnlineAccount() {
    try {
      return (await socialManager.getAuthCode()) !== '';
    } catch (error) {
      // An unreadable code is treated as absent: hiding a quest costs one objective, while showing
      // an impossible one costs the player the whole day.
      console.warn('[IllagerQuestManager] The online account could not be read.', error);
      return false;
    }
  }

  /**
   * Drops the daily quests the player could never finish without an online account.
   *
   * Called once, when the pool is read: the draw of the day only ever sees what is left, so a
   * player without an account never receives an objective that needs the worker. Returns the pool
   * untouched as soon as an account exists, which keeps the common case free of a copy.
   *
   * @param {Array<object>} pool - Output of `normalizeDailyPool`.
   * @returns {Promise<Array<object>>} The pool the day draws from.
   */
  async removeOnlineOnlyQuests(pool) {
    if (pool.length === 0 || (await this.hasOnlineAccount())) return pool;
    const kept = pool.filter((entry) => !ONLINE_DAILY_QUESTS.includes(entry.type));
    this.log(`No online account: ${pool.length - kept.length} daily quest(s) hidden.`);
    return kept;
  }

  /**
   * Tells whether a value is a real UTC day.
   *
   * @param {unknown} value - Candidate.
   * @returns {boolean} True for a `YYYY-MM-DD` day that exists in the calendar.
   */
  static isDay(value) {
    if (typeof value !== 'string' || !DAY_PATTERN.test(value)) return false;
    const ms = Date.parse(`${value}T00:00:00.000Z`);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
  }

  /**
   * Reads the `Label` of a quest: one name per language, with a lower-case code.
   *
   * @param {unknown} raw - `Label` of a data file.
   * @returns {Record<string, string>} The names, empty when the field is absent or malformed.
   */
  static normalizeLabels(raw) {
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
   * Reads the `UrlButtonGo` of a quest. Only a web page is accepted: a `javascript:` or `data:` URL
   * written in a data file would turn the quest button into an arbitrary code runner.
   *
   * @param {unknown} raw - `UrlButtonGo` of a data file.
   * @returns {string} The URL, or an empty string when it is not an http(s) page.
   */
  static normalizeQuestUrl(raw) {
    const url = typeof raw === 'string' ? raw.trim() : '';
    return /^https?:\/\//i.test(url) ? url : '';
  }

  /**
   * Normalizes one quest and rejects the ones that cannot run.
   *
   * The checks are the contract of the data file: a quest with an unknown type, a negative reward,
   * a start after its end (or after the end of its currency) or a duplicate id would either never
   * be reachable or be paid twice. Such an entry is dropped with a warning, so the rest of the file
   * keeps working.
   *
   * @param {object} raw - Entry of `Quests`.
   * @param {object} currency - Normalized currency that carries it.
   * @param {Set<string>} seen - Ids already declared by the file.
   * @returns {object|null} The quest, or null when the entry is unusable.
   */
  static normalizeQuest(raw, currency, seen) {
    const id = typeof raw.ID === 'string' ? raw.ID.trim() : '';
    if (id === '') {
      console.warn('[IllagerQuestManager] A quest has no ID; it is ignored.', raw);
      return null;
    }
    if (seen.has(id)) {
      console.warn(`[IllagerQuestManager] Quest "${id}" is declared twice; the second one is ignored.`);
      return null;
    }

    const type = typeof raw.Type === 'string' ? raw.Type.trim() : '';
    if (!QUEST_TYPE_VALUES.has(type)) {
      console.warn(`[IllagerQuestManager] Quest "${id}" has an unknown type "${type}"; it is ignored.`);
      return null;
    }

    const requirement = Math.trunc(Number(raw.RequirementsToUnlock));
    if (!Number.isFinite(requirement) || requirement <= 0) {
      console.warn(`[IllagerQuestManager] Quest "${id}" has no usable requirement; it is ignored.`);
      return null;
    }

    const reward = (value) => {
      const amount = Math.trunc(Number(value));
      return Number.isFinite(amount) && amount > 0 ? amount : 0;
    };
    const rewards = {
      currency: reward(raw.RewardCurrency),
      sparks: reward(raw.RewardSparks),
      xp: reward(raw.RewardXP),
    };
    if (rewards.currency + rewards.sparks + rewards.xp === 0) {
      console.warn(`[IllagerQuestManager] Quest "${id}" grants nothing; it is ignored.`);
      return null;
    }

    const start = typeof raw.StartDate === 'string' ? raw.StartDate.trim() : '';
    if (!IllagerQuestManager.isDay(start)) {
      console.warn(`[IllagerQuestManager] Quest "${id}" has no valid StartDate; it is ignored.`, raw.StartDate);
      return null;
    }

    // The expiration of the currency is the default of the quest, and the ceiling of an explicit
    // one: a quest can never outlive the currency it pays in.
    let expiration = currency.expiration;
    if (raw.ExpirationDate !== undefined && raw.ExpirationDate !== null) {
      const declared = typeof raw.ExpirationDate === 'string' ? raw.ExpirationDate.trim() : '';
      if (IllagerQuestManager.isDay(declared)) {
        expiration = declared;
      } else {
        console.warn(
          `[IllagerQuestManager] Quest "${id}" has an invalid ExpirationDate; the currency expiration is used instead.`,
          raw.ExpirationDate
        );
      }
    }
    if (currency.expiration && expiration && expiration > currency.expiration) {
      console.warn(
        `[IllagerQuestManager] Quest "${id}" ends after its currency; it is clamped to ${currency.expiration}.`
      );
      expiration = currency.expiration;
    }
    if (currency.expiration && start > currency.expiration) {
      console.warn(`[IllagerQuestManager] Quest "${id}" starts after its currency expired; it is ignored.`);
      return null;
    }
    if (expiration && start > expiration) {
      console.warn(`[IllagerQuestManager] Quest "${id}" starts after it expires; it is ignored.`);
      return null;
    }

    // The default name of a quest is its type; `Label` overrides it per language, so a data file
    // can write its own sentence without a translation key.
    const labels = IllagerQuestManager.normalizeLabels(raw.Label);
    const url = IllagerQuestManager.normalizeQuestUrl(raw.UrlButtonGo);

    return {
      id,
      type,
      typeKey: `mineblock.quests.type.${type}`,
      labels,
      url,
      currencyId: currency.id,
      currencyName: currency.name,
      currencyTexture: currency.texture,
      requirement,
      start,
      expiration,
      rewards,
    };
  }

  /**
   * Tells whether a quest is available on a day (both bounds included).
   *
   * @param {object} quest - Normalized quest.
   * @param {string|null} day - UTC day.
   * @returns {boolean} True while the quest accepts progress.
   */
  isActive(quest, day) {
    if (!day || !quest) return false;
    if (day < quest.start) return false;
    return quest.expiration === null || day <= quest.expiration;
  }

  /**
   * Draws one integer inside a declared `{min, max}` range.
   *
   * @param {() => number} random - Seeded generator returning a float in [0, 1).
   * @param {{min: number, max: number}} range - Bounds of the reward.
   * @returns {number} An integer between the bounds, both included.
   */
  static seededBetween(random, range) {
    const min = Math.max(0, Math.trunc(Number(range?.min) || 0));
    const max = Math.max(min, Math.trunc(Number(range?.max) || 0));
    return min + Math.floor(random() * (max - min + 1));
  }

  /**
   * Adds the saved progress to one normalized quest.
   *
   * The dated and the daily dialogs show the same card, so the shape of a row is built once here:
   * a field added to a quest can never make one dialog drift from the other.
   *
   * @param {object} quest - Normalized quest.
   * @param {{count?: number, claimedAt?: string|null}} [entry] - Saved progress of the quest.
   * @param {object} [overrides={}] - Fields that replace the defaults of the row.
   * @returns {object} The row shown by the view.
   */
  static presentQuest(quest, entry = {}, overrides = {}) {
    const count = Math.min(quest.requirement, Math.max(0, Number(entry?.count) || 0));
    return {
      id: quest.id,
      type: quest.type,
      typeKey: quest.typeKey,
      labels: quest.labels,
      url: quest.url,
      requirement: quest.requirement,
      count,
      percent: truncatePercent(count / quest.requirement),
      complete: count >= quest.requirement,
      claimed: Boolean(entry?.claimedAt),
      startsOn: quest.start,
      expiresOn: quest.expiration,
      rewards: quest.rewards,
      currencyId: quest.currencyId,
      ...overrides,
    };
  }

  /**
   * Orders quest rows: the claimed ones last, then the ones waiting for their claim.
   *
   * @param {object} left - First row.
   * @param {object} right - Second row.
   * @returns {number} The sort order.
   */
  static compareRows(left, right) {
    if (left.claimed !== right.claimed) return left.claimed ? 1 : -1;
    if (left.complete !== right.complete) return left.complete ? -1 : 1;
    return 0;
  }

  /**
   * Builds the identity of one daily pool entry.
   *
   * A quest type is unique in the pool, except `CustomWebsiteOpen`: the same objective may be listed
   * as several entries, each one opening its own page, as long as the title changes. Those entries
   * are told apart by their normalized `Label`, so two entries with the same title stay duplicates.
   *
   * @param {string} type - Quest type.
   * @param {Record<string, string>} labels - Normalized `Label` of the entry.
   * @returns {string} The entry key, empty when a `CustomWebsiteOpen` has no title.
   */
  static dailyEntryKey(type, labels) {
    if (type !== ILLAGER_QUEST_TYPES.CUSTOM_WEBSITE_OPEN) return type;
    const entries = Object.keys(labels ?? {})
      .sort()
      .map((code) => `${code}=${labels[code].toLowerCase()}`);
    return entries.length === 0 ? '' : `${type}|${entries.join('&')}`;
  }

  /**
   * Normalizes the pool of `settings/dailyquest.json`.
   *
   * An entry the game cannot run is dropped with a warning: an unknown type, a type listed twice,
   * a blacklisted type, a requirement range that never reaches 1, or a reward range that pays
   * nothing. `CustomWebsiteOpen` is kept only with a valid http(s) `UrlButtonGo` and a non-empty
   * `Label`; each entry keeps its own title and URL, and several of them are accepted when their
   * title differs.
   *
   * @param {unknown} raw - Parsed content of the file.
   * @returns {Array<{key: string, type: string, labels: object, url: string, requirement:
   *   {min: number, max: number}, rewards: {sparks: {min: number, max: number}, xp: {min: number,
   *   max: number}}}>} The usable entries, in declaration order.
   */
  static normalizeDailyPool(raw) {
    const source = isRecord(raw) ? raw : {};
    const blacklist = new Set(
      (Array.isArray(source.BlacklistedQuest) ? source.BlacklistedQuest : [])
        .filter((type) => typeof type === 'string')
        .map((type) => type.trim())
        .filter((type) => type !== '')
    );
    /**
     * Reads one `{Min, Max}` range.
     *
     * @param {unknown} value - Raw range.
     * @returns {{min: number, max: number}} Non-negative integers, in order.
     */
    const range = (value) => {
      const bounds = isRecord(value) ? value : {};
      const min = Math.trunc(Number(bounds.Min));
      const max = Math.trunc(Number(bounds.Max));
      const lower = Number.isFinite(min) && min > 0 ? min : 0;
      const upper = Number.isFinite(max) && max > 0 ? max : 0;
      return { min: Math.min(lower, upper), max: Math.max(lower, upper) };
    };

    const pool = [];
    const seen = new Set();
    (Array.isArray(source.ListPossibleQuest) ? source.ListPossibleQuest : []).forEach((entry) => {
      if (!isRecord(entry)) return;
      const type = typeof entry.Quest === 'string' ? entry.Quest.trim() : '';
      if (!QUEST_TYPE_VALUES.has(type)) {
        console.warn(`[IllagerQuestManager] Daily quest type "${type}" is unknown; it is ignored.`);
        return;
      }
      if (blacklist.has(type)) return;

      // A generated `CustomWebsiteOpen` is only usable with the page it opens: the entry declares
      // both the label it shows and the URL its button visits.
      const labels = IllagerQuestManager.normalizeLabels(entry.Label);
      const url = IllagerQuestManager.normalizeQuestUrl(entry.UrlButtonGo);
      const isWebsite = type === ILLAGER_QUEST_TYPES.CUSTOM_WEBSITE_OPEN;
      if (isWebsite && url === '') {
        console.warn(
          '[IllagerQuestManager] Daily quest "CustomWebsiteOpen" has no valid UrlButtonGo; it is ignored.'
        );
        return;
      }
      const key = IllagerQuestManager.dailyEntryKey(type, labels);
      if (key === '') {
        console.warn(
          '[IllagerQuestManager] Daily quest "CustomWebsiteOpen" has no Label; its title would not change; it is ignored.'
        );
        return;
      }
      if (seen.has(key)) {
        console.warn(
          isWebsite
            ? '[IllagerQuestManager] Daily quest "CustomWebsiteOpen" is listed twice with the same Label; the second one is ignored.'
            : `[IllagerQuestManager] Daily quest type "${type}" is listed twice; the second one is ignored.`
        );
        return;
      }
      const values = isRecord(entry.Values) ? entry.Values : {};
      const requirement = range(values.Requirements);
      if (requirement.max < 1) {
        console.warn(`[IllagerQuestManager] Daily quest "${type}" has no positive requirement; it is ignored.`);
        return;
      }
      const rewards = {
        sparks: range(values.Sparks),
        xp: range(values.XP),
      };
      if (rewards.sparks.max + rewards.xp.max === 0) {
        console.warn(`[IllagerQuestManager] Daily quest "${type}" grants nothing; it is ignored.`);
        return;
      }
      seen.add(key);
      pool.push({
        key,
        type,
        labels,
        url,
        requirement: {
          min: Math.max(1, requirement.min),
          max: Math.max(1, requirement.max),
        },
        rewards,
      });
    });
    return pool;
  }

  /**
   * Builds the daily quests of one day from the pool of `settings/dailyquest.json`.
   *
   * The seed of each quest is `"<day>-<questNumber>"`, with the 1-based quest number (1, 2, 3):
   * no player and no random device takes part in it, so two players see the same three quests. The
   * entries are drawn WITHOUT replacement by their key, which is what makes the three quests
   * different; two `CustomWebsiteOpen` entries with different titles count as two different quests.
   * The requirement and the rewards are then drawn from the ranges of their entry.
   *
   * @param {string|null} day - UTC day (`YYYY-MM-DD`).
   * @returns {object[]} The quests of the day, in index order.
   */
  buildDailyQuests(day) {
    const pool = this.dailyPool ?? [];
    if (!day || pool.length === 0) return [];

    const count = Math.min(DAILY_QUEST_COUNT, pool.length);
    const quests = [];
    const usedKeys = new Set();
    for (let index = 0; index < count; index += 1) {
      const random = createSeededRandom(`${day}-${index + 1}`);
      const choices = pool.filter((entry) => !usedKeys.has(entry.key));
      if (choices.length === 0) break;
      const entry = choices[Math.floor(random() * choices.length)];
      usedKeys.add(entry.key);
      quests.push({
        id: `${DAILY_QUEST_ID_PREFIX}${day}:${index + 1}`,
        type: entry.type,
        typeKey: `mineblock.quests.type.${entry.type}`,
        labels: { ...entry.labels },
        url: entry.url,
        daily: true,
        currencyId: null,
        currencyName: '',
        currencyTexture: '',
        requirement: IllagerQuestManager.seededBetween(random, entry.requirement),
        start: day,
        expiration: day,
        rewards: {
          currency: 0,
          sparks: IllagerQuestManager.seededBetween(random, entry.rewards.sparks),
          xp: IllagerQuestManager.seededBetween(random, entry.rewards.xp),
        },
      });
    }
    return quests;
  }

  /**
   * Lists the quests a player can work on today: the daily ones, then the dated ones.
   *
   * @param {string|null} day - UTC day.
   * @param {string|null} [type=null] - Keep only that type when it is given.
   * @returns {object[]} The available quests.
   */
  availableQuests(day, type = null) {
    if (!day) return [];
    return [...this.buildDailyQuests(day), ...(this.quests ?? [])].filter(
      (quest) => this.isActive(quest, day) && (type === null || quest.type === type)
    );
  }

  /**
   * Finds a quest by id among the quests of the day.
   *
   * @param {string} questId - Id of the quest.
   * @param {string|null} day - UTC day.
   * @returns {object|null} The quest, or null when it is not offered today.
   */
  findQuest(questId, day) {
    return this.availableQuests(day).find((quest) => quest.id === questId) ?? null;
  }

  /**
   * Returns the DATED quests of the current day, with the progress of the player.
   *
   * The daily quests are read by `getDailyState()`: the two dialogs are separate, and a dated quest
   * pays in its currency while a daily one pays only Sparks and XP.
   *
   * @param {object} [options] - Read options.
   * @param {boolean} [options.force=false] - Re-read the data files.
   * @returns {Promise<{day: string|null, currency: object|null, balance: number, open: boolean,
   *   quests: Array<object>, nextStart: string|null}>} The dated quests of the moment. `open` is
   *   false when every available quest is claimed, which the dialog uses to count down to the next
   *   ones.
   * @throws {Error} When the save cannot be read.
   */
  async getState({ force = false } = {}) {
    await this.init({ force });
    const day = dateSyncManager.getCurrentUtcDay();
    if (day) await illagerShopManager.convertExpired(day);

    const state = normalizeQuestState(await storageRepository.getUserState(ILLAGER_QUESTS_STATE_KEY));
    const available = (this.quests ?? []).filter((quest) => this.isActive(quest, day));
    const upcoming = (this.quests ?? []).filter((quest) => day !== null && quest.start > day);

    const currencyId = (available[0] ?? upcoming[0] ?? this.quests?.[0])?.currencyId ?? null;
    const currency = currencyId ? illagerShopManager.getCurrency(currencyId) : null;
    const shop = await illagerShopManager.readState();
    const balance = currency ? shop.balances[currency.id] ?? 0 : 0;

    const quests = available
      .map((quest) => IllagerQuestManager.presentQuest(quest, state.progress[quest.id]))
      .sort(
        (left, right) =>
          IllagerQuestManager.compareRows(left, right) ||
          (left.startsOn < right.startsOn ? -1 : 1)
      );

    return {
      day,
      currency,
      balance,
      open: quests.some((quest) => !quest.claimed),
      readyCount: quests.filter((quest) => quest.complete && !quest.claimed).length,
      quests,
      nextStart: upcoming.length > 0 ? upcoming[0].start : null,
    };
  }

  /**
   * Returns today's daily quests, with the progress of the player and the state of the badge.
   *
   * The badge has three states, in this order of priority:
   *   - `ready`    : at least one quest is complete and waits for its claim (green dot);
   *   - `progress` : at least one quest is still unclaimed (orange dot), started or not;
   *   - `none`     : every quest is claimed, or there is no quest today (no dot).
   *
   * @returns {Promise<{day: string|null, quests: Array<object>,
   *   badge: 'ready'|'progress'|'none'}>} The daily quests of the moment.
   * @throws {Error} When the save cannot be read.
   */
  async getDailyState() {
    await this.init();
    const day = dateSyncManager.getCurrentUtcDay();
    const state = normalizeQuestState(await storageRepository.getUserState(ILLAGER_QUESTS_STATE_KEY));

    const quests = this.buildDailyQuests(day)
      .map((quest) =>
        IllagerQuestManager.presentQuest(quest, state.progress[quest.id], {
          startsOn: null,
          expiresOn: null,
          daily: true,
        })
      )
      .sort(
        (left, right) =>
          IllagerQuestManager.compareRows(left, right) || left.id.localeCompare(right.id)
      );

    const readyCount = quests.filter((quest) => quest.complete && !quest.claimed).length;
    const remaining = quests.some((quest) => !quest.claimed);
    return {
      day,
      quests,
      badge: readyCount > 0 ? 'ready' : remaining ? 'progress' : 'none',
    };
  }

  /**
   * Adds progress to the available quests of one type, inside one transaction.
   *
   * @param {string} type - One of `ILLAGER_QUEST_TYPES`.
   * @param {number} [amount=1] - Positive integer.
   * @param {string|null} [questId=null] - Restricts the move to one quest. Several
   *   `CustomWebsiteOpen` quests can share the day with their own page, so a click on one page
   *   must only advance its own quest.
   * @returns {Promise<boolean>} True when at least one counter moved.
   * @throws {Error} When the write fails.
   */
  async record(type, amount = 1, questId = null) {
    if (!Number.isInteger(amount) || amount <= 0) return false;
    await this.init();
    await this.clockReady;
    const day = dateSyncManager.getCurrentUtcDay();
    if (!day) return false;

    const relevant = this.availableQuests(day, type).filter(
      (quest) => questId === null || quest.id === questId
    );
    if (relevant.length === 0) return false;

    const outcome = await storageRepository.transaction(
      STORES.USER_STATE,
      'readwrite',
      async (context) => {
        const state = normalizeQuestState(
          await context.get(STORES.USER_STATE, ILLAGER_QUESTS_STATE_KEY)
        );
        let changed = false;
        const completed = [];
        const progress = { ...state.progress };
        relevant.forEach((quest) => {
          const entry = progress[quest.id] ?? { count: 0, claimedAt: null };
          if (entry.claimedAt) return;
          const next = Math.min(quest.requirement, entry.count + amount);
          if (next === entry.count) return;
          progress[quest.id] = { ...entry, count: next };
          changed = true;
          // Announced ONCE, on the move that reaches the requirement: the quest stays complete
          // while it waits for its claim, and must not be announced again on every later tap.
          if (next >= quest.requirement && entry.count < quest.requirement) completed.push(quest);
        });
        if (!changed) return { moved: false, completed: [] };
        await context.put(STORES.USER_STATE, { ...state, progress }, ILLAGER_QUESTS_STATE_KEY);
        return { moved: true, completed };
      }
    );

    if (outcome.moved) eventBus.emit(ILLAGER_QUESTS_EVENT, { type, amount });
    this.announceReady(outcome.completed);
    return outcome.moved;
  }

  /**
   * Reads how many items an item-use event spent.
   *
   * @param {{amount?: unknown}|null|undefined} payload - Event payload.
   * @returns {number} A positive integer, 1 when the payload carries no usable amount.
   */
  static eventAmount(payload) {
    const amount = Math.trunc(Number(payload?.amount));
    return Number.isFinite(amount) && amount > 0 ? amount : 1;
  }

  /**
   * Turns the absolute counter of the mine into a quest delta.
   *
   * `MINING_UPDATED` carries `totalMined`, not the block that was just broken: the manager keeps the
   * last value it saw in the save and adds only the difference. A tap that does not break the block
   * carries the same total and writes nothing.
   *
   * @param {number} totalMined - `totalMined` of the mining event.
   * @returns {Promise<void>} Resolves once the delta was recorded.
   * @throws {Error} When the write fails.
   */
  async trackMinedBlocks(totalMined) {
    if (!Number.isInteger(totalMined) || totalMined < 0) return;
    await this.init();
    await this.clockReady;
    const day = dateSyncManager.getCurrentUtcDay();
    if (!day) return;

    const relevant = this.availableQuests(day, ILLAGER_QUEST_TYPES.MINE_BLOCK);

    const outcome = await storageRepository.transaction(
      STORES.USER_STATE,
      'readwrite',
      async (context) => {
        const state = normalizeQuestState(
          await context.get(STORES.USER_STATE, ILLAGER_QUESTS_STATE_KEY)
        );
        const baseline = state.lastTotalMined;
        const delta = baseline === null ? 0 : Math.max(0, totalMined - baseline);
        if (delta === 0 && baseline !== null) return { moved: false, completed: [] };

        const progress = { ...state.progress };
        const completed = [];
        let changed = false;
        relevant.forEach((quest) => {
          const entry = progress[quest.id] ?? { count: 0, claimedAt: null };
          if (entry.claimedAt) return;
          const next = Math.min(quest.requirement, entry.count + delta);
          if (next === entry.count) return;
          progress[quest.id] = { ...entry, count: next };
          changed = true;
          if (next >= quest.requirement && entry.count < quest.requirement) completed.push(quest);
        });

        await context.put(
          STORES.USER_STATE,
          { ...state, progress, lastTotalMined: totalMined },
          ILLAGER_QUESTS_STATE_KEY
        );
        return { moved: changed, completed };
      }
    );

    if (outcome.moved) eventBus.emit(ILLAGER_QUESTS_EVENT, { type: ILLAGER_QUEST_TYPES.MINE_BLOCK });
    this.announceReady(outcome.completed);
  }

  /**
   * Announces the quests that just became ready for their claim.
   *
   * @param {Array<object>} quests - Quests that reached their requirement on this move.
   * @returns {void}
   */
  announceReady(quests) {
    (quests ?? []).forEach((quest) => {
      this.log(`Quest "${quest.id}" is ready to claim.`);
      eventBus.emit(EVENTS.ILLAGER_QUEST_READY, {
        questId: quest.id,
        typeKey: quest.typeKey,
        labels: quest.labels,
        currencyId: quest.currencyId,
        currencyName: quest.currencyName,
        rewards: quest.rewards,
      });
    });
  }

  /**
   * Pays one completed quest.
   *
   * The currency, the Sparks, the experience and the claim mark are written in ONE transaction: a
   * failure can never grant a reward without marking the quest (or the other way around).
   *
   * @param {string} questId - Id of the quest.
   * @returns {Promise<{quest: object, rewards: object, balance: number, experience: number}>} What
   *   was paid.
   * @throws {IllagerQuestError} With `NO_DAY` without a trusted clock, `UNKNOWN_QUEST` for an
   *   unknown id, `NOT_AVAILABLE` outside its window, `INCOMPLETE` under its requirement and
   *   `ALREADY_CLAIMED` when it was already paid.
   * @throws {Error} When the write fails.
   */
  async claim(questId) {
    await this.init();
    await this.clockReady;
    const day = dateSyncManager.getCurrentUtcDay();
    if (!day) {
      throw new IllagerQuestError(ILLAGER_QUEST_ERRORS.NO_DAY, 'The trusted clock never gave a day.');
    }
    const quest = this.findQuest(questId, day);
    if (!quest) {
      throw new IllagerQuestError(
        ILLAGER_QUEST_ERRORS.UNKNOWN_QUEST,
        `"${questId}" is not a declared quest.`
      );
    }
    if (!this.isActive(quest, day)) {
      throw new IllagerQuestError(
        ILLAGER_QUEST_ERRORS.NOT_AVAILABLE,
        `"${questId}" is not available on ${day}.`
      );
    }

    const committed = await storageRepository.transaction(
      STORES.USER_STATE,
      'readwrite',
      async (context) => {
        const state = normalizeQuestState(
          await context.get(STORES.USER_STATE, ILLAGER_QUESTS_STATE_KEY)
        );
        const entry = state.progress[quest.id] ?? { count: 0, claimedAt: null };
        if (entry.claimedAt) {
          throw new IllagerQuestError(
            ILLAGER_QUEST_ERRORS.ALREADY_CLAIMED,
            `"${quest.id}" was already claimed.`
          );
        }
        if (entry.count < quest.requirement) {
          throw new IllagerQuestError(
            ILLAGER_QUEST_ERRORS.INCOMPLETE,
            `"${quest.id}" needs ${quest.requirement}, the player reached ${entry.count}.`
          );
        }

        if (quest.currencyId && quest.rewards.currency > 0) {
          await illagerShopManager.grantCurrency(quest.currencyId, quest.rewards.currency, context);
        }
        if (quest.rewards.sparks > 0) {
          await sparksManager.addSparks(quest.rewards.sparks, context, SPARKS_SOURCES.QUEST);
        }

        // One account-wide counter per family for the global trophies, written with the claim
        // itself: a claimed quest can never pay out without being counted. A daily claim raises
        // its own counter, so it never moves the classic Illager trophy.
        const counterKey = quest.daily ? 'dailyQuestsCompleted' : 'questsCompleted';
        const storedStats = await context.get(STORES.USER_STATE, USER_STATE_KEYS.STATS);
        const stats = storedStats && typeof storedStats === 'object' ? { ...storedStats } : {};
        stats[counterKey] =
          (Number.isInteger(stats[counterKey]) && stats[counterKey] >= 0
            ? stats[counterKey]
            : 0) + 1;
        await context.put(STORES.USER_STATE, stats, USER_STATE_KEYS.STATS);

        const experience = state.experience + quest.rewards.xp;
        await context.put(
          STORES.USER_STATE,
          {
            ...state,
            experience,
            progress: {
              ...state.progress,
              [quest.id]: { count: entry.count, claimedAt: new Date().toISOString() },
            },
          },
          ILLAGER_QUESTS_STATE_KEY
        );
        return { experience };
      }
    );

    let balance = 0;
    if (quest.currencyId) {
      balance = await illagerShopManager.getBalance(quest.currencyId);
      eventBus.emit(ILLAGER_SHOP_EVENT, { currencyId: quest.currencyId, balance });
    }
    this.log(
      `Quest "${quest.id}" claimed: ${quest.rewards.currency} ${quest.currencyId ?? 'daily'}, ` +
        `${quest.rewards.sparks} Sparks, ${quest.rewards.xp} XP.`
    );
    // `daily` tells a claimed daily quest from a dated Illager quest: the automatic online save
    // only follows the daily claim.
    eventBus.emit(ILLAGER_QUESTS_EVENT, {
      questId: quest.id,
      claimed: true,
      daily: quest.daily === true,
    });
    if (quest.rewards.sparks > 0) await sparksManager.publishBalance();
    // A daily quest always re-evaluates the trophies, even without XP: its own counter moved.
    if (quest.rewards.xp > 0 || quest.daily) {
      try {
        // The experience of the profile is derived: the new quest XP only shows once the trophies
        // re-evaluate it. The notification is left to the trophy popups of the same evaluation.
        await trophyManager.evaluate({ notify: false });
      } catch (error) {
        console.warn('[IllagerQuestManager] The experience could not be refreshed.', error);
      }
    }

    return {
      quest,
      rewards: quest.rewards,
      balance,
      experience: committed.experience,
    };
  }

  /**
   * Attaches the progress listeners once.
   *
   * The manager listens instead of being called by each flow: the events already describe what
   * happened, and a quest never changes a feature it observes.
   *
   * @param {Promise<unknown>|null} [clockReady=null] - First clock synchronization attempt (it
   *   never rejects). A day-dependent write waits for it, so a counter written before the network
   *   answered still lands on the right day.
   * @returns {void}
   */
  start(clockReady = null) {
    if (this.started) return;
    this.started = true;
    this.clockReady = clockReady ?? Promise.resolve();

    const safely = (promise) => promise.catch((error) => {
      console.warn('[IllagerQuestManager] A quest counter could not be written.', error);
    });

    this.unsubscribers.push(
      eventBus.on(EVENTS.BOOSTER_OPENED, (payload) => {
        // The availability check waits for a few boosters: running it here announces the skipped
        // quests as soon as the threshold is passed, instead of at the next launch.
        this.announceAvailable().catch((error) => {
          console.warn('[IllagerQuestManager] The available quests could not be announced.', error);
        });
        if (payload?.source !== 'daily') return;
        safely(this.record(ILLAGER_QUEST_TYPES.OPEN_BOOSTER_DAILY, 1));
      }),
      eventBus.on(EVENTS.DAILY_REWARDS_UPDATED, (payload) => {
        // A personal code that advances the run is not a claim: only a real claim counts.
        if (payload?.source === 'code') return;
        safely(this.record(ILLAGER_QUEST_TYPES.DAILY_REWARD_CLAIM, 1));
      }),
      eventBus.on(EVENTS.CARD_SOLD, (payload) =>
        safely(this.record(ILLAGER_QUEST_TYPES.SELL_CARD, payload?.copies ?? 1))
      ),
      // A bulk use carries how many items were spent: the quest must count every one of them,
      // not the single event. A missing or malformed amount still counts the action once.
      eventBus.on(EVENTS.BUNDLE_USED, (payload) =>
        safely(this.record(ILLAGER_QUEST_TYPES.USE_BUNDLE, IllagerQuestManager.eventAmount(payload)))
      ),
      eventBus.on(EVENTS.ENDER_PEARL_USED, (payload) =>
        safely(
          this.record(ILLAGER_QUEST_TYPES.USE_ENDER_PEARL, IllagerQuestManager.eventAmount(payload))
        )
      ),
      eventBus.on(EVENTS.GOLDEN_PICKAXE_USED, (payload) =>
        safely(
          this.record(ILLAGER_QUEST_TYPES.USE_GOLD_PICKAXE, IllagerQuestManager.eventAmount(payload))
        )
      ),
      eventBus.on(EVENTS.CRAFT_UPDATED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.DO_ONE_CRAFT, 1))
      ),
      eventBus.on(EVENTS.BINDER_SHARED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.SHARE_BINDER, 1))
      ),
      eventBus.on(EVENTS.CARDS_OBTAINED, (payload) => {
        const amount = Array.isArray(payload?.cards) ? payload.cards.length : 1;
        if (payload?.source === 'minepick') {
          safely(this.record(ILLAGER_QUEST_TYPES.MINE_PICK_CARDS, amount));
        } else if (payload?.source === 'purchase') {
          safely(this.record(ILLAGER_QUEST_TYPES.BUY_ONE_CARD, amount));
        }
      }),
      eventBus.on(EVENTS.PROFILE_CARD_EXPORTED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.DOWNLOAD_PROFILE_CARD, 1))
      ),
      eventBus.on(EVENTS.CHANGELOG_OPENED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.OPEN_CHANGELOG, 1))
      ),
      eventBus.on(EVENTS.TITLE_SELECTED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.CHANGE_SELECTED_TITLE, 1))
      ),
      eventBus.on(EVENTS.SAVE_EXPORTED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.DOWNLOAD_SAVE_BACKUP, 1))
      ),
      eventBus.on(EVENTS.SAVE_UPLOADED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.UPLOAD_SAVE, 1))
      ),
      eventBus.on(EVENTS.CARD_RENDER_MODE_CHANGED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.CHANGE_CARD_RENDERING, 1))
      ),
      eventBus.on(EVENTS.FOLLOW_ADDED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.ADD_FRIEND, 1))
      ),
      eventBus.on(EVENTS.TRADE_COMPLETED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.TRADE_COMPLETE, 1))
      ),
      eventBus.on(EVENTS.PROFILE_CARD_PUBLISHED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.PUBLISH_PROFILE_CARD, 1))
      ),
      eventBus.on(EVENTS.FRIEND_LIKED, (payload) =>
        safely(this.record(ILLAGER_QUEST_TYPES.LIKE_FRIEND, Math.max(1, Number(payload?.count) || 1)))
      ),
      eventBus.on(EVENTS.FRIEND_BINDER_OPENED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.OPEN_FRIEND_BINDER, 1))
      ),
      eventBus.on(EVENTS.WISHLIST_CARD_ADDED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.ADD_WISHLIST_CARD, 1))
      ),
      eventBus.on(EVENTS.INFO_PAGE_OPENED, () =>
        safely(this.record(ILLAGER_QUEST_TYPES.OPEN_INFO_PAGE, 1))
      ),
      eventBus.on(EVENTS.MINING_UPDATED, (payload) => {
        if (!Number.isInteger(payload?.totalMined)) return;
        safely(this.trackMinedBlocks(payload.totalMined));
      }),
      // The quests are dated: the day change is what opens the next ones, and `CLOCK_TICK` is the
      // only clock of the application.
      eventBus.on(EVENTS.CLOCK_TICK, (payload) => this.handleClockTick(payload))
    );

    this.lastCheckedDay = dateSyncManager.getCurrentUtcDay();

    // The mine counter is absolute: the first block of a fresh save must be counted, so the
    // baseline is taken NOW (before any tap) instead of on the first MINING_UPDATED, which would
    // swallow that block.
    this.initializeMiningBaseline().catch((error) => {
      console.warn('[IllagerQuestManager] The mining baseline could not be initialized.', error);
    });

    this.log('Quest progress listeners attached.');
  }

  /**
   * Stores the current `totalMined` as the baseline of the mining delta, once.
   *
   * A save written before the quests have no baseline: without this call the first block the
   * player breaks after the update would only seed the counter and never reach a quest.
   *
   * @returns {Promise<void>} Resolves once the baseline is known.
   * @throws {Error} When the mine or the save cannot be read.
   */
  async initializeMiningBaseline() {
    await this.init();
    const mining = await miningManager.getState();
    const total = Number.isInteger(mining?.totalMined) ? mining.totalMined : null;
    if (total === null) return;

    await storageRepository.transaction(
      STORES.USER_STATE,
      'readwrite',
      async (context) => {
        const state = normalizeQuestState(
          await context.get(STORES.USER_STATE, ILLAGER_QUESTS_STATE_KEY)
        );
        if (state.lastTotalMined !== null) return false;
        await context.put(
          STORES.USER_STATE,
          { ...state, lastTotalMined: total },
          ILLAGER_QUESTS_STATE_KEY
        );
        return true;
      }
    );
  }

  /**
   * Announces the quests that are available and were never announced.
   *
   * Called once the notifications are armed (`GameNotifier.start()`) and again on every day change:
   * a quest that just opened is told once, and a reload never repeats it. The `announced` list of
   * the save is what remembers it, so the rule survives a reload and a save import.
   *
   * @returns {Promise<Array<object>>} The quests that were announced by this call.
   * @throws {Error} When the save cannot be read or written.
   */
  async announceAvailable() {
    await this.init();
    await this.clockReady;
    const day = dateSyncManager.getCurrentUtcDay();
    if (!day) return [];

    const available = (this.quests ?? []).filter((quest) => this.isActive(quest, day));
    if (available.length === 0) return [];
    // The `announced` list is only written once the threshold is reached: a quest skipped here is
    // still announced later, and never twice.
    if (!(await this.hasOpenedEnoughBoosters())) return [];

    const outcome = await storageRepository.transaction(
      STORES.USER_STATE,
      'readwrite',
      async (context) => {
        const state = normalizeQuestState(
          await context.get(STORES.USER_STATE, ILLAGER_QUESTS_STATE_KEY)
        );
        const fresh = available.filter((quest) => !state.announced.includes(quest.id));
        if (fresh.length === 0) return { fresh: [] };
        await context.put(
          STORES.USER_STATE,
          { ...state, announced: [...state.announced, ...fresh.map((quest) => quest.id)] },
          ILLAGER_QUESTS_STATE_KEY
        );
        return { fresh };
      }
    );

    outcome.fresh.forEach((quest) => {
      this.log(`Quest "${quest.id}" is available.`);
      eventBus.emit(EVENTS.ILLAGER_QUEST_AVAILABLE, {
        questId: quest.id,
        typeKey: quest.typeKey,
        labels: quest.labels,
        currencyId: quest.currencyId,
        currencyName: quest.currencyName,
        rewards: quest.rewards,
      });
    });
    return outcome.fresh;
  }

  /**
   * Tells whether the player opened enough boosters to hear about the dated quests.
   *
   * Read from the global statistics (`stats.boostersOpened`), so the rule is the same on every
   * device and survives a reload: see `QUEST_ANNOUNCEMENT_MIN_BOOSTERS`.
   *
   * @returns {Promise<boolean>} True when the announcements are allowed.
   */
  async hasOpenedEnoughBoosters() {
    try {
      const stats = await storageRepository.transaction(
        STORES.USER_STATE,
        'readonly',
        (context) => context.get(STORES.USER_STATE, USER_STATE_KEYS.STATS)
      );
      const opened = Number(stats?.boostersOpened);
      return Number.isFinite(opened) && opened >= QUEST_ANNOUNCEMENT_MIN_BOOSTERS;
    } catch (error) {
      console.warn('[IllagerQuestManager] The opened-booster count could not be read.', error);
      return false;
    }
  }

  /**
   * Runs the availability check when the UTC day changes.
   *
   * @param {{utc?: Date}} [payload] - `CLOCK_TICK` payload.
   * @returns {void}
   */
  handleClockTick(payload) {
    const day =
      payload?.utc instanceof Date
        ? payload.utc.toISOString().slice(0, 10)
        : dateSyncManager.getCurrentUtcDay();
    if (!day || day === this.lastCheckedDay) return;
    this.lastCheckedDay = day;
    this.announceAvailable().catch((error) => {
      console.warn('[IllagerQuestManager] The available quests could not be announced.', error);
    });
  }

  /**
   * Detaches the progress listeners (used by the tests and the save reset).
   *
   * @returns {void}
   */
  stop() {
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    this.unsubscribers = [];
    this.started = false;
    this.lastCheckedDay = null;
  }

  /**
   * Drops the cached data files (the quests are rebuilt on the next read).
   *
   * @returns {void}
   */
  reset() {
    this.quests = null;
    this.initPromise = null;
    this.dailyPool = null;
    this.dailyPoolPromise = null;
  }
}

/** Shared instance used by the view and the progress listeners. */
export const illagerQuestManager = new IllagerQuestManager();

export default illagerQuestManager;
