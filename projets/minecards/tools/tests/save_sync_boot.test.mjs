/**
 * Boot save-sync journey tests - offline, with stubbed workers and dialog.
 *
 * What these tests keep out:
 *   - the boot check reads the remote date once, holds the automatic upload BEFORE any read, and
 *     keeps it held while the "newer online save" offer is on screen;
 *   - an event emitted during the offer cannot upload while the dialog waits for the answer;
 *   - a refusal records the remote date, drops the actions observed during the offer, then an
 *     online account publishes its trainer card and uploads its save once, which replaces the
 *     refused remote save (the server date becomes the new local reference);
 *   - accepting calls the download once, releases the hold, and does not upload or publish;
 *   - a failed load shows the error without publishing or uploading the kept local save;
 *   - after the recovery workflow, an online account publishes its card and uploads its save on
 *     every boot (no newer remote, older remote, first check or no online save yet);
 *   - a local-only account (no secret code) never publishes nor uploads on boot.
 *
 * The real `AutosaveManager`, `SaveSyncState` and `SaveSyncBoot` run together; only the worker
 * calls (`accountManager`, `saveSyncManager`, `socialManager`) and the confirmation dialog are
 * stubs. No request leaves the process and no DOM is needed.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { installFakeStorage } from './helpers/fake_storage.mjs';
import { AutosaveManager } from '../../js/business/AutosaveManager.js';
import { SaveSyncBoot } from '../../js/business/SaveSyncBoot.js';
import saveSyncManager, {
  SaveSyncError,
  SAVE_SYNC_ERROR_CODES,
} from '../../js/business/SaveSyncManager.js';
import {
  getSaveSyncStorageKey,
  readSaveSyncState,
  recordSyncedSave,
} from '../../js/business/SaveSyncState.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';

installFakeStorage();

const UUID = '11111111-1111-4111-8111-111111111111';
const AUTH_CODE = 'ABCDEFGHIJKLMNOP';
const OLD_DATE = '2026-12-19 10:00:00';
const REMOTE_DATE = '2026-12-19 10:05:00';
const NEW_LOCAL_DATE = '2026-12-19 10:10:00';

/** Values written in `window.localStorage` during the suite. */
const storedValues = new Map();

globalThis.window = {
  localStorage: {
    getItem: (key) => (storedValues.has(key) ? storedValues.get(key) : null),
    setItem: (key, value) => storedValues.set(key, String(value)),
  },
};

const originalSaveSyncMethods = {
  getLastSaveDate: saveSyncManager.getLastSaveDate,
  downloadLastSave: saveSyncManager.downloadLastSave,
  uploadCurrentSave: saveSyncManager.uploadCurrentSave,
};

test.afterEach(() => {
  saveSyncManager.getLastSaveDate = originalSaveSyncMethods.getLastSaveDate;
  saveSyncManager.downloadLastSave = originalSaveSyncMethods.downloadLastSave;
  saveSyncManager.uploadCurrentSave = originalSaveSyncMethods.uploadCurrentSave;
});

test.after(() => {
  delete globalThis.window;
});

/**
 * Replaces the process timers by a manual clock, so the 2-second debounce is inspected without
 * waiting and without leaking a real timer.
 *
 * @returns {{timers: Map<number, {callback: Function, delay: number}>, scheduled: () => number,
 *   restore: () => void}} The manual clock.
 */
function captureTimers() {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = new Map();
  let nextId = 1;
  let count = 0;
  globalThis.setTimeout = (callback, ms, ...args) => {
    const id = nextId++;
    count += 1;
    timers.set(id, { callback: () => callback(...args), delay: ms });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };
  return {
    timers,
    scheduled: () => count,
    restore: () => {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    },
  };
}

/**
 * Cleans one mounted autosave manager.
 *
 * @param {AutosaveManager} manager - Manager to stop.
 * @returns {void}
 */
function stop(manager) {
  if (manager.timer !== null) clearTimeout(manager.timer);
  manager.timer = null;
  manager.unsubscribers.forEach((unsubscribe) => unsubscribe());
  manager.unsubscribers = [];
}

