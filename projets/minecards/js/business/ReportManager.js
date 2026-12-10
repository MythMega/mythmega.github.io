/**
 * ReportManager - Sends a "state report" to the worker, and quotes the code it answers.
 *
 * Reference: `js/utils/Diagnostics.js` (the runtime snapshot), `js/utils/ErrorReporter.js` (the
 * console history, info lines included), `js/utils/ErrorLog.js` (the incidents of this release),
 * `js/UI/views/SettingsView.js` (the button) and `src/reportService.ts` of the worker.
 *
 * WHY IT EXISTS
 * Some problems never throw: a stylesheet that hides a button under the overlay, a view that opens
 * empty, a screen that looks wrong on one browser. Nothing is reported, the player has nothing to
 * quote, and the conversation starts at "it does not work here". This manager sends what the game
 * knows about ITSELF - the visible view, the browser, the device, the graphics stack, the storage,
 * the last console lines (INFO and errors alike) and the incidents of the release - as one text the
 * developer can read.
 *
 * ONE REPORT, ONE CODE
 * The worker answers a 16-character code, which the player can quote and the administrator finds in
 * the `userreport` table. Sending the same report twice returns the SAME code (`created: false`):
 * the worker deduplicates on the account, the type and the text, so pressing the button again never
 * stores a second copy.
 *
 * THE NOTE
 * The player can add a few words of their own (`NOTE_MAX_CHARS`), sent beside the text and stored
 * in its own column: the report itself is never edited by the player.
 *
 * WHAT IT NEVER SENDS
 * The report is a text, capped at the size the worker accepts. The publication code (the 16
 * alphanumeric characters every private route authenticates with) is masked before it leaves the
 * page: a console line that happened to print it cannot leak it into a shared report.
 */

import accountManager from './AccountManager.js';
import socialManager, { SOCIAL_API_BASE_URL } from './SocialManager.js';
import { withApiEnvironment } from '../utils/ApiEnvironment.js';
import { collectDiagnostics } from '../utils/Diagnostics.js';
import { getConsoleHistory } from '../utils/ErrorReporter.js';
import { errorLog } from '../utils/ErrorLog.js';
import {
  REPORT_STATUS,
  REPORT_TYPES,
  applyRemoteStatuses,
  recordSentReport,
  setSentReportsAccount,
} from '../utils/SentReports.js';

/** Route creating a report. */
const REPORT_ENDPOINT = '/reports';

/** Route listing the reports of one account, with their status. */
const MY_REPORTS_ENDPOINT = '/reports/mine';

/** Kind the worker stores for a state report (`userreport.type`). */
const STATE_REPORT_TYPE = REPORT_TYPES.STATE;

/** Kind the worker stores for a blocking error. */
const ERROR_REPORT_TYPE = REPORT_TYPES.ERROR;

/** Largest text the worker accepts, in bytes (it answers 413 above). */
const REPORT_MAX_BYTES = 64000;

/**
 * Largest note the worker accepts, in characters.
 *
 * Mirrors `MAX_NOTE_CHARS` of `src/reportService.ts` and the `CHECK` of
 * `sql/schema/17-user-report-note.sql`: the field is capped there too, this is the last guard before
 * the request leaves the page.
 */
const NOTE_MAX_CHARS = 250;

/** Console lines embedded at most, newest last. The text is capped anyway. */
const CONSOLE_LINES_IN_REPORT = 60;

/** Mask written instead of a publication code found in a log line. */
const MASKED_CODE = '[code]';

/**
 * Returns the size of a text once encoded, in bytes.
 *
 * @param {string} text - Text to measure.
 * @returns {number} The size, in UTF-8 bytes.
 */
function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

/**
 * Masks the publication codes a log line may contain.
 *
 * `auth_code` is 16 uppercase alphanumeric characters, like the report codes themselves: masking
 * every candidate keeps the secret of the account out of a text that is meant to be shared.
 *
 * @param {string} text - Raw line.
 * @returns {string} The line, without publication codes.
 */
