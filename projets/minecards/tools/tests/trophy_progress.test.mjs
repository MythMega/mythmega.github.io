/**
 * Trophy progress tests - the percentage shown to the player and the counters behind it.
 *
 * Three rules are pinned here:
 *   - the percentage is TRUNCATED: 99.8 % must not read 100 % while the medal is still locked;
 *   - an already earned medal reads 100 %, even when the counter behind it was lost;
 *   - opening a booster rewrites `user_state["stats"]` through `BoosterManager.normalizeStats()`,
 *     which rebuilds the record from scratch: every counter it does not rebuild (the crafting
 *     counters, the friends peak, the likes, the best friend) must survive that write. Losing them
 *     used to make the already unlocked medals fall back to `0 %`.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage } from './helpers/fake_storage.mjs';
import { TrophyManager } from '../../js/business/TrophyManager.js';
import { TrophyDetail } from '../../js/UI/components/TrophyDetail.js';
import boosterManager from '../../js/business/BoosterManager.js';

installFakeStorage();

test('progressPercent truncates the ratio instead of rounding it', () => {
  // 99.8 % used to be rounded up to 100 % on a medal that was still locked.
  assert.equal(TrophyManager.progressPercent(0.998), 99);
  assert.equal(TrophyManager.progressPercent(1), 100);
  // `0.29 * 100` is 28.999999999999996 in floating point: the epsilon must not cost a point.
  assert.equal(TrophyManager.progressPercent(0.29), 29);
  assert.equal(TrophyManager.progressPercent(0.004), 0);
  assert.equal(TrophyManager.progressPercent(0), 0);
  // A ratio can never be read above 100, and a missing one reads an empty bar.
  assert.equal(TrophyManager.progressPercent(1.5), 100);
  assert.equal(TrophyManager.progressPercent(undefined), 0);
});

test('displayProgress shows 100 % for an earned medal whose counter was lost', () => {
  const lost = { unlocked: true, progress: 0 };
  assert.equal(TrophyManager.displayProgress(lost), 1);
  assert.equal(TrophyManager.progressPercent(TrophyManager.displayProgress(lost)), 100);

  // A locked trophy keeps its own progress, truncated the same way.
  const locked = { unlocked: false, progress: 0.298 };
  assert.equal(TrophyManager.displayProgress(locked), 0.298);
  assert.equal(TrophyManager.progressPercent(TrophyManager.displayProgress(locked)), 29);

  assert.equal(TrophyManager.displayProgress(null), 0);
  assert.equal(TrophyManager.displayProgress({ unlocked: false }), 0);
});

test('buildParams does not contradict the bar of an earned trophy', () => {
  const params = (trophy) => TrophyDetail.buildParams(trophy);

  // A crafted medal whose counter was lost draws a full bar: its description must not read
  // "0 / 500 objets fabriqués" underneath it.
  assert.equal(params({ unlocked: true, params: { current: 0, target: 500 } }).current, 500);
  assert.equal(params({ unlocked: true, params: { current: 620, target: 500 } }).current, 620);
  // A locked trophy keeps the counter it reads.
  assert.equal(params({ unlocked: false, params: { current: 12, target: 500 } }).current, 12);
  // A completion trophy's share is ownership, not progress: it is left alone.
  const completion = params({
    unlocked: true,
    params: { owned: 400, total: 1000, percent: 40, target: 50 },
  });
  assert.equal(completion.owned, 400);
  assert.equal(completion.percent, 40);
});

test('normalizeStats keeps the counters it does not rebuild', () => {
  const stats = boosterManager.normalizeStats({
    boostersOpened: 3,
    itemsCrafted: 7,
    craftedByResult: { pearl: 4, sparks: 3 },
    friendsPeak: 2,
    likesReceived: 5,
    likesSent: 6,
    bestfriend: 9,
  });

  assert.equal(stats.itemsCrafted, 7);
  assert.deepEqual(stats.craftedByResult, { pearl: 4, sparks: 3 });
  assert.equal(stats.friendsPeak, 2);
  assert.equal(stats.likesReceived, 5);
  assert.equal(stats.likesSent, 6);
  assert.equal(stats.bestfriend, 9);
  // The counters it DOES rebuild keep their own normalization.
  assert.equal(stats.boostersOpened, 3);
  assert.deepEqual(stats.drawsByRarity, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 });
  assert.deepEqual(stats.boostersOpenedBySet, {});
});

test('normalizeStats drops nothing from a record it does not know', () => {
  // The rule is generic, not a list of the five counters known today: a field added later must not
  // be erased by the next booster opening either.
  const stats = boosterManager.normalizeStats({ futureCounter: 12, itemsCrafted: 0 });
  assert.equal(stats.futureCounter, 12);
  assert.equal(stats.itemsCrafted, 0);
});

/**
 * Trophy progress tests - the percentage shown to the player and the counters behind it.
 *
 * Three rules are pinned here:
 *   - the percentage is TRUNCATED: 99.8 % must not read 100 % while the medal is still locked;
 *   - an already earned medal reads 100 %, even when the counter behind it was lost;
 *   - opening a booster rewrites `user_state["stats"]` through `BoosterManager.normalizeStats()`,
 *     which rebuilds the record from scratch: every counter it does not rebuild (the crafting
 *     counters, the friends peak, the likes, the best friend) must survive that write. Losing them
 *     used to make the already unlocked medals fall back to `0 %`.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage } from './helpers/fake_storage.mjs';
import { TrophyManager } from '../../js/business/TrophyManager.js';
import boosterManager from '../../js/business/BoosterManager.js';

installFakeStorage();

test('progressPercent truncates the ratio instead of rounding it', () => {
  // 99.8 % used to be rounded up to 100 % on a medal that was still locked.
  assert.equal(TrophyManager.progressPercent(0.998), 99);
  assert.equal(TrophyManager.progressPercent(1), 100);
  // `0.29 * 100` is 28.999999999999996 in floating point: the epsilon must not cost a point.
  assert.equal(TrophyManager.progressPercent(0.29), 29);
  assert.equal(TrophyManager.progressPercent(0.004), 0);
  assert.equal(TrophyManager.progressPercent(0), 0);
  // A ratio can never be read above 100, and a missing one reads an empty bar.
  assert.equal(TrophyManager.progressPercent(1.5), 100);
  assert.equal(TrophyManager.progressPercent(undefined), 0);
  assert.equal(TrophyManager.progressPercent(null), 0);
});

test('displayProgress shows 100 % for an earned medal whose counter was lost', () => {
  const lost = { unlocked: true, progress: 0 };
  assert.equal(TrophyManager.displayProgress(lost), 1);
  assert.equal(TrophyManager.progressPercent(TrophyManager.displayProgress(lost)), 100);

  // A locked trophy keeps its own progress, truncated the same way.
  const locked = { unlocked: false, progress: 0.298 };
  assert.equal(TrophyManager.displayProgress(locked), 0.298);
  assert.equal(TrophyManager.progressPercent(TrophyManager.displayProgress(locked)), 29);

  assert.equal(TrophyManager.displayProgress(null), 0);
  assert.equal(TrophyManager.displayProgress({ unlocked: false }), 0);
});

test('normalizeStats keeps the counters it does not rebuild', () => {
  const stats = boosterManager.normalizeStats({
    boostersOpened: 3,
    itemsCrafted: 7,
    craftedByResult: { pearl: 4, sparks: 3 },
    friendsPeak: 2,
    likesReceived: 5,
    likesSent: 6,
    bestfriend: 9,
  });

  assert.equal(stats.itemsCrafted, 7);
  assert.deepEqual(stats.craftedByResult, { pearl: 4, sparks: 3 });
  assert.equal(stats.friendsPeak, 2);
  assert.equal(stats.likesReceived, 5);
  assert.equal(stats.likesSent, 6);
  assert.equal(stats.bestfriend, 9);
  // The counters it DOES rebuild keep their own normalization.
  assert.equal(stats.boostersOpened, 3);
  assert.deepEqual(stats.drawsByRarity, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 });
  assert.deepEqual(stats.boostersOpenedBySet, {});
});

test('normalizeStats drops nothing from a record it does not know', () => {
  // The rule is generic, not a list of the five counters known today: a field added later must not
  // be erased by the next booster opening either.
  const stats = boosterManager.normalizeStats({ futureCounter: 12, itemsCrafted: 0 });
  assert.equal(stats.futureCounter, 12);
  assert.equal(stats.itemsCrafted, 0);
});
