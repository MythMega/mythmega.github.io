/**
 * Friend picks - live end-to-end integration tests from the minecards client code.
 *
 * The unit suite (`friend_pick.test.mjs`) stubs the worker. This file drives the REAL browser-side
 * managers against the DEPLOYED worker's TEST database, selected with `X-Minecard-Env: test`
 * exactly like the game configured with `env: "test"`. It is skipped unless `MINECARD_API_BASE` is
 * set, so `npm test` stays offline-safe:
 *
 *   MINECARD_API_BASE=https://minecard-backend.jordanmorindev.workers.dev npm test
 *
 * What it proves end to end:
 *   - the client sends its whole follow list (UUIDs only) with the test-environment header;
 *   - the worker selects ten packs among the friends' fresh openings, fills several rows from the
 *     same friend when needed, and puts a fresh god pack first;
 *   - the openings uploaded through `FriendPickManager.uploadOpenings()` are the ones selected;
 *   - a pack the client already took a card from is never offered again, even when `seen` is empty;
 *   - the pick is reported, the owner reads it, earns the stored XP and receives the notification.
 *
 * Throwaway accounts are created through `POST /cards` with the `TESTUSERBDD` prefix, so the
 * backend cleanup script finds them.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  installFakeStorage,
  readState,
  resetStorage,
} from './helpers/fake_storage.mjs';
import {
  FriendPickManager,
  FRIEND_PICK_COUNT,
} from '../../js/business/FriendPickManager.js';
import accountManager, { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import boosterManager from '../../js/business/BoosterManager.js';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';
import configLoader from '../../js/utils/ConfigLoader.js';

installFakeStorage();

const BASE = (process.env.MINECARD_API_BASE ?? '').replace(/\/+$/, '');
const skip = BASE === '' ? 'MINECARD_API_BASE is not set' : false;

/** Header selecting the disposable test database, as `withApiEnvironment()` sends it. */
const TEST_HEADERS = Object.freeze({ 'X-Minecard-Env': 'test' });

/** Short unique marker of this run, so parallel runs never collide. */
const RUN = crypto.randomUUID().slice(0, 8);

/** Every fetch the client made, with the headers it sent. */
const requests = [];

/** Original fetch, kept to restore it after the test. */
const realFetch = globalThis.fetch;

// The client reads `env` from its loaded configuration: setting it to `test` makes every manager
// request carry `X-Minecard-Env: test`, exactly like the game configured for the test database.
configLoader.cachedConfig = { env: 'test' };

/**
 * Waits a number of milliseconds.
 *
 * @param {number} ms - Delay.
 * @returns {Promise<void>} Resolves after the delay.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Builds an ISO timestamp a given number of hours in the past.
 *
 * @param {number} hours - Age, in hours.
 * @returns {string} The timestamp.
 */
