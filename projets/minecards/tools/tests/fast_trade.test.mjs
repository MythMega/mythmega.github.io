/**
 * Trade rapide - what a suggestion may offer, which card it offers, and in what order.
 *
 * A trade exchanges two cards of the SAME rarity, so the engine only pairs a duplicate this account
 * can give with a duplicate the partner can return, at one shared rarity. The scoring and the
 * sorting are pure functions of `FastTradeManager`, and these tests drive them without a worker:
 * no request, no save and no DOM are needed.
 *
 *   - only the cards the other player misses are given, and only their duplicates are received;
 *   - one row per pair of cards, at most `FAST_TRADE_MAX_PER_RARITY` per rarity, each card used once;
 *   - the goal decides which card leads: the wishlist first for `collection`, the most duplicated
 *     card first for `friendship`;
 *   - the list is sorted by price (Sparks, then Ender Eyes), cheapest first.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

// `FastTradeManager` imports the singletons of the page, and a few of them default to `document`
// at load time. These rules never touch the DOM, so an empty one is enough to let the module load.
globalThis.document ??= {
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
};

const {
  FAST_TRADE_GOALS,
  FAST_TRADE_MAX_PER_RARITY,
  buildFastTradeCandidates,
  sortFastTradeCandidates,
} = await import('../../js/business/FastTradeManager.js');

/**
 * Builds one card of a side.
 *
 * @param {string} key - Collection key.
 * @param {number} rarity - Its rarity.
 * @param {number} [quantity=2] - Copies held by that side.
 * @returns {{key: string, cardId: string, rarity: number, name: string, quantity: number}} The card.
 */
function card(key, rarity, quantity = 2) {
  return { key, cardId: key, rarity, name: key, quantity };
}

/**
 * Builds one side of a suggestion.
 *
 * @param {{duplicates?: object[], owned?: string[], wishes?: string[], uuid?: string}} [input]
 *   - Cards and keys of the side.
 * @returns {object} The side.
 */
function side({ duplicates = [], owned = [], wishes = [], uuid = 'partner' } = {}) {
  return {
    uuid,
    duplicates,
    owned: new Set(owned),
    wishes: new Set(wishes),
  };
}

test('a suggestion gives a duplicate the partner misses and takes one this account misses', () => {
  const rows = buildFastTradeCandidates({
    // This account owns "a" only, the partner owns "b" only: each one receives what it misses.
    mine: side({ duplicates: [card('a', 2)], owned: ['a'] }),
    partner: side({ duplicates: [card('b', 2)], owned: ['b'] }),
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].rarity, 2);
  assert.equal(rows[0].give.key, 'a');
  assert.equal(rows[0].receive.key, 'b');
  assert.equal(rows[0].theirWish, false);
  assert.equal(rows[0].myWish, false);
  // Rarity 2 at zero stars: 4 Sparks and 2 Ender Eyes, the shipped rules.
  assert.deepEqual(rows[0].cost, { sparks: 4, enderEyes: 2, tradable: true });
});

test('only the shared rarity is proposed', () => {
  const rows = buildFastTradeCandidates({
    mine: side({ duplicates: [card('a', 2), card('b', 3)], owned: ['a', 'b'] }),
    partner: side({ duplicates: [card('c', 3)], owned: ['c'] }),
  });

  assert.deepEqual(
    rows.map((row) => row.rarity),
    [3]
  );
  assert.equal(rows[0].give.key, 'b');
  assert.equal(rows[0].receive.key, 'c');
});

test('a card owned by both sides is never offered, and a single copy is never taken', () => {
  const rows = buildFastTradeCandidates({
    mine: side({ duplicates: [card('a', 1)], owned: ['a'] }),
    partner: side({ duplicates: [], owned: ['a'] }),
  });
  assert.equal(rows.length, 0);
});