/**
 * Builds the boot-check dependencies around stubbed worker calls.
 *
 * @param {object} options - Stub configuration.
 * @param {string|null} [options.localDate] - Local synchronization date, or null for none.
 * @param {string|null} [options.remoteDate] - Remote saved_at offered by the stub.
 * @param {boolean} [options.remoteExists] - Whether the account has an online save.
 * @param {boolean} [options.online] - Whether the account has its online secret code.
 * @param {Function} [options.onDownload] - Extra work of `downloadLastSave` before it succeeds.
 * @returns {{boot: SaveSyncBoot, manager: AutosaveManager, dialogs: object[], errors: string[],
 *   calls: {getUuid: number, getLast: number, downloads: number, uploads: number,
 *   publishes: number, getAuthCode: number},
 *   uploadDates: string[], setRemote: Function}} The collaborators and their call log.
 */
function buildBoot({
  localDate = OLD_DATE,
  remoteDate = REMOTE_DATE,
  remoteExists = true,
  online = true,
  onDownload = null,
} = {}) {
  storedValues.delete(getSaveSyncStorageKey(UUID));
  if (localDate !== null) recordSyncedSave(UUID, localDate);

  const clock = captureTimers();
  const manager = new AutosaveManager();
  manager.uploadedBefore = null;
  manager.start();

  const dialogs = [];
  const errors = [];
  const calls = { getUuid: 0, getLast: 0, downloads: 0, uploads: 0, publishes: 0, getAuthCode: 0 };
  const uploadDates = [];
  let remoteSavedAt = remoteDate;
  let remoteOnline = remoteExists;
  let hasOnlineAccount = online;

  const accountManager = {
    /**
     * Returns the local account UUID of the test.
     *
     * @returns {Promise<string>} The fixed UUID.
     */
    async getUuid() {
      calls.getUuid += 1;
      return UUID;
    },
  };

  const socialManager = {
    /**
     * Returns the secret code of an online account, or an empty string when offline.
     *
     * @returns {Promise<string>} The fixed code or an empty string.
     */
    async getAuthCode() {
      calls.getAuthCode += 1;
      return hasOnlineAccount ? AUTH_CODE : '';
    },
    /**
     * Records the trainer card publication of the test.
     *
     * @returns {Promise<{action: string}>} The publication result.
     */
    async publishOwnCard() {
      calls.publishes += 1;
      return { action: 'updated' };
    },
  };

  // Stub the shared manager itself: `AutosaveManager` calls its singleton directly, exactly as
  // in the application, so the boot check and the next automatic action see the same remote.
  saveSyncManager.getLastSaveDate = async () => {
    calls.getLast += 1;
    return { exists: remoteOnline, savedAt: remoteOnline ? remoteSavedAt : null };
  };
  saveSyncManager.downloadLastSave = async () => {
    calls.downloads += 1;
    if (onDownload) await onDownload();
    recordSyncedSave(UUID, remoteSavedAt);
    return { uuid: UUID, savedAt: remoteSavedAt };
  };
  saveSyncManager.uploadCurrentSave = async () => {
    calls.uploads += 1;
    uploadDates.push(NEW_LOCAL_DATE);
    recordSyncedSave(UUID, NEW_LOCAL_DATE);
    remoteSavedAt = NEW_LOCAL_DATE;
    remoteOnline = true;
    return { status: 'ok', savedAt: NEW_LOCAL_DATE, kept: 1, byteLength: 1 };
  };

  const confirmDialog = {
    /**
     * Records the options of the offered dialog so the test can answer it.
     *
     * @param {object} options - Dialog options and callbacks.
     * @returns {void}
     */
    open(options) {
      dialogs.push(options);
    },
  };

  const boot = new SaveSyncBoot({
    accountManager,
    saveSyncManager,
    autosaveManager: manager,
    socialManager,
    confirmDialog,
    showError: (key) => errors.push(key),
    log: () => {},
    warn: () => {},
    error: () => {},
  });

  return {
    boot,
    manager,
    dialogs,
    errors,
    calls,
    uploadDates,
    setRemote: (exists, savedAt) => {
      remoteOnline = exists;
      remoteSavedAt = savedAt;
    },
    setOnline: (value) => {
      hasOnlineAccount = value;
    },
    clock,
  };
}