function maskCodes(text) {
  return String(text ?? '').replace(/\b[A-Z0-9]{16}\b/g, MASKED_CODE);
}

/**
 * Writes one `label: value` line, skipping the empty values.
 *
 * @param {string[]} lines - Destination lines.
 * @param {string} label - Field name.
 * @param {unknown} value - Field value.
 * @returns {void}
 */
function push(lines, label, value) {
  if (value === null || value === undefined || value === '') return;
  lines.push(`${label}: ${value}`);
}

/**
 * Writes the release and the incidents of the error log.
 *
 * @param {string[]} lines - Destination lines.
 * @returns {void}
 */
function pushIncidents(lines) {
  let entries = [];
  let release = { id: null, version: null };
  try {
    entries = errorLog.getEntries();
    release = errorLog.getRelease();
  } catch (error) {
    lines.push('Error log: unreadable');
    return;
  }

  lines.push('');
  lines.push('--- Error log ---');
  push(lines, 'Release', release.version ?? `id ${release.id ?? 'unknown'}`);
  if (entries.length === 0) {
    lines.push('No incident recorded.');
    return;
  }
  entries.forEach((entry) => {
    const details = entry.details ? ` | ${entry.details}` : '';
    lines.push(
      `[${entry.severity}] ${entry.code} ${maskCodes(entry.message)} (${entry.source}, ` +
        `${entry.count}x, ${entry.at})${maskCodes(details)}`
    );
  });
}

/**
 * Builds the text of a state report.
 *
 * @param {object} options - Report options.
 * @param {object|null} options.diagnostics - Snapshot of `collectDiagnostics()`.
 * @param {Array<{at: string, level: string, text: string}>} options.history - Console history.
 * @returns {string} The plain-text report.
 */
function buildStateReportText({ diagnostics, history }) {
  const lines = ['=== MineCards state report ==='];
  const game = diagnostics?.game;
  const browser = diagnostics?.browser;
  const os = diagnostics?.os;
  const device = diagnostics?.device;
  const graphics = diagnostics?.graphics;
  const storage = diagnostics?.storage;
  const shell = diagnostics?.shell;

  push(lines, 'Captured', new Date().toISOString());
  push(lines, 'Page', game?.url);
  push(lines, 'Language', game?.language);
  push(lines, 'Mirrored language', game?.mirroredLanguage);
  push(lines, 'Theme', game?.theme);
  push(lines, 'Visible views', game?.views?.length ? game.views.join(', ') : null);
  push(lines, 'Boot overlay present', game ? String(game.bootOverlay) : null);

  if (browser) {
    lines.push('');
    lines.push('--- Browser ---');
    push(lines, 'Browser', `${browser.name} ${browser.version ?? ''}`.trim());
    push(lines, 'Engine', browser.engine);
    push(lines, 'OS', `${os?.name ?? '?'} ${os?.version ?? ''}`.trim());
    push(lines, 'Language', browser.language);
    push(lines, 'Online', browser.online);
    push(lines, 'Timezone', diagnostics.timezone);
    push(lines, 'User agent', browser.userAgent);
  }

  if (device) {
    lines.push('');
    lines.push('--- Device ---');
    push(lines, 'Viewport', `${device.viewport} @${device.devicePixelRatio}x`);
    push(lines, 'Screen', `${device.screen} (${device.colorDepth} bits)`);
    push(lines, 'Touch', device.touch);
    push(lines, 'Cores', device.hardwareConcurrency);
    push(lines, 'Memory (GB)', device.deviceMemory);
    push(
      lines,
      'Network',
      device.connection
        ? `${device.connection.effectiveType ?? '?'}, ${device.connection.downlink ?? '?'} Mb/s, ${device.connection.rtt ?? '?'} ms, saveData ${device.connection.saveData ?? '?'}`
        : null
    );
    push(lines, 'Reduced motion', device.reducedMotion);
    push(lines, 'Dark mode', device.darkMode);
    push(lines, 'Platform', device.platform);
  }

  if (graphics) {
    lines.push('');
    lines.push('--- Graphics ---');
    push(lines, 'WebGL', graphics.webgl);
    push(lines, 'WebGL 2', graphics.webgl2);
    push(lines, 'Software rendering', graphics.software);
    push(lines, 'Vendor', graphics.vendor);
    push(lines, 'Renderer', graphics.renderer);
    push(lines, 'GL version', graphics.version);
    push(lines, 'Max texture size', graphics.maxTextureSize);
    push(lines, 'Probe error', graphics.error);
  }

  if (storage) {
    lines.push('');
    lines.push('--- Storage ---');
    push(lines, 'Usage (MB)', storage.usage === null ? null : Math.round(storage.usage / 1048576));
    push(lines, 'Quota (MB)', storage.quota === null ? null : Math.round(storage.quota / 1048576));
    push(lines, 'Persistent', storage.persisted);
  }

  if (shell) {
    lines.push('');
    lines.push('--- Shell ---');
    push(lines, 'Service worker', shell.serviceWorker);
    push(lines, 'Controlled by the worker', shell.controller);
    push(lines, 'Caches', shell.caches?.length ? shell.caches.join(', ') : null);
  }

  pushIncidents(lines);

  lines.push('');
  lines.push('--- Recent console ---');
  if (history.length === 0) {
    lines.push('No console line kept.');
  } else {
    history.forEach((line) => {
      lines.push(`${line.at} ${line.level} ${maskCodes(line.text)}`);
    });
  }

  return lines.join('\n');
}

