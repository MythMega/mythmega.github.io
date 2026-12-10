/**
 * reports.js - the admin page reading the player reports stored by the worker
 * (`src/reportService.ts`: `POST /reports`, `GET /admin/reports`, `GET /admin/reports/one`,
 * `POST /admin/reports/done`).
 *
 * TWO DOORS, BOTH REQUIRED
 *   1. `tools/yearly_recap.key`: the worker's administration key, the same git-ignored file
 *      `tools/yearly_recap.bat` sends. A deployed copy of the site has no such file, so the page
 *      refuses to open there instead of showing a form nobody could satisfy.
 *   2. the administrator password, checked against its SHA-256 exactly like `admin/index.html`.
 *      There is NO local bypass here: this page shows other players' identifiers, nicknames and
 *      logs, so the password is not a convenience gate but the only thing in front of them.
 *
 * THE DATABASE
 * `settings/config.json` carries `env`, the same rule as the game and `tools/yearly_recap.bat`:
 * `test` sends `X-Minecard-Env: test` and reads the disposable database. That value is the DEFAULT
 * of the base selector of the header; picking the other base reloads the list on it, so one page
 * reads both, and the counts beside the title always name the base they were read from.
 *
 * THE TWO LISTS
 *   pending: loaded on unlock and after every change;
 *   done: loaded ONLY when its tab is opened, 20 per page (the worker paginates).
 */

import { checkAdminPassword } from './admin-password.js';

/** Base URL of the worker, shared with the game (`js/business/SocialManager.js`). */
const API_BASE_URL = 'https://minecard-backend.jordanmorindev.workers.dev';

/** New-issue page of the project, pre-filled from the report displayed in the dialog. */
const ISSUE_NEW_URL = 'https://github.com/MythMega/mythmega.github.io/issues/new';

/** Administration key of the worker, relative to this page. Git-ignored: never deployed. */
const ADMIN_KEY_PATH = '../tools/yearly_recap.key';

/** Game configuration, read for the environment only. */
const CONFIG_PATH = '../settings/config.json';

/** Labels of the two report types. */
const TYPE_LABELS = Object.freeze({ state: 'État', error: 'Erreur' });

/** Statuses the worker answers when the key is absent, wrong or unconfigured. */
const KEY_STATUSES = new Set([401, 403, 503]);

/** State of the page. */
const state = {
  /** @type {string} Key read in `tools/yearly_recap.key`, sent as `x-admin-key`. */
  key: '',
  /** @type {'prod'|'test'} Database selected by `settings/config.json`. */
  env: 'prod',
  /** @type {'pending'|'done'} Tab currently displayed. */
  tab: 'pending',
  /** @type {number} Current page, 1-based. */
  page: 1,
  /** @type {number} Number of pages of the current list. */
  pages: 0,
  /** @type {number} Reports in the current list, all pages together. */
  total: 0,
  /** @type {object|null} Report displayed in the dialog. */
  report: null,
};

/** True while a list request runs (a second click must not race the first). */
let loading = false;

/** Page elements, resolved once. */
const elements = {
  denied: document.getElementById('denied'),
  deniedText: document.getElementById('denied-text'),
  lock: document.getElementById('lock'),
  lockForm: document.getElementById('lock-form'),
  lockInput: document.getElementById('lock-input'),
  lockSubmit: document.getElementById('lock-submit'),
  lockFeedback: document.getElementById('lock-feedback'),
  app: document.getElementById('app'),
  keyStatus: document.getElementById('key-status'),
  envSelect: document.getElementById('env-select'),
  feedback: document.getElementById('feedback'),
  list: document.getElementById('list'),
  empty: document.getElementById('empty'),
  pager: document.getElementById('pager'),
  pageLabel: document.getElementById('page-label'),
  prev: document.getElementById('prev'),
  next: document.getElementById('next'),
  refresh: document.getElementById('refresh'),
  lockAgain: document.getElementById('lock-again'),
  dialog: document.getElementById('report-dialog'),
  dialogTitle: document.getElementById('report-dialog-title'),
  dialogMeta: document.getElementById('report-dialog-meta'),
  dialogText: document.getElementById('report-dialog-text'),
  dialogNote: document.getElementById('report-dialog-note'),
  dialogAvatar: document.querySelector('[data-detail-avatar]'),
  dialogInitial: document.querySelector('[data-detail-initial]'),
  dialogPhoto: document.querySelector('[data-detail-photo]'),
  dialogBack: document.getElementById('dialog-back'),
  dialogClose: document.getElementById('dialog-close'),
  dialogDownload: document.getElementById('dialog-download'),
  dialogIssue: document.getElementById('dialog-issue'),
  dialogDone: document.getElementById('dialog-done'),
};

