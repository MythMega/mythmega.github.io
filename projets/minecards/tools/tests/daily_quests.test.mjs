/**
 * Daily quests - the three errands drawn each UTC day from `settings/dailyquest.json`.
 *
 * Reference: `js/business/IllagerQuestManager.js` (`normalizeDailyPool`, `buildDailyQuests`,
 * `getDailyState`, `claim`) and `js/business/IllagerQuestState.js` (the two completion counters).
 *
 * The contract these tests protect:
 *   - the same day draws the SAME three quests for every player, because the seed is
 *     `"<day>-<questNumber>"` (1, 2, 3) and nothing else;
 *   - the three quests have three DIFFERENT types, with a requirement inside its range;
 *   - each reward stays inside the `Values` ranges of the entry;
 *   - a blacklisted type and a `CustomWebsiteOpen` without a URL are never drawn, while one with a
 *     URL keeps its `Label` and its `UrlButtonGo`;
 *   - several `CustomWebsiteOpen` entries with different titles are all kept and can be drawn on
 *     the same day, a duplicate title or a missing `Label` is dropped, and the click of one page
 *     only advances its own quest;
 *   - the badge is green when a quest waits to be claimed, orange while a quest remains, and absent
 *     once every quest is claimed;
 *   - a daily claim raises `stats.dailyQuestsCompleted` ONLY, never the classic
 *     `stats.questsCompleted` (the two trophies are separate);
 *   - a pool read without an online account loses the objectives that need the worker, and the day
 *     still draws its three quests from what is left.
 *
 * The tests run the real manager against the in-memory storage, like the other quest tests.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage, readState, resetStorage } from './helpers/fake_storage.mjs';
import { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import {
  DAILY_QUEST_COUNT,
  ILLAGER_QUEST_TYPES,
  IllagerQuestManager,
  ONLINE_DAILY_QUESTS,
} from '../../js/business/IllagerQuestManager.js';
import {
  ILLAGER_QUESTS_STATE_KEY,
  countClaimedDailyQuests,
  countClaimedQuests,
} from '../../js/business/IllagerQuestState.js';
import trophyManager from '../../js/business/TrophyManager.js';

installFakeStorage();

const DAY = '2026-12-12';

/** One `Values` block, written like the shipped file: the ShareBinder ranges. */
const VALUES = {
  XP: { Min: 3, Max: 5 },
  Sparks: { Min: 1, Max: 3 },
  Requirements: { Min: 1, Max: 1 },
};

/** A pool with exactly three usable types, a blacklisted one and the unplayable one. */
const POOL = {
  ListPossibleQuest: [
    { Quest: 'ShareBinder', Values: VALUES },
    { Quest: 'MineBlock', Values: VALUES },
    { Quest: 'SellCard', Values: VALUES },
    { Quest: 'ChangeCardRendering', Values: VALUES },
    { Quest: 'CustomWebsiteOpen', Values: VALUES },
  ],
  BlacklistedQuest: ['ChangeCardRendering'],
};

const originalGetCurrentUtcDay = dateSyncManager.getCurrentUtcDay;
const originalEvaluate = trophyManager.evaluate;

test.afterEach(() => {
  dateSyncManager.getCurrentUtcDay = originalGetCurrentUtcDay;
  trophyManager.evaluate = originalEvaluate;
});

/**
 * Builds a manager that reads a test pool instead of the shipped file.
 *
 * @param {object} [pool=POOL] - Raw content of `settings/dailyquest.json`.
 * @returns {IllagerQuestManager} The manager.
 */
function buildManager(pool = POOL) {
  dateSyncManager.getCurrentUtcDay = () => DAY;
  const manager = new IllagerQuestManager();
  manager.init = async () => {};
  manager.log = () => {};
  manager.quests = [];
  manager.dailyPool = IllagerQuestManager.normalizeDailyPool(pool);
  return manager;
}

test('the same day draws three different quests with a requirement of one', () => {
  const first = buildManager().buildDailyQuests(DAY);
  const second = buildManager().buildDailyQuests(DAY);

  assert.equal(first.length, DAILY_QUEST_COUNT);
  assert.deepEqual(first, second, 'the same day must draw the same quests');
  assert.deepEqual(
    first.map((quest) => quest.id.slice(-1)),
    ['1', '2', '3'],
    'the quests are numbered from 1, the number the seed uses'
  );
  assert.equal(
    new Set(first.map((quest) => quest.type)).size,
    DAILY_QUEST_COUNT,
    'the three quests must ask for three different objectives'
  );
  first.forEach((quest) => assert.equal(quest.requirement, 1));
});

