/**
 * Online save synchronization - live integration tests against the deployed worker TEST database.
 *
 * The unit suites (`save_sync.test.mjs`, `autosave.test.mjs`) stub `fetch`. This file drives the
 * real browser-side managers (`SaveSyncManager`, `SaveSyncState`, `AutosaveManager`) over the
 * real network and D1 test database, selected with `X-Minecard-Env: test` exactly like the game
 * with `env: "test"`. It is skipped unless `MINECARD_API_BASE` is set, so `npm test` stays
 * offline-safe:
 *
 *   MINECARD_API_BASE=https://minecard-backend.jordanmorindev.workers.dev npm test
 *
 * What it proves end to end:
 *   - an upload stores the exact server datetime returned by the worker and read back by
 *     `GET /saves/last`;
 *   - a newer remote save from another device is detected, a refusal stops the same offer, and the
 *     next automatic action (2-second delay) overwrites the remote save and updates the marker;
 *   - accepting a newer remote save downloads the real file, replaces the local game, and records
 *     the exact remote datetime.
 *
 * Throwaway accounts are created in the test database only (random UUIDs and secret codes).
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  installFakeStorage,
  readCollection,
  resetStorage,
} from './helpers/fake_storage.mjs';
import { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import { SAVE_VERSION } from '../../js/classes/SaveFile.js';
import { compressJson } from '../../js/utils/Compression.js';
import configLoader from '../../js/utils/ConfigLoader.js';
import {
  AutosaveManager,
} from '../../js/business/AutosaveManager.js';
import { saveSyncManager } from '../../js/business/SaveSyncManager.js';
import {
  decideOnlineSaveCheck,
  getSaveSyncStorageKey,
  isNewerSyncTimestamp,
  readSaveSyncState,
  recordDeclinedRemoteSave,
  recordSyncedSave,
} from '../../js/business/SaveSyncState.js';

installFakeStorage();

const BASE = (process.env.MINECARD_API_BASE ?? '').replace(/\/+$/, '');
const skip = BASE === '' ? 'MINECARD_API_BASE is not set' : false;

/** Requests to the worker carry the test-database header, never production. */
const TEST_HEADERS = Object.freeze({ 'X-Minecard-Env': 'test' });

/** Values written in `localStorage` during the live test. */
const storedValues = new Map();

/** Number of `window.location.reload()` calls. */
let reloads = 0;

globalThis.window = {
  location: { reload: () => { reloads += 1; } },
  localStorage: {
    getItem: (key) => (storedValues.has(key) ? storedValues.get(key) : null),
    setItem: (key, value) => storedValues.set(key, String(value)),
  },
};

// `withApiEnvironment()` reads this cached configuration, as the page does after its config load.
configLoader.cachedConfig = { env: 'test' };

test.after(() => {
  delete globalThis.window;
});

/**
 * Builds fresh credentials that the test database has never seen.
 *
 * @returns {{uuid: string, authCode: string}} The credentials.
 */
function buildCredentials() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const authCode = Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (byte) => alphabet[byte % alphabet.length]
  ).join('');
  return { uuid: crypto.randomUUID(), authCode };
}

/**
 * Sends one raw JSON request to the test worker.
 *
 * @param {string} path - Route beginning with `/`.
 * @param {object} [options] - Method and body.
 * @returns {Promise<{status: number, body: object}>} The answer.
 */
async function send(path, { method = 'GET', body = null } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...TEST_HEADERS,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  return { status: response.status, body: payload };
}

/**
 * Seeds a local account in the fake IndexedDB, with one owned card and its secret code.
 *
 * @param {{uuid: string, authCode: string}} credentials - Owner.
 * @returns {void}
 */
function seedAccount({ uuid, authCode }) {
  resetStorage({
    collection: {
      'SERIE-A1 / T001_classic': {
        key: 'SERIE-A1 / T001_classic',
        cardId: 'SERIE-A1 / T001',
        style: 'classic',
        set: 'A1',
        quantity: 1,
        firstObtainedAt: '2026-12-01',
        lastObtainedAt: '2026-12-01',
      },
    },
    user_state: {
      [USER_STATE_KEYS.ACCOUNT]: { uuid, createdAt: '2026-12-01T00:00:00.000Z' },
      [USER_STATE_KEYS.SETTINGS]: {},
      [USER_STATE_KEYS.QUOTA]: { dailyRemaining: 3 },
      [USER_STATE_KEYS.STATS]: { boostersOpened: 1 },
      [USER_STATE_KEYS.GIFT_SYNC]: { lastCheckedLine: 0 },
      [USER_STATE_KEYS.SOCIAL]: { authCode, following: [] },
    },
  });
  storedValues.delete(getSaveSyncStorageKey(uuid));
}

/**
 * Builds a valid `.save` payload for another device of the account.
 *
 * @param {string} uuid - Account UUID.
 * @param {string} authCode - Account secret code.
 * @param {string} cardKey - Card key stored in the remote collection.
 * @returns {Promise<string>} The Base64 `.save` content.
 */
async function buildRemoteSave(uuid, authCode, cardKey) {
  return compressJson({
    version: SAVE_VERSION,
    exportedAt: new Date().toISOString(),
    stores: {
      collection: [
        {
          key: cardKey,
          cardId: cardKey.split('_')[0],
          style: 'classic',
          set: 'A2',
          quantity: 2,
          firstObtainedAt: '2026-12-10',
          lastObtainedAt: '2026-12-10',
        },
      ],
      user_state: {
        [USER_STATE_KEYS.ACCOUNT]: { uuid, createdAt: '2026-12-01T00:00:00.000Z' },
        [USER_STATE_KEYS.SETTINGS]: {},
        [USER_STATE_KEYS.QUOTA]: { dailyRemaining: 1 },
        [USER_STATE_KEYS.STATS]: { boostersOpened: 7 },
        [USER_STATE_KEYS.GIFT_SYNC]: { lastCheckedLine: 0 },
        [USER_STATE_KEYS.SOCIAL]: { authCode, following: [] },
      },
      redeemed_codes: [],
      gifts_received: [],
    },
  });
}