test('a wished card leads the list of its rarity, and the alternatives follow', () => {
  const rows = buildFastTradeCandidates({
    mine: side({ duplicates: [card('a', 2), card('z', 2)], owned: ['a', 'z'] }),
    partner: side({
      duplicates: [card('b', 2), card('y', 2)],
      owned: ['b', 'y'],
      wishes: ['z'],
    }),
  });

  assert.equal(rows.length, 2);
  assert.equal(rows[0].give.key, 'z');
  assert.equal(rows[0].theirWish, true);
  // The second row offers the other pair, never the same cards twice.
  assert.equal(rows[1].give.key, 'a');
  assert.equal(rows[1].receive.key, 'y');
});

test('one rarity gives at most three exchanges, each with different cards', () => {
  const mine = ['a', 'b', 'c', 'd'].map((key) => card(key, 1));
  const theirs = ['w', 'x', 'y', 'z'].map((key) => card(key, 1));
  const rows = buildFastTradeCandidates({
    mine: side({ duplicates: mine, owned: mine.map((entry) => entry.key) }),
    partner: side({ duplicates: theirs, owned: theirs.map((entry) => entry.key) }),
  });

  assert.equal(FAST_TRADE_MAX_PER_RARITY, 3);
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((row) => row.give.key)).size, 3);
  assert.equal(new Set(rows.map((row) => row.receive.key)).size, 3);
});

test('the goal decides which card leads: wishlist for collection, copies for friendship', () => {
  // This account holds "a" three times (not wished) and "b" twice (wished by the partner), and it
  // wishes for "x".
  const mine = side({
    duplicates: [card('a', 2, 3), card('b', 2, 2)],
    owned: ['a', 'b'],
    wishes: ['x'],
  });
  // The partner holds "x" twice (on this wishlist) and "y" four times.
  const partner = side({
    duplicates: [card('x', 2, 2), card('y', 2, 4)],
    owned: ['x', 'y'],
    wishes: ['b'],
  });

  const collection = buildFastTradeCandidates({ mine, partner, goal: FAST_TRADE_GOALS.COLLECTION });
  assert.deepEqual(
    collection.map((row) => [row.give.key, row.receive.key]),
    [
      ['b', 'x'],
      ['a', 'y'],
    ]
  );

  const friendship = buildFastTradeCandidates({ mine, partner, goal: FAST_TRADE_GOALS.FRIENDSHIP });
  assert.deepEqual(
    friendship.map((row) => [row.give.key, row.receive.key]),
    [
      ['a', 'y'],
      ['b', 'x'],
    ]
  );
});

test('the copies of each card travel with the row', () => {
  const rows = buildFastTradeCandidates({
    mine: side({ duplicates: [card('a', 2, 3)], owned: ['a'] }),
    partner: side({ duplicates: [card('b', 2, 5)], owned: ['b'] }),
  });

  assert.equal(rows[0].give.quantity, 3);
  assert.equal(rows[0].receive.quantity, 5);
});

test('the list is sorted by price, cheapest first', () => {
  const rows = [];
  rows.push(
    ...sortFastTradeCandidates([
      {
        id: 'p:4',
        partnerName: 'Alex',
        rarity: 4,
        cost: { sparks: 16, enderEyes: 4 },
        xp: 40,
      },
      {
        id: 'p:1',
        partnerName: 'Steve',
        rarity: 1,
        cost: { sparks: 1, enderEyes: 1 },
        xp: 10,
      },
      {
        id: 'p:2',
        partnerName: 'Alex',
        rarity: 2,
        cost: { sparks: 4, enderEyes: 2 },
        xp: 20,
      },
    ])
  );

  assert.deepEqual(
    rows.map((row) => row.rarity),
    [1, 2, 4]
  );
});

test('the collection goal drops an exchange where nobody gains a card', () => {
  // Both sides already own both cards: the trade would only move copies around.
  const mine = side({ duplicates: [card('a', 1, 3)], owned: ['a', 'b'] });
  const partner = side({ duplicates: [card('b', 1, 2)], owned: ['a', 'b'] });

  assert.equal(buildFastTradeCandidates({ mine, partner }).length, 0);

  // The friendship goal keeps it, and marks it as bringing no new card.
  const friendship = buildFastTradeCandidates({ mine, partner, goal: FAST_TRADE_GOALS.FRIENDSHIP });
  assert.equal(friendship.length, 1);
  assert.equal(friendship[0].tier, 0);
  assert.equal(friendship[0].myNew, false);
  assert.equal(friendship[0].theirNew, false);
});