test('a newer remote save opens the offer and holds the automatic upload and boot sync during the dialog', async () => {
  const { boot, manager, dialogs, calls, clock } = buildBoot();
  try {
    await boot.checkNewerOnlineSave();

    assert.equal(calls.getUuid, 1);
    assert.equal(calls.getLast, 1);
    assert.equal(manager.uploadedBefore, true);
    assert.equal(manager.suspended, true);
    assert.equal(dialogs.length, 1);
    assert.deepEqual(
      {
        titleKey: dialogs[0].titleKey,
        messageKey: dialogs[0].messageKey,
        params: dialogs[0].params,
        confirmKey: dialogs[0].confirmKey,
        cancelKey: dialogs[0].cancelKey,
      },
      {
        titleKey: 'save.sync.remoteNewerTitle',
        messageKey: 'save.sync.remoteNewerBody',
        params: { date: '2026-12-19', time: '10:05' },
        confirmKey: 'save.sync.load',
        cancelKey: 'save.sync.keepLocal',
      }
    );
    assert.equal(calls.publishes, 0);
    assert.equal(calls.uploads, 0);

    // An event emitted while the offer waits must not arm the 2-second upload.
    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    assert.equal(manager.pendingAction, 'sale');
    assert.equal(manager.timer, null);
    assert.equal(clock.timers.size, 0);
    assert.deepEqual(await manager.flush(), { status: 'skipped', savedAt: null });
    assert.equal(calls.uploads, 0);
    assert.equal(manager.pendingAction, 'sale');
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('a refusal settles the workflow: the online account publishes and uploads once, replacing the refused remote', async () => {
  const { boot, manager, dialogs, calls, clock } = buildBoot();
  try {
    await boot.checkNewerOnlineSave();
    assert.equal(dialogs.length, 1);
    assert.equal(manager.suspended, true);

    // Boot action before the refusal: kept pending, never uploaded while the dialog waits.
    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    assert.equal(clock.timers.size, 0);
    await dialogs[0].onCancel();

    assert.equal(calls.publishes, 1);
    assert.equal(calls.uploads, 1);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: NEW_LOCAL_DATE,
      declinedSavedAt: null,
    });
    assert.equal(manager.suspended, false);
    assert.equal(manager.pendingAction, null);
    assert.equal(manager.timer, null);
    assert.equal(clock.timers.size, 0);

    const remote = await boot.saveSyncManager.getLastSaveDate();
    assert.deepEqual(remote, { exists: true, savedAt: NEW_LOCAL_DATE });

    // A second boot sees an up-to-date remote save and syncs again without any dialog.
    await boot.checkNewerOnlineSave();
    assert.equal(dialogs.length, 1);
    assert.equal(calls.publishes, 2);
    assert.equal(calls.uploads, 2);
    assert.equal(manager.suspended, false);
    assert.equal(manager.timer, null);
    assert.equal(clock.timers.size, 0);
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('accepting the offer downloads once and releases the hold without uploading or publishing', async () => {
  const { boot, manager, dialogs, calls, clock } = buildBoot();
  try {
    await boot.checkNewerOnlineSave();
    assert.equal(dialogs.length, 1);
    assert.equal(manager.suspended, true);

    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    await dialogs[0].onConfirm();

    assert.equal(calls.downloads, 1);
    assert.equal(calls.publishes, 0);
    assert.equal(calls.uploads, 0);
    assert.equal(manager.suspended, false);
    assert.equal(manager.pendingAction, null);
    assert.equal(manager.timer, null);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: REMOTE_DATE,
      declinedSavedAt: null,
    });
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('a failed load shows the error and keeps the local save without publishing or uploading', async () => {
  const failure = new SaveSyncError(SAVE_SYNC_ERROR_CODES.INVALID_SAVE, 'bad file');
  const { boot, manager, dialogs, calls, errors, clock } = buildBoot({
    onDownload: async () => {
      throw failure;
    },
  });
  try {
    await boot.checkNewerOnlineSave();
    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    await dialogs[0].onConfirm();

    assert.equal(calls.downloads, 1);
    assert.equal(calls.publishes, 0);
    assert.equal(calls.uploads, 0);
    assert.deepEqual(errors, ['save.sync.error.invalidSave']);
    assert.equal(manager.suspended, false);
    assert.equal(manager.pendingAction, null);
    assert.equal(manager.timer, null);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: OLD_DATE,
      declinedSavedAt: null,
    });

    // The next real action is still able to upload the kept local save.
    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    assert.notEqual(manager.timer, null);
    assert.equal(manager.pendingAction, 'sale');
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('without a newer remote save the online account publishes and uploads at boot', async () => {
  const older = buildBoot({ remoteDate: '2026-12-19 09:59:59' });
  try {
    await older.boot.checkNewerOnlineSave();
    assert.equal(older.dialogs.length, 0);
    assert.equal(older.manager.suspended, false);
    assert.equal(older.manager.uploadedBefore, true);
    assert.equal(older.calls.publishes, 1);
    assert.equal(older.calls.uploads, 1);
    assert.equal(older.manager.timer, null);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: NEW_LOCAL_DATE,
      declinedSavedAt: null,
    });
  } finally {
    stop(older.manager);
    older.clock.restore();
  }

  // No online save yet, but the account already published a trainer card: it stays online.
  const missing = buildBoot({ remoteExists: false });
  try {
    await missing.boot.checkNewerOnlineSave();
    assert.equal(missing.dialogs.length, 0);
    assert.equal(missing.manager.suspended, false);
    assert.equal(missing.manager.uploadedBefore, null);
    assert.equal(missing.calls.publishes, 1);
    assert.equal(missing.calls.uploads, 1);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: NEW_LOCAL_DATE,
      declinedSavedAt: null,
    });
  } finally {
    stop(missing.manager);
    missing.clock.restore();
  }

  // First check on this device (no local reference): the remote date is adopted, then synced.
  const fresh = buildBoot({ localDate: null });
  try {
    await fresh.boot.checkNewerOnlineSave();
    assert.equal(fresh.dialogs.length, 0);
    assert.equal(fresh.manager.suspended, false);
    assert.equal(fresh.calls.publishes, 1);
    assert.equal(fresh.calls.uploads, 1);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: NEW_LOCAL_DATE,
      declinedSavedAt: null,
    });
  } finally {
    stop(fresh.manager);
    fresh.clock.restore();
  }
});