test('every daily reward stays inside the declared ranges', () => {
  buildManager()
    .buildDailyQuests(DAY)
    .forEach((quest) => {
      assert.equal(quest.rewards.currency, 0);
      assert.ok(quest.rewards.sparks >= 1 && quest.rewards.sparks <= 3, `sparks ${quest.rewards.sparks}`);
      assert.ok(quest.rewards.xp >= 3 && quest.rewards.xp <= 5, `xp ${quest.rewards.xp}`);
    });
});

test('a blacklisted type and a CustomWebsiteOpen without a URL are never drawn', () => {
  const types = new Set(
    buildManager()
      .buildDailyQuests(DAY)
      .map((quest) => quest.type)
  );
  assert.ok(!types.has('ChangeCardRendering'));
  assert.ok(!types.has('CustomWebsiteOpen'));
});

test('a CustomWebsiteOpen entry keeps its label and its URL', () => {
  const manager = buildManager({
    ListPossibleQuest: [
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: 'Soutenir', En: 'Support' },
        UrlButtonGo: 'https://example.org/help',
      },
      { Quest: 'ShareBinder', Values: VALUES },
      { Quest: 'MineBlock', Values: VALUES },
    ],
  });

  const quest = manager.buildDailyQuests(DAY).find((entry) => entry.type === 'CustomWebsiteOpen');
  assert.ok(quest, 'a CustomWebsiteOpen with a URL must be drawable');
  assert.equal(quest.labels.fr, 'Soutenir');
  assert.equal(quest.labels.en, 'Support');
  assert.equal(quest.url, 'https://example.org/help');

  const dropped = IllagerQuestManager.normalizeDailyPool({
    ListPossibleQuest: [{ Quest: 'CustomWebsiteOpen', Values: VALUES }],
  });
  assert.equal(dropped.length, 0, 'a CustomWebsiteOpen without a URL has nothing to open');
});

test('several CustomWebsiteOpen entries keep their own title and are drawn separately', async () => {
  const pool = {
    ListPossibleQuest: [
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: 'Soutenir', En: 'Support' },
        UrlButtonGo: 'https://example.org/help',
      },
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: 'Rejoindre', En: 'Join' },
        UrlButtonGo: 'https://example.org/join',
      },
    ],
  };
  const manager = buildManager(pool);
  assert.equal(manager.dailyPool.length, 2, 'two entries with different titles are both kept');

  const quests = manager.buildDailyQuests(DAY);
  assert.equal(quests.length, 2, 'the day can offer both pages');
  assert.deepEqual(
    quests.map((quest) => quest.labels.fr).sort(),
    ['Rejoindre', 'Soutenir']
  );
  assert.equal(new Set(quests.map((quest) => quest.id)).size, 2);

  const dropped = IllagerQuestManager.normalizeDailyPool({
    ListPossibleQuest: [
      ...pool.ListPossibleQuest,
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { en: ' SUPPORT ', fr: ' soutenir ' },
        UrlButtonGo: 'https://example.org/duplicate',
      },
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        UrlButtonGo: 'https://example.org/unlabelled',
      },
    ],
  });
  assert.equal(dropped.length, 2, 'a duplicate title and an unlabelled entry are ignored');

  // Recording the click of one page only advances its own quest.
  resetStorage();
  const [first, second] = quests;
  await manager.record(ILLAGER_QUEST_TYPES.CUSTOM_WEBSITE_OPEN, 1, first.id);
  const state = readState(ILLAGER_QUESTS_STATE_KEY);
  assert.equal(state?.progress?.[first.id]?.count ?? 0, 1);
  assert.equal(state?.progress?.[second.id]?.count ?? 0, 0, 'the other page is untouched');
});

test('a daily claim raises only the daily quest counter', async () => {
  trophyManager.evaluate = async () => {};
  const manager = buildManager();
  const quest = manager.buildDailyQuests(DAY)[0];
  resetStorage({
    user_state: {
      [USER_STATE_KEYS.SPARKS]: 0,
      // A classic counter already earned: the daily claim must leave it untouched.
      [USER_STATE_KEYS.STATS]: { questsCompleted: 7 },
      [ILLAGER_QUESTS_STATE_KEY]: {
        progress: { [quest.id]: { count: 1, claimedAt: null } },
        experience: 0,
        lastTotalMined: 0,
        announced: [],
      },
    },
  });

  const result = await manager.claim(quest.id);

  const stats = readState(USER_STATE_KEYS.STATS);
  assert.equal(stats.dailyQuestsCompleted, 1);
  assert.equal(stats.questsCompleted, 7);

  const state = readState(ILLAGER_QUESTS_STATE_KEY);
  assert.ok(state.progress[quest.id].claimedAt, 'the quest must be marked as claimed');
  assert.equal(state.experience, result.rewards.xp);
  assert.equal(countClaimedDailyQuests(state), 1);
  assert.equal(countClaimedQuests(state), 0, 'a daily quest is not a classic one');
});

