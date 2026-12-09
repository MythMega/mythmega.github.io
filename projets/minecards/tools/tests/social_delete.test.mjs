/**
 * Online account deletion - the local social state and the friendship that must survive it.
 *
 * Deleting the online data clears the secret code and the Follow List of THIS account, but it
 * must never touch what belongs to the other players: their UUIDs stay in their own Follow List,
 * and the friendship XP is stored locally per UUID, so it survives a refresh where the deleted
 * player no longer has a card. When that player republishes and refollows, the same stars are
 * found again.
 *
 * `fetch` is stubbed: the configuration files come from disk and the worker answers are built by
 * the test. `StorageRepository` is the in-memory stand-in of `helpers/fake_storage.mjs`.
 *
 * Run with `npm test`.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { installFakeStorage, resetStorage, writeState } from './helpers/fake_storage.mjs';
import { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import socialManager, {
  DELETED_USER_UUID,
  SOCIAL_API_BASE_URL,
  SOCIAL_ERROR_CODES,
} from '../../js/business/SocialManager.js';
import friendshipManager from '../../js/business/FriendshipManager.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';

installFakeStorage();

const OWNER = '6f9619ff-8b86-4d11-b42d-00cf4fc964ff';
const FRIEND = '211d06bb-6cb7-492a-9d55-10a3d58d2885';
const AUTH_CODE = 'ABCDEFGH12345678';
const FRIEND_XP = 120;

/** The trainer card of the friend, as the worker returns it. */
const FRIEND_CARD = {
  uuid: FRIEND,
  username: 'Ami',
  card_rarity: 2,
  level: 4,
  different_cards: 12,
  open_booster: 3,
  points: 250,
  updated_at: '2026-11-01 00:00:00',
};

/** Cards the fake worker still knows about. */
let cardsResponse = [];

/** POST bodies received by the fake `/account/delete`. */
let deleteRequests = [];

/** Original `fetch`, restored when the suite ends. */
const realFetch = globalThis.fetch;

/**
 * Builds the minimal `Response` the social manager reads.
 *
 * @param {unknown} body - JSON body.
 * @returns {Promise<object>} A `Response`-like object.
 */
async function json(body) {
  return { ok: true, status: 200, json: async () => body };
}

/**
 * Serves the configuration files from disk and the worker routes of this test.
 *
 * @param {unknown} url - Requested URL.
 * @param {object} [options] - Fetch options.
 * @returns {Promise<object>} A `Response`-like object.
 */
async function fetchStub(url, options = {}) {
  const target = String(url);
  if (target === `${SOCIAL_API_BASE_URL}/account/delete`) {
    deleteRequests.push(JSON.parse(options.body));
    return json({ cancelled_trades: 2 });
  }
  if (target.startsWith(`${SOCIAL_API_BASE_URL}/cards?`)) {
    return json({ cards: cardsResponse, favorites: {}, wishlists: {} });
  }
  if (target === 'settings/config.json' || target === 'settings/global_trophy.json') {
    return json(JSON.parse(readFileSync(new URL(`../../${target}`, import.meta.url), 'utf8')));
  }
  throw new Error(`Unexpected request: ${target}`);
}

globalThis.fetch = fetchStub;

test.after(() => {
  globalThis.fetch = realFetch;
});

/**
 * Seeds a published account that follows one friend and already earned XP with them.
 *
 * @param {object} [options] - Seed options.
 * @param {boolean} [options.followed=true] - Whether the friend is still in the Follow List.
 * @returns {void}
 */
function seed({ followed = true } = {}) {
  resetStorage();
  cardsResponse = [FRIEND_CARD];
  deleteRequests = [];
  writeState(USER_STATE_KEYS.ACCOUNT, { uuid: OWNER });
  writeState(USER_STATE_KEYS.SOCIAL, {
    authCode: AUTH_CODE,
    following: followed ? [FRIEND] : [],
    cardFetchedAt: followed ? { [FRIEND]: Date.now() } : {},
    cardCache: followed ? { [FRIEND]: FRIEND_CARD } : {},
    favoriteCache: {},
    wishlistCache: {},
  });
  writeState(USER_STATE_KEYS.FRIENDSHIP, { xp: { [FRIEND]: FRIEND_XP } });
}

test('the tombstone account is refused as a friend', async () => {
  seed();
  for (const value of [DELETED_USER_UUID, 'deleted_user', 'Deleted_User_fan']) {
    await assert.rejects(
      () => socialManager.addFollow(value),
      (error) => error.code === SOCIAL_ERROR_CODES.DELETED_USER
    );
  }
});

test('a friend whose card disappeared keeps their UUID and their friendship', async () => {
  seed();
  // The deleted account no longer has a published card.
  cardsResponse = [];

  const result = await socialManager.refreshFollowing({ force: true });

  // The card is gone, but the UUID stays locally: the friendship of the other player is intact.
  assert.deepEqual(result.following, [FRIEND]);
  assert.deepEqual(result.cards, []);
  assert.deepEqual((await socialManager.getState()).following, [FRIEND]);
  assert.equal((await friendshipManager.getXpMap())[FRIEND], FRIEND_XP);
});

test('unfollowing does not erase the friendship earned with a player', async () => {
  seed();

  await socialManager.removeFollow(FRIEND);

  assert.deepEqual((await socialManager.getState()).following, []);
  assert.equal((await friendshipManager.getXpMap())[FRIEND], FRIEND_XP);
});

test('refollowing after a republication finds the same friendship stars', async () => {
  seed({ followed: false });

  await socialManager.addFollow(FRIEND);

  assert.deepEqual((await socialManager.getState()).following, [FRIEND]);
  const xp = await friendshipManager.getXpMap();
  assert.equal(xp[FRIEND], FRIEND_XP);
});

test('deleting the online data keeps the code and the friendship, and drops the Follow List', async () => {
  seed();
  const resetEvents = [];
  const unsubscribe = eventBus.on(EVENTS.SOCIAL_RESET, () => resetEvents.push(true));

  try {
    const result = await socialManager.deleteOnlineData();
    assert.deepEqual(result, { cancelled_trades: 2 });
  } finally {
    unsubscribe();
  }

  assert.deepEqual(deleteRequests, [{ uuid: OWNER, auth_code: AUTH_CODE }]);
  const state = await socialManager.getState();
  // The code survives the deletion: it is what publishing the card again needs, and that
  // republication is the way back into the same account.
  assert.equal(state.authCode, AUTH_CODE);
  assert.deepEqual(state.following, []);
  assert.equal(state.cardCache[FRIEND] ?? null, null, 'the cached cards of others are dropped');
  // The views holding the old list were told to drop it.
  assert.equal(resetEvents.length, 1);
  // The friendship is local: refollowing the same players brings the stars back.
  assert.equal((await friendshipManager.getXpMap())[FRIEND], FRIEND_XP);
});

test('a worker that never answers is given up on at its deadline', async () => {
  const original = globalThis.fetch;
  /** @type {AbortSignal|null} The signal the request handed to `fetch`. */
  let received = null;
  globalThis.fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      received = init?.signal ?? null;
      received?.addEventListener(
        'abort',
        () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        },
        { once: true }
      );
    });

  try {
    await assert.rejects(
      () => socialManager.request('/picks/friends', { method: 'POST', timeoutMs: 20 }),
      (error) =>
        error.code === SOCIAL_ERROR_CODES.NETWORK && /did not answer in time/.test(error.message)
    );
    // The deadline is a real abort, not a race: the hanging socket is closed.
    assert.ok(received instanceof AbortSignal);
    assert.equal(received.aborted, true);
  } finally {
    globalThis.fetch = original;
  }
});
