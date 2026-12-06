/**
 * MinePickManager - Mine Pick: ten simulated boosters a day, three picks.
 *
 * Reference: `settings/config.json` (`minePick`), `.docs/main.md` section 3.H.
 *
 * WHAT THE PLAYER SEES
 *   A board of `boosterCount` (10) simulated openings, laid out as a LIST: every row shows the
 *   booster texture, its name and its five cards FACE UP, so the player picks a pack knowing what
 *   it holds. Opening one turns its cards face down and shuffles them (a seeded permutation), the
 *   player then turns one over and KEEPS it, and the other cards are revealed. `picksPerDay` (3)
 *   free picks per UTC day, reset at midnight UTC exactly like the daily boosters. A booster
 *   already picked from stays in the list with the card that was kept and can not be picked again
 *   the same day, so the choices really run out before the ten rows do.
 *
 * THE PACKS OF THE FRIENDS
 *   The first rows of the board may be packs a FOLLOWED player really opened (see
 *   `FriendPickManager`): they replace the simulated packs of the top of the list, never add rows, so
 *   the board keeps `boosterCount` entries and the same three picks. A friend pack is played exactly
 *   like any other row, and the card that comes out of it credits the friendship with that player
 *   with `1 + rarity` XP (`FriendshipManager.recordPackPicks()`). The simulated packs the friend packs
 *   replaced keep filling what is left: a day with fewer friend packs than rows still gives ten
 *   rows (with `FRIEND_PICK_COUNT` packs, every row can be a friend's).
 *
 * THE PACKS ARE REAL
 *   A simulated pack is drawn by the SAME `GachaEngine`, with the SAME rarity table (including the
 *   per-extension override) and the SAME `boosters.cardsPerBooster` / `boosters.godpackChancePercent`
 *   as an opened booster: editing `settings/config.json` really changes what the Mine Pick shows.
 *   The only difference is the randomness source (below), and that only the picked card is written.
 *
 * DETERMINISM
 *   The whole board comes from one seeded generator: `seedSalt` + the trusted UTC day + the account
 *   UUID. A reload therefore shows the same board, the board changes at the next UTC day, and two
 *   accounts never share one. The seed never uses `Math.random()`, and every draw is taken in a
 *   fixed order (boosters in index order), so the tenth booster does not depend on rendering.
 *
 * WHAT IS PERSISTED (`user_state["minePick"]`)
 *   `lastResetDay` / `remaining`  : the daily allowance, reset like the booster quota;
 *   `picksByBooster`              : `{ [boosterIndex]: { key, rarity, setId, pickedAt } }` for the
 *                                   current day — what lets the list show which booster was already
 *                                   used and which card came out of it, and what `ALREADY_PICKED`
 *                                   reads;
 *   `totalPicks`                  : how many cards were picked since the account was created;
 *   `picksByRarity` / `picksByCard`: the dedicated statistics block of the feature;
 *   `history`                     : the last `historySize` picks (day, booster index, extension,
 *                                   card, revealed pack).
 *
 * A pick is committed in ONE transaction (collection row + minepick state), so a failure can never
 * consume a pick without granting the card. The obtained card is announced through
 * `CARDS_OBTAINED` (`source: 'minepick'`), which is what feeds the trophies, the experience and the
 * notifications: a picked card counts exactly like a drawn one for the collection, but it never
 * appears in the opening statistics (it is not an opened booster).
 */

import { storageRepository, STORES } from '../models/StorageRepository.js';
import { configLoader } from '../utils/ConfigLoader.js';
import eventBus, { EVENTS } from '../utils/EventBus.js';
import { wishlistManager } from './WishlistManager.js';
import dateSyncManager from './DateSyncManager.js';
import boosterManager, { buildCollectionTimestamp } from './BoosterManager.js';
import accountManager, { USER_STATE_KEYS } from './AccountManager.js';
import GachaEngine from './GachaEngine.js';
import { CARD_RARITY } from '../classes/Card.js';

/** Source carried by the `CARDS_OBTAINED` event of a picked card. */
export const MINE_PICK_SOURCE = 'minepick';

