/**
 * BoosterManager - Opens boosters: quota, draw and persistence.
 *
 * Reference: `.docs/main.md` section 3.C and `.docs/steps/3.md` point 4.
 *
 * `openBooster(setId)` sequence:
 *   1. the extension JSON and the rarity table are loaded and VALIDATED before anything else, so
 *      a data error never costs a booster;
 *   2. the quota is consumed (`DateSyncManager.consumeBooster`), the authoritative remaining
 *      count being re-checked inside the write transaction;
 *   3. the pack is drawn (`GachaEngine.drawPack`);
 *   4. the 5 cards are written into `collection` and the `stats` counters are updated in ONE
 *      transaction, BEFORE the reveal animation: closing the tab during the reveal loses nothing.
 *
 * Consequences of that ordering, worth knowing when reading the code:
 *   - a booster is consumed just before the draw, so a draw failure is refunded explicitly rather
 *     than silently swallowing the quota;
 *   - `collection` is the only real inventory: if the quota decrement committed but the card
 *     write failed, the quota is given back. If the process dies between the two transactions,
 *     at worst one booster is lost (never a free booster), so the error is always player-friendly.
 *
 * Fields written to `collection` (see `main.md` section 2):
 *   `{ key, cardId, style, set, quantity, firstObtainedAt, lastObtainedAt }`
 * Fields written to `stats`:
 *   `{ boostersOpened, boostersOpenedBySet: { [setId]: count }, drawsByRarity: { "1".."6" },
 *      drawsByCard: { [key]: count } }`
 *
 * `boostersOpenedBySet` is what the per-extension trophy tiers read (`settings/boosters_trophy.json`
 * `boosterStats`): the global `boostersOpened` cannot tell how many packs of one extension were
 * opened.
 */

import Card from '../classes/Card.js';
import { storageRepository, STORES } from '../models/StorageRepository.js';
import accountManager, { USER_STATE_KEYS } from './AccountManager.js';
import dateSyncManager, { BOOSTER_SOURCES } from './DateSyncManager.js';
import sparksManager, { SPARKS_SOURCES } from './SparksManager.js';
import GachaEngine from './GachaEngine.js';
import { configLoader, DEFAULT_CARDSET_SETTINGS } from '../utils/ConfigLoader.js';
import { buildBoosterCode } from '../utils/BoosterCode.js';
import { createSeededRandom } from '../utils/SeededRandom.js';
import eventBus, { EVENTS } from '../utils/EventBus.js';
import { wishlistManager } from './WishlistManager.js';
import { trustedUtcDay } from './SetSchedule.js';

/** Default directory of the extension JSON files (overridable through `boosters.directory`). */
export const BOOSTER_DIRECTORY = 'data/boosters';

/** Default path of the rarity table (overridable through `boosters.rarityConfigPath`). */
export const RARITY_PATH = 'settings/defaultRarity.json';

/** Default number of cards in a booster. */
export const DEFAULT_CARDS_PER_BOOSTER = 5;

/** Milliseconds in one day, used by the release-date comparison. */
const MS_PER_DAY = 86_400_000;

/** Default Sparks credited by one booster opening (`sparks.boosterReward` overrides it). */
export const DEFAULT_BOOSTER_SPARKS_REWARD = 5;

/**
 * Default number of past openings kept in `user_state["boosterHistory"]`.
 *
 * Overridable through `boosters.historySize` in `settings/config.json`. The default keeps 100
 * entries so a friend's pick can still show its whole booster a long time after the opening
 * (see `FriendPickManager`), while the statistics view simply reads its own slice.
 */
export const BOOSTER_HISTORY_SIZE = 100;

/**
 * Number of openings a player can pin and keep forever (the saved slots of the statistics screen).
 *
 * Unlike the history, which is a rolling window, these entries never expire: the list is capped,
 * and saving into a full list is refused rather than silently dropping the oldest one.
 */
export const SAVED_OPENINGS_SIZE = 10;

/** Error codes of the monthly booster shop. */
export const BOOSTER_SHOP_ERRORS = Object.freeze({
  MONTHLY_LIMIT_REACHED: 'MONTHLY_LIMIT_REACHED',
  CLOCK_UNAVAILABLE: 'CLOCK_UNAVAILABLE',
});

/** Raised by the monthly shop when a purchase cannot be made, with a stable `code`. */
export class BoosterShopError extends Error {
  /**
   * @param {string} code - One of `BOOSTER_SHOP_ERRORS`.
   * @param {string} message - Technical message (the UI shows a translated one).
   */
  constructor(code, message) {
    super(message);
    this.name = 'BoosterShopError';
    this.code = code;
  }
}

/** A trusted UTC day.
 *
 * The monthly allowance is derived from the trusted clock, never from the system clock: shifting
 * the computer date must not reset a paid allowance.
 */
const TRUSTED_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A stored shop month, written `YYYY-MM`. */
const SHOP_MONTH_PATTERN = /^\d{4}-\d{2}$/;

/**
 * Builds the timestamp stored in `collection`.
 *
 * Both halves of the timestamp come from the TRUSTED clock: the day makes the collection
 * groupable by day, the time of day makes the history readable. The system clock is never read,
 * so a cheater shifting it cannot shift a displayed time (same rule as the header clock).
 *
 * Exported so that every writer of the `collection` store uses the same convention: the redeem
 * codes (step 7) and the gifts (step 8) grant cards without going through `openBooster()`.
 *
 * @returns {string} An ISO 8601 timestamp (`YYYY-MM-DDTHH:MM:SS.000Z`).
 */
export function buildCollectionTimestamp() {
  const trustedDay = dateSyncManager.getCurrentUtcDay();
  if (!trustedDay) {
    // Never anchored (offline first launch with no stored anchor): the local clock is the only
    // available value. It cannot grant anything, the quota logic never reads this field.
    return new Date().toISOString();
  }
  // `getCurrentUtcDay()` and `getUtcDate()` read the same anchor, so day and time always agree.
  return `${trustedDay}T${dateSyncManager.getUtcDate().toISOString().slice(11, 19)}.000Z`;
}

/**
 * Compares two extension ids the way a player reads them: `A2` comes after `A1`, and `A10` after
 * `A2` (a plain string compare would put `A10` before `A2`).
 *
 * @param {string} left - First id.
 * @param {string} right - Second id.
 * @returns {number} A negative number, zero or a positive number, like `localeCompare`.
 */
function compareSetIds(left, right) {
  return left.localeCompare(right, undefined, { numeric: true });
}

export class BoosterManager {
  /**
   * @param {object} [options] - Manager options.
   * @param {GachaEngine} [options.gachaEngine] - Draw engine (a deterministic one can be injected).
   * @param {string} [options.boosterDirectory=BOOSTER_DIRECTORY] - Directory of the extension JSONs.
   * @param {string} [options.rarityPath=RARITY_PATH] - Path of the rarity table.
   */
  constructor({
    gachaEngine = new GachaEngine(),
    boosterDirectory = BOOSTER_DIRECTORY,
    rarityPath = RARITY_PATH,
  } = {}) {
    this.gachaEngine = gachaEngine;
    this.boosterDirectory = boosterDirectory;
    this.rarityPath = rarityPath;

    /** @type {Record<string, object>} Cache of the extension JSONs, keyed by extension id. */
    this.boosterSets = {};
    /** @type {Record<string, Array<{rarity: number, weight: number}>>|null} Cached rarity table. */
    this.rarityConfig = null;
    /**
     * @type {Map<string, {id: string, releaseDate: string|null, promo: boolean}>} Catalogue read
     *   from `settings/cardsets.json` (release date and promo flag of every declared set).
     */
    this.setCatalogue = new Map();
    /** @type {number} Days a set may be previewed before its release (0 hides it completely). */
    this.upcomingPreviewDays = DEFAULT_CARDSET_SETTINGS.previewDays;
    /** @type {number} Days after its release a set is still announced once (0 never). */
    this.releaseAnnouncementDays = DEFAULT_CARDSET_SETTINGS.announcementDays;
    /** @type {Promise<object>|null} In-flight load used to de-duplicate concurrent calls. */
    this.loadPromise = null;
    /** @type {boolean} True once `init()` completed. */
    this.isInitialized = false;
  }

