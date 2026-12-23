/**
 * FriendPickManager - the packs the followed players opened in the last 72 hours.
 *
 * Reference: `minecard.backend` (`src/pickService.ts`, `doc/friend-picks.md`) and
 * `MinePickManager` (the board that shows them).
 *
 * WHAT IT DOES
 *   Once per UTC day (the first load of the day, or the midnight rollover), it draws
 *   `FRIEND_PICK_COUNT` friends among the ones the account follows — the same friend may be drawn
 *   more than once, as long as the packs are different — and asks the worker for one of their recent
 *   openings each. The worker answers a pack of each friend (a different one every time), younger
 *   than 72 h, excluding the packs this account already received in the last five days. The answer
 *   is written in the save, and `FRIEND_PICKS_UPDATED` lets the board and the automatic upload
 *   follow it.
 *
 * THE PREFERRED EXTENSION
 *   The request carries the extension the player wants to see (`settings.preferredBooster`, where
 *   `auto` means the newest released one, see `BoosterManager.resolvePreferredSetId()`). The
 *   friends are drawn again and the request is sent up to `FRIEND_PICK_ATTEMPTS` times until an
 *   answer holds a pack of that extension; the best answer received is always kept. A worker that
 *   does not know the field (an older build answering 400 or 422) is asked again without it: a
 *   preference is never worth the packs of the day.
 *
 * WHO OWNS WHAT
 *   The worker draws the packs: only it knows the openings of the others. This manager only chooses
 *   WHICH friends to ask for, and remembers what came back. A day with no answer (offline, no
 *   account, no friend) simply leaves the board with its auto-generated packs.
 *
 * THE OPENINGS TRAVEL TOO
 *   A friend pick is only possible if the worker knows what everybody opened, so each opening is
 *   uploaded after it is written (`POST /picks/openings`), and the last `FRIEND_PICK_OPENINGS_SENT`
 *   of the local history are sent again at boot: the write is keyed by `(uuid, code)`, so a retry can
 *   never duplicate a pack and a missed upload repairs itself.
 *
 * THE PICK COMES BACK TO ITS OWNER
 *   The pack is played on the PICKER's device, but it belongs to somebody else: the owner must
 *   learn that a card left their pack, and the two players must end up with the same friendship XP.
 *   A pick is therefore reported (`POST /picks/selected`, one card per pack and per player) and the
 *   owner reads it back (`GET /picks/selected`), credits their side with the very `xp` the worker
 *   stored, and `FRIEND_PICK_TAKEN` lets the game announce it ("X, ton ami, a pioché … depuis ton
 *   booster").
 *   A report that cannot leave the device waits in `outbox` and is retried at the next boot.
 *
 * STORAGE (`user_state["friendPicks"]`)
 *   `day`       : the UTC day the packs belong to;
 *   `fetchedAt` : when they were received (diagnostics only);
 *   `picks`     : `{ uuid, code, setId, username, avatar, openedAt, godpack, keys }`, the packs of
 *                 the day, in the order the board shows them;
 *   `seen`      : `{ key: "<uuid>|<code>", at }`, the packs already received, pruned after
 *                 `FRIEND_PICK_SEEN_DAYS` days — this is what the worker receives so it never offers
 *                 the same pack twice;
 *   `outbox`    : `{ owner, code, cardKey, cardName, rarity, appliedXp }`, the picks this account took
 *                 from the packs of others and could not report yet (a network failure), sent again
 *                 at boot. `appliedXp` is what this side already credited when it took the card, so
 *                 the report can align it on the number the worker really stored;
 *   `credited`  : `{ key, at }`, the picks of this account whose XP was already paid. The worker
 *                 keeps a pick until it is acknowledged, so a failed ack would pay the owner twice
 *                 while the picker paid once: this list is what makes the amount identical.
 *
 *   Those four fields have four writers (the day read, the queue, the flush, the cards taken). They
 *   all go through `update()`, one read-modify-write pass at a time: a pass reads the save as it is
 *   NOW, so none of them can erase a field another one just added.
 */

import storageRepository from '../models/StorageRepository.js';
import accountManager, { USER_STATE_KEYS, isUuid } from './AccountManager.js';
import socialManager, { SOCIAL_ERROR_CODES } from './SocialManager.js';
import boosterManager, { BoosterManager } from './BoosterManager.js';
import dateSyncManager from './DateSyncManager.js';
import eventBus, { EVENTS } from '../utils/EventBus.js';
import i18n from '../utils/I18n.js';

/**
 * Number of friend packs a day: they take the first rows of the Mine Pick board.
 *
 * It is the whole board when enough friends opened packs, so every row can be a real one.
 */
export const FRIEND_PICK_COUNT = 10;

/**
 * How many times the day's request is rerolled.
 *
 * The packs are drawn at random on the worker side: the friends are re-drawn and the request is
 * sent again until one answer carries a pack of the preferred extension (see
 * `resolvePreferredSetId()`), so a player who wants A2 gets several chances to see one on the
 * board. The best answer received is kept, so a reroll can never leave the board emptier.
 */
export const FRIEND_PICK_ATTEMPTS = 3;

/** How long a received pack is remembered, in days: the worker never offers it again meanwhile. */
export const FRIEND_PICK_SEEN_DAYS = 5;

/** Number of local openings sent to the worker (its own history window is the same). */
export const FRIEND_PICK_OPENINGS_SENT = 10;

/** Cap of the `seen` list, so a save never grows without a bound. */
export const FRIEND_PICKS_SEEN_LIMIT = 500;

/** Delay between two reads of the cards taken from the packs of this account, in milliseconds. */
export const FRIEND_PICK_TAKEN_POLL_MS = 5 * 60_000;

/** Cap of the report queue, so a client that never reaches the worker never grows a save. */
export const FRIEND_PICK_OUTBOX_LIMIT = 20;

/**
 * Largest pack accepted from the worker, in cards.
 *
 * A pack is five cards and a god pack at most twelve (the same ceiling the worker enforces when it
 * stores an opening): a longer list is not a pack this game can draw, and showing it would put a
 * foreign payload on the board and on the pick screen.
 */
export const FRIEND_PICK_CARDS_MAX = 12;

/** Deadline of one friend-pick request, in milliseconds.
 *
 * The board waits for the packs of the day, and the pick waits for the report of the card taken:
 * without a deadline a worker that never answers would freeze both, with no way out but a reload.
 */
export const FRIEND_PICK_REQUEST_TIMEOUT_MS = 8_000;

/** Milliseconds in one day. */
const DAY_MS = 86_400_000;

/**
 * Delay before the midnight rollover is attempted again, in milliseconds.
 *
 * A failed read (offline at 00:00 UTC, worker down) leaves the day unsettled: the clock keeps
 * ticking, and this throttle is what stops a one-second interval from hammering the worker.
 */
const ROLLOVER_RETRY_MS = 60_000;

/**
 * Builds the empty friend-pick state.
 *
 * @returns {{day: string|null, fetchedAt: string|null, picks: Array<object>,
 *   seen: Array<{key: string, at: string}>}} A state with no pack and no memory.
 */