test('the badge is green when ready, orange while a quest remains, and absent otherwise', async () => {
  const manager = buildManager({
    ListPossibleQuest: [
      { Quest: 'ShareBinder', Values: { ...VALUES, Requirements: { Min: 2, Max: 2 } } },
      { Quest: 'MineBlock', Values: { ...VALUES, Requirements: { Min: 2, Max: 2 } } },
      { Quest: 'SellCard', Values: { ...VALUES, Requirements: { Min: 2, Max: 2 } } },
    ],
  });
  const quest = manager.buildDailyQuests(DAY)[0];

  /**
   * Seeds one counter for the first daily quest.
   *
   * @param {number} count - Progress to store.
   * @param {string|null} [claimedAt=null] - Claim instant, null while unclaimed.
   * @returns {Promise<void>} Resolves once the state is written.
   */
  const seed = async (count, claimedAt = null) => {
    resetStorage({
      user_state: {
        [ILLAGER_QUESTS_STATE_KEY]: {
          progress: { [quest.id]: { count, claimedAt } },
          experience: 0,
          lastTotalMined: 0,
          announced: [],
        },
      },
    });
    return (await manager.getDailyState()).badge;
  };

  /**
   * Seeds the three quests of the day as claimed, then reads the badge.
   *
   * @returns {Promise<string>} The badge state.
   */
  const seedAllClaimed = async () => {
    const progress = {};
    manager.buildDailyQuests(DAY).forEach((entry) => {
      progress[entry.id] = { count: 2, claimedAt: '2026-12-12T00:00:00.000Z' };
    });
    resetStorage({
      user_state: {
        [ILLAGER_QUESTS_STATE_KEY]: {
          progress,
          experience: 0,
          lastTotalMined: 0,
          announced: [],
        },
      },
    });
    return (await manager.getDailyState()).badge;
  };

  assert.equal(await seed(0), 'progress');
  assert.equal(await seed(1), 'progress');
  assert.equal(await seed(2), 'ready');
  assert.equal(
    await seed(2, '2026-12-12T00:00:00.000Z'),
    'progress',
    'the two other quests of the day still remain'
  );
  assert.equal(await seedAllClaimed(), 'none');
});

/** A pool mixing the online objectives and three objectives anybody can do. */
const MIXED_POOL = {
  ListPossibleQuest: [
    { Quest: 'LikeFriend', Values: VALUES },
    { Quest: 'OpenFriendBinder', Values: VALUES },
    { Quest: 'AddFriend', Values: VALUES },
    { Quest: 'TradeComplete', Values: VALUES },
    { Quest: 'MineBlock', Values: VALUES },
    { Quest: 'SellCard', Values: VALUES },
    { Quest: 'ShareBinder', Values: VALUES },
  ],
};

test('the online objectives are the four that answer only on the worker', () => {
  assert.deepEqual([...ONLINE_DAILY_QUESTS].sort(), [
    'AddFriend',
    'LikeFriend',
    'OpenFriendBinder',
    'TradeComplete',
  ]);
});

test('a player without an online account never draws an online objective', async () => {
  const manager = buildManager(MIXED_POOL);
  manager.hasOnlineAccount = async () => false;

  const pool = await manager.removeOnlineOnlyQuests(manager.dailyPool);
  assert.deepEqual(
    pool.map((entry) => entry.type),
    ['MineBlock', 'SellCard', 'ShareBinder'],
    'the four impossible objectives are removed, the rest is untouched'
  );

  // The draw still has to fill the day: three different quests, none of them online.
  manager.dailyPool = pool;
  const quests = manager.buildDailyQuests(DAY);
  assert.equal(quests.length, DAILY_QUEST_COUNT);
  assert.equal(new Set(quests.map((quest) => quest.type)).size, DAILY_QUEST_COUNT);
  quests.forEach((quest) => {
    assert.ok(!ONLINE_DAILY_QUESTS.includes(quest.type), `${quest.type} needs the worker`);
  });
});

test('an account that can reach the worker keeps the whole pool', async () => {
  const manager = buildManager(MIXED_POOL);
  manager.hasOnlineAccount = async () => true;

  const pool = await manager.removeOnlineOnlyQuests(manager.dailyPool);
  assert.equal(pool, manager.dailyPool, 'nothing is copied nor removed');
  assert.equal(pool.length, MIXED_POOL.ListPossibleQuest.length);
});