test('a local-only account never reads the worker, publishes nor uploads at boot', async () => {
  const offline = buildBoot({ online: false, remoteExists: false });
  try {
    await offline.boot.checkNewerOnlineSave();
    assert.equal(offline.dialogs.length, 0);
    assert.equal(offline.calls.getAuthCode, 1);
    // No worker read at all: `getLastSaveDate()` would create a secret code on a local account.
    assert.equal(offline.calls.getUuid, 0);
    assert.equal(offline.calls.getLast, 0);
    assert.equal(offline.calls.publishes, 0);
    assert.equal(offline.calls.uploads, 0);
    assert.equal(offline.manager.suspended, false);
    assert.equal(offline.manager.timer, null);
  } finally {
    stop(offline.manager);
    offline.clock.restore();
  }
});

test('a failed card publication does not prevent the online save at boot', async () => {
  const { boot, manager, calls, clock } = buildBoot({
    remoteDate: '2026-12-19 09:59:59',
  });
  boot.socialManager.publishOwnCard = async () => {
    calls.publishes += 1;
    throw new Error('pseudo refused');
  };
  try {
    await boot.checkNewerOnlineSave();
    assert.equal(calls.publishes, 1);
    assert.equal(calls.uploads, 1);
    assert.equal(manager.suspended, false);
    assert.equal(manager.timer, null);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: NEW_LOCAL_DATE,
      declinedSavedAt: null,
    });
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('a failed boot upload leaves the pending boot action to the next automatic upload', async () => {
  const { boot, manager, calls, clock } = buildBoot({
    remoteDate: '2026-12-19 09:59:59',
  });
  boot.saveSyncManager.uploadCurrentSave = async () => {
    calls.uploads += 1;
    throw new Error('network down');
  };
  try {
    await boot.checkNewerOnlineSave();
    assert.equal(calls.publishes, 1);
    assert.equal(calls.uploads, 1);
    assert.equal(manager.suspended, false);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: OLD_DATE,
      declinedSavedAt: null,
    });

    // The next real action still schedules its single 2-second upload.
    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    assert.equal(manager.pendingAction, 'sale');
    assert.notEqual(manager.timer, null);
    const scheduled = [...clock.timers.values()][0];
    assert.equal(scheduled.delay, 2000);
    scheduled.callback();
    await delay(20);
    assert.equal(calls.uploads, 2);
  } finally {
    stop(manager);
    clock.restore();
  }
});