/**
 * Uploads a newer save for the account, as another device would.
 *
 * @param {{uuid: string, authCode: string}} credentials - Owner.
 * @param {string} save - Save content.
 * @returns {Promise<string>} The server datetime stored for that upload.
 */
async function uploadRemoteSave(credentials, save) {
  const { status, body } = await send('/saves', {
    method: 'POST',
    body: { uuid: credentials.uuid, auth_code: credentials.authCode, save },
  });
  assert.equal(status, 201, `the remote save was refused (${JSON.stringify(body)})`);
  assert.match(body.saved_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  return body.saved_at;
}

/**
 * Waits for the next server second: worker timestamps have a one-second resolution, so a second
 * upload made in the same second would carry the same date and would not be strictly newer.
 *
 * @returns {Promise<void>} Resolves after a short delay past the second boundary.
 */
async function waitNextServerSecond() {
  await new Promise((resolve) => setTimeout(resolve, 1100));
}

test('a real upload records the exact server datetime read back by the worker', { skip }, async () => {
  const credentials = buildCredentials();
  seedAccount(credentials);

  const result = await saveSyncManager.uploadCurrentSave();
  assert.equal(result.status, 'ok');
  assert.match(result.savedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.deepEqual(readSaveSyncState(credentials.uuid), {
    savedAt: result.savedAt,
    declinedSavedAt: null,
  });

  const last = await send(
    `/saves/last?uuid=${encodeURIComponent(credentials.uuid)}&auth_code=${encodeURIComponent(credentials.authCode)}`
  );
  assert.equal(last.status, 200);
  assert.equal(last.body.exists, true);
  assert.equal(last.body.saved_at, result.savedAt);
});

test('a refusal hides the same remote save and the next automatic action overwrites it', { skip }, async () => {
  const credentials = buildCredentials();
  seedAccount(credentials);
  const baseline = await saveSyncManager.uploadCurrentSave();
  await waitNextServerSecond();

  const remoteSave = await buildRemoteSave(
    credentials.uuid,
    credentials.authCode,
    'SERIE-A2 / T002_classic'
  );
  const remoteSavedAt = await uploadRemoteSave(credentials, remoteSave);

  const last = await saveSyncManager.getLastSaveDate();
  assert.equal(last.exists, true);
  assert.equal(last.savedAt, remoteSavedAt);
  assert.equal(isNewerSyncTimestamp(last.savedAt, readSaveSyncState(credentials.uuid).savedAt), true);
  assert.deepEqual(decideOnlineSaveCheck(last, readSaveSyncState(credentials.uuid)), {
    action: 'offer',
    savedAt: remoteSavedAt,
  });

  recordDeclinedRemoteSave(credentials.uuid, remoteSavedAt);
  assert.deepEqual(decideOnlineSaveCheck(last, readSaveSyncState(credentials.uuid)), {
    action: 'none',
    savedAt: null,
  });

  // The next real action runs the real 2-second debounce and uploads the local save.
  const manager = new AutosaveManager();
  manager.uploadedBefore = true;
  try {
    manager.schedule('sale');
    assert.notEqual(manager.timer, null);
    const deadline = Date.now() + 12000;
    while (
      Date.now() < deadline &&
      readSaveSyncState(credentials.uuid).savedAt === baseline.savedAt
    ) {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  } finally {
    if (manager.timer !== null) clearTimeout(manager.timer);
    manager.timer = null;
  }

  const overwritten = readSaveSyncState(credentials.uuid);
  assert.notEqual(overwritten.savedAt, baseline.savedAt);
  assert.notEqual(overwritten.savedAt, remoteSavedAt);
  assert.equal(overwritten.declinedSavedAt, null);
  assert.equal(isNewerSyncTimestamp(overwritten.savedAt, remoteSavedAt), true);

  const after = await send(
    `/saves/last?uuid=${encodeURIComponent(credentials.uuid)}&auth_code=${encodeURIComponent(credentials.authCode)}`
  );
  assert.equal(after.body.saved_at, overwritten.savedAt);
});

test('accepting a newer remote save downloads it, replaces the local game and records its date', { skip }, async () => {
  const credentials = buildCredentials();
  seedAccount(credentials);
  const baseline = await saveSyncManager.uploadCurrentSave();
  await waitNextServerSecond();

  const remoteSave = await buildRemoteSave(
    credentials.uuid,
    credentials.authCode,
    'SERIE-A2 / T002_classic'
  );
  const remoteSavedAt = await uploadRemoteSave(credentials, remoteSave);
  const last = await saveSyncManager.getLastSaveDate();
  const decision = decideOnlineSaveCheck(last, readSaveSyncState(credentials.uuid));
  assert.deepEqual(decision, { action: 'offer', savedAt: remoteSavedAt });

  reloads = 0;
  const result = await saveSyncManager.downloadLastSave();
  assert.equal(result.uuid, credentials.uuid);
  assert.equal(result.savedAt, remoteSavedAt);
  assert.equal(reloads, 1);
  assert.deepEqual(readSaveSyncState(credentials.uuid), {
    savedAt: remoteSavedAt,
    declinedSavedAt: null,
  });
  assert.equal(readCollection('SERIE-A2 / T002_classic').quantity, 2);
  assert.equal(readCollection('SERIE-A1 / T001_classic'), undefined);
});