  /**
   * Loads and validates the rarity table and every extension declared in `settings/config.json`.
   *
   * Loaded only once: subsequent calls reuse the cache (the JSON files ship with the application
   * and never change while the page is open).
   *
   * @param {object} [options] - Load options.
   * @param {boolean} [options.force=false] - Reload the files even when they are already cached.
   * @returns {Promise<{sets: string[]}>} The loaded extension ids.
   * @throws {Error} When a file is missing, invalid, or when an extension contradicts the rarity
   *   table (a drawable rarity with no card, a duplicate `${id}_${style}` key, ...).
   */
  async init({ force = false } = {}) {
    if (this.isInitialized && !force) return { sets: Object.keys(this.boosterSets) };
    if (this.loadPromise && !force) return this.loadPromise;

    this.loadPromise = this.loadAll().catch((error) => {
      this.loadPromise = null;
      throw error;
    });

    const result = await this.loadPromise;
    this.loadPromise = null;
    this.isInitialized = true;
    return result;
  }

  /**
   * Performs the actual loading and validation work of `init()`.
   *
   * @returns {Promise<{sets: string[]}>} The loaded extension ids.
   * @throws {Error} See `init()`.
   */
  async loadAll() {
    const {
      sets,
      directory,
      rarityConfigPath,
      cardsPerBooster,
      upcomingPreviewDays,
      releaseAnnouncementDays,
    } = await configLoader.getBoosterSettings();

    if (sets.length === 0) {
      throw new Error('settings/cardsets.json declares no booster set.');
    }

    // Every declared set is loaded, including the ones that are not released yet: their cards are
    // needed for the 3D preview of the picker, and the catalogue is what can tell a released set
    // from an upcoming one. `getSetAvailability()` is the single gate every consumer goes through.
    this.upcomingPreviewDays = upcomingPreviewDays;
    this.releaseAnnouncementDays = releaseAnnouncementDays;
    this.setCatalogue = new Map(
      (await configLoader.getCardSets()).map((entry) => [entry.id, entry])
    );

    this.boosterDirectory = directory || BOOSTER_DIRECTORY;
    this.rarityPath = rarityConfigPath || RARITY_PATH;
    this.rarityConfig = await BoosterManager.fetchJson(this.rarityPath);
    this.boosterSets = {};

    for (const setId of sets) {
      const path = `${this.boosterDirectory}/${setId}.json`;
      const setData = await BoosterManager.fetchJson(path);
      const declaredId = GachaEngine.safeSetId(setData);
      if (declaredId !== setId) {
        throw new Error(
          `Extension file "${path}" declares the identifier "${declaredId}": the file name must match the extension identifier.`
        );
      }

      // The booster JSON may override the default rarity table (`.docs/steps/3.md` point 1).
      const { config: rarityConfig, source: raritySource } =
        GachaEngine.resolveRarityConfig(setData, this.rarityConfig);
      const cards = GachaEngine.parseCards(setData, { setId });
      const cardsByRarity = GachaEngine.groupCardsByRarity(cards);

      // Full validation before any booster can be opened: a data error must never cost a booster.
      this.gachaEngine.validatePackConfig({ setId, cards }, rarityConfig, cardsPerBooster);

      this.boosterSets[setId] = {
        setId,
        id: setData.ID ?? setData.id ?? setId,
        serie: setId,
        // Display name of the booster, shown instead of the technical id in every language
        // (`Name` in the booster JSON, e.g. "Genesis Blocks"; a single neutral value, so no
        // per-language variant is needed). Falls back to the series/id when absent.
        name: setData.Name ?? setData.Serie ?? setId,
        // Two pictures per pack, and they are not interchangeable. `texture` is the full artwork the
        // UV map of `assets/boostermodel.glb` samples: it is stored upside down on purpose and has
        // empty margins the model needs. `icon` is the flat picture of every OTHER display (shop,
        // inventory, Mine Pick, announcements): already upright and cropped on the pack itself.
        // A set that declares no icon falls back to its texture, which the views then rotate.
        texture: BoosterManager.normalizeAssetPath(setData.BoosterTexture),
        icon: BoosterManager.normalizeAssetPath(setData.BoosterIcon),
        importMode: setData.ImportMode ?? null,
        raw: setData,
        cards,
        cardsByRarity,
        rarityConfig,
        raritySource,
      };
    }

    console.info(
      `[BoosterManager] Loaded ${Object.keys(this.boosterSets).length} extension(s): ${Object.keys(this.boosterSets).join(', ')}.`
    );
    return { sets: Object.keys(this.boosterSets) };
  }

  /**
   * Returns an extension loaded by `init()`.
   *
   * Public seam used by the Mine Pick: it draws its simulated packs from the very same card
   * pools and rarity tables as a real opening, so both can never disagree.
   *
   * @param {string} setId - Extension identifier (e.g. "A1").
   * @returns {{setId: string, name: string, texture: string|null, icon: string|null, cards: Array,
   *   rarityConfig: Array, cardsByRarity: object, raw: object}|null} The loaded extension, or null
   *   when unknown. `texture` feeds the 3D model, `icon` every flat display.
   */
  getLoadedSet(setId) {
    if (typeof setId !== 'string') return null;
    return this.boosterSets[setId.trim()] ?? null;
  }

  /**
   * Ids of the extensions loaded by `init()`, in the order declared by `config.json`.
   *
   * @returns {string[]} The extension ids.
   */
  getLoadedSetIds() {
    return Object.keys(this.boosterSets);
  }

  /**
   * UTC day a release date is compared to.
   *
   * The trusted day of `DateSyncManager` is used whenever the game is anchored: a device clock set
   * a month ahead must not unlock a set (the same rule the daily quota follows). Before the first
   * anchor the local clock is the only available value, and it grants nothing by itself.
   *
   * @returns {string} An ISO day (`YYYY-MM-DD`).
   */
  static getTrustedUtcDay() {
    return trustedUtcDay();
  }

  /**
   * Tells when a set is released, and whether it may be displayed.
   *
   * Three states: RELEASED (openable, in the collection, everywhere), PREVIEW (inside the
   * `upcomingPreviewDays` window: listed in the booster picker with its 3D model, never openable,
   * its cards never in the collection) and HIDDEN (not visible at all: it does not exist for the
   * player). A set without a release date is always released.
   *
   * @param {string} setId - Set id.
   * @returns {{setId: string, releaseDate: string|null, released: boolean, visible: boolean,
   *   daysUntilRelease: number, daysSinceRelease: number|null}} The availability of the set.
   */
  getSetAvailability(setId) {
    const meta = this.setCatalogue.get(setId) ?? null;
    const releaseDate = meta?.releaseDate ?? null;
    if (!releaseDate) {
      return {
        setId,
        releaseDate: null,
        released: true,
        visible: true,
        daysUntilRelease: 0,
        daysSinceRelease: null,
      };
    }

    const today = Date.parse(`${BoosterManager.getTrustedUtcDay()}T00:00:00.000Z`);
    const release = Date.parse(`${releaseDate}T00:00:00.000Z`);
    // Both sides are midnight UTC, so the difference is a whole number of days: the rounding only
    // absorbs a rounding error of the representation, and it never lets a release slip by a day.
    const days = Math.round((release - today) / MS_PER_DAY);
    const released = days <= 0;
    return {
      setId,
      releaseDate,
      released,
      visible: released || (this.upcomingPreviewDays > 0 && days <= this.upcomingPreviewDays),
      daysUntilRelease: Math.max(0, days),
      daysSinceRelease: Math.max(0, -days),
    };
  }

  /**
   * Tells whether a set can be opened right now.
   *
   * @param {string} setId - Set id.
   * @returns {boolean} False for a set announced but not released yet.
   */
  isSetReleased(setId) {
    return this.getSetAvailability(setId).released;
  }

  /**
   * Ids of the loaded sets the player may see (released, plus the ones inside the preview window).
   *
   * @returns {string[]} The visible set ids, in declaration order.
   */
  getVisibleSetIds() {
    return this.getLoadedSetIds().filter((setId) => this.getSetAvailability(setId).visible);
  }

