/**
 * Daily deals of the Wandering Trader (`data/shop/deals.json`).
 *
 * Proves the selection rule (one or two deals are all offered; three or more are capped by
 * `shop.deal.maxOfferCounts`), the price draw between `PriceMin` and `PriceMax`, and the daily
 * determinism (same day, same result, no account involved).
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage } from './helpers/fake_storage.mjs';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import boosterManager from '../../js/business/BoosterManager.js';
import { TraderManager } from '../../js/business/TraderManager.js';

installFakeStorage();

const DAY = '2026-12-22';
const originalGetCurrentUtcDay = dateSyncManager.getCurrentUtcDay;
const originalInit = boosterManager.init;
const originalGetLoadedSet = boosterManager.getLoadedSet;
const originalIsSetReleased = boosterManager.isSetReleased;

test.afterEach(() => {
  dateSyncManager.getCurrentUtcDay = originalGetCurrentUtcDay;
  boosterManager.init = originalInit;
  boosterManager.getLoadedSet = originalGetLoadedSet;
  boosterManager.isSetReleased = originalIsSetReleased;
});

/**
 * Builds a manager whose deals and booster catalogue are deterministic.
 *
 * @param {Array<object>} entries - Normalized deals returned by `loadDealEntries`.
 * @param {object} [options] - Options.
 * @param {number} [options.maxOfferCounts=2] - Configured cap.
 * @returns {TraderManager} The manager.
 */
function buildTrader(entries, { maxOfferCounts = 2 } = {}) {
  dateSyncManager.getCurrentUtcDay = () => DAY;
  boosterManager.init = async () => {};
  boosterManager.getLoadedSet = (setId) => ({ name: `Set ${setId}`, icon: `assets/${setId}.webp` });
  boosterManager.isSetReleased = () => true;

  const trader = new TraderManager();
  trader.settings = {
    seedSalt: 'test-deals',
    dealsPath: 'data/shop/deals.json',
    deal: { maxOfferCounts },
  };
  trader.items = [
    {
      slug: 'glowstone_dust',
      type: 'Glowstone Dust',
      nameKey: 'mineblock.resource.glowstone_dust',
      texture: 'assets/glowstone.png',
      value: 20,
    },
  ];
  trader.loadDealEntries = async () => entries;
  trader.log = () => {};
  return trader;
}

/**
 * Builds a raw deal entry with a single boostable series and a fixed price range.
 *
 * @param {string} id - Deal identifier.
 * @param {string} [series='A1'] - Booster series.
 * @returns {object} The normalized entry shape.
 */
function deal(id, series = 'A1') {
  return {
    dealId: id,
    maxUses: 1,
    series: [series],
    priceMin: { 'Glowstone Dust': 10, Sparks: 10 },
    priceMax: { 'Glowstone Dust': 15, Sparks: 10 },
  };
}

test('a single deal is always offered and its price is drawn between the bounds', async () => {
  const first = await buildTrader([deal('only')]).getDeals();
  const second = await buildTrader([deal('only')]).getDeals();

  assert.equal(first.length, 1);
  const [offer] = first;
  assert.equal(offer.setId, 'A1');
  assert.equal(offer.sparksPrice, 10);
  assert.equal(offer.price[0].slug, 'glowstone_dust');
  assert.ok(offer.price[0].quantity >= 10 && offer.price[0].quantity <= 15);
  assert.deepEqual(second, first, 'same day gives the same offer and the same price');
});

test('two deals are both shown', async () => {
  const deals = await buildTrader([deal('one', 'A1'), deal('two', 'A2')]).getDeals();
  assert.equal(deals.length, 2);
  assert.deepEqual(new Set(deals.map((offer) => offer.dealId)), new Set(['one', 'two']));
});

test('three or more deals are capped to maxOfferCounts distinct deals', async () => {
  const entries = [deal('one'), deal('two'), deal('three'), deal('four')];
  const trader = buildTrader(entries, { maxOfferCounts: 2 });
  const deals = await trader.getDeals();
  const again = await buildTrader(entries, { maxOfferCounts: 2 }).getDeals();

  assert.equal(deals.length, 2);
  assert.equal(new Set(deals.map((offer) => offer.dealId)).size, 2);
  deals.forEach((offer) => {
    assert.ok(entries.some((entry) => entry.dealId === offer.dealId));
  });
  assert.deepEqual(again, deals, 'the draw depends only on the day');
});