class ReportManager {
  /**
   * Sends one report of one kind and returns the code the worker answered.
   *
   * Both kinds share this path on purpose: the headers (including the test database), the refusal
   * handling and the deduplication are the same, and only the text and the `type` differ.
   *
   * @param {object} options - Report to send.
   * @param {string} options.type - `state` or `error`.
   * @param {string} options.text - The report itself.
   * @param {string} [options.note=''] - The player's own words, optional.
   * @returns {Promise<{code: string, created: boolean}>} The code quoting the report.
   * @throws {Error} When there is no account, no publication code, or the worker refuses.
   */
  async sendReport({ type, text, note = '' }) {
    const uuid = (await accountManager.getUuid()) ?? '';
    if (uuid === '') throw new Error('The account does not exist yet.');

    const authCode = await socialManager.ensureAuthCode();
    if (!authCode) throw new Error('The account has no publication code.');

    const headers = withApiEnvironment({ 'Content-Type': 'application/json' });
    const response = await fetch(`${SOCIAL_API_BASE_URL}${REPORT_ENDPOINT}`, {
      method: 'POST',
      cache: 'no-store',
      headers,
      body: JSON.stringify({
        uuid,
        auth_code: authCode,
        type: type === ERROR_REPORT_TYPE ? ERROR_REPORT_TYPE : STATE_REPORT_TYPE,
        text: String(text ?? '').slice(0, REPORT_MAX_BYTES),
        note: String(note ?? '').trim().slice(0, NOTE_MAX_CHARS),
      }),
    });

    const answer = await response.json().catch(() => null);
    if (!response.ok || !answer || typeof answer.code !== 'string') {
      const reason = answer && typeof answer.error === 'string' ? answer.error : `HTTP ${response.status}`;
      throw new Error(`The report was refused: ${reason}`);
    }

    // The list of the settings panel is filled as soon as a code exists, whichever screen sent it.
    // It is bound to the sending account, so the next person on this browser reads an empty list.
    recordSentReport({ code: answer.code, type, status: REPORT_STATUS.SENT, account: uuid });
    return { code: answer.code, created: answer.created === true };
  }

