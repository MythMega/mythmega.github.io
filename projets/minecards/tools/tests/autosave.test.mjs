/**
 * Autosave tests - which action uploads, when, and only for an account that is already online.
 *
 * The manager is pure orchestration: the events it listens to are simulated, and the two worker
 * calls of `SaveSyncManager` are stubbed. No real request leaves the process.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { installFakeStorage } from './helpers/fake_storage.mjs';
import {
  AutosaveManager,
  AUTOSAVE_CARD_SOURCES,
  AUTOSAVE_DELAY_MS,
} from '../../js/business/AutosaveManager.js';
import {
  AccountManager,
  AUTOSAVE_ACTION_IDS,
} from '../../js/business/AccountManager.js';
import { saveSyncManager } from '../../js/business/SaveSyncManager.js';
import socialManager from '../../js/business/SocialManager.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';

installFakeStorage();

const originalGetLastSaveDate = saveSyncManager.getLastSaveDate;
const originalUploadCurrentSave = saveSyncManager.uploadCurrentSave;
const originalGetAuthCode = socialManager.getAuthCode;

/** Set by each test to control the two stubbed worker calls. */
let online = true;
let uploads = 0;

/** Secret code answered by the online-account stub (empty string for a local-only account). */
let authCode = 'ABCDEFGH12345678';

test.beforeEach(() => {
  online = true;
  uploads = 0;
  authCode = 'ABCDEFGH12345678';
  socialManager.getAuthCode = async () => authCode;
  saveSyncManager.getLastSaveDate = async () => ({ exists: online, savedAt: null });
  saveSyncManager.uploadCurrentSave = async () => {
    uploads += 1;
    return { status: 'ok', savedAt: null, kept: 1, byteLength: 1 };
  };
});

test.afterEach(() => {
  socialManager.getAuthCode = originalGetAuthCode;
  saveSyncManager.getLastSaveDate = originalGetLastSaveDate;
  saveSyncManager.uploadCurrentSave = originalUploadCurrentSave;
});

/**
 * Replaces the timers of the process by a manual clock, so a test can inspect the delay and the
 * cancellation of the debounce without waiting two real seconds.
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
 * Removes the listeners and timer of a manager after a test.
 *
 * @param {AutosaveManager} manager - Manager to clean up.
 * @returns {void}
 */
function stop(manager) {
  if (manager.timer !== null) clearTimeout(manager.timer);
  manager.timer = null;
  manager.unsubscribers.forEach((unsubscribe) => unsubscribe());
  manager.unsubscribers = [];
}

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

test('a local-only account never asks the worker nor uploads', async () => {
  const manager = new AutosaveManager();
  authCode = '';
  let reads = 0;
  saveSyncManager.getLastSaveDate = async () => {
    reads += 1;
    return { exists: true, savedAt: null };
  };

  await flushNow(manager, 'purchase');

  assert.equal(reads, 0);
  assert.equal(uploads, 0);
  assert.equal(manager.uploadedBefore, false);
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
    stop(manager);
  }
});

