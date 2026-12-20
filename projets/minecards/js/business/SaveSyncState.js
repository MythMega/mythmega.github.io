/**
 * SaveSyncState - Device-local date of the online save last synchronized.
 *
 * Reference: `SaveSyncManager` (upload/download), `AutosaveManager` (automatic upload) and
 * `js/app.js` (the check made once the boot finished).
 *
 * WHY IT EXISTS
 *   Two devices can hold different saves. To tell whether the online save of the account is
 *   NEWER than the one this device synced with, the device must remember the exact date the
 *   worker returned the last time it accepted our save (or the date of the save we loaded).
 *   That date is the server's `saved_at` (`YYYY-MM-DD HH:MM:SS`, UTC), kept byte for byte, so
 *   comparing it with the next `GET /saves/last` answer needs no time-zone conversion.
 *
 * STORAGE
 *   The marker lives in `localStorage`, ONE key per account UUID:
 *   `minecard-savesync-<uuid>` -> `{ savedAt, declinedSavedAt }`.
 *   It is deliberately NOT part of the `.save` file: it describes what THIS device knows about
 *   the online backup, not a game value, and loading a remote save on another device must not
 *   carry the old synchronization state along.
 *
 *   `savedAt`          the date of the last save this device uploaded or loaded.
 *   `declinedSavedAt`  the remote date the player refused to load at boot: the same remote save
 *                      is not offered again on every refresh, while a NEWER upload (another date)
 *                      still is. Both are cleared as soon as the device uploads or loads a save.
 */

/** Prefix of the per-account local synchronization state key. */
export const SAVE_SYNC_STATE_STORAGE_PREFIX = 'minecard-savesync-';

/**
 * Builds the local storage key of one account.
 *
 * @param {unknown} uuid - Account UUID.
 * @returns {string} The key, or an empty string when the UUID is unusable.
 */
export function getSaveSyncStorageKey(uuid) {
  const normalized = typeof uuid === 'string' ? uuid.trim().toLowerCase() : '';
  return normalized === '' ? '' : `${SAVE_SYNC_STATE_STORAGE_PREFIX}${normalized}`;
}

/**
 * Parses a worker timestamp (`YYYY-MM-DD HH:MM:SS`, UTC) to milliseconds.
 *
 * The format is the one written by the worker's `datetime('now')`. Both a space and a `T` are
 * accepted, and the seconds are optional, so an older or slightly different representation still
 * compares on the same UTC scale.
 *
 * @param {unknown} value - Stored timestamp.
 * @returns {number|null} UTC milliseconds, or null when the value is not a timestamp.
 */
export function parseSyncTimestamp(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const match = text.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/
  );
  if (!match) return null;
  const [, year, month, day, hour, minute, second = '0'] = match;
  const parts = [Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)];
  const ms = Date.UTC(...parts);
  if (!Number.isFinite(ms)) return null;
  // `Date.UTC` silently rolls impossible dates over (February 31st becomes March 3rd): compare
  // the components back so a corrupted marker is rejected instead of moving the reference date.
  const date = new Date(ms);
  const normalized = [
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
  ];
  return normalized.every((part, index) => part === parts[index]) ? ms : null;
}

/**
 * Tells whether one server timestamp is strictly newer than another.
 *
 * @param {unknown} candidate - Timestamp to test (the remote save's date).
 * @param {unknown} reference - Timestamp already known locally.
 * @returns {boolean} True when `candidate` is a valid timestamp newer than `reference`.
 */
export function isNewerSyncTimestamp(candidate, reference) {
  const candidateMs = parseSyncTimestamp(candidate);
  const referenceMs = parseSyncTimestamp(reference);
  if (candidateMs === null || referenceMs === null) return false;
  return candidateMs > referenceMs;
}

/**
 * Decides what the boot check must do with the online save date it just read.
 *
 * Rules, in order:
 *   1. no online save or an unreadable remote date: nothing to do;
 *   2. no local reference yet: adopt the remote date silently (the dates cannot be compared, and
 *      loading an older remote save over newer local progress would lose it);
 *   3. the remote date is not strictly newer than the local reference: nothing to do;
 *   4. that exact remote date was already refused: do not ask again;
 *   5. otherwise: offer to load the remote save.
 *
 * @param {{exists?: boolean, savedAt?: string|null}|null} last - Answer of `getLastSaveDate()`.
 * @param {{savedAt?: string|null, declinedSavedAt?: string|null}} [state] - Local marker.
 * @returns {{action: 'none'|'adopt'|'offer', savedAt: string|null}} The decision.
 */
