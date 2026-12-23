/**
 * NotificationHistory - The last 100 game notifications, kept across reloads.
 *
 * Reference: `js/UI/components/NotificationCenter.js` (records every accepted notification) and
 * `js/UI/views/SettingsView.js` (the "Journal" panel reads and filters it).
 *
 * WHY IT EXISTS
 *   The notifications of `NotificationCenter` explain what the game just granted (a collection
 *   moving forward, experience earned, a trade update, a friend pick). They disappear after a few
 *   seconds and the queue keeps nothing, so a player who looked away could never read them again.
 *   This module keeps the last `NOTIFICATION_HISTORY_LIMIT` accepted notifications, each with its
 *   type and the values that were displayed (variant, badge, title, message, progress), newest
 *   first.
 *
 * STORAGE
 *   The history lives in `localStorage`, beside the error log: it is readable by the settings
 *   panel before any account exists, it survives a reload, and a browser refusing storage simply
 *   keeps the history in memory for the page. Every access is guarded: a journal that cannot be
 *   saved must never break the notification that is being displayed.
 */

/** Key of the persisted payload. */
export const NOTIFICATION_HISTORY_STORAGE_KEY = 'minecards:notificationHistory';

/** Number of notifications kept (newest first). */
export const NOTIFICATION_HISTORY_LIMIT = 100;

/** Longest text kept per field, in characters, to keep the payload bounded. */
const TEXT_MAX_CHARS = 400;

/** Largest number of cards kept with one notification (a god pack holds twelve). */
export const NOTIFICATION_CARDS_MAX = 12;

/**
 * Normalizes the cards attached to one notification (a friend-pick booster, for example).
 *
 * Each card is a small display descriptor saved with the notification so the journal never has
 * to ask the worker or the booster history again: `{ key, name, image, rarity, chosen }`. Invalid
 * entries are dropped silently, and the list is capped so a hand-edited payload can never bloat
 * `localStorage`.
 *
 * @param {unknown} raw - Candidate card list.
 * @returns {Array<{key: string, name: string, image: string, rarity: number, chosen: boolean}>}
 *   The sanitized cards, in their original order.
 */
export function normalizeNotificationCards(raw) {
  if (!Array.isArray(raw)) return [];
  const cards = [];
  for (const candidate of raw) {
    if (cards.length >= NOTIFICATION_CARDS_MAX) break;
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const key = cleanText(candidate.key).trim().slice(0, 160);
    if (key === '') continue;
    const rarity = Math.trunc(Number(candidate.rarity));
    cards.push({
      key,
      name: cleanText(candidate.name).trim().slice(0, 120),
      image: cleanText(candidate.image).trim().slice(0, 400),
      rarity: Number.isInteger(rarity) && rarity >= 1 && rarity <= 6 ? rarity : 0,
      chosen: candidate.chosen === true,
    });
  }
  return cards;
}

/**
 * Restricts one stored text field to a printable string.
 *
 * @param {unknown} value - Raw value.
 * @returns {string} The text, or an empty string when the value is not a string.
 */
function cleanText(value) {
  return typeof value === 'string' ? value.slice(0, TEXT_MAX_CHARS) : '';
}

export class NotificationHistory {
  constructor() {
    /** @type {Array<{type: string, variant: string, badge: string, title: string,
     *   message: string, progress: number|null, cards: Array<object>, at: string}>}
     *   Notifications, newest first. */
    this.entries = [];
    /** @type {boolean} True once `localStorage` was read. */
    this.loaded = false;
    /** @type {Set<Function>} Readers to notify when the history changes. */
    this.listeners = new Set();
  }