export function buildDefaultFriendPickState() {
  return { day: null, fetchedAt: null, picks: [], seen: [], outbox: [], credited: [] };
}

/**
 * Normalizes one card of the full booster a worker may return with a pick.
 *
 * The card may travel as a bare collection key or as an object (the catalogue shape or a flat
 * `{ key, name, rarity }` descriptor): both are accepted, because an older or newer worker must
 * never make the whole pick unreadable. A malformed entry is dropped, not repaired.
 *
 * @param {unknown} value - Candidate card of the pack.
 * @returns {{key: string, name: string, rarity: number}|null} The descriptor, or null.
 */
function normalizePackCard(value) {
  if (typeof value === 'string') {
    const key = value.trim();
    return key !== '' && key.length <= 160 ? { key, name: '', rarity: 0 } : null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rawKey = [value.key, value.uniqueKey, value.card_key, value.id].find(
    (candidate) => typeof candidate === 'string' && candidate.trim() !== ''
  );
  const key = typeof rawKey === 'string' ? rawKey.trim().slice(0, 160) : '';
  if (key === '') return null;
  const rawName = [value.name, value.card_name, value.cardName].find(
    (candidate) => typeof candidate === 'string' && candidate.trim() !== ''
  );
  const rawRarity = Math.trunc(Number(value.rarity ?? value.card_rarity ?? 0));
  return {
    key,
    name: typeof rawName === 'string' ? rawName.trim().slice(0, 120) : '',
    rarity: Number.isInteger(rawRarity) && rawRarity >= 1 && rawRarity <= 6 ? rawRarity : 0,
  };
}

/**
 * Reads the full booster a worker may attach to one pick, when it sends it.
 *
 * Several field names are accepted (`cards`, `pack_cards`, `booster_cards`, `pack`, `booster`) so
 * the client takes the booster as soon as the worker exposes it, whatever the column is called. A
 * single card is not a booster: the list is kept only from two cards up to the god-pack ceiling.
 *
 * @param {object} value - Entry of the `GET /picks/selected` answer.
 * @returns {Array<{key: string, name: string, rarity: number}>} The pack cards, or an empty list.
 */
function normalizePickPack(value) {
  const source = [
    value?.cards,
    value?.pack_cards,
    value?.booster_cards,
    value?.pack,
    value?.booster,
  ].find((candidate) => Array.isArray(candidate));
  if (!source) return [];
  const cards = [];
  for (const candidate of source) {
    if (cards.length >= FRIEND_PICK_CARDS_MAX) break;
    const card = normalizePackCard(candidate);
    if (card) cards.push(card);
  }
  return cards.length >= 2 ? cards : [];
}

/**
 * Normalizes one card taken from the pack of a player, as the owner reads it back.
 *
 * `xp` is the amount the worker stored with the pick: the owner applies THAT number, never a
 * formula of its own, so the two sides of the friendship always move by the same value. `pack`
 * carries the whole booster when the worker sends it; it is empty otherwise (the owner then falls
 * back on the local booster history, see `refreshTaken()`).
 *
 * @param {unknown} value - Entry of the `GET /picks/selected` answer.
 * @returns {{id: string, code: string, cardKey: string, cardName: string, rarity: number,
 *   xp: number, pack: Array<{key: string, name: string, rarity: number}>,
 *   picker: {uuid: string, username: string, avatar: string}}|null} The pick, or null.
 */
export function normalizeTakenPick(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const picker = value.picker && typeof value.picker === 'object' ? value.picker : {};
  const uuid = typeof picker.uuid === 'string' ? picker.uuid.trim().toLowerCase() : '';
  const key = typeof value.card_key === 'string' ? value.card_key.trim() : '';
  const rarity = Math.trunc(Number(value.card_rarity));
  const xp = Math.trunc(Number(value.xp));
  if (!isUuid(uuid) || key === '' || !Number.isInteger(rarity) || rarity < 1 || rarity > 6) {
    return null;
  }
  if (!Number.isInteger(xp) || xp < 2 || xp > 7) return null;
  const code = typeof value.code === 'string' ? value.code.trim() : '';
  return {
    id: typeof value.id === 'string' && value.id !== '' ? value.id : `${uuid}|${code}`,
    code,
    cardKey: key,
    cardName: typeof value.card_name === 'string' ? value.card_name.trim() : '',
    rarity,
    xp,
    pack: normalizePickPack(value),
    picker: {
      uuid,
      username: typeof picker.username === 'string' ? picker.username.trim() : '',
      avatar: typeof picker.avatar === 'string' ? picker.avatar.trim() : '',
    },
  };
}

/**
 * Builds the cards shown by a friend-pick notification.
 *
 * Order of preference for the whole booster: the pack the worker returned with the pick, then
 * the local booster history (its entry is matched by the pick's pack `code`). When neither knows
 * the pack, only the chosen card is returned and `boosterAvailable` is false, so the callers can
 * print "booster indisponible".
 *
 * @param {{code: string, cardKey: string, cardName: string, rarity: number,
 *   pack: Array<{key: string, name: string, rarity: number}>}} pick - Normalized pick.
 * @param {object|null} chosenCard - Catalogue card of the chosen key, or null.
 * @param {(code: string) => Promise<object|null>} findHistoryPack - Local history lookup.
 * @returns {Promise<{cards: Array<object>, boosterAvailable: boolean, chosen: object}>}
 *   The display cards (chosen one marked), the availability flag and the chosen descriptor.
 */
async function buildPickDisplayCards(pick, chosenCard, findHistoryPack) {
  const chosen = {
    ...describePickCard(chosenCard, {
      key: pick.cardKey,
      name: pick.cardName,
      rarity: pick.rarity,
    }),
    chosen: true,
  };

  const historyEntry = pick.pack.length === 0 ? await findHistoryPack(pick.code) : null;
  const descriptors =
    pick.pack.length > 0
      ? pick.pack.map((entry) => ({ ...entry, card: null }))
      : historyEntry
        ? historyEntry.keys.map((key, index) => ({
            key,
            card: historyEntry.cards?.[index] ?? null,
          }))
        : [];

  const cards = [];
  for (const descriptor of descriptors) {
    let card = descriptor.card ?? null;
    if (!card && typeof descriptor.key === 'string' && descriptor.key !== '') {
      try {
        card = await boosterManager.getCardByKey(descriptor.key);
      } catch (error) {
        card = null;
      }
    }
    const entry = describePickCard(card, {
      key: descriptor.key,
      name: descriptor.name,
      rarity: descriptor.rarity,
    });
    if (typeof descriptor.key === 'string' && descriptor.key !== '') entry.key = descriptor.key;
    cards.push(entry);
  }

  if (cards.length >= 2) {
    if (!cards.some((entry) => entry.key === chosen.key)) {
      cards.unshift({ ...chosen, chosen: false });
    }
    let marked = false;
    return {
      chosen,
      boosterAvailable: true,
      cards: cards.map((entry) => {
        const isChosen = !marked && entry.key === chosen.key;
        if (isChosen) marked = true;
        return { ...entry, chosen: isChosen };
      }),
    };
  }
  return { chosen, boosterAvailable: false, cards: [chosen] };
}

/**
 * Builds one display descriptor of a notification card from a catalogue card.
 *
 * The name uses the interface language and the illustration uses the card language, exactly like
 * the opening scene. A card missing from the local catalogue keeps the name and rarity the worker
 * sent, with no illustration, so the notification still shows something readable.
 *
 * @param {object|null} card - Catalogue card (`Card`) or null.
 * @param {{key?: string, name?: string, rarity?: number}} [fallback] - Values used without a card.
 * @returns {{key: string, name: string, image: string, rarity: number, chosen: boolean}} Descriptor.
 */
function describePickCard(card, fallback = {}) {
  const lang = i18n.getLang() || 'fr';
  let name = typeof fallback.name === 'string' ? fallback.name.trim() : '';
  if (card && typeof card.getName === 'function') {
    name = card.getName(lang) || name;
  }
  const key = card?.uniqueKey ?? (typeof fallback.key === 'string' ? fallback.key : '');
  const illustration = typeof card?.illustration === 'string' ? card.illustration : '';
  let image = '';
  if (illustration !== '') {
    try {
      image = i18n.resolveImagePath(illustration);
    } catch (error) {
      image = '';
    }
  }
  const rarity = card?.rarity ?? (Number.isInteger(fallback.rarity) ? fallback.rarity : 0);
  return {
    key,
    name: name || key,
    image,
    rarity: Number.isInteger(rarity) && rarity >= 1 && rarity <= 6 ? rarity : 0,
    chosen: false,
  };
}

/**
 * Normalizes one entry of the report queue.
 *
 * Both shapes are accepted: the `{ owner, code, card }` a pick is recorded with, and the flat entry
 * the queue stores (`cardKey`, `cardName`, `rarity`), so a save can be re-read as it was written.
 *
 * @param {{owner?: unknown, code?: unknown, card?: unknown, cardKey?: unknown, cardName?: unknown,
 *   rarity?: unknown}} value - Entry to normalize.
 * @returns {{owner: string, code: string, cardKey: string, cardName: string, rarity: number}|null}
 *   The entry, or null when it could never be accepted by the worker.
 */
export function normalizeOutboxEntry(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const card =
    value.card && typeof value.card === 'object'
      ? value.card
      : { key: value.cardKey, name: value.cardName, rarity: value.rarity };
  const owner = typeof value.owner === 'string' ? value.owner.trim().toLowerCase() : '';
  const code = typeof value.code === 'string' ? value.code.trim() : '';
  const key = typeof card.key === 'string' ? card.key.trim() : '';
  const rarity = Math.trunc(Number(card.rarity));
  if (!isUuid(owner) || code === '' || code.length > 64 || key === '') return null;
  if (!Number.isInteger(rarity) || rarity < 1 || rarity > 6) return null;
  // The amount this side applied when it took the card: the report compares it with the one the
  // worker stored and aligns this side on that number when they differ.
  const applied = Math.trunc(Number(value.appliedXp ?? value.xp));
  const appliedXp = Number.isInteger(applied) && applied >= 1 && applied <= 99 ? applied : null;
  return {
    owner,
    code,
    cardKey: key,
    cardName: typeof card.name === 'string' ? card.name.trim().slice(0, 120) : '',
    rarity,
    appliedXp,
  };
}

/**
 * Normalizes one pack, from the worker answer or from the save.
 *
 * The two use the same shape but not the same field name: the worker sends the keys as `cards`
 * (its route is named after them), while the save keeps them as `keys` next to the rest of the
 * entry. Both are accepted, so a stored pack can be re-read without a migration.
 *
 * A pack is dropped rather than repaired: its keys are what let the board rebuild the very cards
 * the friend saw, so a malformed one has nothing to show.
 *
 * @param {unknown} value - Entry of the `picks` answer, or of the stored state.
 * @returns {{uuid: string, code: string, setId: string, username: string, avatar: string,
 *   openedAt: string|null, godpack: boolean, keys: string[]}|null} The pack, or null.
 */
export function normalizeRemotePick(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const uuid = typeof value.uuid === 'string' ? value.uuid.trim().toLowerCase() : '';
  const code = typeof value.code === 'string' ? value.code.trim() : '';
  // The worker names its fields with underscores, the save keeps the camelCase shape of the code.
  const setId =
    typeof value.set_id === 'string'
      ? value.set_id.trim()
      : typeof value.setId === 'string'
        ? value.setId.trim()
        : '';
  const rawKeys = Array.isArray(value.cards) ? value.cards : Array.isArray(value.keys) ? value.keys : [];
  const keys = rawKeys
    .map((key) => (typeof key === 'string' ? key.trim() : ''))
    .filter((key) => key !== '' && key.length <= 160);
  if (!isUuid(uuid) || code === '' || code.length > 64 || setId === '') return null;
  // The size of the pack is bounded here too: the worker caps it at twelve keys, and a payload that
  // ignores even that is not worth showing (the board would carry rows nobody can draw).
  if (keys.length === 0 || keys.length > FRIEND_PICK_CARDS_MAX) return null;
  return {
    uuid,
    code,
    setId,
    username: typeof value.username === 'string' ? value.username.trim() : '',
    avatar: typeof value.avatar === 'string' ? value.avatar.trim() : '',
    openedAt:
      typeof value.opened_at === 'string'
        ? value.opened_at
        : typeof value.openedAt === 'string'
          ? value.openedAt
          : null,
    godpack: value.godpack === true,
    keys,
  };
}

export class FriendPickManager {
  constructor() {
    /** @type {boolean} True once `start()` bound the opening upload. */
    this.started = false;
    /** @type {Function[]} Event unsubscribers. */
    this.unsubscribers = [];
    /** @type {boolean} True once the worker refused `preferred_set`: the field is no longer sent. */
    this.preferredSetRejected = false;
    /** @type {string|null} UTC day whose packs are known, so the rollover is handled once. */
    this.settledDay = null;
    /** @type {string|null} UTC day whose rollover was already announced, read or not. */
    this.announcedDay = null;
    /** @type {number} Earliest instant of the next attempt after a failed rollover, in ms. */
    this.retryAt = 0;
    /** @type {Promise<object>|null} Refresh in flight, shared by its concurrent callers. */
    this.pending = null;
    /** @type {number} Earliest instant of the next read of the cards taken from other packs. */
    this.takenAt = 0;
    /** @type {Promise<void>} Tail of the write queue: one read-modify-write pass at a time. */
    this.writes = Promise.resolve();
  }

  /**
   * Logs with the manager prefix.
   *
   * @param {...unknown} args - Values forwarded to `console.info`.
   * @returns {void}
   */
  log(...args) {
    console.info('[FriendPickManager]', ...args);
  }

  /**
   * Trusted UTC day the packs belong to.
   *
   * @returns {string|null} `YYYY-MM-DD`, or null while the clock was never anchored.
   */
  getDay() {
    return dateSyncManager.getCurrentUtcDay();
  }

  /**
   * Reads and normalizes the stored state, without writing anything.
   *
   * @returns {Promise<{day: string|null, fetchedAt: string|null, picks: Array<object>,
   *   seen: Array<{key: string, at: string}>, outbox: Array<object>,
   *   credited: Array<{key: string, at: string}>}>} The state, ready to be written back.
   * @throws {Error} When the read fails.
   */
  async getState() {
    return FriendPickManager.normalizeState(
      await storageRepository.getUserState(USER_STATE_KEYS.FRIEND_PICKS)
    );
  }

  /**
   * Runs one read-modify-write pass of the save, one pass at a time.
   *
   * Every writer of `friendPicks` (the day read, a queued pick, a flush, the cards taken) used to
   * change the whole object after an `await`, so two of them could interleave: the last write then
   * erased the field the other had just added, and a pick was lost or its XP paid twice. Reading the
   * save INSIDE the pass is what makes "credit, then remember the credit" whole.
   *
   * @param {(state: object) => object|null} mutate - Applied to a fresh read; null writes nothing.
   * @returns {Promise<object|null>} What `mutate` returned (and stored), or null.
   * @throws {Error} When the save cannot be read or written.
   */
  async update(mutate) {
    const run = this.writes.then(async () => {
      const state = await this.getState();
      const next = await mutate(state);
      if (next) await storageRepository.setUserState(USER_STATE_KEYS.FRIEND_PICKS, next);
      return next;
    });
    // A failed pass must not stop the next one: the queue only waits for it to settle.
    this.writes = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /**
   * Normalizes a raw `user_state["friendPicks"]` payload.
   *
   * @param {unknown} raw - Stored value.
   * @returns {{day: string|null, fetchedAt: string|null, picks: Array<object>,
   *   seen: Array<{key: string, at: string}>, outbox: Array<object>,
   *   credited: Array<{key: string, at: string}>}} A state guaranteed to be usable.
   */
  static normalizeState(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const picks = Array.isArray(source.picks)
      ? source.picks.map(normalizeRemotePick).filter(Boolean)
      : [];
    return {
      day: typeof source.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(source.day) ? source.day : null,
      fetchedAt: typeof source.fetchedAt === 'string' ? source.fetchedAt : null,
      picks,
      seen: FriendPickManager.pruneSeen(source.seen),
      outbox: FriendPickManager.pruneOutbox(source.outbox),
      credited: FriendPickManager.pruneSeen(source.credited),
    };
  }

  /**
   * Drops the identifiers of the packs received more than `FRIEND_PICK_SEEN_DAYS` days ago.
   *
   * The worker only needs the recent ones: an old pack can no longer be drawn (its opening is
   * older than 72 h), so remembering it would only grow the save. The list is also de-duplicated
   * and capped, which keeps a save that was never written by this version usable.
   *
   * @param {unknown} seen - Raw `seen` list.
   * @param {number} [now=Date.now()] - Reference instant, in milliseconds.
   * @returns {Array<{key: string, at: string}>} The identifiers, oldest first.
   */
  static pruneSeen(seen, now = Date.now()) {
    const limit = now - FRIEND_PICK_SEEN_DAYS * DAY_MS;
    const kept = [];
    const known = new Set();
    (Array.isArray(seen) ? seen : []).forEach((entry) => {
      if (!entry || typeof entry !== 'object') return;
      const key = typeof entry.key === 'string' ? entry.key.trim() : '';
      const at = Date.parse(entry.at);
      if (key === '' || key.length > 200 || !Number.isFinite(at) || at < limit) return;
      if (known.has(key)) return;
      known.add(key);
      kept.push({ key, at: new Date(at).toISOString() });
    });
    return kept.slice(-FRIEND_PICKS_SEEN_LIMIT);
  }

  /**
   * Identifiers of the packs already received, in the worker format.
   *
   * @param {{seen?: Array<{key: string}>}} state - Normalized state.
   * @returns {string[]} The `uuid|code` identifiers.
   */
  static getSeenKeys(state) {
    return (Array.isArray(state?.seen) ? state.seen : []).map((entry) => entry.key);
  }

  /**
   * Keeps an opening date in the past: a date in the future is replaced by `now`.
   *
   * The worker refuses an `opened_at` in the future, and a device clock a few minutes ahead of the
   * real time is common enough that dropping the whole window would silently starve the feature.
   *
   * @param {unknown} value - Date of the opening, ISO string.
   * @param {number} now - Reference instant, in milliseconds.
   * @returns {string} The ISO date to send.
   */
  static clampOpenedAt(value, now) {
    const stamp = typeof value === 'string' ? Date.parse(value) : Number.NaN;
    if (!Number.isFinite(stamp)) return value;
    return stamp > now ? new Date(now).toISOString() : value;
  }

  /**
   * Reads the rarity of a catalogue card, in the shape the worker expects.
   *
   * The worker prices a pick from the pack it came from, so each card of an upload carries the
   * rarity its opening drew. A card the local catalogue no longer holds travels without one, and
   * the worker then pays the floor instead of trusting the picker.
   *
   * @param {unknown} card - Card resolved by `BoosterManager.getBoosterHistory()`, or null.
   * @returns {number|null} The rarity (1 to 6), or null when it is unknown.
   */
  static cardRarityOf(card) {
    const rarity = Math.trunc(Number(card?.rarity));
    return Number.isInteger(rarity) && rarity >= 1 && rarity <= 6 ? rarity : null;
  }

  /**
   * Identifies one report entry inside the queue: one pick per pack and per player.
   *
   * @param {{owner: string, code: string}} entry - Queue entry.
   * @returns {string} The `owner|code` key.
   */
  static outboxKey(entry) {
    return `${entry.owner}|${entry.code}`;
  }

  /**
   * Identifies one pick made in the packs of this account: one pick per pack and per player.
   *
   * @param {{picker: {uuid: string}, code: string}} pick - Pick read from the worker.
   * @returns {string} The `picker|code` key.
   */
  static pickKey(pick) {
    return `${pick.picker.uuid}|${pick.code}`;
  }

  /**
   * Normalizes the report queue, dropping what the worker would refuse.
   *
   * @param {unknown} outbox - Raw `outbox` list.
   * @returns {Array<{owner: string, code: string, cardKey: string, cardName: string,
   *   rarity: number}>} The entries, de-duplicated and capped.
   */
  static pruneOutbox(outbox) {
    const kept = [];
    const known = new Set();
    (Array.isArray(outbox) ? outbox : []).forEach((value) => {
      const entry = normalizeOutboxEntry(value);
      if (!entry) return;
      const key = FriendPickManager.outboxKey(entry);
      if (known.has(key)) return;
      known.add(key);
      kept.push(entry);
    });
    return kept.slice(-FRIEND_PICK_OUTBOX_LIMIT);
  }

  /**
   * Draws the friends to ask for, the same one as many times as it comes up.
   *
   * Each entry is its OWN draw over the whole Follow List, random source called once per entry: ten
   * packs of a player who follows twenty friends are ten independent draws (where the same player
   * comes up several times), never a shuffled list of ten distinct players. Pure and injectable so
   * the draw can be tested without a list of a hundred follows; two entries may be the same player,
   * and the worker answers two different packs of theirs (or nothing).
   *
   * @param {string[]} following - Followed UUIDs.
   * @param {number} count - Number of friends to draw.
   * @param {() => number} [random=Math.random] - Random source returning a float in [0, 1).
   * @returns {string[]} The drawn UUIDs.
   */
  static selectFriends(following, count, random = Math.random) {
    const pool = (Array.isArray(following) ? following : []).filter(
      (uuid) => typeof uuid === 'string' && uuid !== ''
    );
    if (pool.length === 0) return [];
    const total = Math.max(0, Math.trunc(Number(count) || 0));
    return Array.from({ length: total }, () => pool[Math.floor(random() * pool.length)]);
  }

  /**
   * Reads (and caches for the day) the friend packs of the current UTC day.
   *
   * The day is written even when the worker answered nothing: a player whose friends opened no
   * pack today must not ask again on every visit. A failed request stores NOTHING, so the next
   * activation retries instead of losing the whole day.
   *
   * @param {{force?: boolean}} [options] - Refresh options.
   * @returns {Promise<{day: string|null, fetchedAt: string|null, picks: Array<object>,
   *   seen: Array<{key: string, at: string}>}>} The state of the day.
   * @throws {Error} When the save cannot be read or written.
   */
  async refresh({ force = false } = {}) {
    // Midnight brings two callers at once (the clock tick, and a board being built): they share the
    // same request, so the packs are drawn once and the save is written once.
    if (this.pending) {
      const pending = await this.pending;
      if (!force) return pending;
    }

    const run = this.loadDay(force)
      .then((state) => {
        // Whether the day could be read or not decides if the rollover gets another try: a failed
        // request leaves the day unsettled, and `retryAt` spaces the attempts out.
        const day = this.getDay();
        const settled = day !== null && state.day === day;
        this.settledDay = settled ? day : null;
        this.retryAt = settled ? 0 : Date.now() + ROLLOVER_RETRY_MS;
        return state;
      })
      .finally(() => {
        // Only this run may free the slot: a forced refresh queued behind it owns its own.
        if (this.pending === run) this.pending = null;
      });
    this.pending = run;
    return run;
  }

  /**
   * Reads the packs of the day, without the concurrency handling of `refresh()`.
   *
   * @param {boolean} force - Read the day again even when it is already stored.
   * @returns {Promise<{day: string|null, fetchedAt: string|null, picks: Array<object>,
   *   seen: Array<{key: string, at: string}>}>} The state of the day.
   * @throws {Error} When the save cannot be read or written.
   */
  async loadDay(force) {
    const state = await this.getState();
    const day = this.getDay();
    // An untrusted clock cannot date anything: the board keeps its auto-generated packs, and the
    // first load of the day (which only happens once the clock is trusted) does the real one.
    if (!day || !dateSyncManager.isTimeTrusted()) return state;
    if (!force && state.day === day) return state;

    const next = await this.fetchPicks(state, day);
    if (!next) {
      // The day turned but its packs could not be read (offline, worker down): the board still
      // belongs to the new day, so the rollover is announced ONCE with no pack instead of leaving
      // the screen on yesterday's rows. Once, because the attempt is retried every minute and a
      // reload per retry would rebuild the list under the player.
      if (state.day !== day && this.announcedDay !== day) {
        this.announcedDay = day;
        eventBus.emit(EVENTS.FRIEND_PICKS_UPDATED, { day, picks: [] });
      }
      return state;
    }

    // The packs of the day go in their own pass, over a FRESH read: a pick queued while the request
    // was in flight is already in the save, so writing `picks`/`seen` cannot drop it.
    const stored = await this.update((latest) => ({
      ...latest,
      day: next.day,
      fetchedAt: next.fetchedAt,
      picks: next.picks,
      seen: FriendPickManager.pruneSeen([...next.seen, ...latest.seen]),
    }));
    this.announcedDay = next.day;
    eventBus.emit(EVENTS.FRIEND_PICKS_UPDATED, { day: next.day, picks: next.picks });
    this.log(`${next.picks.length} friend pack(s) received for ${day}.`);
    return stored;
  }

  /**
   * The extension the friend packs should come from.
   *
   * `auto` (or a set that is not released) resolves to the newest released extension, so the
   * announcement of a future set never moves the choice before it is openable.
   *
   * @returns {Promise<string|null>} The set id, or null when no extension is available.
   */
  async resolvePreferredSetId() {
    try {
      const settings = await accountManager.getSettings();
      return BoosterManager.resolvePreferredSetId(
        settings?.preferredBooster,
        boosterManager.getReleasedSetIds()
      );
    } catch (error) {
      console.warn('[FriendPickManager] The preferred booster could not be read.', error);
      return null;
    }
  }

  /**
   * Posts one friend-pick request, dropping `preferred_set` when the worker refuses that field.
   *
   * The route existed before the preference, so a worker running an older build can answer 400 or
   * 422 to a field it does not know. Losing the packs of the day over a preference would be the
   * wrong trade: the same draw is replayed without the field, and the refusal is remembered for
   * this session (a worker updated later gets the field again on the next visit).
   *
   * @param {{uuid: string, authCode: string, friends: string[], seen: string[],
   *   preferredSetId: string|null, attempt: number}} options - One attempt to send.
   * @returns {Promise<object>} The worker answer.
   * @throws {SocialError} When the request fails for another reason, or when the replay fails too.
   */
  async requestPicks({ uuid, authCode, friends, seen, preferredSetId, attempt }) {
    const body = { uuid, auth_code: authCode, friends, seen };
    const send = (payload) =>
      socialManager.request('/picks/friends', {
        method: 'POST',
        timeoutMs: FRIEND_PICK_REQUEST_TIMEOUT_MS,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

    // The extension the player wants to see on the board, so the worker can prefer it.
    if (!preferredSetId || this.preferredSetRejected) return send(body);

    let refusal = '';
    try {
      const payload = await send({ ...body, preferred_set: preferredSetId });
      // A worker that ignores the field answers with its packs, which is the answer to keep.
      if (Array.isArray(payload?.picks)) return payload;
      // Anything else (an error envelope without `picks`) is read as a refusal of the field.
      refusal = 'an answer without `picks`';
    } catch (error) {
      if (!FriendPickManager.isUnknownFieldRefusal(error)) throw error;
      refusal = `HTTP ${error.status}`;
    }

    // The replay decides: the field is only given up for good once the same draw answers without
    // it, so a request refused for another reason does not cost the preference for the session.
    const answer = await send(body);
    this.preferredSetRejected = true;
    console.warn(
      `[FriendPickManager] The worker refused \`preferred_set\` (${refusal}): ` +
        `request ${attempt} is sent again without it.`
    );
    return answer;
  }

  /**
   * Tells whether a failure looks like a worker refusing an unknown field.
   *
   * A malformed body is a 400, an unprocessable one a 422: both are answered before anything is
   * drawn, so replaying the same request without the field costs nothing.
   *
   * @param {unknown} error - Error thrown by `socialManager.request()`.
   * @returns {boolean} True for a 400 or a 422 HTTP failure.
   */
  static isUnknownFieldRefusal(error) {
    const status = Number(error?.status);
    return error?.code === SOCIAL_ERROR_CODES.HTTP && (status === 400 || status === 422);
  }

  /**
   * Asks the worker for the packs of the day.
   *
   * The request is repeated up to `FRIEND_PICK_ATTEMPTS` times with a fresh draw of friends, until
   * an answer holds a pack of the preferred extension; the best answer received is returned.
   *
   * @param {{seen: Array<{key: string, at: string}>}} state - Current state.
   * @param {string} day - Trusted UTC day.
   * @returns {Promise<object|null>} The packs of the day, or null when nothing can be asked (no
   *   account, no secret code, network failure).
   */
  async fetchPicks(state, day) {
    const uuid = await accountManager.getUuid();
    if (!uuid) return null;
    const authCode = await socialManager.getAuthCode();
    if (!authCode) return null;

    const following = await socialManager.getFollowing();
    const fetchedAt = new Date().toISOString();
    const seen = FriendPickManager.pruneSeen(state.seen);
    if (following.length === 0) {
      return { day, fetchedAt, picks: [], seen };
    }

    try {
      const preferredSetId = await this.resolvePreferredSetId();
      let best = null;
      for (let attempt = 1; attempt <= FRIEND_PICK_ATTEMPTS; attempt += 1) {
        let payload;
        try {
          payload = await this.requestPicks({
            uuid,
            authCode,
            // A fresh draw on every attempt: rerolling is the whole point of the loop.
            friends: FriendPickManager.selectFriends(following, FRIEND_PICK_COUNT),
            seen: seen.map((entry) => entry.key),
            preferredSetId,
            attempt,
          });
        } catch (error) {
          console.warn(`[FriendPickManager] Friend pack request ${attempt} failed.`, error);
          continue;
        }

        const picks = (Array.isArray(payload?.picks) ? payload.picks : [])
          .map(normalizeRemotePick)
          .filter(Boolean)
          .slice(0, FRIEND_PICK_COUNT);
        const matches = preferredSetId !== null && picks.some((pick) => pick.setId === preferredSetId);
        // A pack of the preferred extension wins over a longer list: the player asked for it, and
        // the board fills the rows it does not use with simulated packs anyway.
        if (!best || matches || (!best.matches && picks.length > best.picks.length)) {
          best = { picks, matches };
        }
        if (matches) break;
      }
      if (!best) return null;

      const picks = best.picks;
      // The packs just received are recorded as seen NOW, not when they are picked: the worker must
      // never offer the same one again, even if this board is never opened.
      const now = new Date().toISOString();
      return {
        day,
        fetchedAt,
        picks,
        seen: FriendPickManager.pruneSeen([
          ...picks.map((pick) => ({ key: `${pick.uuid}|${pick.code}`, at: now })),
          ...seen,
        ]),
      };
    } catch (error) {
      console.warn('[FriendPickManager] The friend packs could not be read.', error);
      return null;
    }
  }

  /**
   * Resolves the packs of the day into Mine Pick board entries.
   *
   * The worker only relays collection keys: the cards come from the LOCAL catalogue, exactly like a
   * received trade. A pack whose extension or cards are unknown here (a set that has not been
   * released for this account) is skipped instead of breaking the board.
   *
   * @returns {Promise<Array<{index: number, setId: string, name: string, icon: string|null,
   *   godpack: boolean, cards: Array, order: number[], code: string,
   *   friend: {uuid: string, username: string, avatar: string}}>>} The entries, in board order.
   * @throws {Error} When the save or the extension catalogues cannot be read.
   */
  async getBoardPicks() {
    const state = await this.refresh();
    // Yesterday's packs are gone the moment the day turns, even when the new day could not be read
    // (offline, worker down): the board must never show a pack of the previous day on the new one.
    const day = this.getDay();
    const picks = day === null || state.day !== day ? [] : state.picks;
    const entries = [];

    for (const pick of picks) {
      const cards = [];
      for (const key of pick.keys) {
        const card = await boosterManager.getCardByKey(key);
        if (!card) {
          cards.length = 0;
          break;
        }
        cards.push(card);
      }
      if (cards.length === 0) continue;

      const set = boosterManager.getLoadedSet(pick.setId);
      entries.push({
        index: entries.length,
        setId: pick.setId,
        name: set?.name ?? pick.setId,
        icon: set?.icon ?? set?.texture ?? null,
        godpack: pick.godpack,
        cards,
        // Filled by `MinePickManager`: the board owns the shuffle order of every row.
        order: [],
        code: pick.code,
        friend: { uuid: pick.uuid, username: pick.username, avatar: pick.avatar },
      });
    }

    return entries;
  }

  /**
   * Sends the recent openings of this account to the worker.
   *
   * Idempotent on the worker side (`(uuid, code)`), so the whole window is sent again every time:
   * an upload lost to a reload or an offline moment repairs itself on the next one. The codes are
   * what the friend picks of OTHER players are drawn from, so this call is the feature's supply.
   *
   * A date in the future is sent as NOW. The worker refuses those (a pack dated in the future would
   * stay "younger than 72 hours" forever), so a device whose clock runs ahead would otherwise see
   * its whole window dropped in silence, and its packs never reach a friend's board.
   *
   * @returns {Promise<number>} The number of openings sent (0 when there is nothing to send).
   * @throws {Error} When the worker refuses the request.
   */
  async uploadOpenings() {
    const uuid = await accountManager.getUuid();
    if (!uuid) return 0;
    const authCode = await socialManager.getAuthCode();
    if (!authCode) return 0;

    const history = await boosterManager.getBoosterHistory(FRIEND_PICK_OPENINGS_SENT);
    const now = Date.now();
    const openings = history
      .filter(
        (entry) =>
          typeof entry?.code === 'string' &&
          entry.code !== '' &&
          typeof entry.setId === 'string' &&
          Array.isArray(entry.keys) &&
          entry.keys.length > 0
      )
      .map((entry) => ({
        code: entry.code,
        set_id: entry.setId,
        opened_at: FriendPickManager.clampOpenedAt(entry.openedAt, now),
        godpack: entry.godpack === true,
        // The worker prices a pick from the PACK: each key travels with the rarity its opening drew,
        // so a friend reporting that card can no longer claim a better rarity for it.
        cards: entry.keys.map((key, index) => ({
          key,
          rarity: FriendPickManager.cardRarityOf(entry.cards?.[index]),
        })),
      }));
    if (openings.length === 0) return 0;

    await socialManager.request('/picks/openings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uuid, auth_code: authCode, openings }),
    });
    this.log(`${openings.length} opening(s) uploaded.`);
    return openings.length;
  }

  /**
   * Reports a card this account took from the pack of a followed player.
   *
   * The picker's side of the friendship is already paid by `MinePickManager`; this call is what
   * lets the OWNER learn it and pay their own side, with the very same amount. A report that cannot
   * leave the device waits in `outbox` and is retried at the next boot, so a reload never loses a
   * pick (the worker keys it by `(picker, code)`).
   *
   * The pick is QUEUED synchronously (the save holds it), then the report leaves in the background:
   * the pick itself never waits for the network, and a failure is retried at the next boot.
   *
   * @param {{owner: string, code: string, card: {key: string, name?: string, rarity: number},
   *   xp?: number}} pick - The pick to report. `xp` is the amount this side already credited for
   *   it: the report aligns this side on the number the worker stored when the two differ.
   * @returns {Promise<boolean>} True once the pick is in the queue of the save.
   */
  async recordPick({ owner, code, card, xp }) {
    const entry = normalizeOutboxEntry({ owner, code, card, xp });
    if (!entry) return false;

    // The queue entry is added in its own pass: a day read or a read of the cards taken, landing at
    // the same instant, can no longer overwrite a queue it did not see.
    await this.update((state) => ({
      ...state,
      outbox: FriendPickManager.pruneOutbox([...state.outbox, entry]),
    }));
    void this.flushOutbox().catch((error) => {
      console.warn('[FriendPickManager] The pick could not be reported.', error);
    });
    return true;
  }

  /**
   * Sends the picks waiting in the report queue.
   *
   * A refusal (4xx) drops the entry: the worker would answer the same thing forever (the pack is
   * not this owner's, the card is not in it). A network failure stops the pass and keeps what is
   * left for the next attempt.
   *
   * The worker answers the amount it really stored for each pick. That amount is the authority: the
   * two sides of a friendship have to hold the same number, so an entry whose `appliedXp` differs is
   * SHIFTED to it before the entry leaves the queue (a pack uploaded before the rarities travelled
   * with the cards pays the floor, while this side had credited its own catalogue rarity). An entry
   * whose shift cannot be stored stays queued: the worker answers the same amount again, so the next
   * pass finishes the job instead of leaving the two players apart forever.
   *
   * @returns {Promise<number>} The number of entries settled (sent, or refused for good).
   * @throws {Error} When the save cannot be read or written.
   */
  async flushOutbox() {
    const uuid = await accountManager.getUuid();
    if (!uuid) return 0;
    const authCode = await socialManager.getAuthCode();
    if (!authCode) return 0;

    const state = await this.getState();
    if (state.outbox.length === 0) return 0;

    /** @type {Map<string, number|null>} Amount the worker stored, per queued pick. */
    const reported = new Map();
    for (const entry of state.outbox) {
      const key = FriendPickManager.outboxKey(entry);
      try {
        const answer = await socialManager.request('/picks/selected', {
          method: 'POST',
          timeoutMs: FRIEND_PICK_REQUEST_TIMEOUT_MS,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uuid,
            auth_code: authCode,
            owner: entry.owner,
            code: entry.code,
            // The rarity is kept for whoever reads a captured request: the worker prices the pick
            // from the rarity its pack was uploaded with, and ignores this field.
            card: { key: entry.cardKey, name: entry.cardName, rarity: entry.rarity },
          }),
        });
        // The worker prices the pick from the pack it was uploaded with; its amount is the one the
        // owner will apply on their side.
        const xp = Math.trunc(Number(answer?.xp));
        reported.set(key, Number.isInteger(xp) && xp > 0 ? xp : null);
      } catch (error) {
        const status = Number(error?.status ?? 0);
        if (status >= 400 && status < 500) {
          // Refused for good, so the entry goes; the log is what makes such a refusal (a payload
          // the worker does not accept) visible instead of silently dropping every pick.
          console.warn(
            `[FriendPickManager] The worker refused a pick (${status}): ${entry.code}.`,
            error
          );
          reported.set(key, null);
          continue;
        }
        console.warn('[FriendPickManager] The pick could not be reported.', error);
        break;
      }
    }
    if (reported.size === 0) return 0;

    const { manager: friendshipManager } = await loadFriendship();
    let waiting = 0;
    // Removed from the save as it is NOW: a pick queued during the sends stays in the queue, and the
    // alignment runs inside the same pass, so a shift and its removal can never interleave.
    await this.update(async (latest) => {
      const remaining = [];
      for (const entry of latest.outbox) {
        const key = FriendPickManager.outboxKey(entry);
        if (!reported.has(key)) {
          remaining.push(entry);
          continue;
        }
        const workerXp = reported.get(key);
        if (
          Number.isInteger(workerXp) &&
          Number.isInteger(entry.appliedXp) &&
          workerXp !== entry.appliedXp
        ) {
          let aligned = false;
          try {
            aligned = await friendshipManager.alignPackXp(entry.owner, workerXp - entry.appliedXp);
          } catch (error) {
            console.warn('[FriendPickManager] The friendship XP could not be aligned.', error);
          }
          if (!aligned) {
            // Both sides still disagree: the entry stays, so the next pass aligns it.
            waiting += 1;
            remaining.push(entry);
            continue;
          }
        }
      }
      return { ...latest, outbox: remaining };
    });

    const settled = reported.size - waiting;
    this.log(`${settled} pick(s) reported.`);
    return settled;
  }

  /**
   * Reads the cards taken from the packs of this account, and pays this side of the friendships.
   *
   * Each pick credits `1 + rarity` to the friendship with the player who took it — the SAME amount
   * they applied on their side, read from the pick itself and never recomputed. The card name is
   * resolved from the local catalogue, so the announcement speaks this player's language. The picks
   * are marked as told only once they were announced: a failed ack means the game says it again,
   * which is better than losing it.
   *
   * @returns {Promise<number>} The number of picks announced.
   * @throws {Error} When the save cannot be read or written.
   */
  async refreshTaken() {
    const uuid = await accountManager.getUuid();
    if (!uuid) return 0;
    const authCode = await socialManager.getAuthCode();
    if (!authCode) return 0;

    let payload;
    try {
      payload = await socialManager.request(
        `/picks/selected?uuid=${encodeURIComponent(uuid)}&auth_code=${encodeURIComponent(authCode)}`,
        { method: 'GET', timeoutMs: FRIEND_PICK_REQUEST_TIMEOUT_MS }
      );
    } catch (error) {
      console.warn('[FriendPickManager] The cards taken from the packs could not be read.', error);
      return 0;
    }

    const picks = (Array.isArray(payload?.picks) ? payload.picks : [])
      .map(normalizeTakenPick)
      .filter(Boolean);
    if (picks.length === 0) return 0;

    // The booster history is read at most once per refresh: each fresh pick looks its pack up by
    // `code` there when the worker did not send the full booster.
    let historyEntries = null;
    const findHistoryPack = async (code) => {
      if (typeof code !== 'string' || code === '') return null;
      if (historyEntries === null) {
        try {
          historyEntries = await boosterManager.getBoosterHistory();
        } catch (error) {
          console.warn('[FriendPickManager] The booster history could not be read.', error);
          historyEntries = [];
        }
      }
      return historyEntries.find((entry) => typeof entry?.code === 'string' && entry.code === code) ?? null;
    };

    // The worker hands a pick over until it is acknowledged: a failed ack (or a crash between the
    // credit and the ack) must not pay this side twice while the picker paid once.
    const { manager: friendshipManager } = await loadFriendship();
    /** @type {Array<{key: string, at: string}>} Picks whose XP was really stored this time. */
    const settled = [];
    /** @type {Set<string>} Picks this account had already paid before this pass. */
    const paid = new Set();

    // The credit and the list that remembers it are written in ONE pass, over a fresh read: a pick
    // queued meanwhile is already in the save when this pass reads it, and no writer can erase what
    // the other just added (a report lost, or the same XP paid twice).
    await this.update(async (state) => {
      paid.clear();
      state.credited.forEach((entry) => paid.add(entry.key));
      const fresh = picks.filter((pick) => !paid.has(FriendPickManager.pickKey(pick)));

      for (const pick of fresh) {
        /** @type {boolean} Whether the save really carries the XP of this card. */
        let stored = false;
        try {
          stored = await friendshipManager.recordPackPicks([
            { uuid: pick.picker.uuid, rarity: pick.rarity, xp: pick.xp },
          ]);
        } catch (error) {
          console.warn(
            '[FriendPickManager] The friendship XP of a taken card could not be stored.',
            error
          );
        }
        if (!stored) {
          // Not stored, so not announced and not acknowledged: the card is handed over again at the
          // next read instead of being lost, and the player never sees an XP the save does not hold.
          continue;
        }
        settled.push({ key: FriendPickManager.pickKey(pick), at: new Date().toISOString() });
        // The key comes from another device: an extension this save does not hold (or a catalogue
        // that cannot be read) must never swallow the announcement, the stored name is the fallback.
        let card = null;
        try {
          card = await boosterManager.getCardByKey(pick.cardKey);
        } catch (error) {
          console.warn('[FriendPickManager] The card of the pick could not be read.', error);
        }
        const display = await buildPickDisplayCards(pick, card, findHistoryPack);
        eventBus.emit(EVENTS.FRIEND_PICK_TAKEN, {
          picker: pick.picker,
          cardName: display.chosen.name || pick.cardName,
          cardKey: pick.cardKey,
          code: pick.code,
          cards: display.cards,
          boosterAvailable: display.boosterAvailable,
          xp: pick.xp,
        });
      }

      if (settled.length === 0) return null;
      return {
        ...state,
        credited: FriendPickManager.pruneSeen([...settled, ...state.credited]),
      };
    });

    // A pick is acknowledged once its XP is paid HERE or was paid earlier: acknowledging one that
    // could not be stored would lose it for good.
    const paidKeys = new Set([...paid, ...settled.map((entry) => entry.key)]);
    const told = picks.filter((pick) => paidKeys.has(FriendPickManager.pickKey(pick)));
    if (told.length === 0) return settled.length;

    try {
      await socialManager.request('/picks/selected/read', {
        method: 'POST',
        timeoutMs: FRIEND_PICK_REQUEST_TIMEOUT_MS,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uuid, auth_code: authCode, ids: told.map((pick) => pick.id) }),
      });
    } catch (error) {
      console.warn('[FriendPickManager] The picks could not be marked as read.', error);
    }

    this.log(`${settled.length} card(s) taken from the packs of this account.`);
    return settled.length;
  }

  /**
   * Reads the packs of this account, at most once every `FRIEND_PICK_TAKEN_POLL_MS`.
   *
   * The clock tick is the single timer of the application: every tick is an opportunity, and the
   * throttle is what turns it into a slow poll. A pick taken a few minutes ago is announced the same
   * session, without a request per second.
   *
   * @returns {Promise<number>} The number of picks announced.
   */
  async pollTaken() {
    if (Date.now() < this.takenAt) return 0;
    this.takenAt = Date.now() + FRIEND_PICK_TAKEN_POLL_MS;
    try {
      return await this.refreshTaken();
    } catch (error) {
      console.warn('[FriendPickManager] The cards taken could not be read.', error);
      return 0;
    }
  }

  /**
   * Sends one upload when an opening is written, and the current window at boot.
   *
   * Failures are logged, never shown: this runs behind an action the player already completed, and
   * a friend pick that cannot be supplied must not turn an opening into an error dialog.
   *
   * @returns {void}
   */
  start() {
    if (this.started) return;
    this.started = true;
    this.unsubscribers.push(
      eventBus.on(EVENTS.BOOSTER_OPENED, () => {
        void this.uploadOpenings().catch((error) => {
          console.warn('[FriendPickManager] The openings could not be uploaded.', error);
        });
      }),
      // An imported save carries another account: the board of the other player has its own packs.
      eventBus.on(EVENTS.SAVE_IMPORTED, () => {
        void this.refresh({ force: true }).catch((error) => {
          console.warn('[FriendPickManager] The friend packs could not be reloaded.', error);
        });
      }),
      // Midnight UTC: the clock is the authority on the day, so the rollover is caught here rather
      // than on a quota event (the daily reset only fires once its own record exists, and a tab
      // left open on the board never comes back to "activate" it). The packs of the new day are
      // read NOW, so the board already shows them, and `FRIEND_PICKS_UPDATED` reloads the one that
      // is open.
      eventBus.on(EVENTS.CLOCK_TICK, () => {
        // The cards taken from the packs of this account are read on their own, slower cadence:
        // the notification must reach the owner during the session, not at the next boot.
        void this.pollTaken();
        const day = this.getDay();
        if (!day || day === this.settledDay || Date.now() < this.retryAt) return;
        void this.refresh().catch((error) => {
          console.warn('[FriendPickManager] The friend packs could not be reloaded.', error);
        });
      })
    );
    void this.uploadOpenings().catch((error) => {
      console.warn('[FriendPickManager] The openings could not be uploaded.', error);
    });
    void this.flushOutbox().catch((error) => {
      console.warn('[FriendPickManager] The waiting picks could not be reported.', error);
    });
    void this.pollTaken();
    this.log('Ready.');
  }
}

/**
 * Loads the friendship manager without an eager import.
 *
 * `FriendshipManager` reaches this module through `SocialManager` → `BinderManager` →
 * `TrophyManager` → `MinePickManager`: importing it at the top would close the cycle. By the time a
 * pick is read the module is already loaded, so the dynamic import costs nothing.
 *
 * @returns {Promise<{manager: object}>} The friendship manager.
 */
async function loadFriendship() {
  const module = await import('./FriendshipManager.js');
  return { manager: module.default };
}

/** Shared instance used by the Mine Pick board and by `app.js`. */
export const friendPickManager = new FriendPickManager();

export default friendPickManager;