/**
 * Writes a message in the page feedback line.
 *
 * @param {string} message - Message to display (empty hides the line).
 * @param {'info'|'error'} [tone='info'] - Tone of the line.
 * @returns {void}
 */
function setFeedback(message, tone = 'info') {
  elements.feedback.hidden = message === '';
  elements.feedback.textContent = message;
  elements.feedback.dataset.tone = tone;
}

/**
 * Writes a message under the password field.
 *
 * @param {string} message - Message to display (empty hides the line).
 * @returns {void}
 */
function setLockFeedback(message) {
  elements.lockFeedback.hidden = message === '';
  elements.lockFeedback.textContent = message;
}

/**
 * Hides everything and explains why the page cannot be used.
 *
 * @param {string} reason - Sentence shown above the explanation.
 * @returns {void}
 */
function denyPage(reason) {
  elements.lock.hidden = true;
  elements.app.hidden = true;
  if (elements.dialog.open) elements.dialog.close();
  elements.denied.hidden = false;
  elements.deniedText.textContent = reason;
}

/**
 * Reads the administration key from the git-ignored file of `tools/`.
 *
 * Its content IS the `x-admin-key` header the worker expects, so it is fetched as text.
 *
 * @returns {Promise<string>} The key, trimmed.
 * @throws {Error} When the file is absent, empty or is not a key.
 */
