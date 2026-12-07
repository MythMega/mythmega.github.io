/**
 * Tests that every day-dependent Illager quest write waits for the first clock synchronization.
 *
 * The manager is started before the clock worker answered, which is the case of an action taken in
 * the first seconds of the boot. Such a write must not read the frozen day of the previous session
 * (or `null` on a fresh save): it waits for the attempt, then uses the day the answer provides.
 * Nothing may be written while no day is available.
 *
 * Covered writes: `record()` (through `BOOSTER_OPENED`), `trackMinedBlocks()` (through
 * `MINING_UPDATED`), `announceAvailable()` and `claim()`. The tests run the real manager against the
 * in-memory storage, like the wiring tests.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage, readState, resetStorage, writeState } from './helpers/fake_storage.mjs';
import { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';
import {
  IllagerQuestManager,
  QUEST_ANNOUNCEMENT_MIN_BOOSTERS,
} from '../../js/business/IllagerQuestManager.js';
import { ILLAGER_QUESTS_STATE_KEY } from '../../js/business/IllagerQuestState.js';
import { ILLAGER_QUEST_TYPES } from '../../js/business/IllagerQuestTypes.js';

installFakeStorage();

/** A day on which the test quest is not active: reading it early would drop the write. */
const FROZEN_DAY = '2026-12-06';
/** The day the clock answer carries, on which the test quest is active. */
const ANSWER_DAY = '2026-12-01';

const OPEN_BOOSTER_QUEST = {
  id: 'open-booster',
  type: ILLAGER_QUEST_TYPES.OPEN_BOOSTER_DAILY,
  currencyId: 'TestCurrency',
  requirement: 2,
  start: '2026-11-25',
  expiration: '2026-12-02',
  rewards: { currency: 0, sparks: 0, xp: 0 },
};

const MINE_QUEST = {
  ...OPEN_BOOSTER_QUEST,
  id: 'mine-block',
  type: ILLAGER_QUEST_TYPES.MINE_BLOCK,
};

const originalGetCurrentUtcDay = dateSyncManager.getCurrentUtcDay;

test.afterEach(() => {
  dateSyncManager.getCurrentUtcDay = originalGetCurrentUtcDay;
});

/**
 * Builds a promise the test resolves when the clock worker is supposed to answer.
 *
 * @returns {{promise: Promise<void>, resolve: () => void}} The deferred attempt.
 */