  /**
   * Ids of the loaded sets that can be opened, drawn from and collected.
   *
   * This is what every card pool must use (Mine Pick, Wandering Trader, promo groups): a set
   * announced for next week must never leak a card before its release.
   *
   * @returns {string[]} The released set ids, in declaration order.
   */
  getReleasedSetIds() {
    return this.getLoadedSetIds().filter((setId) => this.getSetAvailability(setId).released);
  }

  /**
   * Resolves the extension a player would like to see.
   *
   * The value comes from `settings.preferredBooster`: `auto`, a missing value or an id that is not
   * released all mean the NEWEST released extension (A2 while A3 is only announced). The ranking is
   * numeric, so `A10` comes after `A9` instead of before it.
   *
   * @param {unknown} preferred - Stored preference (`auto` or a set id).
   * @param {string[]} [setIds] - Candidate ids (the released sets by default).
   * @returns {string|null} The chosen id, or null when no extension is available.
   */
  static resolvePreferredSetId(preferred, setIds = []) {
    const ids = (Array.isArray(setIds) ? setIds : [])
      .slice()
      .sort((left, right) =>
        String(left).localeCompare(String(right), undefined, { numeric: true })
      );
    if (ids.length === 0) return null;
    const value = typeof preferred === 'string' ? preferred.trim() : '';
    if (value !== '' && value !== 'auto' && ids.includes(value)) return value;
    return ids[ids.length - 1];
  }