test('one side only gains a card: the row says it and gives the wished card first', () => {
  // The partner owns everything this account owns and holds "z" twice: this account gains "z" and
  // the partner only gains a copy. This is the case of two well-filled collections.
  const mine = side({
    duplicates: [card('a', 1, 3), card('b', 1, 2)],
    owned: ['a', 'b'],
  });
  const partner = side({
    duplicates: [card('z', 1, 2)],
    owned: ['a', 'b', 'z'],
    wishes: ['b'],
  });

  const rows = buildFastTradeCandidates({ mine, partner });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tier, 1);
  assert.equal(rows[0].myNew, true);
  assert.equal(rows[0].theirNew, false);
  // The wished card leads, even though the other duplicate has more copies.
  assert.equal(rows[0].give.key, 'b');
  assert.equal(rows[0].receive.key, 'z');
});

test('a trade where both sides gain a card leads, even at a higher price', () => {
  const both = {
    id: 'both',
    partnerName: 'A',
    cost: { sparks: 25, enderEyes: 5 },
    tier: 2,
    rarity: 5,
  };
  const one = {
    id: 'one',
    partnerName: 'B',
    cost: { sparks: 1, enderEyes: 1 },
    tier: 1,
    rarity: 1,
  };

  assert.deepEqual(
    sortFastTradeCandidates([one, both]).map((row) => row.id),
    ['both', 'one']
  );
});

test('a suggestion between two extensions needs both of them to allow cross-trades', async () => {
  const { default: tradeManager } = await import('../../js/business/TradeManager.js');
  const crossA = { ...card('a', 2), set: 'A1' };
  const crossB = { ...card('b', 2), set: 'A2' };
  tradeManager.rules = { tradableSets: new Set(['A1', 'A2']), crossTradableSets: new Set(['A1']) };
  try {
    const refused = buildFastTradeCandidates({
      mine: side({ duplicates: [crossA], owned: ['a'] }),
      partner: side({ duplicates: [crossB], owned: ['b'] }),
    });
    assert.equal(refused.length, 0, 'A2 does not allow cross-extension trades');
    const same = buildFastTradeCandidates({
      mine: side({ duplicates: [crossA], owned: ['a'] }),
      partner: side({ duplicates: [{ ...card('c', 2), set: 'A1' }], owned: ['c'] }),
    });
    assert.equal(same.length, 1, 'the same extension stays tradable');
    tradeManager.rules = {
      tradableSets: new Set(['A1', 'A2']),
      crossTradableSets: new Set(['A1', 'A2']),
    };
    const allowed = buildFastTradeCandidates({
      mine: side({ duplicates: [crossA], owned: ['a'] }),
      partner: side({ duplicates: [crossB], owned: ['b'] }),
    });
    assert.equal(allowed.length, 1, 'both cross-tradable extensions may meet');
    assert.equal(allowed[0].receive.set, 'A2');
  } finally {
    tradeManager.rules = null;
  }
});

test('the collection goal leads with the wished exchange at the same price', () => {
  const cheap = { cost: { sparks: 1, enderEyes: 1 }, xp: 10, rarity: 1 };
  const wished = { cost: { sparks: 1, enderEyes: 1 }, xp: 10, rarity: 1, theirWish: true };
  const sorted = sortFastTradeCandidates(
    [{ ...cheap, id: 'a', partnerName: 'A' }, { ...wished, id: 'b', partnerName: 'B' }],
    FAST_TRADE_GOALS.COLLECTION
  );

  // Same price: the wished card scores higher, so its partner comes first.
  assert.deepEqual(
    sorted.map((row) => row.id),
    ['b', 'a']
  );
});