  /**
   * Reads the persisted payload, without ever throwing.
   *
   * Both a raw array (old shape) and `{ version, entries }` are accepted, so a malformed payload
   * can never break the settings panel.
   *
   * @returns {Array<unknown>|null} The stored entries, or null when nothing readable is present.
   */
  static readPayload() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return null;
      const raw = window.localStorage.getItem(NOTIFICATION_HISTORY_STORAGE_KEY);
      if (typeof raw !== 'string' || raw === '') return null;
      const payload = JSON.parse(raw);
      if (Array.isArray(payload)) return payload;
      if (payload && typeof payload === 'object' && Array.isArray(payload.entries)) {
        return payload.entries;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  /**
   * Tells whether a stored entry has the expected shape.
   *
   * @param {unknown} entry - Candidate entry.
   * @returns {boolean} True when it can be displayed and recorded again.
   */
  static isEntry(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const candidate = entry;
    return (
      typeof candidate.type === 'string' &&
      candidate.type.trim() !== '' &&
      typeof candidate.at === 'string' &&
      !Number.isNaN(new Date(candidate.at).getTime()) &&
      (candidate.variant === undefined || typeof candidate.variant === 'string') &&
      (candidate.badge === undefined || typeof candidate.badge === 'string') &&
      (candidate.title === undefined || typeof candidate.title === 'string') &&
      (candidate.message === undefined || typeof candidate.message === 'string') &&
      (candidate.progress === null ||
        candidate.progress === undefined ||
        (typeof candidate.progress === 'number' && Number.isFinite(candidate.progress)))
    );
  }

  /**
   * Normalizes one entry so old payloads and freshly recorded items share one shape.
   *
   * @param {object} entry - Valid or freshly recorded entry.
   * @returns {{type: string, variant: string, badge: string, title: string, message: string,
   *   progress: number|null, cards: Array<object>, at: string}} Normalized entry.
   */
  static normalize(entry) {
    const progress = Number.isFinite(entry?.progress)
      ? Math.max(0, Math.min(1, Number(entry.progress)))
      : null;
    const at = typeof entry?.at === 'string' && !Number.isNaN(new Date(entry.at).getTime())
      ? entry.at
      : new Date().toISOString();
    return {
      type: cleanText(entry?.type).trim(),
      variant: cleanText(entry?.variant) || 'default',
      badge: cleanText(entry?.badge),
      title: cleanText(entry?.title),
      message: cleanText(entry?.message),
      progress,
      // Cards travel with the notification (friend pick booster) and are saved as they were shown,
      // so the journal never needs another worker or history lookup.
      cards: normalizeNotificationCards(entry?.cards),
      at,
    };
  }

  /**
   * Reads the stored history once per page.
   *
   * @returns {this} The history, for chaining.
   */
  load() {
    if (this.loaded) return this;
    this.loaded = true;

    const payload = NotificationHistory.readPayload();
    if (!payload) return this;
    this.entries = payload
      .filter((entry) => NotificationHistory.isEntry(entry))
      .map((entry) => NotificationHistory.normalize(entry))
      .slice(0, NOTIFICATION_HISTORY_LIMIT);
    return this;
  }

  /**
   * Writes the history now, without throwing.
   *
   * @returns {boolean} True when the payload reached the storage.
   */
  persistNow() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return false;
      window.localStorage.setItem(
        NOTIFICATION_HISTORY_STORAGE_KEY,
        JSON.stringify({ version: 1, entries: this.entries })
      );
      return true;
    } catch (error) {
      console.warn('[NotificationHistory] The history could not be saved.', error);
      return false;
    }
  }

  /**
   * Registers a reader, called whenever the history changes.
   *
   * @param {Function} listener - Function to call.
   * @returns {() => void} Unsubscribe function (no-op when the listener was unknown).
   */
  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Calls every reader, each one guarded on its own.
   *
   * @returns {void}
   */
  notify() {
    this.listeners.forEach((listener) => {
      try {
        listener(this);
      } catch (error) {
        console.warn('[NotificationHistory] A reader failed.', error);
      }
    });
  }

  /**
   * Records one accepted notification at the front of the history.
   *
   * The oldest entry falls off once `NOTIFICATION_HISTORY_LIMIT` is reached. A missing type is
   * refused: a notification without a kind could not be filtered by the journal.
   *
   * @param {object} entry - Notification values (see `NotificationCenter.push`).
   * @param {string} entry.type - Notification type (`collection`, `experience`, ...).
   * @param {string} [entry.variant] - Visual variant (`default`, `complete`, `level`).
   * @param {string} [entry.badge] - Short value shown above the title (e.g. "+15 XP").
   * @param {string} [entry.title] - Main line.
   * @param {string} [entry.message] - Secondary line.
   * @param {number|null} [entry.progress] - Completion ratio (0-1), when the notification had one.
   * @param {Array<object>} [entry.cards] - Display cards (friend-pick booster), saved as shown.
   * @returns {object|null} The stored entry, or null when the type was unusable.
   */
  record(entry = {}) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const type = cleanText(entry.type).trim();
    if (type === '') return null;

    this.load();
    const stored = NotificationHistory.normalize({ ...entry, type, at: new Date().toISOString() });
    this.entries.unshift(stored);
    if (this.entries.length > NOTIFICATION_HISTORY_LIMIT) {
      this.entries.length = NOTIFICATION_HISTORY_LIMIT;
    }
    this.persistNow();
    this.notify();
    return { ...stored };
  }

  /**
   * Returns the recorded notifications, newest first, optionally filtered by type.
   *
   * @param {string} [type='all'] - `all` for every type, or one `NOTIFICATION_TYPES` value.
   * @returns {Array<object>} Copies of the entries, safe for the caller to keep.
   */
  getEntries(type = 'all') {
    this.load();
    const wanted = typeof type === 'string' && type.trim() !== '' ? type.trim() : 'all';
    const filtered =
      wanted === 'all'
        ? this.entries
        : this.entries.filter((entry) => entry.type === wanted);
    return filtered.map((entry) => ({ ...entry }));
  }

  /**
   * Empties the history (kept for tests and a future reset button).
   *
   * @returns {void}
   */
  clear() {
    this.load();
    this.entries = [];
    this.persistNow();
    this.notify();
  }
}

/** Shared instance: `NotificationCenter` writes, the settings journal reads. */
export const notificationHistory = new NotificationHistory();

export default notificationHistory;