async function readAdminKey() {
  const response = await fetch(ADMIN_KEY_PATH, { cache: 'no-store' }).catch(() => null);
  const text = response?.ok ? (await response.text()).trim() : '';
  // A static host answers its own 404 PAGE for a missing file, sometimes with a 200: a key is a
  // token, so any markup, whitespace or absurd length means "not this file".
  if (!/^[^\s<>"]{16,128}$/.test(text)) {
    throw new Error(
      "La clé d'administration locale (tools/yearly_recap.key) est introuvable : cette page n'existe qu'en local."
    );
  }
  return text;
}

/**
 * Reads the database the page must work on. Only an explicit `test` selects the disposable one.
 *
 * @returns {Promise<'prod'|'test'>} The environment.
 */
async function readApiEnvironment() {
  try {
    const response = await fetch(CONFIG_PATH, { cache: 'no-store' });
    if (!response.ok) return 'prod';
    const config = await response.json();
    return config?.env === 'test' ? 'test' : 'prod';
  } catch (error) {
    return 'prod';
  }
}

/**
 * Writes the selected base on the selector.
 *
 * @returns {void}
 */
function paintEnv() {
  if (!elements.envSelect) return;
  elements.envSelect.value = state.env === 'test' ? 'test' : 'prod';
}

/**
 * Switches the base the page reads, then reloads the list on it.
 *
 * The pending/finished tab is kept: an operator comparing two bases looks at the same list in both
 * of them. The dialog is closed first, since its report belongs to the base that just went away.
 *
 * @param {string} value - Value of the selector (`prod` or `test`).
 * @returns {void}
 */
function handleEnvChange(value) {
  const env = value === 'test' ? 'test' : 'prod';
  if (env === state.env) return;
  state.env = env;
  state.page = 1;
  state.report = null;
  if (elements.dialog.open) elements.dialog.close();
  elements.list.replaceChildren();
  elements.empty.hidden = true;
  elements.pager.hidden = true;
  setFeedback('');
  void loadList(1);
}

/**
 * Reads the optional note of a report, trimmed.
 *
 * @param {object} report - Report row or report.
 * @returns {string} The player's words, or an empty string.
 */
function noteOf(report) {
  return String(report.note ?? '').trim();
}

/**
 * Reads the display name of the author: the pseudo of their published card, or a short uuid.
 *
 * @param {object} report - Report row or report.
 * @returns {string} The name shown to the operator.
 */
function authorOf(report) {
  return typeof report.username === 'string' && report.username !== ''
    ? report.username
    : `#${String(report.uuid ?? '').slice(0, 8)}`;
}

/**
 * Reads the report kind, defaulting to `state`.
 *
 * @param {object} report - Report row or report.
 * @returns {'error'|'state'} The kind.
 */
function typeOf(report) {
  return report.type === 'error' ? 'error' : 'state';
}

/**
 * Formats the timestamp of a report.
 *
 * The worker answers ISO with its `Z`; a bare SQLite value (`YYYY-MM-DD HH:MM:SS`, UTC) is also
 * accepted, with the `Z` added back, so the operator reads their own timezone.
 *
 * @param {string} value - `created_at` of the row.
 * @returns {string} The readable date, or the raw value when it cannot be read.
 */
function formatDate(value) {
  if (typeof value !== 'string' || value === '') return '';
  const zoned = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(zoned);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * Sends one request to the worker with the key read from the file.
 *
 * @param {string} path - Route, query included, starting with a slash.
 * @param {object} [options] - Request options.
 * @param {string} [options.method='GET'] - HTTP method.
 * @param {object|null} [options.body=null] - JSON body.
 * @returns {Promise<object>} The parsed answer.
 * @throws {Error} When the worker refuses the request (the page locks on 401/403/503).
 */
async function api(path, { method = 'GET', body = null } = {}) {
  const headers = { 'x-admin-key': state.key };
  if (state.env === 'test') headers['X-Minecard-Env'] = 'test';
  if (body !== null) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    cache: 'no-store',
    headers,
    ...(body === null ? {} : { body: JSON.stringify(body) }),
  });

  const answer = await response.json().catch(() => null);
  if (KEY_STATUSES.has(response.status)) {
    lockApp(answer?.error ?? 'Clé refusée par le worker.');
    throw new Error(`HTTP ${response.status}`);
  }
  if (!response.ok || !answer) {
    throw new Error(answer?.error ?? `HTTP ${response.status}`);
  }
  return answer;
}

/**
 * Shows the password gate again (the key file is kept: only the password is asked again).
 *
 * @param {string} [message=''] - Why the gate is back.
 * @returns {void}
 */
function lockApp(message = '') {
  state.report = null;
  if (elements.dialog.open) elements.dialog.close();
  elements.app.hidden = true;
  elements.denied.hidden = true;
  elements.lock.hidden = false;
  elements.lockSubmit.disabled = false;
  elements.lockInput.value = '';
  setLockFeedback(message);
  setFeedback('');
}

/**
 * Draws the avatar of one player: the published picture, or the initial of the pseudo.
 *
 * @param {HTMLElement} container - Element carrying the avatar markup.
 * @param {HTMLElement} initial - Fallback letter.
 * @param {HTMLImageElement} image - Picture element.
 * @param {object} report - Report row.
 * @returns {void}
 */
function paintAvatar(container, initial, image, report) {
  const name = authorOf(report);
  const path = typeof report.profile_picture_id === 'string' ? report.profile_picture_id : '';

  initial.textContent = (name.trim().slice(0, 1) || '?').toUpperCase();
  container.dataset.name = name;

  if (path === '') {
    image.hidden = true;
    image.removeAttribute('src');
    return;
  }
  if (image.getAttribute('src') !== path) image.src = path;
  image.hidden = false;
  image.onerror = () => {
    image.hidden = true;
  };
}

/**
 * Builds one row of the list.
 *
 * @param {object} report - Row returned by `GET /admin/reports`.
 * @returns {HTMLElement} The list item.
 */
