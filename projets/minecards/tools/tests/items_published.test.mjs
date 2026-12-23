/**
 * Publication tests for items, cards and mine rewards.
 *
 * Every flow that writes a card, an item stock, a mined resource or a booster quota inside a
 * transaction must announce the committed change once the transaction landed, otherwise the open
 * screen (collection, mine, crafting table, trade dialog, header, bonus boosters) keeps the old
 * value until the next reload. These tests pin the announcements of the Illager Shop, the redeem
 * codes and the gift distributions, and the safety of a re-read Spark gift line.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  installFakeStorage,
  readCollection,
  readState,
  readStore,
  resetStorage,
  writeState,
  STORES,
} from './helpers/fake_storage.mjs';
import Card from '../../js/classes/Card.js';
import accountManager, { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import illagerShopManager, {
  ILLAGER_STATE_KEY,
  IllagerShopManager,
} from '../../js/business/IllagerShopManager.js';
import { GiftManager } from '../../js/business/GiftManager.js';
import { RedeemManager } from '../../js/business/RedeemManager.js';
import miningManager from '../../js/business/MiningManager.js';
import { configLoader } from '../../js/utils/ConfigLoader.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';

installFakeStorage();

const DAY = '2026-11-13';
const CURRENCY = 'TestCurrency';
const SET_ID = 7;
const OFFER_KEY = '7-1';
const ACCOUNT_UUID = '00000000-0000-4000-8000-000000000001';

const CARD = new Card({
  id: 'SERIE-A1 / I001',
  names: { fr: 'Carte Illager' },
  descriptions: {},
  rarity: 1,
  style: 'classic',
  illustration: 'cards/test.png',
  set: 'A1',
});

/** Originals restored after every test. */
const originalGetCurrentUtcDay = dateSyncManager.getCurrentUtcDay;
const originalEnsureDailyReset = dateSyncManager.ensureDailyReset;
const originalGetRemainingBoosters = dateSyncManager.getRemainingBoosters;
const originalEmitQuotaUpdated = dateSyncManager.emitQuotaUpdated;
const originalKnownSets = dateSyncManager.knownSets;
const originalGetUuid = accountManager.getUuid;
const originalMiningGetState = miningManager.getState;
const originalGetGiftSheet = configLoader.getGiftSheet;

test.afterEach(() => {
  dateSyncManager.getCurrentUtcDay = originalGetCurrentUtcDay;
  dateSyncManager.ensureDailyReset = originalEnsureDailyReset;
  dateSyncManager.getRemainingBoosters = originalGetRemainingBoosters;
  dateSyncManager.emitQuotaUpdated = originalEmitQuotaUpdated;
  dateSyncManager.knownSets = originalKnownSets;
  accountManager.getUuid = originalGetUuid;
  miningManager.getState = originalMiningGetState;
  configLoader.getGiftSheet = originalGetGiftSheet;
});

/**
 * Builds a shop with one deterministic offer.
 *
 * @param {Array<object>} rewards - Rewards of the offer.
 * @returns {IllagerShopManager} The shop.
 */
function buildShop(rewards) {
  const shop = new IllagerShopManager();
  shop.currencies = [
    {
      id: CURRENCY,
      name: 'Test currency',
      texture: '',
      expiration: null,
      conversionRate: 0,
      quests: [],
    },
  ];
  shop.sets = [
    {
      id: SET_ID,
      name: 'Test set',
      start: '2026-01-01',
      end: '2026-12-31',
      currencyId: CURRENCY,
      trades: [{ Price: 3, Rewards: [], Repeatable: true }],
    },
  ];
  shop.resolveRewards = async () => rewards;
  shop.log = () => {};
  return shop;
}

/**
 * Seeds the shop state and the wallet.
 *
 * @returns {void}
 */
function seedShopState() {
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
      [ILLAGER_STATE_KEY]: { balances: { [CURRENCY]: 5 }, purchases: {} },
    },
  });
}

