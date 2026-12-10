/**
 * Collection selection tests - the pure rules behind "mode sélection" of the collection.
 *
 * What is exercised here:
 *   - the selection itself: adding keys never loses a card hidden by the current filter, and a key
 *     is never counted twice;
 *   - a batch sale: one copy, or every duplicate, always keeping the last copy of a card, promo
 *     cards at their fixed price, and a card without a price reported instead of sold for nothing;
 *   - the wishlist plan: the room left, the cards already wished for, and the ones left out.
 *
 * The screen (`CollectionView`) only draws these results, so the rules are checked here without a
 * DOM: the sale itself is covered by `resource_safety_sparks.test.mjs`.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SALE_MODE,
  SALE_SKIP,
  copyPrice,
  mergeSelection,
  planBatchSale,
  planWishlist,
} from '../../js/utils/CollectionSelection.js';

const KEY_A = 'SERIE-A1 / W001_classic';
const KEY_B = 'SERIE-A1 / W002_classic';
const KEY_C = 'PROMO / P001_classic';
const KEY_D = 'SERIE-A1 / W003_foil';

/** Sell prices of the shipped economy, minimal shape. */
const SELL_PRICE = { 1: 5, 2: 12, 3: 30 };

/** Fixed price of one promo duplicate (`PROMO_SELL_PRICE`). */
const PROMO_PRICE = 10;

/**
 * Builds one collection entry.
 *
 * @param {object} options - Entry options.
 * @param {string} options.key - Collection key.
 * @param {number} [options.quantity=0] - Owned copies.
 * @param {number} [options.rarity=1] - Rarity of the card.
 * @param {boolean} [options.promo=false] - True for a promo card.
 * @param {boolean} [options.rarityOnCard=false] - Puts the rarity on the card master only.
 * @returns {object} The entry.
 */
function entry({ key, quantity = 0, rarity = 1, promo = false, rarityOnCard = false }) {
  return {
    key,
    owned: quantity > 0,
    quantity,
    rarity: rarityOnCard ? null : rarity,
    promo,
    card: rarityOnCard ? { rarity } : null,
  };
}

test('mergeSelection keeps the hidden cards and never counts a key twice', () => {
  const merged = mergeSelection([KEY_A, KEY_B], [KEY_B, KEY_C, KEY_A, '']);
  assert.deepEqual(merged, [KEY_A, KEY_B, KEY_C]);
});

test('mergeSelection adapts to any iterable, including an empty selection', () => {
  assert.deepEqual(mergeSelection(new Set(), new Set([KEY_A])), [KEY_A]);
  assert.deepEqual(mergeSelection([KEY_A], []), [KEY_A]);
  assert.deepEqual(mergeSelection(undefined, undefined), []);
});

test('mergeSelection trims the keys and drops the values that are not strings', () => {
  assert.deepEqual(mergeSelection([], [`  ${KEY_A}  `, null, 42, '   ']), [KEY_A]);
});

test('a sale of one copy keeps the last copy of every card', () => {
  const entries = [
    entry({ key: KEY_A, quantity: 3, rarity: 1 }),
    entry({ key: KEY_B, quantity: 1, rarity: 2 }),
    entry({ key: KEY_D, quantity: 0, rarity: 3 }),
  ];

  const plan = planBatchSale({
    entries,
    keys: [KEY_A, KEY_B, KEY_D],
    mode: SALE_MODE.ONE,
    sellPrice: SELL_PRICE,
  });

  assert.deepEqual(plan.sold, [
    { key: KEY_A, rarity: 1, copies: 1, price: 5, sparks: 5 },
  ]);
  assert.deepEqual(plan.skipped, [
    { key: KEY_B, reason: SALE_SKIP.LAST_COPY, rarity: 2 },
    { key: KEY_D, reason: SALE_SKIP.MISSING, rarity: null },
  ]);
  assert.equal(plan.copies, 1);
  assert.equal(plan.sparks, 5);
});

test('a sale of every duplicate leaves exactly one copy of each card', () => {
  const entries = [
    entry({ key: KEY_A, quantity: 4, rarity: 2 }),
    entry({ key: KEY_B, quantity: 2, rarity: 1 }),
    entry({ key: KEY_D, quantity: 1, rarity: 1 }),
  ];

  const plan = planBatchSale({
    entries,
    keys: [KEY_A, KEY_B, KEY_D],
    mode: SALE_MODE.DUPLICATES,
    sellPrice: SELL_PRICE,
  });

  assert.deepEqual(plan.sold.map((line) => [line.key, line.copies, line.sparks]), [
    [KEY_A, 3, 36],
    [KEY_B, 1, 5],
  ]);
  assert.deepEqual(plan.skipped, [
    { key: KEY_D, reason: SALE_SKIP.LAST_COPY, rarity: 1 },
  ]);
  assert.equal(plan.copies, 4);
  assert.equal(plan.sparks, 41);
});

