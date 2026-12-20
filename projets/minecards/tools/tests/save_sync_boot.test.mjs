/**
 * Boot save-sync journey tests - offline, with stubbed workers and dialog.
 *
 * What these tests keep out:
 *   - the boot check reads the remote date once, holds the automatic upload BEFORE any read, and
 *     keeps it held while the "newer online save" offer is on screen;
 *   - an event emitted during the offer cannot upload while the dialog waits for the answer;
 *   - a refusal records the remote date, drops the actions observed during the offer, keeps the
 *     same offer from coming back, and the next real action overwrites the remote save after the
 *     2-second delay (the server date becomes the new local reference);
 *   - accepting calls the download once, releases the hold, and does not upload the old local save;
 *   - with no newer remote save (or no local reference) no dialog opens and the hold is released.
 *
 * The real `AutosaveManager`, `SaveSyncState` and `SaveSyncBoot` run together; only the worker
 * calls (`accountManager`, `saveSyncManager`) and the confirmation dialog are stubs. No request
 * leaves the process and no DOM is needed.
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
 * @param {Function} [options.onDownload] - Extra work of `downloadLastSave` before it succeeds.
 * @returns {{boot: SaveSyncBoot, manager: AutosaveManager, dialogs: object[], errors: string[],
 *   calls: {getUuid: number, getLast: number, downloads: number, uploads: number},
 *   uploadDates: string[], setRemote: Function}} The collaborators and their call log.
 */
function buildBoot({
  localDate = OLD_DATE,
  remoteDate = REMOTE_DATE,
  remoteExists = true,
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
  const calls = { getUuid: 0, getLast: 0, downloads: 0, uploads: 0 };
  const uploadDates = [];
  let remoteSavedAt = remoteDate;
  let remoteOnline = remoteExists;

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
    clock,
  };
}

test('a newer remote save opens the offer and holds the automatic upload during the dialog', async () => {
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

test('a refusal holds the pending action, hides the same offer, and the next action overwrites the remote', async () => {
  const { boot, manager, dialogs, calls, clock } = buildBoot();
  try {
    await boot.checkNewerOnlineSave();
    assert.equal(dialogs.length, 1);
    assert.equal(manager.suspended, true);

    // Boot action before the refusal: kept pending, never uploaded.
    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    assert.equal(clock.timers.size, 0);
    dialogs[0].onCancel();

    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: OLD_DATE,
      declinedSavedAt: REMOTE_DATE,
    });
    assert.equal(manager.suspended, false);
    assert.equal(manager.pendingAction, null);
    assert.equal(manager.timer, null);
    assert.equal(clock.timers.size, 0);
    assert.equal(calls.uploads, 0);

    // A second boot does not ask for the same refused remote save and releases the hold.
    await boot.checkNewerOnlineSave();
    assert.equal(dialogs.length, 1);
    assert.equal(manager.suspended, false);
    assert.equal(calls.uploads, 0);

    // The next real action schedules the single 2-second upload, which overwrites the remote.
    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    assert.equal(manager.pendingAction, 'sale');
    assert.equal(manager.timer === null, false);
    const scheduled = [...clock.timers.values()][0];
    assert.equal(scheduled.delay, 2000);
    scheduled.callback();
    await delay(20);

    assert.equal(calls.uploads, 1);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: NEW_LOCAL_DATE,
      declinedSavedAt: null,
    });
    const remote = await boot.saveSyncManager.getLastSaveDate();
    assert.deepEqual(remote, { exists: true, savedAt: NEW_LOCAL_DATE });
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('accepting the offer downloads once and releases the hold without uploading the old save', async () => {
  const { boot, manager, dialogs, calls, clock } = buildBoot();
  try {
    await boot.checkNewerOnlineSave();
    assert.equal(dialogs.length, 1);
    assert.equal(manager.suspended, true);

    eventBus.emit(EVENTS.CARD_SOLD, { key: 'SERIE-A1 / T001_classic', copies: 1 });
    await dialogs[0].onConfirm();

    assert.equal(calls.downloads, 1);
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

test('a failed load shows the error, releases the hold and drops the pending boot action', async () => {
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

test('without a newer remote save the check opens no dialog and resumes autosave', async () => {
  const older = buildBoot({ remoteDate: '2026-12-19 09:59:59' });
  try {
    await older.boot.checkNewerOnlineSave();
    assert.equal(older.dialogs.length, 0);
    assert.equal(older.manager.suspended, false);
    assert.equal(older.manager.uploadedBefore, true);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: OLD_DATE,
      declinedSavedAt: null,
    });
  } finally {
    stop(older.manager);
    older.clock.restore();
  }

  const missing = buildBoot({ remoteExists: false });
  try {
    await missing.boot.checkNewerOnlineSave();
    assert.equal(missing.dialogs.length, 0);
    assert.equal(missing.manager.suspended, false);
    assert.equal(missing.manager.uploadedBefore, null);
  } finally {
    stop(missing.manager);
    missing.clock.restore();
  }

  // First check on this device (no local reference): the remote date is adopted silently.
  const fresh = buildBoot({ localDate: null });
  try {
    await fresh.boot.checkNewerOnlineSave();
    assert.equal(fresh.dialogs.length, 0);
    assert.equal(fresh.manager.suspended, false);
    assert.deepEqual(readSaveSyncState(UUID), {
      savedAt: REMOTE_DATE,
      declinedSavedAt: null,
    });
  } finally {
    stop(fresh.manager);
    fresh.clock.restore();
  }
});