test('the delay is 2 seconds and a new event cancels the older timer', () => {
  assert.equal(AUTOSAVE_DELAY_MS, 2000);
  const clock = captureTimers();
  const manager = new AutosaveManager();
  try {
    manager.schedule('sale');
    const firstId = manager.timer;
    assert.equal(clock.timers.get(firstId).delay, 2000);
    assert.equal(clock.timers.size, 1);

    manager.schedule('item');
    assert.notEqual(manager.timer, firstId);
    assert.equal(clock.timers.has(firstId), false);
    assert.equal(clock.timers.size, 1);
    assert.equal(clock.timers.get(manager.timer).delay, 2000);
    assert.equal(manager.pendingAction, 'item');
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('each new event schedules its action and unrelated payloads are ignored', () => {
  const clock = captureTimers();
  const manager = new AutosaveManager();
  manager.start();
  /**
   * Emits one event and reads the action, if any, scheduled by the manager.
   *
   * @param {string} name - Event name.
   * @param {object} payload - Event payload.
   * @returns {string|null} The action scheduled by that event.
   */
  const actionOf = (name, payload) => {
    if (manager.timer !== null) clearTimeout(manager.timer);
    manager.timer = null;
    manager.pendingAction = null;
    eventBus.emit(name, payload);
    return manager.pendingAction;
  };
  try {
    assert.equal(actionOf(EVENTS.CARD_SOLD, { key: 'k', copies: 1 }), 'sale');
    assert.equal(actionOf(EVENTS.TRADE_ACTION, { action: 'created', tradeId: 1 }), 'online');
    assert.equal(actionOf(EVENTS.FOLLOW_ADDED, { uuid: 'x' }), 'online');
    assert.equal(actionOf(EVENTS.FOLLOW_REMOVED, { uuid: 'x' }), 'online');
    assert.equal(actionOf(EVENTS.FRIEND_LIKED, { count: 1 }), 'online');
    assert.equal(actionOf(EVENTS.ENDER_PEARL_USED, {}), 'item');
    assert.equal(actionOf(EVENTS.GOLDEN_PICKAXE_USED, {}), 'item');
    assert.equal(actionOf(EVENTS.BUNDLE_USED, { blocksAdded: 10 }), 'item');
    assert.equal(actionOf(EVENTS.PROFILE_CARD_PUBLISHED, { action: 'updated' }), 'publish');
    assert.equal(actionOf(EVENTS.CARDS_OBTAINED, { source: 'gift' }), 'gift');
    assert.equal(actionOf(EVENTS.CARDS_OBTAINED, { source: 'levelreward' }), 'levelreward');
    assert.equal(actionOf(EVENTS.CARDS_OBTAINED, { source: 'trade' }), 'trade');

    assert.equal(actionOf(EVENTS.MINING_UPDATED, { broke: true, remaining: 0 }), 'mineempty');
    assert.equal(actionOf(EVENTS.MINING_UPDATED, { broke: true, remaining: 1 }), null);
    assert.equal(actionOf(EVENTS.MINING_UPDATED, { remaining: 0 }), null);

    assert.equal(
      actionOf(EVENTS.ILLAGER_QUESTS_UPDATED, { questId: 'q', claimed: true, daily: true }),
      'dailyquest'
    );
    assert.equal(
      actionOf(EVENTS.ILLAGER_QUESTS_UPDATED, { questId: 'q', claimed: true, daily: false }),
      null
    );
    assert.equal(
      actionOf(EVENTS.ILLAGER_QUESTS_UPDATED, { questId: 'q', claimed: true }),
      null
    );
    assert.equal(
      actionOf(EVENTS.ILLAGER_QUESTS_UPDATED, { type: 'mine_block', amount: 1 }),
      null
    );
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('a nested batch arms a single upload when the outermost batch closes', async () => {
  const clock = captureTimers();
  const manager = new AutosaveManager();
  manager.start();
  try {
    manager.beginBatch();
    manager.beginBatch();
    eventBus.emit(EVENTS.BOOSTER_OPENED, { setId: 'A1' });
    eventBus.emit(EVENTS.CARDS_OBTAINED, { cards: [], source: 'purchase' });
    eventBus.emit(EVENTS.CARD_SOLD, { key: 'k', copies: 1 });
    assert.equal(manager.batchDepth, 2);
    assert.equal(manager.timer, null);
    assert.equal(clock.scheduled(), 0);

    manager.endBatch();
    assert.equal(manager.batchDepth, 1);
    assert.equal(manager.timer, null);
    assert.equal(clock.scheduled(), 0);

    manager.endBatch();
    assert.equal(manager.batchDepth, 0);
    assert.notEqual(manager.timer, null);
    assert.equal(clock.scheduled(), 1);
    assert.equal(clock.timers.get(manager.timer).delay, 2000);
    assert.equal(manager.pendingAction, 'sale');

    // The single timer really performs one upload with the final action.
    const scheduled = [...clock.timers.values()][0];
    clock.restore();
    scheduled.callback();
    await delay(20);
    assert.equal(uploads, 1);
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('a batch opening cancels a timer that was already armed and re-arms once at the end', () => {
  const clock = captureTimers();
  const manager = new AutosaveManager();
  try {
    manager.schedule('sale');
    const firstId = manager.timer;
    manager.beginBatch();
    assert.equal(manager.timer, null);
    assert.equal(clock.timers.has(firstId), false);
    assert.equal(manager.pendingAction, 'sale');
    manager.endBatch();
    assert.notEqual(manager.timer, null);
    assert.equal(clock.timers.size, 1);
    assert.equal(clock.scheduled(), 2);
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('flush returns the request state and the server datetime', async () => {
  const manager = new AutosaveManager();
  assert.deepEqual(await manager.flush(), { status: 'skipped', savedAt: null });

  saveSyncManager.uploadCurrentSave = async () => {
    uploads += 1;
    return { status: 'ok', savedAt: '2026-12-19 10:05:00', kept: 1, byteLength: 1 };
  };
  manager.schedule('sale');
  clearTimeout(manager.timer);
  manager.timer = null;
  assert.deepEqual(await manager.flush(), {
    status: 'ok',
    savedAt: '2026-12-19 10:05:00',
  });
  assert.equal(uploads, 1);

  online = false;
  manager.uploadedBefore = null;
  manager.schedule('sale');
  clearTimeout(manager.timer);
  manager.timer = null;
  assert.deepEqual(await manager.flush(), { status: 'offline', savedAt: null });

  saveSyncManager.uploadCurrentSave = async () => {
    throw new Error('upload failed');
  };
  manager.uploadedBefore = true;
  manager.schedule('sale');
  clearTimeout(manager.timer);
  manager.timer = null;
  assert.deepEqual(await manager.flush(), { status: 'error', savedAt: null });
});

test('an action arriving during an upload is queued and scheduled once the upload ends', async () => {
  const clock = captureTimers();
  const manager = new AutosaveManager();
  manager.uploadedBefore = true;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  saveSyncManager.uploadCurrentSave = async () => {
    uploads += 1;
    await gate;
    return { status: 'ok', savedAt: '2026-12-19 10:05:00', kept: 1, byteLength: 1 };
  };
  try {
    manager.schedule('sale');
    clearTimeout(manager.timer);
    manager.timer = null;
    const running = manager.flush();
    manager.schedule('item');
    assert.equal(clock.timers.size, 1);
    clearTimeout(manager.timer);
    manager.timer = null;
    assert.deepEqual(await manager.flush(), { status: 'queued', savedAt: null });
    release();
    assert.deepEqual(await running, { status: 'ok', savedAt: '2026-12-19 10:05:00' });
    assert.equal(manager.pendingAction, 'item');
    assert.equal(manager.timer !== null, true);
    assert.equal(clock.timers.size, 1);
    assert.equal(uploads, 1);
  } finally {
    stop(manager);
    clock.restore();
  }
});

test('suspend holds boot uploads, resume re-arms them or drops the pending action', async () => {
  const clock = captureTimers();
  const manager = new AutosaveManager();
  manager.uploadedBefore = true;
  try {
    manager.schedule('sale');
    assert.notEqual(manager.timer, null);
    manager.suspend();
    assert.equal(manager.suspended, true);
    assert.equal(manager.timer, null);

    manager.schedule('item');
    assert.equal(manager.timer, null);
    assert.equal(manager.pendingAction, 'item');
    // A held manager never uploads, even when flush is called directly, and keeps its action.
    assert.deepEqual(await manager.flush(), { status: 'skipped', savedAt: null });
    assert.equal(manager.pendingAction, 'item');
    assert.equal(uploads, 0);

    manager.resume();
    assert.equal(manager.suspended, false);
    assert.notEqual(manager.timer, null);
    assert.equal(manager.pendingAction, 'item');
    assert.equal(clock.timers.size, 1);

    manager.suspend();
    manager.resume({ discardPending: true });
    assert.equal(manager.pendingAction, null);
    assert.equal(manager.timer, null);
    assert.equal(clock.timers.size, 0);
  } finally {
    stop(manager);
    clock.restore();
  }
});