test('a promo duplicate sells for its fixed price, in both sale modes', () => {
  const entries = [entry({ key: KEY_C, quantity: 3, rarity: 6, promo: true })];

  const one = planBatchSale({
    entries,
    keys: [KEY_C],
    mode: SALE_MODE.ONE,
    sellPrice: SELL_PRICE,
    promoPrice: PROMO_PRICE,
  });
  const duplicates = planBatchSale({
    entries,
    keys: [KEY_C],
    mode: SALE_MODE.DUPLICATES,
    sellPrice: SELL_PRICE,
    promoPrice: PROMO_PRICE,
  });

  assert.equal(one.sold[0].sparks, PROMO_PRICE);
  assert.equal(duplicates.sold[0].copies, 2);
  assert.equal(duplicates.sold[0].sparks, PROMO_PRICE * 2);
});

test('a card without a sell price is reported, never sold for nothing', () => {
  const entries = [entry({ key: KEY_A, quantity: 3, rarity: 6 })];

  const plan = planBatchSale({
    entries,
    keys: [KEY_A],
    mode: SALE_MODE.DUPLICATES,
    sellPrice: SELL_PRICE,
  });

  assert.equal(plan.sold.length, 0);
  assert.deepEqual(plan.skipped, [
    { key: KEY_A, reason: SALE_SKIP.NO_PRICE, rarity: 6 },
  ]);
  assert.equal(plan.sparks, 0);
});

test('the rarity falls back on the card master when the row does not carry one', () => {
  const entries = [entry({ key: KEY_A, quantity: 2, rarity: 3, rarityOnCard: true })];

  const plan = planBatchSale({
    entries,
    keys: [KEY_A],
    mode: SALE_MODE.ONE,
    sellPrice: SELL_PRICE,
  });

  assert.equal(plan.sold[0].rarity, 3);
  assert.equal(plan.sold[0].sparks, 30);
});

test('the sale follows the selection order and ignores a key that is not in the collection', () => {
  const entries = [
    entry({ key: KEY_A, quantity: 2, rarity: 1 }),
    entry({ key: KEY_B, quantity: 2, rarity: 1 }),
  ];

  const plan = planBatchSale({
    entries,
    keys: [KEY_B, 'UNKNOWN / KEY_classic', KEY_A],
    mode: SALE_MODE.ONE,
    sellPrice: SELL_PRICE,
  });

  assert.deepEqual(plan.sold.map((line) => line.key), [KEY_B, KEY_A]);
  assert.deepEqual(plan.skipped, [
    { key: 'UNKNOWN / KEY_classic', reason: SALE_SKIP.MISSING, rarity: null },
  ]);
});

test('a skipped card keeps the rarity its recap line is coloured with', () => {
  const entries = [entry({ key: KEY_A, quantity: 1, rarity: 4, rarityOnCard: true })];

  const plan = planBatchSale({
    entries,
    keys: [KEY_A],
    mode: SALE_MODE.ONE,
    sellPrice: SELL_PRICE,
  });

  assert.deepEqual(plan.skipped, [
    { key: KEY_A, reason: SALE_SKIP.LAST_COPY, rarity: 4 },
  ]);
});

test('an empty selection plans nothing at all', () => {
  const plan = planBatchSale({
    entries: [],
    keys: [],
    mode: SALE_MODE.DUPLICATES,
    sellPrice: SELL_PRICE,
  });

  assert.deepEqual(plan.sold, []);
  assert.deepEqual(plan.skipped, []);
  assert.equal(plan.copies, 0);
  assert.equal(plan.sparks, 0);
});

test('copyPrice reads the rarity table, then the promo price', () => {
  assert.equal(copyPrice(entry({ key: KEY_A, quantity: 1, rarity: 2 }), SELL_PRICE, PROMO_PRICE), 12);
  assert.equal(
    copyPrice(entry({ key: KEY_C, quantity: 1, rarity: 2, promo: true }), SELL_PRICE, PROMO_PRICE),
    PROMO_PRICE
  );
  assert.equal(copyPrice(entry({ key: KEY_A, quantity: 1, rarity: 6 }), SELL_PRICE, 10), 0);
});

test('the wishlist plan adds what fits and reports the rest', () => {
  const plan = planWishlist({
    keys: [KEY_A, KEY_B, KEY_C],
    wishlist: [KEY_D],
    max: 3,
  });

  assert.deepEqual(plan.added, [KEY_A, KEY_B]);
  assert.deepEqual(plan.skipped, [KEY_C]);
});

test('the wishlist plan never counts a card that is already wished for', () => {
  const plan = planWishlist({
    keys: [KEY_A, KEY_B],
    wishlist: [KEY_A],
    max: 10,
  });

  assert.deepEqual(plan.added, [KEY_B]);
  assert.deepEqual(plan.skipped, []);
});

test('a full wishlist plans nothing', () => {
  const wishlist = ['a', 'b', 'c'];
  const plan = planWishlist({ keys: [KEY_A], wishlist, max: 3 });

  assert.deepEqual(plan.added, []);
  assert.deepEqual(plan.skipped, [KEY_A]);
});

test('the wishlist plan counts a key once, even when the selection repeats it', () => {
  const plan = planWishlist({ keys: [KEY_A, KEY_A], wishlist: [], max: 10 });

  assert.deepEqual(plan.added, [KEY_A]);
});