  /**
   * Normalizes an asset path coming from a booster JSON.
   *
   * The generated data prefixes its paths with `./` (`./assets/boosters/A1.png`), which must be
   * removed so the URL is resolved from the application root.
   *
   * @param {unknown} path - Raw path.
   * @returns {string|null} The normalized path, or null when absent.
   */
  static normalizeAssetPath(path) {
    if (typeof path !== 'string' || path.trim() === '') return null;
    return path.trim().replace(/^\.\//, '');
  }

  /**
   * Fetches and parses a JSON file shipped with the application.
   *
   * @param {string} path - Path relative to the application root (without `./`).
   * @returns {Promise<object>} The parsed payload.
   * @throws {Error} When the request fails, the status is not 2xx or the payload is not valid JSON.
   */
  static async fetchJson(path) {
    const normalized = String(path).replace(/^\.\//, '');
    let response;
    try {
      response = await fetch(normalized, { cache: 'no-store' });
    } catch (error) {
      throw new Error(`Unable to fetch "${normalized}".`, { cause: error });
    }
    if (!response.ok) {
      throw new Error(`Unable to fetch "${normalized}" (HTTP ${response.status}).`);
    }
    try {
      return await response.json();
    } catch (error) {
      throw new Error(`"${normalized}" is not valid JSON.`, { cause: error });
    }
  }

  /**
   * Returns the loaded extension (cards, rarity table, booster texture).
   *
   * @param {string} setId - Extension id.
   * @returns {Promise<{setId: string, id: string|number, serie: string, name: string, texture: string|null, cards: Card[], cardsByRarity: Map<number, Card[]>, rarityConfig: object, raritySource: string, raw: object}>}
   *   The loaded extension object.
   * @throws {RangeError} When the extension is not declared in `settings/config.json`.
   * @throws {Error} When the file cannot be loaded.
   */
  async getBoosterSet(setId) {
    await this.init();
    const key = dateSyncManager.assertKnownSet(setId);
    const availability = this.getSetAvailability(key);
    if (!availability.released) {
      throw new RangeError(
        `Booster set "${key}" is not released yet${availability.releaseDate ? ` (released on ${availability.releaseDate})` : ''}.`
      );
    }
    return this.boosterSets[key];
  }

  /**
   * Reads the default rarity table, loading it when needed.
   *
   * @returns {Promise<object>} The parsed `settings/defaultRarity.json`.
   * @throws {Error} When the file cannot be loaded.
   */
  async getRarityConfig() {
    await this.init();
    return this.rarityConfig;
  }

  /**
   * Lists the extensions the player may see, for the opening view (step 4).
   *
   * Released sets only by default: this is the listing every catalogue reads (collection, info
   * page, redeem codes, gifts, trophies), so an unreleased set can never leak a card there. The
   * booster picker passes `includeUpcoming` to also get the sets inside the preview window, and
   * `released` tells it which ones it may actually start.
   *
   * @param {object} [options] - Listing options.
   * @param {boolean} [options.includeUpcoming=false] - Also list the sets inside the preview window.
   * @returns {Promise<Array<{setId: string, name: string, texture: string|null, icon: string|null,
   *   cardCount: number, releaseDate: string|null, released: boolean, daysUntilRelease: number}>>}
   *   A lightweight description of every listed extension.
   * @throws {Error} When the extensions cannot be loaded.
   */
  async listBoosterSets({ includeUpcoming = false } = {}) {
    await this.init();
    const listed = [];
    Object.values(this.boosterSets).forEach((set) => {
      const availability = this.getSetAvailability(set.setId);
      if (!availability.visible) return;
      if (!availability.released && !includeUpcoming) return;
      listed.push({
        setId: set.setId,
        name: set.name,
        texture: set.texture,
        icon: set.icon,
        cardCount: set.cards.length,
        releaseDate: availability.releaseDate,
        released: availability.released,
        daysUntilRelease: availability.daysUntilRelease,
      });
    });
    return listed;
  }

  /**
   * Opens one booster: consumes the quota, draws 5 cards and persists them immediately.
   *
   * @param {string} setId - Extension to open.
   * @param {object} [options] - Opening options.
   * @param {'auto'|'daily'|'bonus'} [options.source='auto'] - Booster bucket to spend. `auto` keeps
   *   the historic order (daily first, then the extension bonus); the opening view passes an
   *   explicit source when the player chose between a daily and an inventory booster.
   * @returns {Promise<{setId: string, cards: Card[], newKeys: string[], source: 'daily'|'bonus', godpack: boolean, sparks: number, quantity: Object<string, number>, remaining: Object, seed: string}>}
   *   The drawn cards, the keys that were NOT owned before this pack (used for the "NEW" badge of
   *   step 4), whether the booster came from the daily quota or from a bonus, whether it was a god
   *   pack, the Sparks balance after the reward, the resulting quantities, the remaining boosters
   *   for that extension and the seed the pack was drawn from.
   * @throws {RangeError} When the extension is unknown or the source is invalid.
   * @throws {Error} With the code `NO_BOOSTER_AVAILABLE` when neither the daily quota nor a bonus
   *   is available for that extension.
   * @throws {Error} When a JSON file is invalid or the write fails (the booster is then refunded).
   */
  async openBooster(setId, { source = BOOSTER_SOURCES.AUTO } = {}) {
    const key = dateSyncManager.assertKnownSet(setId);
    await this.init();

    // A set that is only previewed cannot be opened, whatever the quota says: checked before the
    // quota is even read, so a click can never consume a booster for an unreleased set.
    const availability = this.getSetAvailability(key);
    if (!availability.released) {
      throw BoosterManager.buildNotReleasedError(key, availability.releaseDate);
    }

    const loadedSet = this.boosterSets[key];
    const { cardsPerBooster, godpackChancePercent, historySize } =
      await configLoader.getBoosterSettings();
    const { boosterReward } = await configLoader.getSparksSettings();
    const quotaBefore = await dateSyncManager.getRemainingBoosters(key);
    const bonusBefore = quotaBefore.bonusBySet[key] ?? 0;

    const available =
      source === BOOSTER_SOURCES.DAILY
        ? quotaBefore.daily > 0
        : source === BOOSTER_SOURCES.BONUS
          ? bonusBefore > 0
          : source === BOOSTER_SOURCES.PURCHASED
            ? (quotaBefore.purchasedForSet ?? 0) > 0
            : quotaBefore.availableForSet > 0;
    if (!available) {
      throw BoosterManager.buildNoBoosterError(key);
    }

    // Drawn only after the availability check, and always validated at load time (the cards and
    // the rarity table were checked in `loadAll()`), so a draw cannot fail here.
    //
    // The engine is SEEDED with `<uuid>-<n>-<setId>` (see `buildOpeningSeed()`): the pack is a
    // function of the save, so saving before an opening, opening, reloading and opening again
    // gives the same cards. A reloaded save cannot be used to reroll a pack.
    const seed = await this.buildOpeningSeed(key);
    console.info(`[BoosterManager] Opening "${key}" with the seed "${seed}".`);
    const drawEngine =
      typeof this.gachaEngine.withRandom === 'function'
        ? this.gachaEngine.withRandom(createSeededRandom(seed))
        : this.gachaEngine;
    const boosterSetData = { setId: loadedSet.setId, cards: loadedSet.cards };
    // A "god pack" (settings/config.json `boosters.godpackChancePercent`) replaces the rarity
    // draw by a uniform draw inside the full art pool; it is only possible when the extension
    // declares enough distinct full art printings (see GachaEngine.MIN_GODPACK_FULL_ART).
    const isGodpack = drawEngine.shouldDrawGodpack(boosterSetData, {
      chancePercent: godpackChancePercent,
    });
    const cards = isGodpack
      ? drawEngine.drawGodpack(boosterSetData, loadedSet.rarityConfig, { cardsPerBooster })
      : drawEngine.drawPack(boosterSetData, loadedSet.rarityConfig, { cardsPerBooster });
    if (isGodpack) {
      console.info(`[BoosterManager] God pack for "${key}": ${cards.length} full art card(s).`);
    }

    const consumed = await dateSyncManager.consumeBooster(key, source);
    if (!consumed) {
      throw BoosterManager.buildNoBoosterError(key);
    }

    const quotaAfter = dateSyncManager.getQuotaSnapshot(key);
    // An explicit source is trusted as-is; in `auto` mode `consumeBooster()` deletes the bonus key
    // once its bucket reaches zero, so the comparison needs a nullish fallback (`undefined < 1` is
    // false and would report "daily" wrongly).
    // In `auto` mode the buckets are read back: the bonus bucket first, then the boosters bought
    // with Sparks, and the daily allowance otherwise - the same order `consumeBooster()` spends
    // them in, so the reported source is the bucket that was really decremented.
    const consumedSource =
      source === BOOSTER_SOURCES.AUTO
        ? (quotaAfter.bonusBySet[key] ?? 0) < bonusBefore
          ? BOOSTER_SOURCES.BONUS
          : (quotaAfter.purchased ?? 0) < (quotaBefore.purchased ?? 0)
            ? BOOSTER_SOURCES.PURCHASED
            : BOOSTER_SOURCES.DAILY
        : source;

    // One single trusted timestamp for the collection row, the history entry and the stats.
    const openedAt = buildCollectionTimestamp();
    const historyEntry = this.buildHistoryEntry({
      setId: key,
      cards,
      set: loadedSet,
      openedAt,
      godpack: isGodpack,
    });

    let result;
    try {
      result = await this.persistBooster(cards, {
        historyEntry,
        historySize,
        timestamp: openedAt,
        sparksReward: boosterReward,
        setId: key,
      });
    } catch (error) {
      await this.refundBooster(key, consumedSource, error);
      throw error;
    }

    const remaining = await dateSyncManager.getRemainingBoosters(key);
    const summary = {
      setId: key,
      cards,
      newKeys: result.newKeys,
      source: consumedSource,
      godpack: isGodpack,
      sparks: result.sparks,
      quantity: result.quantity,
      remaining,
      seed,
    };

    eventBus.emit(EVENTS.BOOSTER_OPENED, summary);
    if (Number.isFinite(result.sparks)) {
      eventBus.emit(EVENTS.SPARKS_UPDATED, { balance: result.sparks });
    }
    return summary;
  }

  /**
   * Builds the seed of the next opening of one extension.
   *
   * The form is `<uuid>-<n>-<setId>`: the UUID identifies the player (an imported `.save` carries
   * its original one, so a save cannot be copied to get another draw), `n` is the number of
   * openings of that extension already written plus one, and the extension id keeps two sets
   * independent. Because `n` comes from the SAVE, reloading an earlier save rewinds it: reopening
   * a pack after a reload necessarily gives the same cards.
   *
   * @param {string} setId - Extension id.
   * @returns {Promise<string>} The seed of the next opening.
   * @throws {Error} When the statistics cannot be read.
   */
  async buildOpeningSeed(setId) {
    const account = await accountManager.getAccount().catch(() => null);
    const stats = this.normalizeStats(
      await storageRepository.getUserState(USER_STATE_KEYS.STATS)
    );
    const opened = stats.boostersOpenedBySet[setId] ?? 0;
    return `${account?.uuid ?? 'anonymous'}-${opened + 1}-${setId}`;
  }

  /**
   * Normalizes the stored monthly shop state for a given month.
   *
   * A record from another month is reset on read: the allowance belongs to the current UTC month,
   * so a new month starts at zero without a scheduled reset pass.
   *
   * @param {unknown} raw - Value read from `user_state["boosterShop"]`.
   * @param {string|null} [month=null] - Current `YYYY-MM` month, when known.
   * @returns {{month: string|null, purchased: number}} A usable shop state.
   */
  normalizeShopState(raw, month = null) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const storedMonth =
      typeof source.month === 'string' && SHOP_MONTH_PATTERN.test(source.month) ? source.month : null;
    const purchased =
      Number.isInteger(source.purchased) && source.purchased >= 0 ? source.purchased : 0;
    const currentMonth = typeof month === 'string' && SHOP_MONTH_PATTERN.test(month) ? month : null;

    if (currentMonth && storedMonth !== currentMonth) {
      return { month: currentMonth, purchased: 0 };
    }
    return { month: storedMonth, purchased: storedMonth ? purchased : 0 };
  }

  /**
   * Reads the state of the monthly booster shop.
   *
   * @returns {Promise<{month: string|null, purchased: number, remaining: number, limit: number,
   *   unitPrice: number, balance: number, canBuy: boolean}>} The allowance, its price and the
   *   player's balance. `canBuy` is false while the trusted clock is unknown: the month cannot be
   *   enforced, so no purchase is offered.
   * @throws {Error} When the configuration, the save or the balance cannot be read.
   */
  async getBoosterShopState() {
    const { extraBoosterPriceSparks, monthlyBoosterLimit } = await configLoader.getBoosterSettings();
    const day = dateSyncManager.getCurrentUtcDay();
    const month = TRUSTED_DAY_PATTERN.test(day ?? '') ? day.slice(0, 7) : null;
    const stored = this.normalizeShopState(
      await storageRepository.getUserState(USER_STATE_KEYS.BOOSTER_SHOP),
      month
    );
    const purchased = stored.purchased;
    const balance = await sparksManager.getBalance();

    return {
      month: month ?? stored.month,
      purchased,
      remaining: Math.max(0, monthlyBoosterLimit - purchased),
      limit: monthlyBoosterLimit,
      unitPrice: extraBoosterPriceSparks,
      balance,
      canBuy: Boolean(month),
    };
  }

  /**
   * Buys several boosters from the monthly shop in ONE transaction.
   *
   * The monthly limit is enforced INSIDE the transaction, from the trusted UTC month, so two
   * concurrent purchases can never exceed it. The Sparks debit, the monthly counter and every
   * credited booster are written together: a failure leaves the allowance, the balance and the
   * storage untouched.
   *
   * @param {number} [quantity=1] - Number of boosters to buy (strictly positive integer).
   * @param {string|null} [setId=null] - Extension the boosters are bought for. They are credited
   *   directly to that extension's bonus bucket, so the opening screen shows them in its total.
   * @returns {Promise<{quantity: number, unitPrice: number, total: number, balance: number,
   *   month: string, purchased: number, remaining: number, setId: string, quota: object}>} The
   *   purchase, the remaining monthly allowance and the quota after the credit.
   * @throws {TypeError} When the quantity is not a positive integer.
   * @throws {RangeError} When `setId` is not a released extension.
   * @throws {BoosterShopError} With `MONTHLY_LIMIT_REACHED` when the allowance cannot cover the
   *   request, or `CLOCK_UNAVAILABLE` when the trusted clock never gave a day.
   * @throws {SparksError} With `INSUFFICIENT_SPARKS` when the balance does not cover the total.
   * @throws {Error} When the transaction fails.
   */
  async buyMonthlyBoosters(quantity = 1, setId = null) {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new TypeError(`buyMonthlyBoosters expects a positive integer (received: ${JSON.stringify(quantity)}).`);
    }

    let selectedSetId = null;
    if (setId !== null) {
      selectedSetId = dateSyncManager.assertKnownSet(setId);
    } else {
      selectedSetId = dateSyncManager.knownSets[0] ?? null;
    }
    if (!selectedSetId) {
      throw new RangeError('buyMonthlyBoosters requires at least one declared booster set.');
    }
    await this.init();
    const availability = this.getSetAvailability(selectedSetId);
    if (!availability.released) {
      throw BoosterManager.buildNotReleasedError(selectedSetId, availability.releaseDate);
    }

    const day = dateSyncManager.getCurrentUtcDay();
    if (!TRUSTED_DAY_PATTERN.test(day ?? '')) {
      throw new BoosterShopError(
        BOOSTER_SHOP_ERRORS.CLOCK_UNAVAILABLE,
        'The monthly shop cannot run until the trusted clock is anchored.'
      );
    }
    const month = day.slice(0, 7);
    const { extraBoosterPriceSparks, monthlyBoosterLimit } = await configLoader.getBoosterSettings();
    const total = extraBoosterPriceSparks * quantity;

    const result = await storageRepository.transaction(
      STORES.USER_STATE,
      'readwrite',
      async (context) => {
        const shop = this.normalizeShopState(
          await context.get(STORES.USER_STATE, USER_STATE_KEYS.BOOSTER_SHOP),
          month
        );
        if (shop.purchased + quantity > monthlyBoosterLimit) {
          throw new BoosterShopError(
            BOOSTER_SHOP_ERRORS.MONTHLY_LIMIT_REACHED,
            `The monthly shop allowance is ${monthlyBoosterLimit}; ${shop.purchased} already bought in ${month}.`
          );
        }

        const balance = await sparksManager.applyDelta(context, -total, SPARKS_SOURCES.BOOSTER);
        await dateSyncManager.addBonusBoosters(selectedSetId, quantity, context);
        const purchased = shop.purchased + quantity;
        await context.put(
          STORES.USER_STATE,
          { month, purchased },
          USER_STATE_KEYS.BOOSTER_SHOP
        );
        return { balance, purchased };
      }
    );

    console.info(
      `[BoosterManager] ${quantity} shop booster(s) bought for ${total} Sparks (${result.purchased}/${monthlyBoosterLimit} in ${month}, balance: ${result.balance}).`
    );

    // THE PURCHASE IS COMMITTED from here on. Refreshing the mirrors is best effort on purpose: a
    // failure in that bookkeeping must never be reported as a failed purchase, or the player would
    // be told nothing happened while having been charged.
    let quota = dateSyncManager.getQuotaSnapshot(null);
    try {
      quota = await dateSyncManager.getRemainingBoosters();
      await sparksManager.publishBalance();
    } catch (error) {
      console.warn('[BoosterManager] The mirrors could not be refreshed after the purchase.', error);
    }
    dateSyncManager.emitQuotaUpdated(null);

    return {
      quantity,
      unitPrice: extraBoosterPriceSparks,
      total,
      balance: result.balance,
      month,
      purchased: result.purchased,
      remaining: Math.max(0, monthlyBoosterLimit - result.purchased),
      setId: selectedSetId,
      quota,
    };
  }

