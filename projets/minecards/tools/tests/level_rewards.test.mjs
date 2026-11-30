/**
 * Tests for the one-shot level rewards.
 *
 * The manager reads its stages from `settings/level_up_reward.json`, derives the player level from
 * the trophies, and writes every reward of a step plus its claim in ONE transaction. These tests
 * pin the parsing of the file (stages, milestone icons), the claim rules (reached, once, rolled
 * back on a failed write), and the three reward paths that carry state: Sparks, a resource
 * and a collected card. Boosters are covered too, with the quota manager borrowing the transaction.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';

import {
  clearWriteFailure,
  failWrite,
  installFakeStorage,
  readCollection,
  readState,
  resetStorage,
  STORES,
} from './helpers/fake_storage.mjs';
import Card from '../../js/classes/Card.js';
import { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import dailyRewardManager from '../../js/business/DailyRewardManager.js';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import {
  LevelRewardManager,
  LEVEL_REWARD_ERRORS,
} from '../../js/business/LevelRewardManager.js';

installFakeStorage();

const ROOT = new URL('../../', import.meta.url);
const SHIPPED = JSON.parse(readFileSync(new URL('settings/level_up_reward.json', ROOT), 'utf8'));
const DAY = '2026-11-01';

const CARD = new Card({
  id: 'SERIE-TEST / R001',
  index: 'SERIE-TEST / R001',
  names: { fr: 'Carte de palier' },
  descriptions: {},
  rarity: 1,
  style: 'classic',
  illustration: 'cards/test.png',
  set: 'A1',
});

/** Small board used by the rule tests: one milestone, a resource, a card and a booster. */
const FIXTURE = {
  Stages: [
    {
      Background: './background/1.webp',
      Stage_Index: 1,
      Stage_Name: 'Test shaft',
      Steps: [
        {
          Icon: './assets/img/levels/levelicons/1.png',
          ID: 'test-1',
          Level: 1,
          Rewards: [{ Count: 3, Item: 'Sparks' }],
        },
        { ID: 'test-2', Level: 2, Rewards: [{ Count: 5, Item: 'Stone Dust' }] },
        {
          ID: 'test-3',
          Level: 3,
          Rewards: [
            { Count: 1, Item: 'Card', Data: { Selector: 'Defined', Card: CARD.index } },
            { Count: 2, Item: 'Sparks' },
          ],
        },
        { ID: 'test-4', Level: 4, Rewards: [{ Count: 1, Item: 'Booster', Data: { Serie: 'A1' } }] },
        { ID: 'test-5', Level: 5, Rewards: [{ Count: 1, Item: '' }] },
      ],
    },
  ],
};

/** Original dependencies, restored after each test. */
const originalFetch = globalThis.fetch;
const originalGetBoosterChoices = dailyRewardManager.getBoosterChoices;
const originalResolveCard = dailyRewardManager.resolveCard;
const originalEnsureDailyReset = dateSyncManager.ensureDailyReset;
const originalGetRemainingBoosters = dateSyncManager.getRemainingBoosters;
const originalEmitQuotaUpdated = dateSyncManager.emitQuotaUpdated;
const originalKnownSets = dateSyncManager.knownSets;

test.beforeEach(() => {
  resetStorage({
    user_state: {
      [USER_STATE_KEYS.SPARKS]: 0,
      [USER_STATE_KEYS.STATS]: {},
      [USER_STATE_KEYS.MINING]: {
        lastResetDay: DAY,
        minedToday: 0,
        clicks: 0,
        resources: {},
        blocksMined: {},
        totalMined: 0,
        sparksFound: 0,
        bundles: 0,
        bundleBlocks: 0,
      },
    },
  });
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  dailyRewardManager.getBoosterChoices = originalGetBoosterChoices;
  dailyRewardManager.resolveCard = originalResolveCard;
  dateSyncManager.ensureDailyReset = originalEnsureDailyReset;
  dateSyncManager.getRemainingBoosters = originalGetRemainingBoosters;
  dateSyncManager.emitQuotaUpdated = originalEmitQuotaUpdated;
  dateSyncManager.knownSets = originalKnownSets;
  clearWriteFailure();
});

/**
 * Builds a manager reading a payload instead of the network, at a fixed level.
 *
 * @param {object} payload - JSON body the fake `fetch` answers.
 * @param {{level?: number}} [options] - Player level the manager reports.
 * @returns {LevelRewardManager} The manager.
 */
function buildManager(payload = FIXTURE, { level = 5 } = {}) {
  const manager = new LevelRewardManager();
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => structuredClone(payload),
  });
  manager.getLevel = async () => level;
  manager.log = () => {};
  return manager;
}

test('the shipped file keeps its five stages and their 84 steps', async () => {
  const manager = buildManager(SHIPPED);
  const stages = await manager.load();

  assert.equal(stages.length, 5);
  assert.equal(stages.reduce((total, stage) => total + stage.steps.length, 0), 84);
  assert.deepEqual(
    stages.map((stage) => stage.steps.length),
    [9, 35, 20, 20, 0]
  );
  assert.equal(
    stages[0].steps[0].icon,
    './assets/img/levels/levelicons/1.png',
    'the milestone of level 1 carries its picture'
  );
  assert.equal(stages[0].steps[1].icon, null, 'a plain step has no picture');
  assert.equal(stages[1].steps[0].level, 10);
  assert.equal(stages[4].steps.length, 0, 'the coming-soon stage is kept');
});