function buildClockAttempt() {
  let resolve;
  const promise = new Promise((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/**
 * Builds a started manager with one quest, active from 2026-11-25 to 2026-12-02.
 *
 * The requirement is 2 so a single counter move never completes the quest, which keeps the
 * completion announcements out of the assertion.
 *
 * @param {Promise<void>} clockReady - First clock synchronization attempt.
 * @param {{quest?: object, seed?: object|null, stats?: object|null}} [options] - Quest under test
 *   and state to seed before the manager starts.
 * @returns {IllagerQuestManager} The started manager.
 */
function buildManager(clockReady, { quest = OPEN_BOOSTER_QUEST, seed = null, stats = null } = {}) {
  resetStorage();
  if (seed) writeState(ILLAGER_QUESTS_STATE_KEY, seed);
  if (stats) writeState(USER_STATE_KEYS.STATS, stats);

  const manager = new IllagerQuestManager();
  manager.init = async () => {};
  // The baseline of the mine counter is unrelated to these tests, and it writes the state: keep the
  // "nothing written" assertions about the write under test alone.
  manager.initializeMiningBaseline = async () => {};
  manager.quests = [quest];
  manager.log = () => {};
  manager.start(clockReady);
  return manager;
}

/**
 * Lets the asynchronous writes started by an event run to completion.
 *
 * @returns {Promise<void>} Resolves on a later macrotask.
 */
function flush() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

/**
 * Reads the persisted quest state.
 *
 * @returns {object|null} The normalized state, null when nothing was written yet.
 */
function questState() {
  return readState(ILLAGER_QUESTS_STATE_KEY) ?? null;
}

/**
 * Reads the persisted counter of one quest.
 *
 * @param {string} questId - Quest id.
 * @returns {number} The counter, 0 when the quest never recorded anything.
 */
function progressOf(questId) {
  return questState()?.progress?.[questId]?.count ?? 0;
}

/**
 * Removes the listeners of one manager.
 *
 * @param {IllagerQuestManager} manager - Started manager.
 * @returns {void}
 */
function stop(manager) {
  manager.unsubscribers.forEach((unsubscribe) => unsubscribe());
}

test('a counter triggered before the clock answer waits and lands on the answer day', async () => {
  const clock = buildClockAttempt();
  dateSyncManager.getCurrentUtcDay = () => FROZEN_DAY;
  const manager = buildManager(clock.promise);
  try {
    eventBus.emit(EVENTS.BOOSTER_OPENED, { source: 'daily' });
    await flush();
    assert.equal(questState(), null, 'nothing may be written before the answer');

    dateSyncManager.getCurrentUtcDay = () => ANSWER_DAY;
    clock.resolve();
    await flush();
    assert.equal(progressOf('open-booster'), 1);
  } finally {
    stop(manager);
  }
});

test('nothing is written while no day is available, even once the attempt is over', async () => {
  const clock = buildClockAttempt();
  dateSyncManager.getCurrentUtcDay = () => null;
  const manager = buildManager(clock.promise);
  try {
    eventBus.emit(EVENTS.BOOSTER_OPENED, { source: 'daily' });
    await flush();
    assert.equal(questState(), null);

    // An offline attempt resolves without a day: the counter must stay unwritten instead of
    // inventing one.
    clock.resolve();
    await flush();
    assert.equal(questState(), null);
  } finally {
    stop(manager);
  }
});

test('a mine counter triggered before the clock answer waits and uses the answer day', async () => {
  const clock = buildClockAttempt();
  dateSyncManager.getCurrentUtcDay = () => FROZEN_DAY;
  const manager = buildManager(clock.promise, {
    quest: MINE_QUEST,
    seed: { lastTotalMined: 4 },
  });
  try {
    eventBus.emit(EVENTS.MINING_UPDATED, { totalMined: 5 });
    await flush();
    assert.equal(questState().lastTotalMined, 4, 'the mine baseline must not move before the answer');
    assert.equal(progressOf('mine-block'), 0);

    dateSyncManager.getCurrentUtcDay = () => ANSWER_DAY;
    clock.resolve();
    await flush();
    assert.equal(progressOf('mine-block'), 1);
    assert.equal(questState().lastTotalMined, 5);
  } finally {
    stop(manager);
  }
});

test('a mine counter writes nothing while no day is available', async () => {
  const clock = buildClockAttempt();
  dateSyncManager.getCurrentUtcDay = () => null;
  const manager = buildManager(clock.promise, {
    quest: MINE_QUEST,
    seed: { lastTotalMined: 4 },
  });
  try {
    eventBus.emit(EVENTS.MINING_UPDATED, { totalMined: 5 });
    await flush();
    assert.equal(questState().lastTotalMined, 4);

    clock.resolve();
    await flush();
    assert.equal(questState().lastTotalMined, 4);
    assert.equal(progressOf('mine-block'), 0);
  } finally {
    stop(manager);
  }
});

test('the availability announcement waits for the clock and uses the answer day', async () => {
  const clock = buildClockAttempt();
  dateSyncManager.getCurrentUtcDay = () => FROZEN_DAY;
  const manager = buildManager(clock.promise, {
    stats: { boostersOpened: QUEST_ANNOUNCEMENT_MIN_BOOSTERS },
  });
  try {
    const pending = manager.announceAvailable();
    await flush();
    assert.deepEqual(questState()?.announced ?? [], [], 'nothing may be announced before the answer');

    dateSyncManager.getCurrentUtcDay = () => ANSWER_DAY;
    clock.resolve();
    const fresh = await pending;
    assert.deepEqual(fresh.map((quest) => quest.id), ['open-booster']);
    assert.deepEqual(questState().announced, ['open-booster']);
  } finally {
    stop(manager);
  }
});

test('the availability announcement writes nothing while no day is available', async () => {
  const clock = buildClockAttempt();
  dateSyncManager.getCurrentUtcDay = () => null;
  const manager = buildManager(clock.promise, {
    stats: { boostersOpened: QUEST_ANNOUNCEMENT_MIN_BOOSTERS },
  });
  try {
    const pending = manager.announceAvailable();
    await flush();
    assert.equal(questState(), null);

    clock.resolve();
    assert.deepEqual(await pending, []);
    assert.equal(questState(), null);
  } finally {
    stop(manager);
  }
});

test('a claim waits for the clock and uses the answer day', async () => {
  const clock = buildClockAttempt();
  dateSyncManager.getCurrentUtcDay = () => FROZEN_DAY;
  const manager = buildManager(clock.promise, {
    seed: { progress: { 'open-booster': { count: 2, claimedAt: null } } },
  });
  try {
    let outcome = 'pending';
    const pending = manager.claim('open-booster').then(
      () => {
        outcome = 'resolved';
      },
      () => {
        outcome = 'rejected';
      }
    );
    await flush();
    assert.equal(outcome, 'pending', 'the claim must wait for the answer');
    assert.equal(questState().progress['open-booster'].claimedAt, null, 'no claim before the answer');

    dateSyncManager.getCurrentUtcDay = () => ANSWER_DAY;
    clock.resolve();
    await pending;
    assert.equal(outcome, 'resolved');
    assert.equal(typeof questState().progress['open-booster'].claimedAt, 'string');
  } finally {
    stop(manager);
  }
});

test('a claim is refused without a day and writes nothing', async () => {
  const clock = buildClockAttempt();
  dateSyncManager.getCurrentUtcDay = () => null;
  const manager = buildManager(clock.promise, {
    seed: { progress: { 'open-booster': { count: 2, claimedAt: null } } },
  });
  try {
    const pending = manager.claim('open-booster').then(
      () => 'resolved',
      () => 'rejected'
    );
    await flush();
    assert.equal(questState().progress['open-booster'].claimedAt, null);

    clock.resolve();
    assert.equal(await pending, 'rejected');
    assert.equal(questState().progress['open-booster'].claimedAt, null);
  } finally {
    stop(manager);
  }
});