/**
 * Modules of the friend picks, loaded on demand.
 *
 * They are NOT imported at the top of this file on purpose. `FriendPickManager` reaches the social
 * hub (`SocialManager`), which already depends on the binders and on the trophies, and the trophies
 * depend on THIS manager: a static import closes that cycle, and the singleton of `BinderManager`
 * then runs before `TrophyManager` is initialized (a test importing this file crashed on it). A
 * dynamic import keeps the dependency one-way and costs one promise the first time.
 *
 * @type {Promise<object>|null}
 */
let friendPicksModule = null;

/** @type {Promise<object>|null} */
let friendshipModule = null;

/**
 * Loads `FriendPickManager` (the packs of the followed players).
 *
 * @returns {Promise<object>} The shared manager.
 */
async function loadFriendPickManager() {
  if (!friendPicksModule) friendPicksModule = import('./FriendPickManager.js');
  return (await friendPicksModule).default;
}

/**
 * Loads `FriendshipManager` (the XP a pack of a friend pays).
 *
 * @returns {Promise<{manager: object, FriendshipManager: object}>} The manager and its class.
 */
async function loadFriendship() {
  if (!friendshipModule) friendshipModule = import('./FriendshipManager.js');
  const module = await friendshipModule;
  return { manager: module.default, FriendshipManager: module.FriendshipManager };
}

/** Error codes raised by this manager. */
export const MINE_PICK_ERRORS = Object.freeze({
  NO_PICK_LEFT: 'NO_PICK_LEFT',
  ALREADY_PICKED: 'ALREADY_PICKED',
  UNKNOWN_BOOSTER: 'UNKNOWN_BOOSTER',
  UNKNOWN_CARD: 'UNKNOWN_CARD',
  NO_BOARD: 'NO_BOARD',
});

/** i18n keys of the error codes, so a view never invents its own message. */
const ERROR_MESSAGE_KEYS = Object.freeze({
  [MINE_PICK_ERRORS.NO_PICK_LEFT]: 'minepick.error.noPick',
  [MINE_PICK_ERRORS.ALREADY_PICKED]: 'minepick.error.alreadyPicked',
  [MINE_PICK_ERRORS.UNKNOWN_BOOSTER]: 'minepick.error.booster',
  [MINE_PICK_ERRORS.UNKNOWN_CARD]: 'minepick.error.card',
  [MINE_PICK_ERRORS.NO_BOARD]: 'minepick.error.board',
});

/**
 * Returns the i18n key describing a Mine Pick error code.
 *
 * @param {unknown} code - Error code (`MINE_PICK_ERRORS`).
 * @returns {string} The translation key, falling back to the generic one.
 */
export function getMinePickErrorMessageKey(code) {
  return ERROR_MESSAGE_KEYS[code] ?? 'minepick.error.board';
}

/**
 * Turns a text into a 32-bit seed (xmur3-style mixing).
 *
 * Pure integer arithmetic: the same text always gives the same seed, on every browser, which is
 * what makes the daily board reproducible.
 *
 * @param {string} text - Seed material (salt + day + UUID).
 * @returns {number} An unsigned 32-bit seed.
 */