export function decideOnlineSaveCheck(last, state = {}) {
  const remoteSavedAt = typeof last?.savedAt === 'string' ? last.savedAt : null;
  if (last?.exists !== true || parseSyncTimestamp(remoteSavedAt) === null) {
    return { action: 'none', savedAt: null };
  }
  const localSavedAt = typeof state?.savedAt === 'string' ? state.savedAt : null;
  if (parseSyncTimestamp(localSavedAt) === null) {
    return { action: 'adopt', savedAt: remoteSavedAt };
  }
  if (!isNewerSyncTimestamp(remoteSavedAt, localSavedAt)) {
    return { action: 'none', savedAt: null };
  }
  if (state?.declinedSavedAt === remoteSavedAt) {
    return { action: 'none', savedAt: null };
  }
  return { action: 'offer', savedAt: remoteSavedAt };
}

/**
 * Reads the synchronization state of one account, without ever throwing.
 *
 * @param {unknown} uuid - Account UUID.
 * @returns {{savedAt: string|null, declinedSavedAt: string|null}} The stored dates.
 */
export function readSaveSyncState(uuid) {
  const empty = { savedAt: null, declinedSavedAt: null };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return empty;
    const key = getSaveSyncStorageKey(uuid);
    if (key === '') return empty;
    const raw = window.localStorage.getItem(key);
    if (typeof raw !== 'string' || raw === '') return empty;
    const payload = JSON.parse(raw);
    return {
      savedAt:
        parseSyncTimestamp(payload?.savedAt) !== null ? String(payload.savedAt) : null,
      declinedSavedAt:
        parseSyncTimestamp(payload?.declinedSavedAt) !== null
          ? String(payload.declinedSavedAt)
          : null,
    };
  } catch (error) {
    return empty;
  }
}

/**
 * Writes the synchronization state of one account, without ever throwing.
 *
 * A browser that refuses `localStorage` (private window, full quota) simply keeps the previous
 * value: the online backup keeps working, only the "newer save" offer loses its marker.
 *
 * @param {unknown} uuid - Account UUID.
 * @param {{savedAt?: unknown, declinedSavedAt?: unknown}} state - Dates to store.
 * @returns {boolean} True when the state reached the storage.
 */
export function writeSaveSyncState(uuid, state = {}) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const key = getSaveSyncStorageKey(uuid);
    if (key === '') return false;
    const payload = {
      savedAt: parseSyncTimestamp(state?.savedAt) !== null ? String(state.savedAt) : null,
      declinedSavedAt:
        parseSyncTimestamp(state?.declinedSavedAt) !== null
          ? String(state.declinedSavedAt)
          : null,
    };
    window.localStorage.setItem(key, JSON.stringify(payload));
    return true;
  } catch (error) {
    console.warn('[SaveSyncState] The local sync date could not be saved.', error);
    return false;
  }
}

/**
 * Records the exact server date of a save this device just uploaded or loaded.
 *
 * @param {unknown} uuid - Owner of the save.
 * @param {unknown} savedAt - Server timestamp (`saved_at`) taken into account for that save.
 * @returns {boolean} True when the date was stored.
 */
export function recordSyncedSave(uuid, savedAt) {
  if (parseSyncTimestamp(savedAt) === null) return false;
  return writeSaveSyncState(uuid, { savedAt: String(savedAt), declinedSavedAt: null });
}

/**
 * Remembers that the player refused to load a NEWER remote save.
 *
 * The remote date is remembered so the same remote save is not offered again at every refresh.
 * The baseline (`savedAt`) is left untouched: the next automatic upload overwrites the remote
 * save, and its answer becomes the new baseline.
 *
 * @param {unknown} uuid - Account UUID.
 * @param {unknown} savedAt - Remote timestamp the player refused.
 * @returns {boolean} True when the refusal was stored.
 */
export function recordDeclinedRemoteSave(uuid, savedAt) {
  if (parseSyncTimestamp(savedAt) === null) return false;
  const state = readSaveSyncState(uuid);
  return writeSaveSyncState(uuid, {
    savedAt: state.savedAt,
    declinedSavedAt: String(savedAt),
  });
}

/** Default export of the pure helpers, for callers that import a single object. */
export default {
  SAVE_SYNC_STATE_STORAGE_PREFIX,
  getSaveSyncStorageKey,
  parseSyncTimestamp,
  isNewerSyncTimestamp,
  decideOnlineSaveCheck,
  readSaveSyncState,
  writeSaveSyncState,
  recordSyncedSave,
  recordDeclinedRemoteSave,
};