  /**
   * Builds the history entry of one opening, kept in `user_state["boosterHistory"]`.
   *
   * Only the card KEYS are stored (the full cards would bloat the save file): the statistics view
   * resolves them back through the extension JSON, exactly like `CollectionManager` does. The
   * shareable code is rebuilt here, before the write, so a code failure never costs the pack.
   *
   * @param {object} payload - Entry payload.
   * @param {string} payload.setId - Extension id.
   * @param {Card[]} payload.cards - Drawn cards (in slot order).
   * @param {object} payload.set - Loaded extension, used to resolve the card positions.
   * @param {string} payload.openedAt - Trusted timestamp of the opening.
   * @param {boolean} [payload.godpack=false] - True when the pack was a full art god pack.
   * @returns {{code: string|null, setId: string, openedAt: string, godpack: boolean, keys: string[]}}
   *   The entry ready to be stored.
   */
  buildHistoryEntry({ setId, cards, set, openedAt, godpack = false }) {
    let code = null;
    try {
      code = buildBoosterCode({ setId, cards }, set);
    } catch (error) {
      // `code` is optional: the history stays readable (it draws the broken card back) instead of
      // losing the entry because a card left the extension file.
      console.warn('[BoosterManager] The booster code could not be generated for the history.', error);
    }
    return {
      code,
      setId,
      openedAt,
      godpack: Boolean(godpack),
      keys: cards.map((card) => card.uniqueKey),
    };
  }