test('every slot of the shipped file exists and is parsed per state and kind', async () => {
  const manager = buildManager(SHIPPED);
  await manager.load();

  assert.deepEqual(manager.frames, {
    claimed: {
      items: './assets/img/levels/frame/claimed/items.png',
      card: './assets/img/levels/frame/claimed/cards.png',
      booster: './assets/img/levels/frame/claimed/booster.png',
    },
    unclaimed: {
      items: './assets/img/levels/frame/unclaimed/items.png',
      card: './assets/img/levels/frame/unclaimed/cards.png',
      booster: './assets/img/levels/frame/unclaimed/boosters.png',
    },
  });

  Object.values(manager.frames)
    .flatMap((group) => Object.values(group))
    .forEach((path) => {
      assert.ok(
        existsSync(new URL(path.replace(/^\.\//, ''), ROOT)),
        `"${path}" does not exist on disk`
      );
    });
});

test('every milestone of the shipped file names an existing level icon', async () => {
  const manager = buildManager(SHIPPED);
  const stages = await manager.load();
  const milestones = stages.flatMap((stage) => stage.steps).filter((step) => step.icon);

  assert.equal(milestones.length, 18, 'every ten levels has a milestone picture');
  milestones.forEach((step) => {
    assert.ok(
      existsSync(new URL(step.icon.replace(/^\.\//, ''), ROOT)),
      `"${step.icon}" does not exist on disk`
    );
  });
});

test('a step without a usable reward is dropped', async () => {
  const manager = buildManager(FIXTURE);
  const stages = await manager.load();
  const ids = stages[0].steps.map((step) => step.id);

  assert.deepEqual(ids, ['test-1', 'test-2', 'test-3', 'test-4']);
});

test('a claim grants its Sparks once and records the step', async () => {
  const manager = buildManager(FIXTURE, { level: 1 });

  const result = await manager.claim('test-1');

  assert.equal(result.level, 1);
  assert.equal(readState(USER_STATE_KEYS.SPARKS), 3);
  assert.deepEqual(readState(USER_STATE_KEYS.LEVEL_REWARDS), { claimed: ['test-1'] });

  await assert.rejects(
    () => manager.claim('test-1'),
    (error) => error.code === LEVEL_REWARD_ERRORS.ALREADY_CLAIMED
  );
  assert.equal(readState(USER_STATE_KEYS.SPARKS), 3, 'a second claim grants nothing');
  assert.deepEqual(readState(USER_STATE_KEYS.LEVEL_REWARDS), { claimed: ['test-1'] });
});

test('a step above the player level is refused and writes nothing', async () => {
  const manager = buildManager(FIXTURE, { level: 1 });

  await assert.rejects(
    () => manager.claim('test-2'),
    (error) => error.code === LEVEL_REWARD_ERRORS.LOCKED
  );
  await assert.rejects(
    () => manager.claim('unknown-step'),
    (error) => error.code === LEVEL_REWARD_ERRORS.NO_STEP
  );
  assert.equal(readState(USER_STATE_KEYS.SPARKS), 0);
  assert.equal(readState(USER_STATE_KEYS.LEVEL_REWARDS), undefined);
});

test('hasClaimable follows the level and the stored claims', async () => {
  const manager = buildManager(FIXTURE, { level: 2 });

  assert.equal(await manager.hasClaimable(), true);
  await manager.claim('test-1');
  assert.equal(await manager.hasClaimable(), true, 'level 2 is still unclaimed');
  await manager.claim('test-2');
  assert.equal(await manager.hasClaimable(), false, 'every reached step is claimed');
});

test('a resource reward is credited with the claim', async () => {
  const manager = buildManager(FIXTURE, { level: 2 });

  await manager.claim('test-2');

  assert.equal(readState(USER_STATE_KEYS.MINING).resources.stone_dust, 5);
  assert.deepEqual(readState(USER_STATE_KEYS.LEVEL_REWARDS), { claimed: ['test-2'] });
});

test('a Defined card and its Sparks are collected together', async () => {
  dailyRewardManager.resolveCard = async (index) => (index === CARD.index ? CARD : null);
  const manager = buildManager(FIXTURE, { level: 3 });

  const result = await manager.claim('test-3');

  assert.equal(result.cards.length, 1);
  assert.equal(readCollection(CARD.uniqueKey).quantity, 1);
  assert.equal(readState(USER_STATE_KEYS.SPARKS), 2);
});

test('a failed claim write rolls the whole step back', async () => {
  dailyRewardManager.resolveCard = async () => CARD;
  const manager = buildManager(FIXTURE, { level: 3 });
  failWrite(
    (store, key) => store === STORES.USER_STATE && key === USER_STATE_KEYS.LEVEL_REWARDS
  );

  await assert.rejects(() => manager.claim('test-3'));

  clearWriteFailure();
  assert.equal(readState(USER_STATE_KEYS.SPARKS), 0);
  assert.deepEqual(readState(USER_STATE_KEYS.MINING).resources, {});
  assert.equal(readCollection(CARD.uniqueKey), undefined);
  assert.equal(readState(USER_STATE_KEYS.LEVEL_REWARDS), undefined);
});

test('a booster reward is queued for its extension in the claim transaction', async () => {
  dateSyncManager.knownSets = ['A1'];
  dateSyncManager.ensureDailyReset = async () => false;
  dateSyncManager.getRemainingBoosters = async () => ({ daily: 3, bonusBySet: { A1: 1 } });
  dateSyncManager.emitQuotaUpdated = () => {};
  dailyRewardManager.getBoosterChoices = async () => [{ setId: 'A1', name: 'A1' }];
  const manager = buildManager(FIXTURE, { level: 4 });

  await manager.claim('test-4');

  assert.equal(readState(USER_STATE_KEYS.QUOTA).bonusBoosters.A1, 1);
  assert.deepEqual(readState(USER_STATE_KEYS.LEVEL_REWARDS), { claimed: ['test-4'] });
});