function buildRow(report) {
  const item = document.createElement('li');
  item.className = 'report';

  const avatar = document.createElement('span');
  avatar.className = 'report-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  const initial = document.createElement('span');
  const photo = document.createElement('img');
  photo.hidden = true;
  photo.alt = '';
  avatar.append(initial, photo);
  paintAvatar(avatar, initial, photo, report);

  const identity = document.createElement('div');
  identity.className = 'report__identity';

  const name = document.createElement('p');
  name.className = 'report__name';
  name.textContent = avatar.dataset.name;

  const meta = document.createElement('p');
  meta.className = 'report__meta';
  const type = document.createElement('span');
  type.className = 'report-type';
  type.dataset.type = typeOf(report);
  type.textContent = TYPE_LABELS[typeOf(report)];
  meta.append(
    type,
    document.createTextNode(
      ` · ${formatDate(report.created_at)} · ${report.code}${report.done ? ' · terminé' : ''}`
    )
  );

  const preview = document.createElement('p');
  preview.className = 'report__preview';
  preview.textContent = report.preview ?? '';

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'btn btn--ghost';
  open.textContent = 'Voir';
  open.addEventListener('click', () => void openReport(report.code));

  identity.append(name, meta);
  // The player's own words, when they wrote some: they describe the problem better than the
  // report itself, so they come before its preview.
  const note = noteOf(report);
  if (note !== '') {
    const noteLine = document.createElement('p');
    noteLine.className = 'report__note';
    noteLine.textContent = `Note : ${note}`;
    identity.append(noteLine);
  }
  identity.append(preview);
  item.append(avatar, identity, open);
  return item;
}

/**
 * Draws the answer of one list request.
 *
 * @param {object} answer - Answer of `GET /admin/reports`.
 * @returns {void}
 */
function renderList(answer) {
  const reports = Array.isArray(answer.reports) ? answer.reports : [];
  state.page = Number.isInteger(answer.page) ? answer.page : 1;
  state.pages = Number.isInteger(answer.pages) ? answer.pages : 0;
  state.total = Number.isInteger(answer.total) ? answer.total : reports.length;

  elements.list.replaceChildren(...reports.map((report) => buildRow(report)));
  elements.empty.hidden = reports.length > 0;
  elements.empty.textContent = state.tab === 'done'
    ? 'Aucun rapport terminé.'
    : 'Aucun rapport à traiter. 🎉';

  const paginated = state.pages > 1;
  elements.pager.hidden = !paginated;
  elements.pageLabel.textContent = paginated
    ? `Page ${state.page} / ${state.pages} · ${state.total} rapport(s)`
    : '';

  const target = state.env === 'test' ? ' · base de test' : '';
  elements.keyStatus.textContent = state.tab === 'done'
    ? `${state.total} rapport(s) terminé(s)${target}.`
    : `${state.total} rapport(s) à traiter${target}.`;
}

/**
 * Loads one page of the active list.
 *
 * @param {number} [page=1] - Page to read.
 * @returns {Promise<object|null>} The answer, or null when the request failed.
 */
async function loadList(page = 1) {
  if (loading) return null;
  loading = true;
  elements.refresh.disabled = true;
  elements.prev.disabled = true;
  elements.next.disabled = true;
  setFeedback('');
  try {
    const answer = await api(
      `/admin/reports?status=${state.tab}&page=${encodeURIComponent(String(page))}`
    );
    renderList(answer);
    return answer;
  } catch (error) {
    if (!elements.app.hidden) {
      setFeedback(`Les rapports n'ont pas pu être lus : ${error.message}`, 'error');
    }
    return null;
  } finally {
    loading = false;
    elements.refresh.disabled = false;
    elements.prev.disabled = state.page <= 1;
    elements.next.disabled = state.page >= state.pages;
  }
}

/**
 * Marks the active tab.
 *
 * @returns {void}
 */
function paintTabs() {
  document.querySelectorAll('[data-report-tab]').forEach((button) => {
    const active = button.dataset.reportTab === state.tab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  });
}

/**
 * Switches the visible list.
 *
 * The finished list is only ever asked for here, when its tab is opened: it grows without bound,
 * and the pending reports are what the page is opened for.
 *
 * @param {'pending'|'done'} tab - Requested tab.
 * @returns {void}
 */