  /**
   * Normalizes a raw `user_state["boosterHistory"]` payload.
   *
   * Anything malformed is dropped instead of repaired: the history is a display convenience and an
   * imported save may come from any version of the application.
   *
   * @param {unknown} raw - Stored history.
   * @returns {Array<{code: string|null, setId: string, openedAt: string|null, godpack: boolean, keys: string[]}>}
   *   The valid entries, most recent first.
   */
  static normalizeHistory(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        typeof entry.setId === 'string' &&
        Array.isArray(entry.keys) &&
        entry.keys.every((key) => typeof key === 'string')
    );
  }

  /**
   * Picks the extension the opening screen starts on.
   *
   * The last booster the player opened, when that extension is still listed. Otherwise the HIGHEST
   * id of the list (`A2` above `A1`): the newest extension, which is what an account that never
   * opened a pack is looking for.
   *
   * @param {string[]} setIds - Listed extension ids, in display order.
   * @param {string|null} [lastOpenedSetId=null] - Extension of the newest opening, if any.
   * @returns {string|null} The default extension, or null when nothing is listed.
   */
  static pickDefaultSetId(setIds, lastOpenedSetId = null) {
    const ids = (Array.isArray(setIds) ? setIds : []).filter(
      (id) => typeof id === 'string' && id !== ''
    );
    if (ids.length === 0) return null;
    if (lastOpenedSetId && ids.includes(lastOpenedSetId)) return lastOpenedSetId;
    return ids.reduce((highest, id) => (compareSetIds(id, highest) > 0 ? id : highest));
  }

  /**
   * Reads the extension of the newest booster the player opened.
   *
   * The history keeps the last openings (`user_state["boosterHistory"]`), most recent first. A
   * history that cannot be read is not an error here: the opening screen simply falls back on its
   * default extension.
   *
   * @returns {Promise<string|null>} The set id, or null when nothing was ever opened.
   */
  async getLastOpenedSetId() {
    try {
      const raw = await storageRepository.getItem(
        STORES.USER_STATE,
        USER_STATE_KEYS.BOOSTER_HISTORY
      );
      return BoosterManager.normalizeHistory(raw)[0]?.setId ?? null;
    } catch (error) {
      console.warn('[BoosterManager] The last opened booster could not be read.', error);
      return null;
    }
  }

  /**
   * Returns the kept openings, with their cards resolved from the extension JSONs.
   *
   * Used by the statistics view: each entry carries the loaded extension and the `Card` instances
   * (a card removed from the extension file becomes `null` at its position, the view skips it).
   *
   * @param {number} [limit=BOOSTER_HISTORY_SIZE] - Maximum number of entries to return.
   * @returns {Promise<Array<{code: string|null, setId: string, openedAt: string|null, godpack: boolean, keys: string[], set: object|null, cards: (Card|null)[]}>>}
   *   The most recent openings first (up to `BOOSTER_HISTORY_SIZE` by default).
   * @throws {Error} When the history cannot be read or the extensions cannot be loaded.
   */
  async getBoosterHistory(limit = BOOSTER_HISTORY_SIZE) {
    await this.init();
    const raw = await storageRepository.getItem(STORES.USER_STATE, USER_STATE_KEYS.BOOSTER_HISTORY);
    const entries = BoosterManager.normalizeHistory(raw);
    const size = Number.isInteger(limit) && limit > 0 ? limit : BOOSTER_HISTORY_SIZE;

    return entries.slice(0, size).map((entry) => {
      const set = this.boosterSets[entry.setId] ?? null;
      return {
        ...entry,
        set,
        cards: entry.keys.map(
          (key) => set?.cards.find((card) => card.uniqueKey === key) ?? null
        ),
      };
    });
  }

  /**
   * Finds one card by its collection key, in every loaded extension.
   *
   * Used by the trade screen: a card received from another player is drawn from the local
   * catalogue (the worker stores the key, never an illustration path), and the collection itself
   * does not know the card before it is owned.
   *
   * @param {string} key - Collection key (`uniqueKey`).
   * @returns {Promise<Card|null>} The card, or null when no extension declares it.
   * @throws {Error} When the extensions cannot be loaded.
   */
  async getCardByKey(key) {
    if (typeof key !== 'string' || key === '') return null;
    await this.init();
    for (const set of Object.values(this.boosterSets ?? {})) {
      const card = set?.cards?.find((candidate) => candidate.uniqueKey === key);
      if (card) return card;
    }
    return null;
  }

  /**
   * Reads the openings pinned by the player, with their cards resolved.
   *
   * A saved opening is a history entry (`code`, `setId`, `openedAt`, `godpack`, `keys`) plus an
   * `id`. Cards are resolved exactly like the history: one that left its extension file becomes
   * `null` at its position instead of breaking the row.
   *
   * @returns {Promise<Array<{id: string, code: string|null, setId: string, openedAt: string|null, godpack: boolean, keys: string[], set: object|null, cards: (Card|null)[]}>>}
   *   The saved openings, most recent first.
   * @throws {Error} When the list cannot be read or the extensions cannot be loaded.
   */
  async getSavedOpenings() {
    await this.init();
    const raw = await storageRepository.getItem(STORES.USER_STATE, USER_STATE_KEYS.SAVED_OPENINGS);
    return BoosterManager.normalizeSavedOpenings(raw).map((entry) => {
      const set = this.boosterSets[entry.setId] ?? null;
      return {
        ...entry,
        set,
        cards: entry.keys.map((key) => set?.cards.find((card) => card.uniqueKey === key) ?? null),
      };
    });
  }

  /**
   * Counts the pinned openings, for the "n / 10" line of the statistics screen.
   *
   * @returns {Promise<{count: number, max: number, full: boolean}>} Slots in use, total slots, and
   *   whether one more opening can be saved.
   * @throws {Error} When the list cannot be read.
   */
  async getSavedOpeningsState() {
    const raw = await storageRepository.getItem(STORES.USER_STATE, USER_STATE_KEYS.SAVED_OPENINGS);
    const count = BoosterManager.normalizeSavedOpenings(raw).length;
    return { count, max: SAVED_OPENINGS_SIZE, full: count >= SAVED_OPENINGS_SIZE };
  }

  /**
   * Builds the identifier of a saved opening.
   *
   * The identifier only labels a row of the local list; `crypto.randomUUID()` is preferred, and a
   * timestamp/random fallback keeps the feature usable where the Web Crypto API is not exposed
   * (a page served over plain HTTP, for instance), with no security stake.
   *
   * @returns {string} An identifier, unique enough for the ten slots.
   */
  static buildSavedOpeningId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `saved-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  /**
   * Pins one opening in the slots, at the head of the list.
   *
   * The entry is built with `buildHistoryEntry()`, so it carries the same shareable code and card
   * keys as the history. Nothing else is written: pinning an opening neither draws nor grants a
   * card, it only keeps what the player just saw.
   *
   * @param {object} payload - Opening to save.
   * @param {string} payload.setId - Extension of the pack.
   * @param {Card[]} payload.cards - Cards of the pack, in draw order.
   * @param {boolean} [payload.godpack=false] - True when the pack was a full art god pack.
   * @param {string|null} [payload.openedAt=null] - Original opening date to keep ('now' when absent).
   * @returns {Promise<object>} The saved entry.
   * @throws {TypeError} When the payload is incomplete.
   * @throws {Error} When the list is full (`code: 'SAVED_OPENINGS_FULL'`) or cannot be written.
   */
  async saveOpening({ setId, cards, godpack = false, openedAt = null } = {}) {
    await this.init();
    if (typeof setId !== 'string' || setId === '' || !Array.isArray(cards) || cards.length === 0) {
      throw new TypeError('saveOpening() requires an extension id and at least one card.');
    }
    const entry = {
      id: BoosterManager.buildSavedOpeningId(),
      ...this.buildHistoryEntry({
        setId,
        cards,
        set: this.boosterSets[setId] ?? null,
        openedAt: typeof openedAt === 'string' && openedAt !== '' ? openedAt : buildCollectionTimestamp(),
        godpack,
      }),
    };

    const saved = await storageRepository.transaction(STORES.USER_STATE, 'readwrite', async (context) => {
      const existing = BoosterManager.normalizeSavedOpenings(
        await context.get(STORES.USER_STATE, USER_STATE_KEYS.SAVED_OPENINGS)
      );
      if (existing.length >= SAVED_OPENINGS_SIZE) return { full: true, entries: existing };
      const entries = [entry, ...existing];
      await context.put(STORES.USER_STATE, entries, USER_STATE_KEYS.SAVED_OPENINGS);
      return { full: false, entries };
    });

    if (saved.full) {
      const error = new Error(`All ${SAVED_OPENINGS_SIZE} saved-opening slots are taken.`);
      error.code = 'SAVED_OPENINGS_FULL';
      throw error;
    }
    console.info(`[BoosterManager] Opening saved (${saved.entries.length} / ${SAVED_OPENINGS_SIZE} slots).`);
    return entry;
  }

  /**
   * Frees one saved-opening slot.
   *
   * @param {string} id - Identifier of the saved entry.
   * @returns {Promise<boolean>} True when an entry was removed.
   * @throws {Error} When the list cannot be written.
   */
  async deleteSavedOpening(id) {
    if (typeof id !== 'string' || id === '') return false;
    return storageRepository.transaction(STORES.USER_STATE, 'readwrite', async (context) => {
      const existing = BoosterManager.normalizeSavedOpenings(
        await context.get(STORES.USER_STATE, USER_STATE_KEYS.SAVED_OPENINGS)
      );
      const filtered = existing.filter((entry) => entry.id !== id);
      if (filtered.length === existing.length) return false;
      await context.put(STORES.USER_STATE, filtered, USER_STATE_KEYS.SAVED_OPENINGS);
      return true;
    });
  }

  /**
   * Normalizes a raw `user_state["savedOpenings"]` payload.
   *
   * Like the history, anything malformed is dropped instead of repaired: an imported save may come
   * from any version of the application.
   *
   * @param {unknown} raw - Stored list.
   * @returns {Array<{id: string, code: string|null, setId: string, openedAt: string|null, godpack: boolean, keys: string[]}>}
   *   The valid entries, in their stored order.
   */
  static normalizeSavedOpenings(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (entry) =>
          entry &&
          typeof entry === 'object' &&
          typeof entry.id === 'string' &&
          entry.id !== '' &&
          typeof entry.setId === 'string' &&
          Array.isArray(entry.keys) &&
          entry.keys.every((key) => typeof key === 'string')
      )
      .slice(0, SAVED_OPENINGS_SIZE);
  }

  /**
   * Builds the error thrown when no booster is available for an extension.
   *
   * @param {string} setId - Extension id.
   * @returns {Error} An error carrying the `NO_BOOSTER_AVAILABLE` code, easy to detect in the UI.
   */
  static buildNoBoosterError(setId) {
    const error = new Error(
      `No booster available for "${setId}": the daily quota is empty and no bonus booster is left for this extension.`
    );
    error.code = 'NO_BOOSTER_AVAILABLE';
    return error;
  }

  /**
   * Builds the error thrown when a set is announced but not released yet.
   *
   * @param {string} setId - Extension id.
   * @param {string|null} releaseDate - Release day (`YYYY-MM-DD`), when known.
   * @returns {Error} An error carrying the `SET_NOT_RELEASED` code and the release date.
   */
  static buildNotReleasedError(setId, releaseDate) {
    const error = new Error(
      `Booster set "${setId}" is not released yet${releaseDate ? ` (released on ${releaseDate})` : ''}.`
    );
    error.code = 'SET_NOT_RELEASED';
    error.releaseDate = releaseDate ?? null;
    return error;
  }

  /**
   * Writes the drawn cards, the statistics and the history entry in a single transaction.
   *
   * @param {Card[]} cards - Cards of the pack (duplicates allowed).
   * @param {object} [options] - Write options.
   * @param {{code: string|null, setId: string, openedAt: string, godpack: boolean, keys: string[]}|null} [options.historyEntry=null]
   *   Entry to push at the head of `user_state["boosterHistory"]` (see `buildHistoryEntry()`).
   * @param {number} [options.historySize=BOOSTER_HISTORY_SIZE] - Maximum number of kept openings.
   * @param {string|null} [options.timestamp=null] - Timestamp shared with the caller, so the
   *   collection rows, the statistics and the history of one opening all carry the same instant.
   * @param {number} [options.sparksReward=0] - Sparks credited by the opening (`sparks.boosterReward`),
   *   written in the SAME transaction as the cards so a failed write never credits them.
   * @param {string|null} [options.setId=null] - Extension the pack belongs to, incremented in
   *   `stats.boostersOpenedBySet` (the per-extension trophy tiers read that counter).
   * @returns {Promise<{newKeys: string[], quantity: Record<string, number>, sparks: number}>} The
   *   keys obtained for the first time, the resulting quantity per key, and the Sparks balance
   *   after the reward.
   * @throws {Error} When the transaction fails (nothing is written, it is aborted).
   */
  async persistBooster(
    cards,
    {
      historyEntry = null,
      historySize = BOOSTER_HISTORY_SIZE,
      timestamp = null,
      sparksReward = 0,
      setId = null,
    } = {}
  ) {
    const obtainedAt = timestamp ?? buildCollectionTimestamp();
    const drawsByRarity = BoosterManager.countByRarity(cards);
    const drawsByCard = BoosterManager.countByKey(cards);

    const result = await storageRepository.transaction(
      [STORES.COLLECTION, STORES.USER_STATE],
      'readwrite',
      async (context) => {
        const newKeys = [];
        const quantity = {};

        for (const card of cards) {
          const existing = await context.get(STORES.COLLECTION, card.uniqueKey);
          const entry = existing
            ? { ...existing, quantity: existing.quantity + 1, lastObtainedAt: obtainedAt }
            : {
                key: card.uniqueKey,
                cardId: card.id,
                style: card.style,
                set: card.set,
                quantity: 1,
                firstObtainedAt: obtainedAt,
                lastObtainedAt: obtainedAt,
              };

          if (!existing) {
            newKeys.push(card.uniqueKey);
          }
          quantity[card.uniqueKey] = entry.quantity;
          await context.put(STORES.COLLECTION, entry);
        }

        const stats = this.normalizeStats(await context.get(STORES.USER_STATE, USER_STATE_KEYS.STATS));
        stats.boostersOpened += 1;
        if (historyEntry?.godpack === true) {
          stats.godpacksOpened += 1;
        }
        if (typeof setId === 'string' && setId !== '') {
          stats.boostersOpenedBySet[setId] = (stats.boostersOpenedBySet[setId] ?? 0) + 1;
        }
        Object.entries(drawsByRarity).forEach(([rarity, count]) => {
          stats.drawsByRarity[rarity] = (stats.drawsByRarity[rarity] ?? 0) + count;
        });
        Object.entries(drawsByCard).forEach(([key, count]) => {
          stats.drawsByCard[key] = (stats.drawsByCard[key] ?? 0) + count;
        });

        await context.put(STORES.USER_STATE, stats, USER_STATE_KEYS.STATS);

        if (historyEntry) {
          // Same transaction as the pack: the stats view can never show an opening that was
          // refunded, and a failed write never leaves an orphan history entry.
          const kept = BoosterManager.normalizeHistory(
            await context.get(STORES.USER_STATE, USER_STATE_KEYS.BOOSTER_HISTORY)
          );
          const size = Number.isInteger(historySize) && historySize > 0 ? historySize : BOOSTER_HISTORY_SIZE;
          await context.put(
            STORES.USER_STATE,
            [historyEntry, ...kept].slice(0, size),
            USER_STATE_KEYS.BOOSTER_HISTORY
          );
        }

        // Sparks reward: same transaction as the pack, so a failed card/stats write never
        // credits the currency (the booster is refunded instead). `addSparks` also feeds the
        // ledger, which keeps the reward of an opening in one place instead of two writes.
        const reward = Number.isInteger(sparksReward) && sparksReward > 0 ? sparksReward : 0;
        const sparks =
          reward > 0
            ? await sparksManager.addSparks(reward, context, SPARKS_SOURCES.BOOSTER)
            : BoosterManager.normalizeSparks(await context.get(STORES.USER_STATE, USER_STATE_KEYS.SPARKS));

        return { newKeys, quantity, sparks };
      }
    );

    // An opening never asks: every drawn card leaves the wishlist silently when
    // `wishlistAutoRemoveGain` is on (the default). Written AFTER the transaction, so a failed
    // opening never touches the wishlist.
    await wishlistManager.consumeGained(cards.map((card) => card.uniqueKey));

    return result;
  }

  /**
   * Gives a booster back after a failed write, so a storage error is never charged to the player.
   *
   * A `daily` booster is restored into `dailyRemaining`, capped at the configured allowance to
   * avoid creating one out of nothing; a `bonus` booster is given back to its extension bucket;
   * a `purchased` booster is refunded to its own bucket, uncapped - the player paid for it.
   *
   * @param {string} setId - Extension the booster was consumed for.
   * @param {'daily'|'bonus'|'purchased'} source - Bucket the booster came from.
   * @param {unknown} cause - Original error, only logged.
   * @returns {Promise<void>} Resolves once the refund committed (failures are logged, not thrown).
   */
  async refundBooster(setId, source, cause) {
    console.warn('[BoosterManager] The pack could not be saved: refunding the booster.', cause);

    try {
      const { dailyFreeBoosters } = await configLoader.getBoosterSettings();
      let restored = false;

      await storageRepository.transaction(STORES.USER_STATE, 'readwrite', async (context) => {
        const quota = dateSyncManager.normalizeQuota(await context.get(STORES.USER_STATE, USER_STATE_KEYS.QUOTA));

        if (source === BOOSTER_SOURCES.BONUS) {
          const bonusBoosters = { ...quota.bonusBoosters, [setId]: (quota.bonusBoosters[setId] ?? 0) + 1 };
          await context.put(STORES.USER_STATE, { ...quota, bonusBoosters }, USER_STATE_KEYS.QUOTA);
          restored = true;
          return;
        }

        if (source === BOOSTER_SOURCES.PURCHASED) {
          const purchasedBoosters = (quota.purchasedBoosters ?? 0) + 1;
          const purchasedBySet = {
            ...quota.purchasedBySet,
            [setId]: (quota.purchasedBySet?.[setId] ?? 0) + 1,
          };
          await context.put(
            STORES.USER_STATE,
            { ...quota, purchasedBoosters, purchasedBySet },
            USER_STATE_KEYS.QUOTA
          );
          restored = true;
          return;
        }

        if (quota.dailyRemaining >= dailyFreeBoosters) {
          return;
        }
        await context.put(
          STORES.USER_STATE,
          { ...quota, dailyRemaining: quota.dailyRemaining + 1 },
          USER_STATE_KEYS.QUOTA
        );
        restored = true;
      });

      dateSyncManager.quota = await dateSyncManager.readQuota();
      if (restored) {
        dateSyncManager.emitQuotaUpdated(setId);
        console.info(`[BoosterManager] Booster refunded (${source}) for "${setId}".`);
      }
    } catch (error) {
      console.error('[BoosterManager] Refunding the booster failed.', error);
    }
  }

  /**
   * Adds cards to the collection without touching `stats.boostersOpened`.
   *
   * Shared by the redeem codes (step 7) and the gifts (step 8), which must not be counted as
   * opened boosters. Duplicates in the payload are merged into a single entry.
   *
   * @param {Card|Card[]} cards - One card or an array of cards.
   * @param {number} [quantityPerCard=1] - Number of copies added for each card of the payload.
   * @param {object} [context=null] - Optional `StorageRepository.transaction` context to join
   *   instead of opening a new transaction. Used by the redeem codes (step 9), which credit
   *   several rewards atomically: the caller owns the transaction.
   * @returns {Promise<{added: number, newKeys: string[], quantity: Record<string, number>}>} The
   *   number of copies written, the keys obtained for the first time, and the resulting quantities.
   * @throws {TypeError} When the payload contains something else than `Card` instances, or when the
   *   quantity is not a strictly positive integer.
   * @throws {Error} When the transaction fails.
   */
  async addCardToCollection(cards, quantityPerCard = 1, context = null) {
    const list = Array.isArray(cards) ? cards : [cards];
    if (list.length === 0) {
      throw new TypeError('BoosterManager.addCardToCollection requires at least one card.');
    }
    list.forEach((card) => {
      if (!(card instanceof Card)) {
        throw new TypeError('BoosterManager.addCardToCollection expects Card instances (see js/classes/Card.js).');
      }
    });
    dateSyncManager.assertPositiveInteger(quantityPerCard);

    const counts = BoosterManager.countByKey(list);
    const orderedKeys = list.map((card) => card.uniqueKey).filter((key, index, keys) => keys.indexOf(key) === index);
    const timestamp = buildCollectionTimestamp();

    /**
     * Writes the payload through the given transaction context (shared by both paths below).
     *
     * @param {object} activeContext - IndexedDB transaction context.
     * @returns {Promise<{newKeys: string[], quantity: Record<string, number>}>} The write result.
     */
    const apply = async (activeContext) => {
      const newKeys = [];
      const quantity = {};

      for (const key of orderedKeys) {
        const card = list.find((candidate) => candidate.uniqueKey === key);
        const existing = await activeContext.get(STORES.COLLECTION, key);
        const added = counts[key] * quantityPerCard;
        const entry = existing
          ? { ...existing, quantity: existing.quantity + added, lastObtainedAt: timestamp }
          : {
              key,
              cardId: card.id,
              style: card.style,
              set: card.set,
              quantity: added,
              firstObtainedAt: timestamp,
              lastObtainedAt: timestamp,
            };

        if (!existing) {
          newKeys.push(key);
        }
        quantity[key] = entry.quantity;
        await activeContext.put(STORES.COLLECTION, entry);
      }

      return { newKeys, quantity };
    };

    const result = context
      ? await apply(context)
      : await storageRepository.transaction(STORES.COLLECTION, 'readwrite', apply);

    return { added: list.length * quantityPerCard, newKeys: result.newKeys, quantity: result.quantity };
  }

  /**
   * Normalizes a raw Sparks balance read from `user_state["sparks"]`.
   *
   * Anything absent, negative or non-integer is read as 0, exactly like `SparksManager`.
   *
   * @param {unknown} raw - Stored balance.
   * @returns {number} A non-negative integer.
   */
  static normalizeSparks(raw) {
    const value = typeof raw === 'number' ? raw : Number(raw);
    return Number.isInteger(value) && value >= 0 ? value : 0;
  }

  /**
   * Normalizes a raw `stats` payload read from `user_state["stats"]`.
   *
   * @param {unknown} raw - Stored statistics.
   * @returns {{boostersOpened: number, boostersOpenedBySet: Record<string, number>, drawsByRarity: Record<string, number>, drawsByCard: Record<string, number>, soldByRarity: Record<string, number>, questsCompleted: number, daysConnected: number, cardsSold: number}}
   *   Statistics guaranteed to be writable, with every rarity initialized to zero; the counters this
   *   method does not rebuild are carried over from the stored record.
   */
  normalizeStats(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const stats = {
      // Every counter the record already carries is kept: this normalizer runs before a pack writes
      // `stats` back, and a field it does not rebuild (the crafting counters, the friends peak, the
      // likes, the best friend) must not disappear with that write. `TrophyManager` reads them.
      ...source,
      boostersOpened:
        Number.isInteger(source.boostersOpened) && source.boostersOpened >= 0 ? source.boostersOpened : 0,
      godpacksOpened:
        Number.isInteger(source.godpacksOpened) && source.godpacksOpened >= 0 ? source.godpacksOpened : 0,
      boostersOpenedBySet: {},
      drawsByRarity: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
      drawsByCard: {},
      // Written by `SparksManager` when a copy is sold, and its ledger of every balance
      // movement. Carried here because this normalizer rebuilds the record from scratch:
      // dropping them would erase the sales and the ledger on the next pack.
      soldByRarity: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
      // Account-wide counters of the global trophies, incremented by the quest claim, the daily
      // reward claim and the sale. Rebuilt here for the same reason as the sales above.
      questsCompleted:
        Number.isInteger(source.questsCompleted) && source.questsCompleted >= 0
          ? source.questsCompleted
          : 0,
      dailyQuestsCompleted:
        Number.isInteger(source.dailyQuestsCompleted) && source.dailyQuestsCompleted >= 0
          ? source.dailyQuestsCompleted
          : 0,
      daysConnected:
        Number.isInteger(source.daysConnected) && source.daysConnected >= 0
          ? source.daysConnected
          : 0,
      cardsSold:
        Number.isInteger(source.cardsSold) && source.cardsSold >= 0 ? source.cardsSold : 0,
      sparksEarned:
        Number.isInteger(source.sparksEarned) && source.sparksEarned >= 0 ? source.sparksEarned : 0,
      sparksSpent:
        Number.isInteger(source.sparksSpent) && source.sparksSpent >= 0 ? source.sparksSpent : 0,
      sparksEarnedBySource: {},
      sparksSpentBySource: {},
    };

    if (source.boostersOpenedBySet && typeof source.boostersOpenedBySet === 'object') {
      Object.entries(source.boostersOpenedBySet).forEach(([setId, count]) => {
        if (typeof setId === 'string' && setId !== '' && Number.isInteger(count) && count >= 0) {
          stats.boostersOpenedBySet[setId] = count;
        }
      });
    }

    if (source.drawsByRarity && typeof source.drawsByRarity === 'object') {
      Object.entries(source.drawsByRarity).forEach(([rarity, count]) => {
        if (Number.isInteger(count) && count >= 0) {
          stats.drawsByRarity[rarity] = count;
        }
      });
    }
    if (source.drawsByCard && typeof source.drawsByCard === 'object') {
      Object.entries(source.drawsByCard).forEach(([key, count]) => {
        if (Number.isInteger(count) && count >= 0) {
          stats.drawsByCard[key] = count;
        }
      });
    }
    if (source.soldByRarity && typeof source.soldByRarity === 'object') {
      Object.entries(source.soldByRarity).forEach(([rarity, count]) => {
        if (Number.isInteger(count) && count >= 0) {
          stats.soldByRarity[rarity] = count;
        }
      });
    }
    [
      ['sparksEarnedBySource', stats.sparksEarnedBySource],
      ['sparksSpentBySource', stats.sparksSpentBySource],
    ].forEach(([field, target]) => {
      const raw = source[field];
      if (!raw || typeof raw !== 'object') return;
      Object.entries(raw).forEach(([origin, count]) => {
        if (Number.isInteger(count) && count >= 0) {
          target[origin] = count;
        }
      });
    });
    return stats;
  }

  /**
   * Counts the cards of a pack per unique key, for `stats.drawsByCard`.
   *
   * @param {Card[]} cards - Cards to count.
   * @returns {Record<string, number>} Number of copies per `${id}_${style}` key.
   */
  static countByKey(cards) {
    return cards.reduce((counts, card) => {
      counts[card.uniqueKey] = (counts[card.uniqueKey] ?? 0) + 1;
      return counts;
    }, {});
  }

  /**
   * Counts the cards of a pack per rarity, for `stats.drawsByRarity`.
   *
   * @param {Card[]} cards - Cards to count.
   * @returns {Record<string, number>} Number of cards per rarity.
   */
  static countByRarity(cards) {
    return cards.reduce((counts, card) => {
      counts[card.rarity] = (counts[card.rarity] ?? 0) + 1;
      return counts;
    }, {});
  }
}

/** Shared instance used by the opening view (step 4), the redeem and the gift managers. */
export const boosterManager = new BoosterManager();

export default boosterManager;
