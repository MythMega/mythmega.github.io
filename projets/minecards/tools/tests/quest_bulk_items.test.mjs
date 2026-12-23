/**
 * Bulk item use advances the Illager quest by the number of items spent.
 *
 * A pearl, pickaxe or bundle use of 3 must move the quest counter by 3, not by 1.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage, readState, resetStorage } from './helpers/fake_storage.mjs';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';
import { IllagerQuestManager } from '../../js/business/IllagerQuestManager.js';
import { ILLAGER_QUESTS_STATE_KEY } from '../../js/business/IllagerQuestState.js';
import { ILLAGER_QUEST_TYPES } from '../../js/business/IllagerQuestTypes.js';

installFakeStorage();

const DAY = '2026-12-22';
const originalGetCurrentUtcDay = dateSyncManager.getCurrentUtcDay;

test.afterEach(() => {
  dateSyncManager.getCurrentUtcDay = originalGetCurrentUtcDay;
});

/**
 * Returns a flush promise that lets async quest records finish.
 *
 * @returns {Promise<void>} Resolves on the next macrotask.
 */
function flush() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

test('bulk bundle, pearl and pickaxe uses each count every item spent', async () => {
  resetStorage();
  dateSyncManager.getCurrentUtcDay = () => DAY;
  const manager = new IllagerQuestManager();
  manager.init = async () => {};
  manager.initializeMiningBaseline = async () => {};
  manager.quests = [
    ILLAGER_QUEST_TYPES.USE_BUNDLE,
    ILLAGER_QUEST_TYPES.USE_ENDER_PEARL,
    ILLAGER_QUEST_TYPES.USE_GOLD_PICKAXE,
  ].map((type) => ({
    id: `bulk-${type}`,
    type,
    currencyId: 'TestCurrency',
    requirement: 20,
    start: '2026-12-01',
    expiration: '2026-12-31',
    rewards: { currency: 1, sparks: 0, xp: 0 },
  }));
  manager.log = () => {};
  manager.start();

  try {
    // One event at a time: each quest record is its own read-modify-write transaction.
    eventBus.emit(EVENTS.BUNDLE_USED, { amount: 3, blocksAdded: 30 });
    await flush();
    eventBus.emit(EVENTS.ENDER_PEARL_USED, { amount: 2, count: 0, enderEyes: 2 });
    await flush();
    eventBus.emit(EVENTS.GOLDEN_PICKAXE_USED, { amount: 4, count: 0, remaining: 4 });
    await flush();

    const progress = readState(ILLAGER_QUESTS_STATE_KEY)?.progress ?? {};
    assert.equal(progress[`bulk-${ILLAGER_QUEST_TYPES.USE_BUNDLE}`]?.count, 3);
    assert.equal(progress[`bulk-${ILLAGER_QUEST_TYPES.USE_ENDER_PEARL}`]?.count, 2);
    assert.equal(progress[`bulk-${ILLAGER_QUEST_TYPES.USE_GOLD_PICKAXE}`]?.count, 4);

    eventBus.emit(EVENTS.BUNDLE_USED, null);
    await flush();
    assert.equal(
      readState(ILLAGER_QUESTS_STATE_KEY).progress[`bulk-${ILLAGER_QUEST_TYPES.USE_BUNDLE}`].count,
      4,
      'an event without amount still counts one use'
    );
  } finally {
    manager.unsubscribers.forEach((unsubscribe) => unsubscribe());
  }
});