export function hashSeed(text) {
  const source = String(text);
  let hash = 1779033703 ^ source.length;
  for (let index = 0; index < source.length; index += 1) {
    hash = Math.imul(hash ^ source.charCodeAt(index), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  return hash >>> 0;
}

/**
 * Builds a deterministic pseudo-random generator (mulberry32).
 *
 * @param {number} seed - Unsigned 32-bit seed.
 * @returns {() => number} A function returning a float in [0, 1), `Math.random()` compatible.
 */
export function createSeededRandom(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Raised by every refused Mine Pick operation, with a stable `code`. */
export class MinePickError extends Error {
  /**
   * @param {string} code - One of `MINE_PICK_ERRORS`.
   * @param {string} message - Technical message (the UI shows a translated one).
   */
  constructor(code, message) {
    super(message);
    this.name = 'MinePickError';
    this.code = code;
  }
}

export class MinePickManager {
  constructor() {
    /** @type {{day: string|null, uuid: string|null, board: Array<object>}|null} In-memory board. */
    this.boardCache = null;
    /** @type {Promise<Array<object>>|null} In-flight board build, to de-duplicate concurrent calls. */
    this.boardPromise = null;
    /** @type {boolean} True once `init()` completed. */
    this.isInitialized = false;
  }

  /**
   * Logs with the manager prefix.
   *
   * @param {...unknown} args - Values forwarded to `console.info`.
   * @returns {void}
   */
  log(...args) {
    console.info('[MinePickManager]', ...args);
  }

  /**
   * Loads the Mine Pick settings and the booster pools.
   *
   * @param {object} [options] - Load options.
   * @param {boolean} [options.force=false] - Reload even when already initialized.
   * @returns {Promise<void>} Resolves once the manager is usable.
   * @throws {Error} When `config.json` or an extension file cannot be read.
   */
  async init({ force = false } = {}) {
    if (this.isInitialized && !force) return;
    await configLoader.getMinePickSettings();
    await boosterManager.init();
    this.isInitialized = true;
    this.log(`Ready (${boosterManager.getReleasedSetIds().length} extension(s) available).`);
  }

  /**
   * Trusted UTC day of the current board.
   *
   * @returns {string|null} `YYYY-MM-DD`, or null when the clock was never anchored.
   */
  getDay() {
    return dateSyncManager.getCurrentUtcDay();
  }

  /**
   * Reads and normalizes the stored state, without writing anything.
   *
   * The daily allowance is resolved on the fly: when the stored day is older than the trusted one,
   * the state is reported as a fresh day (full allowance, no booster used yet) and the write happens
   * with the next pick. A stored day located in the FUTURE (tampered state) is not reset either,
   * exactly like the booster quota.
   *
   * @returns {Promise<{day: string|null, lastResetDay: string|null, remaining: number,
   *   picksPerDay: number, totalPicks: number, picksByRarity: Record<string, number>,
   *   picksByCard: Record<string, number>, picksByBooster: Record<string, object>,
   *   history: Array<object>}>} The effective state.
   * @throws {Error} When the read or `config.json` fails.
   */
  async getState() {
    const { picksPerDay } = await configLoader.getMinePickSettings();
    // Nothing to migrate: the save of a player who picked before the rename keeps its collection,
    // but its old board state is simply not read anymore (the seed changed, so the packs it
    // remembers are not the ones on the screen anyway).
    const stored = this.normalizeState(
      await storageRepository.getUserState(USER_STATE_KEYS.MINE_PICK),
      picksPerDay
    );
    const day = this.getDay();
    const rolledOver =
      Boolean(day) &&
      dateSyncManager.isTimeTrusted() &&
      stored.lastResetDay !== day &&
      !(stored.lastResetDay && stored.lastResetDay > day);

    const bonusPicks = rolledOver ? 0 : stored.bonusPicks;
    return {
      ...stored,
      day,
      picksPerDay,
      bonusPicks,
      remaining: (rolledOver ? picksPerDay : stored.remaining) + bonusPicks,
      picksByBooster: rolledOver ? {} : stored.picksByBooster,
    };
  }

  /**
   * Normalizes a raw `user_state["minePick"]` payload.
   *
   * @param {unknown} raw - Stored value.
   * @param {number} picksPerDay - Configured allowance.
   * @returns {object} A state guaranteed to be usable.
   */
  normalizeState(raw, picksPerDay) {
    const source = raw && typeof raw === 'object' ? raw : {};

    const picksByRarity = {};
    if (source.picksByRarity && typeof source.picksByRarity === 'object') {
      for (let rarity = CARD_RARITY.MIN; rarity <= CARD_RARITY.MAX; rarity += 1) {
        const count = source.picksByRarity[String(rarity)];
        if (Number.isFinite(count) && count > 0) picksByRarity[String(rarity)] = Math.floor(count);
      }
    }

    const picksByCard = {};
    if (source.picksByCard && typeof source.picksByCard === 'object') {
      Object.entries(source.picksByCard).forEach(([key, count]) => {
        if (typeof key === 'string' && Number.isFinite(count) && count > 0) {
          picksByCard[key] = Math.floor(count);
        }
      });
    }

    const picksByBooster = {};
    if (source.picksByBooster && typeof source.picksByBooster === 'object') {
      Object.entries(source.picksByBooster).forEach(([index, entry]) => {
        const rank = Number(index);
        if (!Number.isInteger(rank) || rank < 0) return;
        if (!entry || typeof entry !== 'object' || typeof entry.key !== 'string') return;
        picksByBooster[String(rank)] = {
          key: entry.key,
          rarity: Number.isFinite(entry.rarity) ? entry.rarity : null,
          setId: typeof entry.setId === 'string' ? entry.setId : null,
          pickedAt: typeof entry.pickedAt === 'string' ? entry.pickedAt : null,
        };
      });
    }

    return {
      lastResetDay: typeof source.lastResetDay === 'string' ? source.lastResetDay : null,
      remaining:
        Number.isInteger(source.remaining) && source.remaining >= 0
          ? Math.min(source.remaining, picksPerDay)
          : picksPerDay,
      // Extra picks granted by a Golden Pickaxe: they sit BESIDE the daily allowance, which is why
      // they are stored apart instead of raising `remaining` (that field is capped daily).
      bonusPicks: Number.isInteger(source.bonusPicks) && source.bonusPicks > 0 ? source.bonusPicks : 0,
      totalPicks: Number.isInteger(source.totalPicks) && source.totalPicks > 0 ? source.totalPicks : 0,
      picksByRarity,
      picksByCard,
      picksByBooster,
      history: Array.isArray(source.history) ? source.history.filter((entry) => entry && typeof entry === 'object') : [],
    };
  }

  /**
   * Remaining picks of the current UTC day.
   *
   * @returns {Promise<number>} The number of picks left (0 when the day is exhausted).
   * @throws {Error} See `getState()`.
   */
  async getRemainingPicks() {
    return (await this.getState()).remaining;
  }

  /**
   * Applies the daily rollover to a state read inside a transaction.
   *
   * The allowance is only refilled when the trusted day differs from the stored one AND the stored
   * day is not ahead of it (a frozen or tampered day never refills anything).
   *
   * @param {object} state - Normalized stored state.
   * @param {string|null} trustedDay - Trusted UTC day, or null while the clock is unknown.
   * @param {number} picksPerDay - Configured daily allowance.
   * @returns {object} The state to work with (the very same object when no rollover is due).
   */
  resolveDailyRollover(state, trustedDay, picksPerDay) {
    if (!trustedDay || state.lastResetDay === trustedDay) return state;
    if (state.lastResetDay && state.lastResetDay > trustedDay) {
      console.warn(
        `[MinePickManager] The stored day (${state.lastResetDay}) is ahead of the trusted day (${trustedDay}): the allowance is left untouched.`
      );
      return state;
    }
    return {
      ...state,
      lastResetDay: trustedDay,
      remaining: picksPerDay,
      bonusPicks: 0,
      picksByBooster: {},
    };
  }

  /**
   * Builds (or returns) the board of the day: `boosterCount` simulated openings.
   *
   * The board is cached in memory for the day it belongs to: the seed guarantees it would be
   * identical anyway, but the cache keeps a view refresh free.
   *
   * @param {object} [options] - Board options.
   * @param {boolean} [options.force=false] - Rebuild the board even when it is cached.
   * @returns {Promise<Array<{index: number, setId: string, name: string, icon: string|null,
   *   godpack: boolean, cards: Array, order: number[]}>>} The ten boosters of the day. `order` is
   *   the position in which the view deals the cards (a seeded permutation of `cards`).
   * @throws {Error} When the account, `config.json` or the extension files cannot be read.
   */
  async getBoard({ force = false } = {}) {
    await this.init();
    const day = this.getDay();
    const uuid = await accountManager.getUuid();
    // The friend packs are read BEFORE the cache check: they are part of what the board shows, so
    // the day arriving from the worker must rebuild the rows that were simulated until then.
    const friends = await this.loadFriendEntries();
    const signature = MinePickManager.buildBoardSignature({ day, uuid, friends });

    if (force) {
      this.boardCache = null;
      this.boardPromise = null;
    }
    if (this.boardCache && this.boardCache.signature === signature) {
      return this.boardCache.board;
    }
    if (this.boardPromise) return this.boardPromise;

    this.boardPromise = this.buildBoard({ day, uuid })
      .then((board) => {
        // The friend packs take the first rows of the SIMULATED board: the count never changes, so
        // what is left over still fills the list up to `boosterCount`.
        const merged = MinePickManager.applyFriendPicks(board, friends);
        this.boardCache = { signature, board: merged };
        this.boardPromise = null;
        return merged;
      })
      .catch((error) => {
        this.boardPromise = null;
        throw error;
      });
    return this.boardPromise;
  }

  /**
   * Identifies what a board shows, to decide whether the cached one is still valid.
   *
   * The seeded packs only depend on the day and the account, but the friend packs arrive from the
   * worker (and are dropped at midnight): the identifier therefore carries their codes too, so a
   * board built before they were read is rebuilt once they land.
   *
   * @param {object} options - Board identity.
   * @param {string|null} options.day - Trusted UTC day.
   * @param {string|null} options.uuid - Account UUID.
   * @param {Array<object>} options.friends - Friend entries of the board.
   * @returns {string} The signature.
   */
  static buildBoardSignature({ day, uuid, friends }) {
    const stamps = (Array.isArray(friends) ? friends : []).map(
      (entry) => `${entry?.friend?.uuid ?? ''}:${entry?.code ?? ''}`
    );
    return `${day ?? 'unknown-day'}|${uuid ?? 'no-account'}|${stamps.join(',')}`;
  }

  /**
   * Reads the friend packs of the day, resolving them into board entries.
   *
   * A failure is not fatal by design: the board is playable with its simulated packs alone.
   *
   * @returns {Promise<Array<object>>} The entries, or an empty list when none can be read.
   */
  async loadFriendEntries() {
    try {
      const friendPickManager = await loadFriendPickManager();
      return await friendPickManager.getBoardPicks();
    } catch (error) {
      console.warn('[MinePickManager] The friend packs could not be read.', error);
      return [];
    }
  }

  /**
   * Puts the friend packs on top of a simulated board.
   *
   * The friend packs REPLACE the first rows instead of being added to them: the board keeps its
   * `boosterCount` rows, its three picks and its layout, and a day with two friend packs still shows
   * ten boosters (the remaining eight are simulated). Each entry is given its own seeded shuffle
   * order, so a reload deals the same friend pack the same way.
   *
   * @param {Array<object>} board - Simulated board, in display order.
   * @param {Array<object>} friends - Entries returned by `FriendPickManager.getBoardPicks()`.
   * @returns {Array<object>} The board to display.
   */
  static applyFriendPicks(board, friends) {
    const entries = (Array.isArray(friends) ? friends : []).filter(
      (entry) => entry && Array.isArray(entry.cards) && entry.cards.length > 0
    );
    if (!Array.isArray(board) || board.length === 0 || entries.length === 0) return board;

    const limit = Math.min(entries.length, board.length);
    const merged = board.slice();
    for (let index = 0; index < limit; index += 1) {
      const entry = entries[index];
      merged[index] = {
        ...entry,
        index,
        order:
          Array.isArray(entry.order) && entry.order.length === entry.cards.length
            ? entry.order
            : MinePickManager.buildShuffleOrder(
                entry.cards.length,
                createSeededRandom(hashSeed(`${entry.code ?? entry.setId}|order|${index}`))
              ),
      };
    }
    return merged;
  }

  /**
   * Draws the ten boosters of a day.
   *
   * @param {object} options - Draw options.
   * @param {string|null} options.day - Trusted UTC day (null while the clock is unknown: the board
   *   is then built on the UUID alone, which still makes it stable for the session).
   * @param {string} options.uuid - Account UUID.
   * @returns {Promise<Array<object>>} The drawn board.
   * @throws {Error} See `getBoard()`.
   */
  async buildBoard({ day, uuid }) {
    const { boosterCount, seedSalt, setWeightExponent } = await configLoader.getMinePickSettings();
    const { cardsPerBooster, godpackChancePercent } = await configLoader.getBoosterSettings();

    // Released sets only: the simulated board must never show a card of an announced set.
    const setIds = boosterManager.getReleasedSetIds();
    if (setIds.length === 0) {
      throw new MinePickError(MINE_PICK_ERRORS.NO_BOARD, 'No extension is available for the board.');
    }

    const random = createSeededRandom(hashSeed(`${seedSalt}|${day ?? 'unknown-day'}|${uuid ?? 'no-account'}`));
    const gachaEngine = new GachaEngine({ random });
    // The extensions are weighted by their rank: the id that sorts LAST is the likeliest, so the
    // newest extension comes up more often than the oldest one.
    const weightedSets = setIds
      .slice()
      .sort((left, right) => String(left).localeCompare(String(right), undefined, { numeric: true }));

    const board = [];
    for (let index = 0; index < boosterCount; index += 1) {
      const setId = MinePickManager.pickWeightedSet(weightedSets, setWeightExponent, random);
      const loadedSet = boosterManager.getLoadedSet(setId);
      if (!loadedSet) continue;

      const pack = { setId, cards: loadedSet.cards };
      const isGodpack = gachaEngine.shouldDrawGodpack(pack, { chancePercent: godpackChancePercent });
      const cards = isGodpack
        ? gachaEngine.drawGodpack(pack, loadedSet.rarityConfig, { cardsPerBooster })
        : gachaEngine.drawPack(pack, loadedSet.rarityConfig, { cardsPerBooster });

      board.push({
        index: board.length,
        setId,
        name: loadedSet.name,
        // The board is a flat display: it shows the upright, cropped icon of the pack, never the
        // artwork the 3D model samples.
        icon: loadedSet.icon ?? loadedSet.texture,
        godpack: isGodpack,
        cards,
        order: [],
      });
    }

    // A SECOND generator, derived from the same seed, decides how each pack is shuffled before the
    // player picks: it is drawn once every pack is complete, so the first generator alone still
    // decides the cards (the drawn packs do not depend on this), while the order stays stable
    // across reloads and different from one booster to the next.
    const orderRandom = createSeededRandom(
      hashSeed(`${seedSalt}|order|${day ?? 'unknown-day'}|${uuid ?? 'no-account'}`)
    );
    board.forEach((entry) => {
      entry.order = MinePickManager.buildShuffleOrder(entry.cards.length, orderRandom);
    });

    this.log(`Board of ${board.length} booster(s) drawn for day ${day ?? 'unknown'} (seed "${seedSalt}").`);
    return board;
  }

  /**
   * Builds a shuffle order (a permutation of the card positions) from a seeded generator.
   *
   * Plain Fisher-Yates: every permutation is reachable, and the same generator always returns the
   * same order, which is what makes the shuffle of a pack reproducible.
   *
   * @param {number} length - Number of cards to shuffle.
   * @param {() => number} random - Seeded generator returning a float in [0, 1).
   * @returns {number[]} The positions in display order: slot `d` shows the card `order[d]`.
   */
  static buildShuffleOrder(length, random) {
    const order = Array.from({ length: Math.max(0, Math.floor(length)) }, (_, index) => index);
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      const buffer = order[index];
      order[index] = order[swap];
      order[swap] = buffer;
    }
    return order;
  }

  /**
   * Draws one extension id, weighted by its rank.
   *
   * @param {string[]} setIds - Extension ids, sorted from the oldest to the highest id.
   * @param {number} exponent - Weight exponent: `weight = (rank + 1) ** exponent`.
   * @param {() => number} random - Seeded generator.
   * @returns {string} The chosen extension id.
   */
  static pickWeightedSet(setIds, exponent, random) {
    const weights = setIds.map((_, index) => (index + 1) ** exponent);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let roll = random() * total;
    for (let index = 0; index < setIds.length; index += 1) {
      roll -= weights[index];
      if (roll < 0) return setIds[index];
    }
    return setIds[setIds.length - 1];
  }

  /**
   * Picks a card of the board: one free pick is spent, the card is added to the collection and the
   * dedicated statistics are updated.
   *
   * The read-modify-write of the allowance, the collection row and the statistics run in a SINGLE
   * transaction, so two rapid picks can never spend the same last pick, and a failure never leaves
   * a pick consumed without its card.
   *
   * @param {number} boosterIndex - Position of the booster on the board (0-based).
   * @param {number} cardIndex - Position of the card inside that booster (0-based).
   * @returns {Promise<{card: object, isNew: boolean, quantity: number, remaining: number,
   *   setId: string, setName: string, revealed: Array<object>, order: number[], godpack: boolean,
   *   friend: {uuid: string, username: string, avatar: string}|null, friendXp: number}>}
   *   The committed pick. `revealed` lists the whole pack and `order` the position of each card on
   *   screen, so the view can turn the other cards over where they stand. `friend` and `friendXp`
   *   are set when the pack came from a followed player (the XP it just credited them).
   * @throws {MinePickError} With `NO_PICK_LEFT`, `ALREADY_PICKED`, `UNKNOWN_BOOSTER` or
   *   `UNKNOWN_CARD`.
   * @throws {Error} When the transaction fails.
   */
  async pick(boosterIndex, cardIndex) {
    const board = await this.getBoard();
    const entry = board.find((candidate) => candidate.index === Number(boosterIndex));
    if (!entry) {
      throw new MinePickError(
        MINE_PICK_ERRORS.UNKNOWN_BOOSTER,
        `No booster #${boosterIndex} on the board of the day.`
      );
    }
    const card = entry.cards[Number(cardIndex)];
    if (!card) {
      throw new MinePickError(
        MINE_PICK_ERRORS.UNKNOWN_CARD,
        `No card #${cardIndex} in booster #${boosterIndex}.`
      );
    }

    const { picksPerDay, historySize } = await configLoader.getMinePickSettings();
    const day = this.getDay();
    const trustedDay = dateSyncManager.isTimeTrusted() && day ? day : null;

    const result = await storageRepository.transaction(
      [STORES.COLLECTION, STORES.USER_STATE],
      'readwrite',
      async (context) => {
        const stored = this.normalizeState(
          await context.get(STORES.USER_STATE, USER_STATE_KEYS.MINE_PICK),
          picksPerDay
        );

        // Daily reset, evaluated inside the transaction: the stored day is only trusted when the
        // clock is (a frozen or tampered day never refills the picks).
        const state = this.resolveDailyRollover(stored, trustedDay, picksPerDay);

        if (state.remaining + state.bonusPicks <= 0) {
          throw new MinePickError(
            MINE_PICK_ERRORS.NO_PICK_LEFT,
            'No Mine Pick is left for the current UTC day.'
          );
        }

        // One pick per booster and per day: the list keeps showing the booster with the card that
        // came out of it, so it must never be played again the same day.
        if (state.picksByBooster[String(entry.index)]) {
          throw new MinePickError(
            MINE_PICK_ERRORS.ALREADY_PICKED,
            `Booster #${entry.index} was already used for the current UTC day.`
          );
        }

        const existing = await context.get(STORES.COLLECTION, card.uniqueKey);
        const quantity = (Number.isFinite(existing?.quantity) ? existing.quantity : 0) + 1;
        const timestamp = buildCollectionTimestamp();
        await context.put(
          STORES.COLLECTION,
          existing
            ? { ...existing, quantity, lastObtainedAt: timestamp }
            : {
                key: card.uniqueKey,
                cardId: card.id,
                style: card.style,
                set: card.set,
                quantity,
                firstObtainedAt: timestamp,
                lastObtainedAt: timestamp,
              }
        );

        const rarityKey = String(card.rarity);
        // The free picks are spent first, then the extra ones a Golden Pickaxe granted.
        const nextState = {
          ...state,
          lastResetDay: trustedDay ?? state.lastResetDay,
          remaining: Math.max(0, state.remaining - 1),
          bonusPicks:
            state.remaining > 0 ? state.bonusPicks : Math.max(0, state.bonusPicks - 1),
          totalPicks: state.totalPicks + 1,
          picksByRarity: {
            ...state.picksByRarity,
            [rarityKey]: (state.picksByRarity[rarityKey] ?? 0) + 1,
          },
          picksByCard: {
            ...state.picksByCard,
            [card.uniqueKey]: (state.picksByCard[card.uniqueKey] ?? 0) + 1,
          },
          picksByBooster: {
            ...state.picksByBooster,
            [String(entry.index)]: {
              key: card.uniqueKey,
              rarity: card.rarity,
              setId: entry.setId,
              pickedAt: timestamp,
            },
          },
          history: [
            {
              day: trustedDay ?? state.lastResetDay,
              boosterIndex: entry.index,
              setId: entry.setId,
              setName: entry.name,
              key: card.uniqueKey,
              rarity: card.rarity,
              godpack: entry.godpack,
              pickedAt: timestamp,
              // The whole pack, in the order it was dealt (see `order`), so the statistics can show
              // what was offered next to what was kept.
              revealed: entry.cards.map((candidate) => candidate.uniqueKey),
            },
            ...state.history,
          ].slice(0, historySize),
        };

        await context.put(STORES.USER_STATE, nextState, USER_STATE_KEYS.MINE_PICK);
        return { nextState, quantity, isNew: !existing };
      }
    );

    this.log(
      `Picked "${card.uniqueKey}" (rarity ${card.rarity}) in booster #${entry.index} of "${entry.setId}", ` +
        `${result.nextState.remaining} pick(s) left.`
    );

    eventBus.emit(EVENTS.MINE_PICK_UPDATED, this.buildUpdatePayload(result.nextState, picksPerDay));
    // A picked card is a second way into the collection (the first being an opening): publishing it
    // lets the trophies, the experience and the notifications follow it, exactly like a bought card.
    eventBus.emit(EVENTS.CARDS_OBTAINED, {
      cards: [card],
      newKeys: result.isNew ? [card.uniqueKey] : [],
      source: MINE_PICK_SOURCE,
    });
    // The picked card leaves the wishlist silently when `wishlistAutoRemoveGain` is on: the Mine
    // Pick never shows the post-trade dialog.
    await wishlistManager.consumeGained([card.uniqueKey]);

    // A pack of a friend pays the friendship behind it (`1 + rarity`). The pick is already
    // committed, so this is bookkeeping: a failure is logged and never turns the pick into an
    // error the player could not do anything about.
    let friendXp = 0;
    if (entry.friend) {
      try {
        const { manager: friendshipManager, FriendshipManager } = await loadFriendship();
        const friendPickManager = await loadFriendPickManager();
        const stored = await friendshipManager.recordPackPicks([
          { uuid: entry.friend.uuid, rarity: card.rarity },
        ]);
        if (!stored) {
          // Nothing is announced and nothing is reported: the owner must not gain an XP this side
          // never got, the two halves of a friendship stay equal.
          console.warn('[MinePickManager] The friendship XP of the friend pack was not stored.');
        } else {
          // Only once the XP is really stored: announcing an amount the save does not hold would
          // show the player a gain they did not get.
          friendXp = FriendshipManager.packXp(card.rarity);
          // The pack belongs to somebody else: the pick is reported so the owner is told what left
          // their pack and credits THEIR side of the same friendship with the same amount.
          await friendPickManager.recordPick({
            owner: entry.friend.uuid,
            code: entry.code,
            card: { key: card.uniqueKey, name: card.name, rarity: card.rarity },
            // What this side just credited: the report aligns it on the amount the worker stores.
            xp: friendXp,
          });
        }
      } catch (error) {
        console.warn(
          '[MinePickManager] The friendship XP of the friend pack could not be stored.',
          error
        );
      }
    }

    return {
      card,
      isNew: result.isNew,
      quantity: result.quantity,
      remaining: result.nextState.remaining,
      setId: entry.setId,
      setName: entry.name,
      revealed: entry.cards,
      order: entry.order,
      godpack: entry.godpack,
      friend: entry.friend ?? null,
      friendXp,
    };
  }

  /**
   * Payload published on `MINE_PICK_UPDATED`.
   *
   * @param {object} state - Normalized state.
   * @param {number} picksPerDay - Configured allowance.
   * @returns {{day: string|null, remaining: number, picksPerDay: number, totalPicks: number}}
   *   Payload.
   */
  buildUpdatePayload(state, picksPerDay) {
    return {
      day: state.lastResetDay ?? this.getDay(),
      remaining: state.remaining + state.bonusPicks,
      picksPerDay,
      bonusPicks: state.bonusPicks,
      totalPicks: state.totalPicks,
    };
  }

  /**
   * Publishes the current state on `MINE_PICK_UPDATED`.
   *
   * Used after a clock tick or an import, so the screen reacts without waiting for the next pick.
   *
   * @returns {Promise<void>} Resolves once the event was emitted.
   * @throws {Error} See `getState()`.
   */
  async emitStateUpdated() {
    const state = await this.getState();
    eventBus.emit(EVENTS.MINE_PICK_UPDATED, {
      day: state.day,
      remaining: state.remaining,
      picksPerDay: state.picksPerDay,
      bonusPicks: state.bonusPicks,
      totalPicks: state.totalPicks,
    });
  }

  /**
   * Drops the cached board (used when the account changes: an imported save has another UUID).
   *
   * @returns {void}
   */
  resetBoard() {
    this.boardCache = null;
    this.boardPromise = null;
  }
}

/** Shared instance used by the Mine Pick view and by `app.js`. */
export const minePickManager = new MinePickManager();

export default minePickManager;