function setTab(tab) {
  if (tab === state.tab) return;
  state.tab = tab === 'done' ? 'done' : 'pending';
  state.page = 1;
  paintTabs();
  elements.list.replaceChildren();
  elements.empty.hidden = true;
  elements.pager.hidden = true;
  void loadList(1);
}

/**
 * Fills the dialog from one report and opens it.
 *
 * @param {object} report - Report returned by `GET /admin/reports/one`.
 * @returns {void}
 */
function showReport(report) {
  state.report = report;
  const label = TYPE_LABELS[typeOf(report)];
  const name = authorOf(report);

  paintAvatar(elements.dialogAvatar, elements.dialogInitial, elements.dialogPhoto, report);
  elements.dialogTitle.textContent = `Rapport ${label.toLowerCase()} · ${report.code}`;
  elements.dialogMeta.textContent = [
    name,
    formatDate(report.created_at),
    report.uuid,
    report.done ? 'terminé' : 'à traiter',
  ]
    .filter(Boolean)
    .join(' · ');
  const note = noteOf(report);
  elements.dialogNote.textContent = note === '' ? '' : `Note du joueur : ${note}`;
  elements.dialogNote.hidden = note === '';
  elements.dialogText.textContent = typeof report.text === 'string' ? report.text : '';
  elements.dialogDone.textContent = report.done ? 'Rouvrir le rapport' : 'Terminer rapport';
  elements.dialogDone.className = report.done ? 'btn btn--ghost' : 'btn btn--primary';
  elements.dialogIssue.href = buildIssueUrl(report);
  elements.dialog.showModal();
}

/**
 * Reads one report and opens it.
 *
 * @param {string} code - Code quoting the report.
 * @returns {Promise<void>} Resolves once the dialog is up (or the failure announced).
 */
async function openReport(code) {
  try {
    const answer = await api(`/admin/reports/one?code=${encodeURIComponent(code)}`);
    if (answer?.report) showReport(answer.report);
  } catch (error) {
    setFeedback(`Le rapport « ${code} » n'a pas pu être lu : ${error.message}`, 'error');
  }
}

/**
 * Ends the report displayed, or reopens it.
 *
 * @returns {Promise<void>} Resolves once the list reflects the change.
 */
async function toggleReportDone() {
  const report = state.report;
  if (!report) return;
  const done = report.done !== true;
  elements.dialogDone.disabled = true;
  try {
    await api('/admin/reports/done', { method: 'POST', body: { code: report.code, done } });
    elements.dialog.close();
    // The list is reloaded FIRST: it clears the feedback line, so a confirmation written before it
    // would be wiped by its own refresh.
    await loadList(state.page);
    setFeedback(
      done
        ? `Rapport ${report.code} terminé.`
        : `Rapport ${report.code} rouvert : il est de nouveau à traiter.`
    );
  } catch (error) {
    setFeedback(`Le rapport n'a pas pu être mis à jour : ${error.message}`, 'error');
  } finally {
    elements.dialogDone.disabled = false;
  }
}

/**
 * Builds the "new issue" URL of a report: the player's note, the code and the author.
 *
 * Everything the operator needs to open a ticket without retyping it is already in the report, so
 * the pre-filled issue says who reported what.
 *
 * @param {object} report - Report displayed in the dialog.
 * @returns {string} The pre-filled GitHub URL.
 */
function buildIssueUrl(report) {
  const note = noteOf(report);
  // One fact per line, each ending on its own comma: the issue is read in the browser's editor,
  // where a paragraph is easier to complete than one long sentence.
  const parts = [`code de rapport ${report.code ?? ''},`, `by ${authorOf(report)}`];
  if (note !== '') parts.unshift(`${note},`);
  return `${ISSUE_NEW_URL}?title=${encodeURIComponent('[Minecards]')}&body=${encodeURIComponent(parts.join('\n\n'))}`;
}

