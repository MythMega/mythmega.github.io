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
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { installFakeStorage, readState, resetStorage } from './helpers/fake_storage.mjs';
import Card from '../../js/classes/Card.js';
import { accountManager, AccountManager, USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import boosterManager, { BoosterManager } from '../../js/business/BoosterManager.js';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import { TrophyManager } from '../../js/business/TrophyManager.js';
import { percentLabel, truncatePercent } from '../../js/utils/Percent.js';
import { TrophyDetail } from '../../js/UI/components/TrophyDetail.js';
import { FeatureManager } from '../../js/business/FeatureManager.js';
import { configLoader } from '../../js/utils/ConfigLoader.js';

installFakeStorage();

/** Original dependencies of the opening test, restored after each test. */
const originalAssertKnownSet = dateSyncManager.assertKnownSet;
const originalGetRemainingBoosters = dateSyncManager.getRemainingBoosters;
const originalConsumeBooster = dateSyncManager.consumeBooster;
const originalGetQuotaSnapshot = dateSyncManager.getQuotaSnapshot;
const originalGetBoosterSettings = configLoader.getBoosterSettings;
const originalGetSparksSettings = configLoader.getSparksSettings;

test.afterEach(() => {
  dateSyncManager.assertKnownSet = originalAssertKnownSet;
  dateSyncManager.getRemainingBoosters = originalGetRemainingBoosters;
  dateSyncManager.consumeBooster = originalConsumeBooster;
  dateSyncManager.getQuotaSnapshot = originalGetQuotaSnapshot;
  configLoader.getBoosterSettings = originalGetBoosterSettings;
  configLoader.getSparksSettings = originalGetSparksSettings;
});

test('percentLabel reads "< 1" below the first whole percentage', () => {
  // The crafted-items medals ask for 250 and 500 objects: an account with a few crafts sits under
  // one percent for a long time, and a truncated "0 %" next to a rising counter read as a bug.
  assert.equal(percentLabel(0), '0');
  assert.equal(percentLabel(0.006), '< 1');
  assert.equal(percentLabel(0.01), '1');
  assert.equal(percentLabel(0.6), '60');
  assert.equal(percentLabel(1), '100');
});

test('truncatePercent truncates the ratio instead of rounding it', () => {
  // 99.8 % used to be rounded up to 100 % on a medal that was still locked.
  assert.equal(truncatePercent(0.998), 99);
  assert.equal(truncatePercent(1), 100);
  // `0.29 * 100` is 28.999999999999996 in floating point: the epsilon must not cost a point.
  assert.equal(truncatePercent(0.29), 29);
  assert.equal(truncatePercent(0.004), 0);
  assert.equal(truncatePercent(0), 0);
  // A ratio can never be read above 100, and a missing one reads an empty bar.
  assert.equal(truncatePercent(1.5), 100);
  assert.equal(truncatePercent(undefined), 0);
});

test('displayProgress shows 100 % for an earned medal whose counter was lost', () => {
  const lost = { unlocked: true, progress: 0 };
  assert.equal(TrophyManager.displayProgress(lost), 1);
  assert.equal(truncatePercent(TrophyManager.displayProgress(lost)), 100);

  // A locked trophy keeps its own progress, truncated the same way.
  const locked = { unlocked: false, progress: 0.298 };
  assert.equal(TrophyManager.displayProgress(locked), 0.298);
  assert.equal(truncatePercent(TrophyManager.displayProgress(locked)), 29);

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

test('a real booster opening keeps the crafting and friendship counters', async () => {
  // The regression this pins: `normalizeStats()` rebuilds `user_state["stats"]` on every opening,
  // and it used to drop the counters it does not rebuild, so the crafted and friends medals fell
  // back to `0 %` right after a pack. This test goes through `openBooster()` and the real
  // `persistBooster()`, not the normalizer alone.
  const setId = 'A1';
  const card = new Card({
    id: 'SERIE-A1 / B001',
    names: { fr: 'Carte booster' },
    descriptions: {},
    rarity: 1,
    style: 'classic',
    illustration: 'cards/test.png',
    set: setId,
  });
  resetStorage({
    user_state: {
      [USER_STATE_KEYS.STATS]: {
        boostersOpened: 2,
        itemsCrafted: 12,
        craftedByResult: { pearl: 7, sparks: 5 },
        friendsPeak: 4,
        likesReceived: 6,
        likesSent: 7,
        bestfriend: 30,
      },
      [USER_STATE_KEYS.QUOTA]: { lastResetDay: '2026-11-13', dailyRemaining: 1, bonusBoosters: {} },
    },
  });
  dateSyncManager.assertKnownSet = (value) => value;
  dateSyncManager.getRemainingBoosters = async () => ({
    daily: 1,
    bonusBySet: {},
    purchased: 0,
    purchasedForSet: 0,
    availableForSet: 1,
  });
  dateSyncManager.consumeBooster = async () => true;
  dateSyncManager.getQuotaSnapshot = () => ({ bonusBySet: {}, purchased: 0 });
  configLoader.getBoosterSettings = async () => ({
    cardsPerBooster: 1,
    godpackChancePercent: 0,
    historySize: 10,
  });
  configLoader.getSparksSettings = async () => ({ boosterReward: 0 });

  const manager = new BoosterManager();
  manager.init = async () => {};
  manager.getSetAvailability = () => ({ released: true, releaseDate: null });
  manager.boosterSets = { [setId]: { setId, cards: [card] } };
  manager.gachaEngine = {
    shouldDrawGodpack: () => false,
    drawPack: () => [card],
  };

  const summary = await manager.openBooster(setId, { source: 'daily' });
  assert.equal(summary.cards.length, 1);

  const stats = readState(USER_STATE_KEYS.STATS);
  assert.equal(stats.itemsCrafted, 12);
  assert.deepEqual(stats.craftedByResult, { pearl: 7, sparks: 5 });
  assert.equal(stats.friendsPeak, 4);
  assert.equal(stats.likesReceived, 6);
  assert.equal(stats.likesSent, 7);
  assert.equal(stats.bestfriend, 30);
  // The counters the opening DOES rebuild are raised, as before.
  assert.equal(stats.boostersOpened, 3);
  assert.equal(stats.boostersOpenedBySet[setId], 1);
  assert.equal(stats.drawsByCard[card.uniqueKey], 1);
});

test('a crafted total lost behind its detail is read from that detail', () => {
  // The regression behind "the craft medals only read 0 % or 100 %": a version that rebuilt
  // `stats` from scratch left `itemsCrafted` at 0 while `craftedByResult` still counted every
  // craft. The detail is the source of the total, so it wins when it is larger.
  assert.equal(AccountManager.readCraftedTotal({ itemsCrafted: 0, craftedByResult: { pearl: 5 } }), 5);
  assert.equal(AccountManager.readCraftedTotal({ craftedByResult: { pearl: 5, sparks: 3 } }), 8);
  assert.equal(AccountManager.readCraftedTotal({ itemsCrafted: 12, craftedByResult: { pearl: 5 } }), 12);
  assert.equal(AccountManager.readCraftedTotal({ itemsCrafted: 7 }), 7);
  assert.equal(AccountManager.readCraftedTotal({}), 0);
  assert.equal(AccountManager.readCraftedTotal(null), 0);
});

test('ensureStatistics repairs a crafted total left below its detail', async () => {
  // A save written by a version that lost the total is healed at boot, once, so the medals read
  // their real history again instead of staying at 0 %.
  resetStorage({
    user_state: {
      [USER_STATE_KEYS.STATS]: {
        itemsCrafted: 0,
        craftedByResult: { pearl: 5 },
        questsCompleted: 0,
        daysConnected: 0,
        cardsSold: 0,
        friendsPeak: 0,
      },
    },
  });

  assert.equal(await accountManager.ensureStatistics(), true);
  assert.equal(readState(USER_STATE_KEYS.STATS).itemsCrafted, 5);

  // A save that is already consistent is left untouched.
  assert.equal(await accountManager.ensureStatistics(), false);
});

test('collection trophies honour HideIfUnobtained', () => {
  // `HideIfUnobtained: true` keeps the trophy off the catalogue until it is earned; a missing,
  // null or false value leaves it visible, with its progress.
  const index = 'SERIE-A1 / D017';
  const normalized = Card.normalizeIndexToId(index);
  const card = new Card({
    id: index,
    names: { fr: 'Carte test' },
    descriptions: {},
    rarity: 1,
    style: 'classic',
    illustration: 'cards/test.png',
    set: 'A1',
  });
  const entry = (name, hide) => ({
    Name: name,
    Rarity: 'gold',
    ...(hide === undefined ? {} : { HideIfUnobtained: hide }),
    Requirements: { RequirementType: 'CardList', Type: 'any', Items: [index] },
    Icon: './assets/img/trophy/A1/custom/test.webp',
  });
  const catalog = {
    collection: new Map([
      ['A1', { Booster: 'A1', TrophyList: [
        entry('Visible', false),
        entry('Secret', true),
        entry('Default'),
        entry('Null', null),
      ] }],
    ]),
  };
  const context = {
    sets: [{ setId: 'A1', name: 'Genesis', cards: [card], printingsByIndex: new Map([[normalized, [card]]]) }],
    ownedKeys: new Set(),
  };

  const manager = new TrophyManager();
  const trophies = manager.buildCollectionTrophies(catalog, context);
  const byName = Object.fromEntries(trophies.map((trophy) => [trophy.name, trophy]));

  assert.equal(byName.Visible.hideIfUnobtained, false);
  assert.equal(byName.Secret.hideIfUnobtained, true);
  assert.equal(byName.Default.hideIfUnobtained, false);
  assert.equal(byName.Null.hideIfUnobtained, false);

  // Locked: only the flagged trophy is hidden from the catalogue.
  assert.equal(TrophyManager.isDisplayable(byName.Visible), true);
  assert.equal(TrophyManager.isDisplayable(byName.Secret), false);
  // Unlocked: the secret trophy appears like any other.
  assert.equal(TrophyManager.isDisplayable({ ...byName.Secret, unlocked: true }), true);
});

test('normalizeStats drops nothing from a record it does not know', () => {
  // The rule is generic, not a list of the five counters known today: a field added later must not
  // be erased by the next booster opening either.
  const stats = boosterManager.normalizeStats({ futureCounter: 12, itemsCrafted: 0 });
  assert.equal(stats.futureCounter, 12);
  assert.equal(stats.itemsCrafted, 0);
});

test('customisations counter ignores unknown purchases and out-of-ladder slots', () => {
  const catalogs = {
    features: {
      cardLayoutFullArt: { priceSparks: 1000 },
      profileIconLarge: { priceSparks: 75 },
    },
    colors: [{ id: 'gold' }, { id: 'silver' }],
    profileIcons: [
      { file: 'assets/img/icons/paid.png', price: 150 },
      { file: 'assets/img/icons/free.png', price: 0 },
    ],
    profileSettings: {
      defaultFavorites: 3,
      maxFavorites: 5,
      defaultFeaturedTrophies: 1,
      maxFeaturedTrophies: 3,
    },
  };
  const valid = {
    // 2 features, 3 colours, 1 paid avatar, 2 extra favourite slots (4 then 5) and 1 featured
    // slot (2).
    cardLayoutFullArt: {},
    profileIconLarge: {},
    'cardTitleColor.gold': {},
    'usernameColor.gold': {},
    'cardBorderColor.silver': {},
    'profileIcon.assets/img/icons/paid.png': {},
    'profileFavoriteSlot.4': {},
    'profileFavoriteSlot.5': {},
    'profileFeaturedSlot.2': {},
  };
  const ignored = {
    unknownFeature: {},
    'cardTitleColor.unknown': {},
    'profileIcon.assets/img/icons/free.png': {},
    'profileIcon.assets/img/icons/unknown.png': {},
    _comment: {},
    '': {},
  };

  assert.equal(FeatureManager.countOwnedCustomizations({ ...valid, ...ignored }, catalogs), 9);
  // Slot 5 without slot 4 is not reachable: the ladder stops at the 3 free slots.
  const gap = { ...valid, ...ignored, 'profileFavoriteSlot.5': {} };
  delete gap['profileFavoriteSlot.4'];
  assert.equal(FeatureManager.countOwnedCustomizations(gap, catalogs), 7);
  // Without slot 5 the ladder stops after slot 4: only one extra favourite slot is counted.
  const noFifth = { ...valid, ...ignored };
  delete noFifth['profileFavoriteSlot.5'];
  assert.equal(FeatureManager.countOwnedCustomizations(noFifth, catalogs), 8);
  assert.equal(FeatureManager.countOwnedCustomizations(null, catalogs), 0);
  assert.equal(FeatureManager.countOwnedCustomizations([], catalogs), 0);
});

test('customisations trophy unlocks at its configured tiers', () => {
  const config = JSON.parse(
    readFileSync(new URL('../../settings/global_trophy.json', import.meta.url), 'utf8')
  );
  const manager = new TrophyManager();
  const unlockedAt = (count) =>
    manager
      .buildGlobalTrophies(config, { customizationsBought: count })
      .filter((trophy) => trophy.group === 'customizations')
      .filter((trophy) => trophy.unlocked)
      .map((trophy) => trophy.rarity);

  assert.deepEqual(unlockedAt(0), []);
  assert.deepEqual(unlockedAt(4), []);
  assert.deepEqual(unlockedAt(5), ['bronze']);
  assert.deepEqual(unlockedAt(25), ['bronze', 'silver']);
  assert.deepEqual(unlockedAt(50), ['bronze', 'silver', 'gold']);
  assert.deepEqual(unlockedAt(75), ['bronze', 'silver', 'gold', 'diamond']);
  assert.deepEqual(unlockedAt(100), ['bronze', 'silver', 'gold', 'diamond', 'emerald']);
  const icon = manager
    .buildGlobalTrophies(config, { customizationsBought: 0 })
    .find((trophy) => trophy.group === 'customizations' && trophy.rarity === 'bronze')
    .icon;
  assert.equal(icon, 'assets/img/trophy/Global/customizations/bronze.webp');
});