/**
 * Seeds the stores written by the gift and redeem flows.
 *
 * @returns {void}
 */
function seedRewardState() {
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
  accountManager.getUuid = async () => ACCOUNT_UUID;
}

/**
 * Records the payloads of one event while a flow runs.
 *
 * @param {string} eventName - Event to listen to.
 * @param {Function} work - Async callback under test.
 * @returns {Promise<object[]>} The payloads, in order.
 */
async function payloadsDuring(eventName, work) {
  const payloads = [];
  const unsubscribe = eventBus.on(eventName, (payload) => payloads.push(payload));
  try {
    await work();
  } finally {
    unsubscribe();
  }
  return payloads;
}

test('an Illager Shop card purchase announces the created key', async () => {
  dateSyncManager.getCurrentUtcDay = () => DAY;
  seedShopState();

  let result;
  const events = await payloadsDuring(EVENTS.CARDS_OBTAINED, async () => {
    result = await buildShop([{ type: 'Card', quantity: 1, card: CARD }]).buy(OFFER_KEY);
  });

  assert.equal(result.card, CARD);
  assert.equal(events.length, 1);
  assert.equal(events[0].source, 'illager');
  assert.deepEqual(events[0].newKeys, [CARD.uniqueKey]);
  assert.equal(readCollection(CARD.uniqueKey).quantity, 1);
});

test('an Illager Shop Ultima purchase announces the mine update', async () => {
  dateSyncManager.getCurrentUtcDay = () => DAY;
  seedShopState();
  miningManager.getState = async () => ({
    day: DAY,
    minedToday: 0,
    remaining: 1,
    blocksPerDay: 1,
    totalMined: 0,
    bundles: 0,
  });

  const events = await payloadsDuring(EVENTS.MINING_UPDATED, () =>
    buildShop([{ type: 'Ultima', slug: 'ultima', quantity: 1 }]).buy(OFFER_KEY)
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].bundles, 0);
  assert.equal(readState(USER_STATE_KEYS.MINING).resources.ultima, 1);
});

test('an Illager Shop booster purchase publishes the refreshed quota', async () => {
  dateSyncManager.getCurrentUtcDay = () => DAY;
  dateSyncManager.knownSets = ['A1'];
  dateSyncManager.ensureDailyReset = async () => {};
  dateSyncManager.getRemainingBoosters = async () => ({});
  const emitted = [];
  dateSyncManager.emitQuotaUpdated = (setId) => emitted.push(setId);
  seedShopState();

  await buildShop([{ type: 'Booster', setId: 'A1', quantity: 1 }]).buy(OFFER_KEY);

  assert.deepEqual(emitted, ['A1']);
  assert.equal(readState(USER_STATE_KEYS.QUOTA).bonusBoosters.A1, 1);
});

test('a gift of an Ender Pearl and a Golden Pickaxe publishes both item stocks', async () => {
  seedRewardState();
  const manager = new GiftManager();
  manager.fetchCsv = async () => ({
    url: 'test',
    text:
      'uuid,type,key,quantity\r\n' +
      `${ACCOUNT_UUID},pearl,pearl,2\r\n` +
      `${ACCOUNT_UUID},golden_pickaxe,golden_pickaxe,1\r\n`,
  });
  manager.loadCatalog = async () => ({ cardsByKey: new Map(), setsById: new Map() });
  configLoader.getGiftSheet = async () => ({ id: 'test', gid: '0' });

  const pearls = [];
  const pickaxes = [];
  const offPearls = eventBus.on(EVENTS.PEARLS_UPDATED, (payload) => pearls.push(payload.count));
  const offPickaxes = eventBus.on(EVENTS.GOLDEN_PICKAXES_UPDATED, (payload) =>
    pickaxes.push(payload.count)
  );
  try {
    await manager.checkGifts();
  } finally {
    offPearls();
    offPickaxes();
  }

  assert.deepEqual(pearls, [2]);
  assert.deepEqual(pickaxes, [1]);
  assert.deepEqual(readState(USER_STATE_KEYS.ITEMS), { pearl: 2, golden_pickaxe: 1 });
});