/**
 * Builds the file an operator downloads: the envelope, the player's note, then the report text.
 *
 * The note is repeated here on purpose: the file leaves the page (an issue, a chat), and the words
 * of the player are what explains the report once the row is out of sight.
 *
 * @param {object} report - Report displayed in the dialog.
 * @returns {string} The content of the file.
 */
function buildReportFile(report) {
  return [
    '=== MineCards report ===',
    `Code: ${report.code ?? ''}`,
    `Type: ${typeOf(report)}`,
    `Date: ${formatDate(report.created_at)}`,
    `Compte: ${report.uuid ?? ''}`,
    `Auteur: ${report.username ?? ''}`,
    `Etat: ${report.done ? 'terminé' : 'à traiter'}`,
    `Note: ${noteOf(report)}`,
    '',
    '--- Rapport ---',
    '',
    String(report.text ?? ''),
  ].join('\n');
}

/**
 * Downloads the report displayed as a text file.
 *
 * @returns {void}
 */
function downloadReport() {
  const report = state.report;
  if (!report) return;
  const url = URL.createObjectURL(
    new Blob([buildReportFile(report)], {
      type: 'text/plain;charset=utf-8',
    })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `minecard-report-${typeOf(report)}-${report.code}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Safari releases the blob on its own time; freeing it right away cancels the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Opens the lists once the password and the worker both accepted the operator.
 *
 * @param {object} answer - First list answer, so the page does not ask twice.
 * @returns {void}
 */
function unlockApp(answer) {
  state.tab = 'pending';
  state.page = 1;
  paintTabs();
  elements.lock.hidden = true;
  elements.denied.hidden = true;
  elements.app.hidden = false;
  elements.lockInput.value = '';
  setLockFeedback('');
  renderList(answer);
}

/**
 * Boots the page: reads the key file, then shows the password gate.
 *
 * @returns {Promise<void>} Resolves once the page shows its gate (or its refusal).
 */
async function start() {
  try {
    state.key = await readAdminKey();
  } catch (error) {
    denyPage(error.message);
    return;
  }
  state.env = await readApiEnvironment();
  paintEnv();
  elements.lock.hidden = false;
  elements.lockInput.focus();
}

/* -------------------------------------------------------------------------- */
/* Wire-up                                                                    */
/* -------------------------------------------------------------------------- */

elements.lockForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const typed = elements.lockInput.value;
  if (typed === '') {
    setLockFeedback('Saisissez le mot de passe.');
    return;
  }

  elements.lockSubmit.disabled = true;
  setLockFeedback('Vérification…');

  let matches;
  try {
    matches = await checkAdminPassword(typed);
  } catch (error) {
    setLockFeedback(error.message);
    elements.lockSubmit.disabled = false;
    return;
  }
  if (!matches) {
    setLockFeedback('Mot de passe incorrect.');
    elements.lockInput.value = '';
    elements.lockSubmit.disabled = false;
    return;
  }

  try {
    unlockApp(await api('/admin/reports?status=pending&page=1'));
  } catch (error) {
    setLockFeedback(`Clé refusée : ${error.message}`);
    elements.lockSubmit.disabled = false;
  }
});

elements.lockAgain.addEventListener('click', () => lockApp());
elements.envSelect?.addEventListener('change', () => handleEnvChange(elements.envSelect.value));
elements.refresh.addEventListener('click', () => void loadList(state.page));
elements.prev.addEventListener('click', () => void loadList(Math.max(1, state.page - 1)));
elements.next.addEventListener('click', () => void loadList(state.page + 1));
elements.dialogBack.addEventListener('click', () => elements.dialog.close());
elements.dialogClose.addEventListener('click', () => elements.dialog.close());
elements.dialogDownload.addEventListener('click', () => downloadReport());
elements.dialogDone.addEventListener('click', () => void toggleReportDone());

document.querySelectorAll('[data-report-tab]').forEach((button) => {
  button.addEventListener('click', () => setTab(button.dataset.reportTab));
});

// A closed dialog drops the report it displayed, so a stale one can never be ended by a button the
// operator forgot.
elements.dialog.addEventListener('close', () => {
  state.report = null;
});

void start();
