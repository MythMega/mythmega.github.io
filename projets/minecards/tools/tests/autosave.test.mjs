/**
 * Autosave tests - which action uploads, when, and only for an account that is already online.
 *
 * The manager is pure orchestration: the events it listens to are simulated, and the two worker
 * calls of `SaveSyncManager` are stubbed. No real request leaves the process.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage } from './helpers/fake_storage.mjs';
import { AutosaveManager, AUTOSAVE_CARD_SOURCES } from '../../js/business/AutosaveManager.js';
import {
  AccountManager,
  AUTOSAVE_ACTION_IDS,
} from '../../js/business/AccountManager.js';
import { saveSyncManager } from '../../js/business/SaveSyncManager.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';

installFakeStorage();

const originalGetLastSaveDate = saveSyncManager.getLastSaveDate;
const originalUploadCurrentSave = saveSyncManager.uploadCurrentSave;

/** Set by each test to control the two stubbed worker calls. */
let online = true;
let uploads = 0;

test.beforeEach(() => {
  online = true;
  uploads = 0;
  saveSyncManager.getLastSaveDate = async () => ({ exists: online, savedAt: null });
  saveSyncManager.uploadCurrentSave = async () => {
    uploads += 1;
    return { savedAt: null, kept: 1, byteLength: 1 };
  };
});

test.afterEach(() => {
  saveSyncManager.getLastSaveDate = originalGetLastSaveDate;
  saveSyncManager.uploadCurrentSave = originalUploadCurrentSave;
});

/**
 * Runs the debounced upload immediately, without waiting for the timer.
 *
 * @param {AutosaveManager} manager - Manager under test.
 * @param {string} action - Action to schedule.
 * @returns {Promise<void>} Resolves once the upload attempt finished.
 */
async function flushNow(manager, action) {
  manager.schedule(action);
  if (manager.timer !== null) {
    clearTimeout(manager.timer);
    manager.timer = null;
  }
  await manager.flush();
}

test('every trigger is on by default and an explicit false is kept', () => {
  const defaults = AccountManager.normalizeAutosaveTriggers(undefined);
  AUTOSAVE_ACTION_IDS.forEach((id) => assert.equal(defaults[id], true));

  const custom = AccountManager.normalizeAutosaveTriggers({ trade: false, unknown: false });
  assert.equal(custom.trade, false);
  assert.equal(custom.purchase, true);
  assert.equal(Object.hasOwn(custom, 'unknown'), false);
});

test('each card source maps to its own autosave action', () => {
  const manager = new AutosaveManager();
  Object.entries(AUTOSAVE_CARD_SOURCES).forEach(([source, action]) => {
    manager.handleCardsObtained({ source });
    assert.equal(manager.pendingAction, action);
    clearTimeout(manager.timer);
    manager.timer = null;
    manager.pendingAction = null;
  });
});

test('the upload runs only when the account already has an online save', async () => {
  const manager = new AutosaveManager();

  online = false;
  await flushNow(manager, 'purchase');
  assert.equal(uploads, 0);

  online = true;
  const other = new AutosaveManager();
  await flushNow(other, 'purchase');
  assert.equal(uploads, 1);
});

test('an upload marks the account as online without asking the worker again', async () => {
  const manager = new AutosaveManager();
  await flushNow(manager, 'trade');
  assert.equal(uploads, 1);

  // Deleting the save would reload the page, so the cached answer stays true for this session.
  online = false;
  let reads = 0;
  saveSyncManager.getLastSaveDate = async () => {
    reads += 1;
    return { exists: false, savedAt: null };
  };
  await flushNow(manager, 'trade');
  assert.equal(uploads, 2);
  assert.equal(reads, 0);
});

test('the switch and the per-action switches both stop the upload', async () => {
  const disabled = new AutosaveManager();
  disabled.applySettings({ autosave: false });
  await flushNow(disabled, 'booster');
  assert.equal(uploads, 0);

  const noTrade = new AutosaveManager();
  noTrade.applySettings({
    autosave: true,
    autosaveTriggers: { ...AccountManager.normalizeAutosaveTriggers(undefined), trade: false },
  });
  await flushNow(noTrade, 'trade');
  assert.equal(uploads, 0);
  await flushNow(noTrade, 'booster');
  assert.equal(uploads, 1);
});

test('the trade and booster events schedule their own action', () => {
  const manager = new AutosaveManager();
  manager.start();
  try {
    eventBus.emit(EVENTS.BOOSTER_OPENED, { setId: 'A1' });
    assert.equal(manager.pendingAction, 'booster');

    eventBus.emit(EVENTS.TRADE_COMPLETED, { tradeId: 1 });
    assert.equal(manager.pendingAction, 'trade');

    eventBus.emit(EVENTS.CARDS_OBTAINED, { cards: [], source: 'minepick' });
    assert.equal(manager.pendingAction, 'minepick');
  } finally {
    clearTimeout(manager.timer);
    manager.timer = null;
    manager.unsubscribers.forEach((unsubscribe) => unsubscribe());
  }
});
