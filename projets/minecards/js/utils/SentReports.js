/**
 * SentReports - The reports this browser sent, kept so the player can see them again.
 *
 * Reference: `js/business/ReportManager.js` (which sends and refreshes them),
 * `js/UI/views/SettingsView.js` (the list of the "Error report" panel) and
 * `js/UI/components/ErrorPopup.js` (which records a blocking report).
 *
 * WHY IT EXISTS
 * A report leaves the page: the player gets a code, and nothing on their side remembers it. This
 * store keeps the last few codes with their kind and their date, so the settings panel can list
 * "what I sent" without asking the worker first, and the list is still there after a reload or an
 * offline session.
 *
 * WHAT IT HOLDS
 * `code`, `type` (`state` or `error`), `sentAt` (ISO) and `status` (`sent`, `pending` or `done`).
 * Never the report text, never the note: those live on the server, and this browser only needs the
 * reference to them.
 *
 * The list is a cache, not a source of truth: a code the worker does not know simply keeps the
 * status it was stored with.
 */

/** Prefix of the key of one account's list in `localStorage`. */
const STORAGE_KEY = 'minecards.sentReports';

/**
 * Key of the list older releases wrote, one for the whole browser.
 *
 * It is dropped as soon as an account is bound: the codes it holds belong to whoever used this
 * browser before, and another person must not read them.
 */
const LEGACY_STORAGE_KEY = STORAGE_KEY;

/** Account whose list is read and written; empty while no account is bound. */
let activeAccount = '';

/** Oldest entries dropped above this count. */
const MAX_ENTRIES = 20;

/** Kinds a report can have (`userreport.type` of the worker). */
export const REPORT_TYPES = Object.freeze({ STATE: 'state', ERROR: 'error' });

/**
 * Statuses displayed beside a report.
 *
 * `sent` is what the page knows alone (the worker never answered about it); `pending` and `done`
 * come from the worker.
 */
export const REPORT_STATUS = Object.freeze({ SENT: 'sent', PENDING: 'pending', DONE: 'done' });

/**
 * Binds the store to one account.
 *
 * The list is per account: the codes of a player are not shown to the next person who signs in on
 * the same browser. The first binding also drops the list of older releases, which had no account.
 *
 * @param {string|null|undefined} uuid - Account identifier, empty to unbind.
 * @returns {void}
 */
export function setSentReportsAccount(uuid) {
  const next = typeof uuid === 'string' ? uuid.trim() : '';
  if (next !== '' && next !== activeAccount) dropLegacyList();
  activeAccount = next;
}

/**
 * Drops the unscoped list of older releases, if it is still there.
 *
 * @returns {void}
 */
function dropLegacyList() {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch (error) {
    // An unreachable storage only keeps a list nobody reads any more.
    console.warn('[SentReports] The list of the previous release could not be dropped.', error);
  }
}

/**
 * Returns the key of the bound account's list.
 *
 * @returns {string} The key, empty while no account is bound.
 */
function storageKey() {
  return activeAccount === '' ? '' : `${STORAGE_KEY}.${activeAccount}`;
}

/**
 * Checks one stored entry.
 *
 * A hand-edited or half-written entry is dropped instead of breaking the list: one bad code must
 * not hide the others.
 *
 * @param {unknown} entry - Candidate entry.
 * @returns {boolean} True when the entry can be displayed.
 */
function isValidEntry(entry) {
  return (
    Boolean(entry) &&
    typeof entry === 'object' &&
    typeof entry.code === 'string' &&
    entry.code.trim() !== '' &&
    typeof entry.sentAt === 'string'
  );
}

/**
 * Reads the stored list.
 *
 * @returns {Array<{code: string, type: string, sentAt: string, status: string}>} The entries, newest
 *   first, empty when no account is bound, when the storage refuses or when it holds something
 *   else.
 */
export function getSentReports() {
  const key = storageKey();
  if (key === '') return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isValidEntry) : [];
  } catch (error) {
    console.warn('[SentReports] The sent reports could not be read.', error);
    return [];
  }
}

/**
 * Writes the list back.
 *
 * @param {Array<object>} entries - Entries to store.
 * @returns {void}
 */
function writeSentReports(entries) {
  const key = storageKey();
  if (key === '') return;
  try {
    localStorage.setItem(key, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch (error) {
    // A refused write (private mode, full storage) only costs the list: the report itself is sent.
    console.warn('[SentReports] The sent reports could not be saved.', error);
  }
}

/**
 * Records one sent report at the top of the list.
 *
 * The same code is never stored twice: pressing "send" again on a report the worker already knows
 * answers the SAME code, which updates the entry instead of adding a copy.
 *
 * @param {object} options - Report to record.
 * @param {string} options.code - Code the worker answered.
 * @param {string} [options.type='state'] - `state` or `error`.
 * @param {string} [options.status='sent'] - Status the page knows.
 * @param {string} [options.account] - Account that sent it, bound before the entry is written.
 * @returns {Array<object>} The updated list.
 */
export function recordSentReport({
  code,
  type = REPORT_TYPES.STATE,
  status = REPORT_STATUS.SENT,
  account = '',
} = {}) {
  if (typeof account === 'string' && account.trim() !== '') setSentReportsAccount(account);
  const text = typeof code === 'string' ? code.trim() : '';
  if (text === '') return getSentReports();

  const entries = getSentReports().filter((entry) => entry.code !== text);
  entries.unshift({
    code: text,
    type: type === REPORT_TYPES.ERROR ? REPORT_TYPES.ERROR : REPORT_TYPES.STATE,
    sentAt: new Date().toISOString(),
    status: Object.values(REPORT_STATUS).includes(status) ? status : REPORT_STATUS.SENT,
  });
  writeSentReports(entries);
  // Read back: the storage is the truth, and a write it refused leaves the list as it was.
  return getSentReports();
}

/**
 * Applies the statuses the worker answered.
 *
 * A report the worker does not list keeps what the page stored, and a status the page does not know
 * is ignored: the list never shows a word it cannot translate.
 *
 * @param {Array<{code?: string, done?: unknown, status?: unknown}>} remoteReports - Answer of the
 *   "my reports" route.
 * @returns {Array<object>} The updated list.
 */
export function applyRemoteStatuses(remoteReports) {
  const entries = getSentReports();
  if (entries.length === 0) return entries;
  const statuses = new Map();

  (Array.isArray(remoteReports) ? remoteReports : []).forEach((remote) => {
    const code = typeof remote?.code === 'string' ? remote.code.trim() : '';
    if (code === '') return;
    if (remote.done === true || remote.status === 'done') {
      statuses.set(code, REPORT_STATUS.DONE);
    } else if (remote.done === false || remote.status === 'pending' || remote.status === 'sent') {
      statuses.set(code, REPORT_STATUS.PENDING);
    }
  });

  if (statuses.size === 0) return entries;
  const updated = entries.map((entry) =>
    statuses.has(entry.code) ? { ...entry, status: statuses.get(entry.code) } : entry
  );
  writeSentReports(updated);
  return updated;
}