  /**
   * Sends a blocking error to the worker, so the failure is stored before the dialog is closed.
   *
   * The text is the one the dialog already shows: it carries the code, the stack and the runtime
   * snapshot, so the administrator reads exactly what the player copies.
   *
   * @param {object} report - Report built by `createErrorReport()`.
   * @returns {Promise<{code: string, created: boolean}>} The code quoting the report.
   * @throws {Error} When there is no account, no publication code, or the worker refuses.
   */
  async sendErrorReport(report) {
    if (!report || typeof report !== 'object') throw new Error('There is no report to send.');
    const text = typeof report.text === 'string' ? report.text : '';
    if (text === '') throw new Error('The report is empty.');
    const answer = await this.sendReport({ type: ERROR_REPORT_TYPE, text });
    console.info(`[ReportManager] Error report sent (${answer.code}).`);
    return answer;
  }

  /**
   * Reads the reports of this account from the worker, with their status.
   *
   * Called when the player opens the "Error report" panel: the list the page already holds is
   * shown at once, and the answer refreshes the statuses. A route the worker does not serve yet
   * answers 404: the stored list is returned unchanged and no error is raised, because an unknown
   * status is not a failure the player can act on.
   *
   * @returns {Promise<Array<{code: string, type: string, sentAt: string, status: string}>>} The
   *   refreshed list.
   * @throws {Error} When there is no account, no publication code, or the worker refuses.
   */
  async fetchSentReports() {
    const uuid = (await accountManager.getUuid()) ?? '';
    setSentReportsAccount(uuid);
    if (uuid === '') return applyRemoteStatuses([]);

    const authCode = await socialManager.ensureAuthCode();
    if (!authCode) return applyRemoteStatuses([]);

    const query =
      `?uuid=${encodeURIComponent(uuid)}&auth_code=${encodeURIComponent(authCode)}`;
    const response = await fetch(`${SOCIAL_API_BASE_URL}${MY_REPORTS_ENDPOINT}${query}`, {
      method: 'GET',
      cache: 'no-store',
      headers: withApiEnvironment(),
    });

    if (response.status === 404) {
      // The route is not deployed yet: the page keeps the statuses it stored and says nothing.
      console.info('[ReportManager] The worker does not list the reports of an account yet.');
      return applyRemoteStatuses([]);
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const answer = await response.json().catch(() => null);
    const reports = Array.isArray(answer?.reports) ? answer.reports : [];
    return applyRemoteStatuses(reports);
  }

  /**
   * Builds and sends the state report of the running page.
   *
   * The console history is trimmed until the text fits what the worker accepts, so a page that
   * logged a storm still produces a report instead of a 413.
   *
   * @param {string} [note=''] - The player's own words, optional and capped at `NOTE_MAX_CHARS`.
   * @returns {Promise<{code: string, created: boolean}>} The code quoting the report.
   * @throws {Error} When there is no account, no publication code, or the worker refuses.
   */
  async sendStateReport(note = '') {
    let diagnostics = null;
    try {
      diagnostics = await collectDiagnostics();
    } catch (error) {
      console.warn('[ReportManager] The diagnostics could not be read.', error);
    }

    const history = getConsoleHistory().slice(-CONSOLE_LINES_IN_REPORT);
    let text = buildStateReportText({ diagnostics, history });
    // The tail of the console is the most recent, so the oldest lines are dropped first.
    while (byteLength(text) > REPORT_MAX_BYTES && history.length > 0) {
      history.shift();
      text = buildStateReportText({ diagnostics, history });
    }
    if (byteLength(text) > REPORT_MAX_BYTES) text = text.slice(0, REPORT_MAX_BYTES);

    const answer = await this.sendReport({ type: STATE_REPORT_TYPE, text, note });
    console.info(`[ReportManager] State report sent (${answer.code}).`);
    return answer;
  }
}

/** Shared instance: the settings screen sends, nothing else uses it. */
const reportManager = new ReportManager();

export default reportManager;