test('a Spark gift line already received never rewrites the wallet', async () => {
  seedRewardState();
  const manager = new GiftManager();
  manager.fetchCsv = async () => ({
    url: 'test',
    text:
      'uuid,type,key,quantity\r\n' +
      `${ACCOUNT_UUID},sparks,sparks,10\r\n`,
  });
  manager.loadCatalog = async () => ({ cardsByKey: new Map(), setsById: new Map() });
  configLoader.getGiftSheet = async () => ({ id: 'test', gid: '0' });

  await manager.checkGifts();
  assert.equal(readState(USER_STATE_KEYS.SPARKS), 10);

  // Rewind the cursor: the Spark line is scanned again but already recorded as received.
  writeState(USER_STATE_KEYS.GIFT_SYNC, {
    lastCheckedLine: 1,
    lastCheckAt: '2026-01-01T00:00:00.000Z',
  });
  const balances = await payloadsDuring(EVENTS.SPARKS_UPDATED, () => manager.checkGifts());

  assert.deepEqual(balances, []);
  assert.equal(readState(USER_STATE_KEYS.SPARKS), 10);
  assert.equal(Object.keys(readStore(STORES.GIFTS_RECEIVED)).length, 1);
});

test('a redeem code that grants a pearl and a Golden Pickaxe publishes both item stocks', async () => {
  seedRewardState();
  const manager = new RedeemManager();

  const pearls = [];
  const pickaxes = [];
  const offPearls = eventBus.on(EVENTS.PEARLS_UPDATED, (payload) => pearls.push(payload.count));
  const offPickaxes = eventBus.on(EVENTS.GOLDEN_PICKAXES_UPDATED, (payload) =>
    pickaxes.push(payload.count)
  );
  try {
    await manager.grantResolved({
      kind: 'special',
      repeatable: false,
      storeKey: 'TEST-ITEMS',
      rewards: [
        { type: 'pearl', key: 'pearl', quantity: 2 },
        { type: 'goldenpickaxe', key: 'golden_pickaxe', quantity: 1 },
      ],
    });
  } finally {
    offPearls();
    offPickaxes();
  }

  assert.deepEqual(pearls, [2]);
  assert.deepEqual(pickaxes, [1]);
  assert.deepEqual(readState(USER_STATE_KEYS.ITEMS), { pearl: 2, golden_pickaxe: 1 });
});

test('a Golden Pickaxe redeemed from a code reads as a Golden Pickaxe in the gift history', async () => {
  const manager = new GiftManager();
  manager.loadCatalog = async () => ({ cardsByKey: new Map(), setsById: new Map() });

  const info = await manager.describeGift({ type: 'goldenpickaxe', key: 'golden_pickaxe' });

  assert.equal(info.type, 'golden_pickaxe');
  assert.equal(info.unknown, false);
});

test('a mined resource and an Illager currency redeemed from a code read as items in the gift history', async () => {
  const manager = new GiftManager();
  manager.loadCatalog = async () => ({ cardsByKey: new Map(), setsById: new Map() });
  const originalGetCurrency = illagerShopManager.getCurrency;
  illagerShopManager.getCurrency = () => ({ id: 'AllaysCurrency', name: 'Allays Currency' });

  let resource;
  let currency;
  try {
    resource = await manager.describeGift({ type: 'resource', key: 'ultima' });
    currency = await manager.describeGift({ type: 'currency', key: 'AllaysCurrency' });
  } finally {
    illagerShopManager.getCurrency = originalGetCurrency;
  }

  assert.equal(resource.type, 'resource');
  assert.equal(resource.unknown, false);
  assert.equal(currency.type, 'currency');
  assert.equal(currency.unknown, false);
  assert.equal(currency.setName, 'Allays Currency');
});