function hoursAgo(hours) {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

/**
 * Sends one raw JSON request to the deployed worker test database.
 *
 * @param {string} path - Route beginning with `/`.
 * @param {object} [options] - Method and body.
 * @returns {Promise<{status: number, body: object}>} The decoded answer.
 */
async function send(path, { method = 'GET', body = null } = {}) {
  const response = await realFetch(`${BASE}${path}`, {
    method,
    headers: {
      ...TEST_HEADERS,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  return { status: response.status, body: payload };
}

/**
 * Publishes a trainer card, which creates the `uuid` + `auth_code` pair of one throwaway account.
 *
 * @param {string} label - Suffix of the username.
 * @returns {Promise<{uuid: string, authCode: string, username: string}>} The account.
 */
async function createAccount(label) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const authCode = Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (byte) => alphabet[byte % alphabet.length]
  ).join('');
  const uuid = crypto.randomUUID();
  const username = `TESTUSERBDD_FP_${RUN}_${label}`;
  const { status, body } = await send('/cards', {
    method: 'POST',
    body: {
      uuid,
      auth_code: authCode,
      username,
      background_card_id: 'default',
      profile_picture_id: `assets/img/profile/${RUN}-${label}.png`,
      title_id: 'none',
      card_color_id: 'auto',
      username_color_id: 'auto',
      location_id: 'assets/img/card_back.png',
      card_layout: 'classic',
      profile_icon_size: 'normal',
      profile_icon_align: 'center',
      profile_icon_shape: 'normal',
      card_rarity: 1,
      title_color_id: 'auto',
      open_booster: 0,
      different_cards: 0,
      date_first_card: '2026-01-01',
      level: 1,
      block_mined: 0,
      picks: 0,
      points: 10,
    },
  });
  assert.equal(status, 201, `the test account could not be published (${JSON.stringify(body)})`);
  return { uuid, authCode, username };
}

/**
 * Seeds the fake IndexedDB with one account and its social state.
 *
 * @param {{uuid: string, authCode: string}} account - Account of the player.
 * @param {string[]} [following=[]] - Followed UUIDs.
 * @returns {void}
 */
function seedPlayer(account, following = []) {
  resetStorage({
    user_state: {
      [USER_STATE_KEYS.ACCOUNT]: {
        uuid: account.uuid,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
      [USER_STATE_KEYS.SETTINGS]: {},
      [USER_STATE_KEYS.SOCIAL]: {
        authCode: account.authCode,
        following,
        cardFetchedAt: {},
        cardCache: {},
        favoriteCache: {},
        wishlistCache: {},
      },
    },
  });
}

/**
 * Builds one opening as `FriendPickManager.uploadOpenings()` reads it from the booster history.
 *
 * @param {string} code - Share code of the pack.
 * @param {number} ageHours - Age of the opening, in hours.
 * @param {string} setId - Extension id.
 * @param {boolean} [godpack=false] - Whether the pack was a god pack.
 * @returns {object} The history entry.
 */
function historyOpening(code, ageHours, setId, godpack = false) {
  const keys = Array.from(
    { length: 5 },
    (_value, index) => `SERIE-${setId} _ T${code.replace(/[^a-z0-9]/gi, '')}${index}_classic`
  );
  return {
    code,
    setId,
    openedAt: hoursAgo(ageHours),
    godpack,
    keys,
    cards: keys.map(() => ({ rarity: 3 })),
  };
}

test(
  'the whole friend pick flow works from the minecards client against the worker test database',
  { skip, timeout: 180000 },
  async (t) => {
    if (typeof navigator === 'undefined') {
      // `FriendPickManager` never touches the browser APIs; keep Node happy if one is probed.
      globalThis.navigator = {};
    }

    const original = {
      getCurrentUtcDay: dateSyncManager.getCurrentUtcDay,
      isTimeTrusted: dateSyncManager.isTimeTrusted,
      getSettings: accountManager.getSettings,
      getReleasedSetIds: boosterManager.getReleasedSetIds,
      getBoosterHistory: boosterManager.getBoosterHistory,
      getCardByKey: boosterManager.getCardByKey,
      getLoadedSet: boosterManager.getLoadedSet,
    };

    // Today's trusted UTC day, as the game computes it once the clock is anchored.
    dateSyncManager.getCurrentUtcDay = () => new Date().toISOString().slice(0, 10);
    dateSyncManager.isTimeTrusted = () => true;
    accountManager.getSettings = async () => ({ preferredBooster: 'auto' });
    boosterManager.getReleasedSetIds = () => ['A1', 'A2'];
    /** @type {object[]} History returned by the stubbed reader for the account being seeded. */
    let currentHistory = [];
    boosterManager.getBoosterHistory = async (limit) => currentHistory.slice(0, limit);
    boosterManager.getCardByKey = async (key) => ({
      uniqueKey: key,
      rarity: 3,
      illustration: `./cards/A1/<lang>/${key}.png`,
      getName: () => `Carte ${key}`,
    });
    boosterManager.getLoadedSet = (setId) => ({ name: setId, icon: null });

    // Record every request the client sends, with the headers that decide the database.
    globalThis.fetch = async (url, init = {}) => {
      const headers = { ...(init.headers ?? {}) };
      let body = null;
      try {
        body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
      } catch {
        body = null;
      }
      requests.push({ url: String(url), method: init.method ?? 'GET', headers, body });
      return realFetch(url, init);
    };

    try {
      // --- Accounts -------------------------------------------------------------------------
      const alice = await createAccount('alice');
      const bob = await createAccount('bob');
      const dave = await createAccount('dave');
      const carol = await createAccount('carol');
      t.diagnostic(
        `created TESTUSERBDD accounts ${alice.uuid} ${bob.uuid} ${dave.uuid} ${carol.uuid}`
      );

      // --- Upload the friends' openings with the real client code ---------------------------
      const aliceHistory = [
        // Mixed extensions, so the preferred extension (A2) can be checked.
        historyOpening('alice-a2', 1, 'A2'),
        historyOpening('alice-a1a', 2, 'A1'),
        historyOpening('alice-a1b', 3, 'A1'),
        // Older than 72 h: stored but never offered.
        historyOpening('alice-stale', 80, 'A1'),
      ];
      const bobHistory = [
        historyOpening('bob-god', 2, 'A2', true),
        ...Array.from({ length: 9 }, (_value, index) =>
          historyOpening(`bob-n${index + 1}`, 4 + index, 'A1')
        ),
      ];
      const daveHistory = Array.from({ length: 10 }, (_value, index) =>
        historyOpening(`dave-n${index + 1}`, 5 + index, 'A1')
      );

      for (const [account, history] of [
        [alice, aliceHistory],
        [bob, bobHistory],
        [dave, daveHistory],
      ]) {
        seedPlayer(account);
        currentHistory = history;
        requests.length = 0;
        const uploaded = await new FriendPickManager().uploadOpenings();
        assert.equal(uploaded, history.length, `${account.username} uploaded its openings`);
        const openingRequest = requests.find((request) => request.url.endsWith('/picks/openings'));
        assert.ok(openingRequest, 'the client sent POST /picks/openings');
        assert.equal(
          openingRequest.headers['X-Minecard-Env'],
          'test',
          'the upload targets the test database'
        );
      }

      // --- Carol receives her friend packs ---------------------------------------------------
      const following = [alice.uuid, bob.uuid, dave.uuid];
      seedPlayer(carol, following);
      currentHistory = [];
      requests.length = 0;

      const carolManager = new FriendPickManager();
      const state = await carolManager.refresh();

      const friendRequest = requests.find((request) => request.url.endsWith('/picks/friends'));
      assert.ok(friendRequest, 'the client sent POST /picks/friends');
      assert.equal(friendRequest.headers['X-Minecard-Env'], 'test');
      assert.deepEqual(
        friendRequest.body.friends,
        following,
        'the whole follow list travels, UUIDs only'
      );
      assert.equal(friendRequest.body.preferred_set, 'A2', 'the preferred extension is sent');

      assert.equal(state.day, new Date().toISOString().slice(0, 10));
      assert.equal(state.picks.length, FRIEND_PICK_COUNT, 'ten friend packs fill the board');
      assert.ok(
        state.picks.every((pick) => following.includes(pick.uuid)),
        'every pack belongs to a followed friend'
      );
      assert.ok(
        !state.picks.some((pick) => pick.code === 'alice-stale'),
        'an opening older than 72 h is never offered'
      );
      assert.equal(
        new Set(state.picks.map((pick) => `${pick.uuid}|${pick.code}`)).size,
        FRIEND_PICK_COUNT,
        'every row is a different pack'
      );

      // The fresh god pack of Bob comes FIRST, before every normal pack.
      assert.equal(state.picks[0].code, 'bob-god');
      assert.equal(state.picks[0].uuid, bob.uuid);
      assert.equal(state.picks[0].godpack, true);
      assert.ok(state.picks.slice(1).every((pick) => pick.godpack === false));

      // Only three friends for ten rows: the extra rows are filled from the same friends.
      assert.ok(
        new Set(state.picks.map((pick) => pick.uuid)).size < FRIEND_PICK_COUNT,
        'several rows come from the same friends'
      );
      assert.ok(
        state.picks.some((pick) => pick.uuid === alice.uuid && pick.setId === 'A2'),
        'the preferred extension is drawn first when a friend has one'
      );

      // The Mine Pick board entries rebuilt by the client keep the god pack first and every pack
      // complete (five cards resolved from the local catalogue).
      const board = await carolManager.getBoardPicks();
      assert.equal(board.length, FRIEND_PICK_COUNT);
      assert.equal(board[0].code, 'bob-god');
      assert.equal(board[0].godpack, true);
      assert.ok(board.every((entry) => entry.cards.length === 5));

      // --- A pack already picked from is never offered again ---------------------------------
      const target = state.picks.find((pick) => pick.uuid === alice.uuid && pick.code !== 'alice-a2');
      assert.ok(target, 'a normal pack of Alice was selected');
      await carolManager.recordPick({
        owner: target.uuid,
        code: target.code,
        card: { key: target.keys[0], name: 'Carte prise', rarity: 3 },
        xp: 4,
      });
      // The report leaves in the background: wait until the queue is empty (the worker answered).
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if ((readState(USER_STATE_KEYS.FRIEND_PICKS)?.outbox?.length ?? 0) === 0) break;
        await sleep(100);
      }
      assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).outbox.length, 0, 'the pick was reported');
      assert.ok(
        requests.some((request) => request.url.endsWith('/picks/selected')),
        'the client reported the pick with POST /picks/selected'
      );

      // Fresh local state (no `seen` memory at all): only the server-side `booster_picks` record
      // can exclude the pack that was picked from.
      seedPlayer(carol, following);
      requests.length = 0;
      const freshState = await new FriendPickManager().refresh();
      const freshRequest = requests.find((request) => request.url.endsWith('/picks/friends'));
      assert.deepEqual(freshRequest.body.seen, [], 'the client has no seen pack to send');
      assert.equal(freshState.picks.length, FRIEND_PICK_COUNT);
      assert.ok(
        !freshState.picks.some((pick) => pick.uuid === target.uuid && pick.code === target.code),
        'a pack already picked from is excluded for good'
      );

      // --- The owner reads the pick back, earns the XP and is notified ------------------------
      seedPlayer(alice);
      requests.length = 0;
      const announced = [];
      const unsubscribe = eventBus.on(EVENTS.FRIEND_PICK_TAKEN, (payload) => announced.push(payload));
      try {
        const aliceManager = new FriendPickManager();
        const count = await aliceManager.refreshTaken();

        assert.equal(count, 1, 'Alice is told about the card taken from her pack');
        assert.equal(announced.length, 1);
        assert.equal(announced[0].picker.uuid, carol.uuid);
        assert.equal(announced[0].code, target.code);
        assert.equal(announced[0].xp, 4, 'the XP stored by the worker is applied');
        assert.equal(readState(USER_STATE_KEYS.FRIENDSHIP).xp[carol.uuid], 4);

        const readRequest = requests.find((request) => request.url.includes('/picks/selected?'));
        assert.ok(readRequest, 'the owner read GET /picks/selected');
        assert.equal(readRequest.headers['X-Minecard-Env'], 'test');
        assert.ok(
          requests.some((request) => request.url.endsWith('/picks/selected/read')),
          'the pick is acknowledged after being paid'
        );

        // A second read gets nothing: the pick was acknowledged.
        assert.equal(await aliceManager.refreshTaken(), 0);
      } finally {
        unsubscribe();
      }
    } finally {
      globalThis.fetch = realFetch;
      dateSyncManager.getCurrentUtcDay = original.getCurrentUtcDay;
      dateSyncManager.isTimeTrusted = original.isTimeTrusted;
      accountManager.getSettings = original.getSettings;
      boosterManager.getReleasedSetIds = original.getReleasedSetIds;
      boosterManager.getBoosterHistory = original.getBoosterHistory;
      boosterManager.getCardByKey = original.getCardByKey;
      boosterManager.getLoadedSet = original.getLoadedSet;
    }
  }
);
