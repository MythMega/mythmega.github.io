/**
 * Friend picks - the rules of the feature, without a network and without a browser.
 *
 * What these tests keep out:
 *   - the friend packs take the FIRST rows of the board and never add a row (the board keeps its
 *     ten entries, so the three picks and the layout do not change);
 *   - a pack stored by an older or corrupted save is dropped, not repaired;
 *   - a received pack is remembered for five days, which is what the worker receives so it never
 *     offers it twice;
 *   - the friends are drawn with repetitions allowed, exactly like the feature describes;
 *   - picking a card from a friend's pack credits `1 + rarity` XP to that friendship.
 *
 * The worker is stubbed: `fetch` is never called, and the managers that would read the extension
 * catalogues are not used by these assertions.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage, resetStorage, readState, writeState } from './helpers/fake_storage.mjs';
import {
  FriendPickManager,
  FRIEND_PICK_ATTEMPTS,
  FRIEND_PICK_CARDS_MAX,
  FRIEND_PICK_COUNT,
  FRIEND_PICK_SEEN_DAYS,
  buildDefaultFriendPickState,
  normalizeRemotePick,
  normalizeTakenPick,
} from '../../js/business/FriendPickManager.js';
import { MinePickManager } from '../../js/business/MinePickManager.js';
import boosterManager from '../../js/business/BoosterManager.js';
import friendshipManager, { FriendshipManager } from '../../js/business/FriendshipManager.js';
import accountManager, { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import socialManager from '../../js/business/SocialManager.js';
import dateSyncManager from '../../js/business/DateSyncManager.js';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';

installFakeStorage();

const FRIEND = '211d06bb-6cb7-492a-9d55-10a3d58d2885';
const OTHER_FRIEND = '311d06bb-6cb7-492a-9d55-10a3d58d2885';

/**
 * Builds one simulated board entry.
 *
 * @param {number} index - Position on the board.
 * @returns {object} The entry.
 */
function simulated(index) {
  return {
    index,
    setId: 'A1',
    name: `A1 #${index}`,
    icon: null,
    godpack: false,
    cards: [{ uniqueKey: `A1_${index}` }],
    order: [0],
  };
}

/**
 * Builds one friend entry, shaped like `FriendPickManager.getBoardPicks()`.
 *
 * @param {string} code - Share code of the pack.
 * @returns {object} The entry.
 */
function friendEntry(code) {
  return {
    index: 0,
    setId: 'A2',
    name: 'A2',
    icon: null,
    godpack: false,
    cards: [{ uniqueKey: 'A2_1' }, { uniqueKey: 'A2_2' }],
    order: [],
    code,
    friend: { uuid: FRIEND, username: 'Steve', avatar: '' },
  };
}

test('the friend packs replace the first rows and never add one', () => {
  const board = Array.from({ length: 10 }, (_, index) => simulated(index));

  const merged = MinePickManager.applyFriendPicks(board, [friendEntry('one'), friendEntry('two')]);

  assert.equal(merged.length, 10);
  assert.equal(merged[0].code, 'one');
  assert.equal(merged[1].code, 'two');
  assert.equal(merged[0].index, 0);
  assert.equal(merged[1].index, 1);
  // The rest of the simulated board is untouched, in its original order.
  assert.equal(merged[2].setId, 'A1');
  assert.equal(merged[9].index, 9);
  // Every friend pack carries a shuffle order for its own cards.
  assert.deepEqual([...merged[0].order].sort(), [0, 1]);
});

test('a board without friend packs is returned as it is', () => {
  const board = [simulated(0), simulated(1)];
  assert.equal(MinePickManager.applyFriendPicks(board, []), board);
  assert.equal(MinePickManager.applyFriendPicks(board, null), board);
});

test('a stored pack that cannot be rebuilt is dropped', () => {
  const state = FriendPickManager.normalizeState({
    day: '2026-12-04',
    picks: [
      {
        uuid: FRIEND,
        code: 'good',
        setId: 'A2',
        username: 'Steve',
        avatar: 'assets/img/profile/a.png',
        opened_at: '2026-12-04T10:00:00.000Z',
        godpack: false,
        keys: ['A2_1', 'A2_2'],
      },
      { uuid: 'not-a-uuid', code: 'bad', setId: 'A2', keys: ['A2_1'] },
      { uuid: FRIEND, code: '', setId: 'A2', keys: ['A2_1'] },
      { uuid: FRIEND, code: 'no-keys', setId: 'A2', keys: [] },
      'garbage',
    ],
  });

  assert.equal(state.picks.length, 1);
  assert.equal(state.picks[0].code, 'good');
  assert.equal(state.picks[0].username, 'Steve');
  assert.deepEqual(buildDefaultFriendPickState().picks, []);
  assert.equal(normalizeRemotePick(null), null);
});

test('a received pack is remembered for five days only', () => {
  const now = Date.parse('2026-12-04T12:00:00.000Z');
  const day = 24 * 3_600_000;
  const seen = [
    { key: `${FRIEND}|old`, at: new Date(now - (FRIEND_PICK_SEEN_DAYS + 1) * day).toISOString() },
    { key: `${FRIEND}|fresh`, at: new Date(now - day).toISOString() },
    { key: `${OTHER_FRIEND}|fresh`, at: new Date(now - day).toISOString() },
    { key: `${OTHER_FRIEND}|fresh`, at: new Date(now - day).toISOString() },
    { key: '', at: new Date(now).toISOString() },
    { key: `${FRIEND}|undated`, at: 'not a date' },
  ];

  const kept = FriendPickManager.pruneSeen(seen, now);

  assert.deepEqual(
    kept.map((entry) => entry.key),
    [`${FRIEND}|fresh`, `${OTHER_FRIEND}|fresh`]
  );
});

test('ten friends are drawn, one random per pack, repetitions included', () => {
  const following = [FRIEND, OTHER_FRIEND];
  // A generator that always picks the first friend: repetitions must be allowed.
  const drawn = FriendPickManager.selectFriends(following, FRIEND_PICK_COUNT, () => 0);
  assert.equal(drawn.length, FRIEND_PICK_COUNT);
  assert.ok(drawn.every((uuid) => uuid === FRIEND));

  // More friends than rows: every row still draws its own friend over the WHOLE list, so the same
  // player comes up several times instead of the pool being shuffled into ten distinct players.
  const crowd = Array.from({ length: 20 }, (_value, index) => `friend-${index}`);
  const values = [0, 0, 0, 0.05, 0.99, 0, 0.5, 0.5, 0, 0];
  let calls = 0;
  const scattered = FriendPickManager.selectFriends(
    crowd,
    FRIEND_PICK_COUNT,
    () => values[calls++] ?? 0
  );

  assert.equal(calls, FRIEND_PICK_COUNT, 'one draw per pack');
  assert.deepEqual(scattered, [
    'friend-0',
    'friend-0',
    'friend-0',
    'friend-1',
    'friend-19',
    'friend-0',
    'friend-10',
    'friend-10',
    'friend-0',
    'friend-0',
  ]);

  assert.deepEqual(FriendPickManager.selectFriends([], FRIEND_PICK_COUNT), []);
});

test('the packs of the day are stored once and announced', async () => {
  resetStorage();
  const day = '2026-12-04';
  const original = {
    getCurrentUtcDay: dateSyncManager.getCurrentUtcDay,
    isTimeTrusted: dateSyncManager.isTimeTrusted,
    getUuid: accountManager.getUuid,
    getAuthCode: socialManager.getAuthCode,
    getFollowing: socialManager.getFollowing,
    request: socialManager.request,
  };
  let requests = 0;

  dateSyncManager.getCurrentUtcDay = () => day;
  dateSyncManager.isTimeTrusted = () => true;
  accountManager.getUuid = async () => FRIEND;
  socialManager.getAuthCode = async () => 'ABCDEFGH12345678';
  socialManager.getFollowing = async () => [OTHER_FRIEND];
  socialManager.request = async (path) => {
    requests += 1;
    assert.equal(path, '/picks/friends');
    return {
      picks: [
        {
          uuid: OTHER_FRIEND,
          code: 'pack-a',
          set_id: 'A2',
          username: 'Alex',
          avatar: '',
          opened_at: '2026-12-04T09:00:00.000Z',
          godpack: false,
          cards: ['A2_1'],
        },
      ],
    };
  };

  let announced = 0;
  const unsubscribe = eventBus.on(EVENTS.FRIEND_PICKS_UPDATED, () => {
    announced += 1;
  });

  try {
    const manager = new FriendPickManager();
    const state = await manager.refresh();

    assert.equal(state.day, day);
    assert.equal(state.picks.length, 1);
    assert.equal(state.picks[0].code, 'pack-a');
    assert.equal(state.picks[0].username, 'Alex');
    // The received pack is already recorded as seen: the worker must never offer it again.
    assert.deepEqual(state.seen.map((entry) => entry.key), [`${OTHER_FRIEND}|pack-a`]);
    assert.equal(announced, 1);
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).day, day);

    // A second load the same day reads the save instead of asking again.
    await manager.refresh();
    assert.equal(requests, FRIEND_PICK_ATTEMPTS);
    assert.equal(announced, 1);
  } finally {
    unsubscribe();
    dateSyncManager.getCurrentUtcDay = original.getCurrentUtcDay;
    dateSyncManager.isTimeTrusted = original.isTimeTrusted;
    accountManager.getUuid = original.getUuid;
    socialManager.getAuthCode = original.getAuthCode;
    socialManager.getFollowing = original.getFollowing;
    socialManager.request = original.request;
  }
});

test('a card picked from a friend pack pays 1 + rarity XP to that friendship', async () => {
  resetStorage();
  assert.equal(FriendshipManager.packXp(1), 2);
  assert.equal(FriendshipManager.packXp(6), 7);
  assert.equal(FriendshipManager.packXp(undefined), 1);

  const originalEvaluate = friendshipManager.evaluateTrophies;
  friendshipManager.evaluateTrophies = async () => {};
  try {
    await friendshipManager.recordPackPicks([{ uuid: FRIEND, rarity: 6 }]);
    await friendshipManager.recordPackPicks([{ uuid: FRIEND, rarity: 1 }, { uuid: '', rarity: 3 }]);

    const state = readState(USER_STATE_KEYS.FRIENDSHIP);
    assert.equal(state.xp[FRIEND], 7 + 2);
    assert.equal(Object.hasOwn(state.xp, ''), false);
  } finally {
    friendshipManager.evaluateTrophies = originalEvaluate;
  }
});

test('the seen list travels with the save', () => {
  resetStorage();
  writeState(USER_STATE_KEYS.FRIEND_PICKS, {
    day: '2026-12-04',
    picks: [],
    seen: [{ key: `${FRIEND}|pack-a`, at: new Date().toISOString() }],
  });

  assert.deepEqual(FriendPickManager.getSeenKeys(FriendPickManager.normalizeState(
    readState(USER_STATE_KEYS.FRIEND_PICKS)
  )), [`${FRIEND}|pack-a`]);
});

/**
 * Replaces the clock, the account and the worker of one test, and gives their originals back.
 *
 * Nothing else is stubbed: `refresh()` really reads and writes the save, so what these tests
 * assert is the whole midnight path (day decided by the clock, request, write, announcement) and
 * not a mock of it.
 *
 * @param {object} [options] - Stub configuration.
 * @param {string} [options.day='2026-12-04'] - Trusted UTC day answered by the clock.
 * @param {(path: string, body: object|null) => Promise<object>} [options.answer] - Answer of
 *   `POST /picks/friends`, with the body it was sent.
 * @returns {{calls: string[], bodies: object[], setDay: Function, setAnswer: Function,
 *   restore: Function}} The stub handles.
 */
function stubFriendEnvironment({ day = '2026-12-04', answer = async () => ({ picks: [] }) } = {}) {
  const original = {
    getCurrentUtcDay: dateSyncManager.getCurrentUtcDay,
    isTimeTrusted: dateSyncManager.isTimeTrusted,
    getUuid: accountManager.getUuid,
    getAuthCode: socialManager.getAuthCode,
    getFollowing: socialManager.getFollowing,
    request: socialManager.request,
  };
  const calls = [];
  const bodies = [];
  let currentDay = day;
  let currentAnswer = answer;

  dateSyncManager.getCurrentUtcDay = () => currentDay;
  dateSyncManager.isTimeTrusted = () => true;
  accountManager.getUuid = async () => FRIEND;
  socialManager.getAuthCode = async () => 'ABCDEFGH12345678';
  socialManager.getFollowing = async () => [OTHER_FRIEND];
  socialManager.request = async (path, options) => {
    calls.push(path);
    bodies.push(options?.body ? JSON.parse(options.body) : null);
    return currentAnswer(path, bodies[bodies.length - 1]);
  };

  return {
    calls,
    bodies,
    setDay: (next) => {
      currentDay = next;
    },
    setAnswer: (next) => {
      currentAnswer = next;
    },
    restore: () => {
      dateSyncManager.getCurrentUtcDay = original.getCurrentUtcDay;
      dateSyncManager.isTimeTrusted = original.isTimeTrusted;
      accountManager.getUuid = original.getUuid;
      socialManager.getAuthCode = original.getAuthCode;
      socialManager.getFollowing = original.getFollowing;
      socialManager.request = original.request;
    },
  };
}

/**
 * Counts the requests a stub received on a path.
 *
 * @param {{calls: string[]}} stub - Stub handles.
 * @param {string} path - Path to count.
 * @returns {number} The number of calls.
 */
function countCalls(stub, path) {
  return stub.calls.filter((call) => call === path).length;
}

/**
 * Lets the fire-and-forget promises of an event handler settle.
 *
 * @returns {Promise<void>} Resolves after a macrotask, once the awaits behind an emit are done.
 */
function flush() {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

/**
 * One card taken from a pack of this account, as `GET /picks/selected` returns it.
 *
 * @param {{code?: string, xp?: number, rarity?: number}} [overrides] - Fields to change.
 * @returns {object} The pick.
 */
function takenPick({ code = 'pack-a', xp = 4, rarity = 3 } = {}) {
  return {
    id: `${OTHER_FRIEND}|${code}`,
    code,
    card_key: 'A2_9',
    card_name: 'Carte de secours',
    card_rarity: rarity,
    xp,
    picked_at: '2026-12-04T09:00:00.000Z',
    picker: { uuid: OTHER_FRIEND, username: 'Alex', avatar: '' },
  };
}

/**
 * Worker answer carrying one pack, shaped like the real one.
 *
 * @param {string} code - Share code of the pack.
 * @returns {object} The answer.
 */
function picksAnswer(code, setId = 'A2') {
  return {
    picks: [
      {
        uuid: OTHER_FRIEND,
        code,
        set_id: setId,
        username: 'Alex',
        avatar: '',
        opened_at: '2026-12-04T09:00:00.000Z',
        godpack: false,
        cards: ['A2_1'],
      },
    ],
  };
}

test('the UTC day turning asks the worker, and nothing while the day holds', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({ answer: async () => picksAnswer('pack-a') });
  const manager = new FriendPickManager();
  const announced = [];
  const unsubscribe = eventBus.on(EVENTS.FRIEND_PICKS_UPDATED, (payload) => announced.push(payload));

  try {
    manager.start();
    // Midnight: the clock tick is what tells the manager the day turned.
    eventBus.emit(EVENTS.CLOCK_TICK, { timeUntilReset: '00:00:00' });
    // Joins the request the tick already started, instead of starting a second one.
    await manager.refresh();

    // The draw is rerolled as long as no pack of the preferred extension comes back.
    assert.equal(countCalls(stub, '/picks/friends'), FRIEND_PICK_ATTEMPTS);
    assert.equal(announced.length, 1);
    assert.equal(announced[0].day, '2026-12-04');
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).day, '2026-12-04');

    // A tick later, then a page reload: the packs of the day are in the save, nothing is asked.
    eventBus.emit(EVENTS.CLOCK_TICK, { timeUntilReset: '00:00:00' });
    await manager.refresh();
    await new FriendPickManager().refresh();
    assert.equal(countCalls(stub, '/picks/friends'), FRIEND_PICK_ATTEMPTS);
    assert.equal(announced.length, 1);

    // The next day: one request, carrying yesterday's pack as already received.
    stub.setDay('2026-12-05');
    stub.setAnswer(async () => picksAnswer('pack-b'));
    eventBus.emit(EVENTS.CLOCK_TICK, { timeUntilReset: '00:00:00' });
    await manager.refresh();

    assert.equal(countCalls(stub, '/picks/friends'), FRIEND_PICK_ATTEMPTS * 2);
    // The bodies of the friend reads only: the boot also polls the cards taken from our packs.
    const friendBodies = stub.bodies.filter(
      (_body, index) => stub.calls[index] === '/picks/friends'
    );
    // The first attempt of the new day already carries yesterday's pack as received.
    assert.deepEqual(friendBodies[FRIEND_PICK_ATTEMPTS].seen, [`${OTHER_FRIEND}|pack-a`]);
    assert.equal(announced.length, 2);
    assert.equal(announced[1].day, '2026-12-05');
    assert.equal(announced[1].picks[0].code, 'pack-b');
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).day, '2026-12-05');

    // The new day settles in turn: no further request.
    eventBus.emit(EVENTS.CLOCK_TICK, { timeUntilReset: '00:00:00' });
    await manager.refresh();
    assert.equal(countCalls(stub, '/picks/friends'), FRIEND_PICK_ATTEMPTS * 2);
  } finally {
    unsubscribe();
    manager.unsubscribers.forEach((stop) => stop());
    manager.unsubscribers = [];
    stub.restore();
  }
});

test('a rollover the worker cannot answer is announced once with no pack, then retried', async () => {
  resetStorage();
  writeState(USER_STATE_KEYS.FRIEND_PICKS, {
    day: '2026-12-04',
    fetchedAt: '2026-12-04T08:00:00.000Z',
    picks: [
      {
        uuid: OTHER_FRIEND,
        code: 'pack-a',
        setId: 'A2',
        username: 'Alex',
        avatar: '',
        openedAt: '2026-12-04T07:00:00.000Z',
        godpack: false,
        keys: ['A2_1'],
      },
    ],
    seen: [{ key: `${OTHER_FRIEND}|pack-a`, at: '2026-12-04T08:00:00.000Z' }],
  });
  const stub = stubFriendEnvironment({
    day: '2026-12-05',
    answer: async () => {
      throw new Error('offline');
    },
  });
  const manager = new FriendPickManager();
  const announced = [];
  const unsubscribe = eventBus.on(EVENTS.FRIEND_PICKS_UPDATED, (payload) => announced.push(payload));

  try {
    const state = await manager.refresh();
    // Nothing was written: the save still holds the day whose packs are known.
    assert.equal(state.day, '2026-12-04');
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).day, '2026-12-04');
    // The board is told the day turned, once, with no pack at all.
    assert.equal(announced.length, 1);
    assert.deepEqual(announced[0], { day: '2026-12-05', picks: [] });
    // Yesterday's pack is never offered on the new day, even read back from the saved state.
    assert.deepEqual(await manager.getBoardPicks(), []);

    // A second failed attempt: the rollover is NOT announced again, so the list is not rebuilt
    // under the player, and the request count only grows by that one retry.
    const before = countCalls(stub, '/picks/friends');
    await manager.refresh();
    assert.equal(countCalls(stub, '/picks/friends'), before + FRIEND_PICK_ATTEMPTS);
    assert.equal(announced.length, 1);

    // It lands on a later attempt: the packs of the day are stored, then announced.
    stub.setAnswer(async () => picksAnswer('pack-b'));
    const settled = await manager.refresh();
    assert.equal(settled.day, '2026-12-05');
    assert.equal(announced.length, 2);
    assert.equal(announced[1].picks[0].code, 'pack-b');
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).day, '2026-12-05');
  } finally {
    unsubscribe();
    stub.restore();
  }
});

test('a pick that cannot reach the worker waits in the outbox and is retried', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({
    answer: async () => {
      throw Object.assign(new Error('offline'), { status: 0 });
    },
  });
  const manager = new FriendPickManager();

  try {
    const queued = await manager.recordPick({
      owner: OTHER_FRIEND,
      code: 'pack-a',
      card: { key: 'A2_1', name: 'Rails déclencheurs', rarity: 3 },
    });

    assert.equal(queued, true);
    // The queue is written before the report leaves: the pick does not wait for the network.
    await flush();
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).outbox.length, 1);

    // Next boot: the worker answers, the queue empties and the report carries the pick.
    stub.setAnswer(async () => ({ stored: true, xp: 4 }));
    const sent = await manager.flushOutbox();
    const reported = stub.calls.indexOf('/picks/selected');

    assert.equal(sent, 1);
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).outbox.length, 0);
    assert.equal(stub.bodies[reported].owner, OTHER_FRIEND);
    assert.deepEqual(stub.bodies[reported].card, {
      key: 'A2_1',
      name: 'Rails déclencheurs',
      rarity: 3,
    });
  } finally {
    stub.restore();
  }
});

test('a pick the worker refuses is dropped instead of being retried forever', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({
    answer: async () => {
      throw Object.assign(new Error('refused'), { status: 403 });
    },
  });
  const manager = new FriendPickManager();

  try {
    await manager.recordPick({ owner: OTHER_FRIEND, code: 'pack-a', card: { key: 'A2_1', rarity: 3 } });
    await flush();
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).outbox.length, 0);
  } finally {
    stub.restore();
  }
});

test('a pick the worker prices lower is aligned on its amount, once', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({
    answer: async (path) => (path === '/picks/selected' ? { stored: true, xp: 2 } : { picks: [] }),
  });
  const manager = new FriendPickManager();

  try {
    // The picker credited its own catalogue rarity (4 + 1 = 5) as soon as the card was taken: the
    // pick never waits for the network, so the amount it applied is the one of ITS catalogue.
    await friendshipManager.recordPackPicks([{ uuid: OTHER_FRIEND, rarity: 4 }]);
    assert.equal(readState(USER_STATE_KEYS.FRIENDSHIP).xp[OTHER_FRIEND], 5);

    await manager.recordPick({
      owner: OTHER_FRIEND,
      code: 'pack-old',
      xp: 5,
      card: { key: 'A2_1', name: 'Rails', rarity: 4 },
    });
    await flush();

    // The worker stored 2 (a pack uploaded before the rarities travelled with its cards pays the
    // floor): this side is brought down to the same amount, so both players hold the same XP.
    assert.equal(readState(USER_STATE_KEYS.FRIENDSHIP).xp[OTHER_FRIEND], 2);
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).outbox.length, 0);
    assert.deepEqual(
      stub.bodies[stub.calls.indexOf('/picks/selected')].card,
      { key: 'A2_1', name: 'Rails', rarity: 4 }
    );

    // A later pass has nothing left to align: the amount is never shifted twice.
    assert.equal(await manager.flushOutbox(), 0);
    assert.equal(readState(USER_STATE_KEYS.FRIENDSHIP).xp[OTHER_FRIEND], 2);
  } finally {
    stub.restore();
  }
});

test('an alignment the save cannot take keeps the pick queued', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({
    answer: async (path) =>
      path === '/picks/selected' ? { stored: false, xp: 2 } : { picks: [] },
  });
  const manager = new FriendPickManager();
  const original = friendshipManager.alignPackXp;
  friendshipManager.alignPackXp = async () => false;

  try {
    await friendshipManager.recordPackPicks([{ uuid: OTHER_FRIEND, rarity: 4 }]);
    await manager.recordPick({
      owner: OTHER_FRIEND,
      code: 'pack-old',
      xp: 5,
      card: { key: 'A2_1', name: 'Rails', rarity: 4 },
    });
    await flush();

    // The two sides still disagree, so the report is not considered done: the worker answers the same
    // amount again at the next pass, and the alignment gets its second chance.
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).outbox.length, 1);
    assert.equal(readState(USER_STATE_KEYS.FRIENDSHIP).xp[OTHER_FRIEND], 5);
  } finally {
    friendshipManager.alignPackXp = original;
    stub.restore();
  }
});

test('a card taken from our pack pays OUR side with the very amount stored, and is announced', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({
    answer: async (path) => {
      // The read carries its credentials in the query string.
      if (!String(path).startsWith('/picks/selected?')) return { picks: [] };
      return { picks: [takenPick()] };
    },
  });
  const manager = new FriendPickManager();
  const announced = [];
  const unsubscribe = eventBus.on(EVENTS.FRIEND_PICK_TAKEN, (payload) => announced.push(payload));

  try {
    const count = await manager.refreshTaken();

    assert.equal(count, 1);
    assert.equal(announced.length, 1);
    // The amount is the one the worker stored, which is exactly what the PICKER applied.
    assert.equal(announced[0].xp, 4);
    assert.equal(announced[0].xp, FriendshipManager.packXp(3));
    assert.equal(announced[0].picker.username, 'Alex');
    // The catalogue does not hold that key here: the fallback name travels instead.
    assert.equal(announced[0].cardName, 'Carte de secours');

    // The XP lands on the FRIENDSHIP with the player who took the card, not on another counter.
    const friendship = readState(USER_STATE_KEYS.FRIENDSHIP);
    assert.equal(friendship.xp[OTHER_FRIEND], 4);

    // Told once: the pick is acknowledged with the id the worker returned.
    const ack = stub.calls.indexOf('/picks/selected/read');
    assert.ok(ack > 0);
    assert.deepEqual(stub.bodies[ack].ids, [`${OTHER_FRIEND}|pack-a`]);

    // A lost acknowledgement hands the pick over again: the owner must not be paid twice.
    stub.setAnswer(async (path) => {
      if (String(path).startsWith('/picks/selected/read')) {
        throw Object.assign(new Error('ack lost'), { status: 503 });
      }
      return { picks: [takenPick()] };
    });

    assert.equal(await manager.refreshTaken(), 0);
    assert.equal(readState(USER_STATE_KEYS.FRIENDSHIP).xp[OTHER_FRIEND], 4);
    assert.equal(announced.length, 1);
  } finally {
    unsubscribe();
    stub.restore();
  }
});

/**
 * Builds a fake catalogue card of the tests.
 *
 * @param {string} key - Collection key.
 * @param {number} [rarity=3] - Card rarity.
 * @returns {object} A Card-like object with a localized name and an illustration path.
 */
function fakeCard(key, rarity = 3) {
  return {
    uniqueKey: key,
    rarity,
    illustration: `./cards/A2/<lang>/${key}.png`,
    /**
     * Returns a deterministic localized name.
     *
     * @param {string} lang - Language code.
     * @returns {string} The name.
     */
    getName: (lang) => `Nom ${lang} ${key}`,
  };
}

test('a pick keeps the whole booster returned by the worker, chosen card highlighted', async () => {
  resetStorage();
  const pack = [
    { key: 'A2_1', name: 'Un', rarity: 2 },
    { key: 'A2_2', name: 'Deux', rarity: 3 },
    { key: 'A2_9', name: 'Neuf', rarity: 4 },
    { key: 'A2_4', name: 'Quatre', rarity: 1 },
    { key: 'A2_5', name: 'Cinq', rarity: 5 },
  ];
  const stub = stubFriendEnvironment({
    answer: async (path) =>
      String(path).startsWith('/picks/selected?') ? { picks: [{ ...takenPick(), cards: pack }] } : { picks: [] },
  });
  const originalGetCardByKey = boosterManager.getCardByKey;
  const originalGetHistory = boosterManager.getBoosterHistory;
  boosterManager.getCardByKey = async (key) => fakeCard(key);
  boosterManager.getBoosterHistory = async () => {
    throw new Error('the history must not be read when the worker sent the booster');
  };
  const manager = new FriendPickManager();
  const announced = [];
  const unsubscribe = eventBus.on(EVENTS.FRIEND_PICK_TAKEN, (payload) => announced.push(payload));

  try {
    assert.equal(await manager.refreshTaken(), 1);
    assert.equal(announced.length, 1);
    const payload = announced[0];
    assert.equal(payload.boosterAvailable, true);
    assert.equal(payload.cards.length, 5);
    assert.deepEqual(
      payload.cards.map((card) => card.key),
      ['A2_1', 'A2_2', 'A2_9', 'A2_4', 'A2_5']
    );
    assert.deepEqual(
      payload.cards.filter((card) => card.chosen).map((card) => card.key),
      ['A2_9']
    );
    const chosen = payload.cards.find((card) => card.chosen);
    // The local catalogue is the authority for the illustration and the rarity.
    assert.equal(chosen.rarity, 3);
    assert.ok(chosen.image.includes('A2_9.png'));
    assert.equal(payload.cardName, chosen.name);

    // The same booster is read back without the worker: the raw entry keeps its full pack.
    const raw = { ...takenPick(), cards: pack };
    assert.equal(normalizeTakenPick(raw).pack.length, 5);
    assert.equal(normalizeTakenPick({ ...takenPick(), cards: ['A2_9'] }).pack.length, 0);
  } finally {
    boosterManager.getCardByKey = originalGetCardByKey;
    boosterManager.getBoosterHistory = originalGetHistory;
    unsubscribe();
    stub.restore();
  }
});

test('without a server booster the local history supplies the pack, otherwise only the chosen card remains', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({
    answer: async (path) =>
      String(path).startsWith('/picks/selected?') ? { picks: [takenPick()] } : { picks: [] },
  });
  const originalGetCardByKey = boosterManager.getCardByKey;
  const originalGetHistory = boosterManager.getBoosterHistory;
  boosterManager.getCardByKey = async (key) => fakeCard(key);
  const manager = new FriendPickManager();
  const announced = [];
  const unsubscribe = eventBus.on(EVENTS.FRIEND_PICK_TAKEN, (payload) => announced.push(payload));

  try {
    boosterManager.getBoosterHistory = async () => [
      {
        code: 'pack-a',
        keys: ['A2_1', 'A2_2', 'A2_9', 'A2_4', 'A2_5'],
        cards: ['A2_1', 'A2_2', 'A2_9', 'A2_4', 'A2_5'].map((key) => fakeCard(key)),
      },
    ];
    assert.equal(await manager.refreshTaken(), 1);
    assert.equal(announced[0].boosterAvailable, true);
    assert.deepEqual(
      announced[0].cards.map((card) => card.key),
      ['A2_1', 'A2_2', 'A2_9', 'A2_4', 'A2_5']
    );
    assert.deepEqual(
      announced[0].cards.filter((card) => card.chosen).map((card) => card.key),
      ['A2_9']
    );

    // The pack left the 100-entry history and the worker sent no booster: chosen card only.
    resetStorage();
    boosterManager.getBoosterHistory = async () => [];
    assert.equal(await manager.refreshTaken(), 1);
    assert.equal(announced[1].boosterAvailable, false);
    assert.equal(announced[1].cards.length, 1);
    assert.equal(announced[1].cards[0].key, 'A2_9');
    assert.equal(announced[1].cards[0].chosen, true);
  } finally {
    boosterManager.getCardByKey = originalGetCardByKey;
    boosterManager.getBoosterHistory = originalGetHistory;
    unsubscribe();
    stub.restore();
  }
});

test('a pick queued while the day is read is not erased by the write of the day', async () => {
  resetStorage();
  let openGate;
  const gate = new Promise((resolve) => {
    openGate = resolve;
  });
  const stub = stubFriendEnvironment({
    answer: async (path) => {
      if (path === '/picks/friends') {
        await gate;
        return picksAnswer('pack-a');
      }
      // The report cannot leave: the queued pick has to stay in the save.
      if (path === '/picks/selected') {
        throw Object.assign(new Error('offline'), { status: 0 });
      }
      return { picks: [] };
    },
  });
  const manager = new FriendPickManager();

  try {
    const reading = manager.refresh();
    await flush();

    // The board is being built when a pick happens: the report is queued in the save NOW, and the
    // write of the day lands after it. Writing the day from the state read BEFORE the request would
    // erase that queue (a card picked from a friend and never reported).
    await manager.recordPick({
      owner: OTHER_FRIEND,
      code: 'pack-z',
      card: { key: 'A2_1', rarity: 3 },
    });
    await flush();

    openGate();
    await reading;

    const state = readState(USER_STATE_KEYS.FRIEND_PICKS);
    assert.equal(state.day, '2026-12-04');
    assert.equal(state.picks.length, 1);
    // Both additions survive in one save: the packs of the day, and the pick waiting to be reported.
    assert.deepEqual(
      state.outbox.map((entry) => entry.code),
      ['pack-z']
    );
  } finally {
    stub.restore();
  }
});

test('two reads of the cards taken at once pay the owner exactly once', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({
    answer: async (path) =>
      String(path).startsWith('/picks/selected?') ? { picks: [takenPick()] } : { picks: [] },
  });
  const manager = new FriendPickManager();
  const announced = [];
  const unsubscribe = eventBus.on(EVENTS.FRIEND_PICK_TAKEN, (payload) => announced.push(payload));

  try {
    // The clock tick and an explicit read arrive together: both see the pick before either had
    // written `credited`, so a save written from the state each of them read pays it twice.
    const counts = await Promise.all([manager.refreshTaken(), manager.refreshTaken()]);

    assert.equal(counts[0] + counts[1], 1);
    assert.equal(announced.length, 1);
    assert.equal(readState(USER_STATE_KEYS.FRIENDSHIP).xp[OTHER_FRIEND], 4);
    assert.deepEqual(
      readState(USER_STATE_KEYS.FRIEND_PICKS).credited.map((entry) => entry.key),
      [`${OTHER_FRIEND}|pack-a`]
    );
  } finally {
    unsubscribe();
    stub.restore();
  }
});

test('a pack larger than a god pack is refused, a normal one is kept', async () => {
  const pack = (count) => ({
    uuid: OTHER_FRIEND,
    code: 'pack-a',
    set_id: 'A2',
    username: 'Alex',
    avatar: '',
    opened_at: '2026-12-04T09:00:00.000Z',
    godpack: false,
    cards: Array.from({ length: count }, (_value, index) => `A2_${index + 1}`),
  });

  assert.equal(normalizeRemotePick(pack(FRIEND_PICK_CARDS_MAX)).keys.length, FRIEND_PICK_CARDS_MAX);
  // One key too many is not a pack this game can draw: the row would show cards frozen from birth.
  assert.equal(normalizeRemotePick(pack(FRIEND_PICK_CARDS_MAX + 1)), null);
  assert.equal(normalizeRemotePick({ ...pack(5), cards: [] }), null);
  assert.equal(normalizeRemotePick({ ...pack(5), code: '' }), null);
});

test('a taken card whose XP cannot be stored is neither announced nor acknowledged', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({
    answer: async (path) =>
      String(path).startsWith('/picks/selected?') ? { picks: [takenPick()] } : { picks: [] },
  });
  const manager = new FriendPickManager();
  const announced = [];
  const unsubscribe = eventBus.on(EVENTS.FRIEND_PICK_TAKEN, (payload) => announced.push(payload));
  const original = friendshipManager.recordPackPicks;
  friendshipManager.recordPackPicks = async () => {
    throw new Error('the save could not be written');
  };

  try {
    assert.equal(await manager.refreshTaken(), 0);
    // Nothing was paid, so nothing is promised to the player, and the pick stays to be read again.
    assert.equal(announced.length, 0);
    assert.equal(stub.calls.indexOf('/picks/selected/read'), -1);
    // Nothing is marked as paid either: the save may not even hold the state yet.
    const state = readState(USER_STATE_KEYS.FRIEND_PICKS);
    assert.equal((state?.credited ?? []).length, 0);

    // A write that silently did not happen is the same thing: `recordPackPicks` answers false when
    // the save does not carry the gain, and the card must not be announced or acknowledged either.
    friendshipManager.recordPackPicks = async () => false;
    const before = stub.calls.length;
    assert.equal(await manager.refreshTaken(), 0);
    assert.equal(announced.length, 0);
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS)?.credited?.length ?? 0, 0);
    assert.ok(!stub.calls.slice(before).includes('/picks/selected/read'));
  } finally {
    friendshipManager.recordPackPicks = original;
    unsubscribe();
    stub.restore();
  }
});

test('an opening dated in the future is uploaded as now, the past ones untouched', async () => {
  resetStorage();
  const future = new Date(Date.now() + 3 * 3_600_000).toISOString();
  const past = '2026-12-04T07:00:00.000Z';
  const stub = stubFriendEnvironment({ answer: async () => ({ stored: 2, kept: 10 }) });
  const original = boosterManager.getBoosterHistory;
  boosterManager.getBoosterHistory = async () => [
    { code: 'pack-a', setId: 'A1', openedAt: future, godpack: false, keys: ['A1_1'] },
    {
      code: 'pack-b',
      setId: 'A1',
      openedAt: past,
      godpack: false,
      keys: ['A1_2'],
      cards: [{ rarity: 3 }],
    },
  ];

  try {
    const manager = new FriendPickManager();
    assert.equal(await manager.uploadOpenings(), 2);

    const sent = stub.bodies[stub.calls.indexOf('/picks/openings')].openings;
    // A pack that cannot exist yet would be refused by the worker and never reach a friend.
    assert.notEqual(sent[0].opened_at, future);
    assert.ok(Date.parse(sent[0].opened_at) <= Date.now() + 1_000);
    // A date in the past is the client's truth: it is sent as it is.
    assert.equal(sent[1].opened_at, past);
    // The rarity of each card travels with its key: the worker prices a pick from the PACK, so the
    // player who takes the card can no longer claim a better rarity for it. A card the catalogue
    // lost travels without one, and its pick pays the floor.
    assert.deepEqual(sent[0].cards, [{ key: 'A1_1', rarity: null }]);
    assert.deepEqual(sent[1].cards, [{ key: 'A1_2', rarity: 3 }]);
  } finally {
    boosterManager.getBoosterHistory = original;
    stub.restore();
  }
});

test('a booster opening is sent to the worker as soon as it is committed', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({ answer: async () => ({ stored: 1, kept: 10 }) });
  const original = boosterManager.getBoosterHistory;
  // What the history holds once the opening was persisted: the new pack is the newest entry.
  boosterManager.getBoosterHistory = async () => [
    {
      code: 'pack-new',
      setId: 'A2',
      openedAt: new Date().toISOString(),
      godpack: false,
      keys: ['A2_1'],
    },
  ];
  const manager = new FriendPickManager();

  try {
    manager.start();
    // `start()` uploads once at boot: the upload of the opening below is a SECOND one.
    await flush();
    const before = countCalls(stub, '/picks/openings');

    // `BoosterManager` writes the history BEFORE it emits this event, so the upload that follows
    // already carries the pack that was just opened (not only the previous ten).
    eventBus.emit(EVENTS.BOOSTER_OPENED, { setId: 'A2' });
    await flush();

    assert.equal(countCalls(stub, '/picks/openings'), before + 1);
    const body = stub.bodies[stub.calls.lastIndexOf('/picks/openings')];
    assert.deepEqual(
      body.openings.map((entry) => entry.code),
      ['pack-new']
    );
    assert.equal(body.uuid, FRIEND);
  } finally {
    manager.unsubscribers.forEach((unsubscribe) => unsubscribe());
    manager.unsubscribers.length = 0;
    manager.started = false;
    boosterManager.getBoosterHistory = original;
    stub.restore();
  }
});

test('two callers at the rollover share one refresh', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({ answer: async () => picksAnswer('pack-a') });
  const manager = new FriendPickManager();

  try {
    // The clock tick and a board being built arrive together: the packs are drawn once.
    const [fromTick, fromBoard] = await Promise.all([manager.refresh(), manager.refresh()]);

    assert.equal(countCalls(stub, '/picks/friends'), FRIEND_PICK_ATTEMPTS);
    assert.deepEqual(fromBoard, fromTick);
    assert.equal(fromTick.picks[0].code, 'pack-a');
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).day, '2026-12-04');
  } finally {
    stub.restore();
  }
});

test('the preferred extension is sent, and the draw is rerolled until it comes back', async () => {
  resetStorage();
  const stub = stubFriendEnvironment({ answer: async () => picksAnswer('pack-1', 'A1') });
  const originalGetSettings = accountManager.getSettings;
  const originalReleased = boosterManager.getReleasedSetIds;
  let attempts = 0;

  accountManager.getSettings = async () => ({ preferredBooster: 'auto' });
  // `auto` must resolve to the newest RELEASED extension: A3 is announced, not released.
  boosterManager.getReleasedSetIds = () => ['A1', 'A2'];
  stub.setAnswer(async () => {
    attempts += 1;
    return attempts < 2 ? picksAnswer(`pack-${attempts}`, 'A1') : picksAnswer('pack-a', 'A2');
  });

  const manager = new FriendPickManager();
  try {
    const state = await manager.refresh();

    // The second draw carried a pack of the preferred extension: the loop stopped there.
    assert.equal(attempts, 2);
    assert.equal(state.picks[0].code, 'pack-a');
    const bodies = stub.bodies.filter((_body, index) => stub.calls[index] === '/picks/friends');
    assert.equal(bodies[0].preferred_set, 'A2');
    assert.equal(bodies[0].friends.length, FRIEND_PICK_COUNT);
  } finally {
    accountManager.getSettings = originalGetSettings;
    boosterManager.getReleasedSetIds = originalReleased;
    stub.restore();
  }
});

test('a worker that refuses preferred_set still delivers the packs', async () => {
  resetStorage();
  const stub = stubFriendEnvironment();
  const originalGetSettings = accountManager.getSettings;
  const originalReleased = boosterManager.getReleasedSetIds;
  accountManager.getSettings = async () => ({ preferredBooster: 'auto' });
  boosterManager.getReleasedSetIds = () => ['A1', 'A2'];
  // An older worker: the field is unknown to it, and the whole request is refused.
  stub.setAnswer(async (_path, body) => {
    if (body?.preferred_set) {
      const refusal = new Error('HTTP 400');
      refusal.code = 'http';
      refusal.status = 400;
      throw refusal;
    }
    return picksAnswer('pack-a', 'A2');
  });

  const manager = new FriendPickManager();
  try {
    const state = await manager.refresh();

    // The packs of the day are kept: the same draw is replayed without the refused field.
    assert.equal(state.picks[0].code, 'pack-a');
    assert.equal(readState(USER_STATE_KEYS.FRIEND_PICKS).picks.length, 1);
    assert.equal(manager.preferredSetRejected, true);
    assert.deepEqual(
      stub.bodies.map((body) => body?.preferred_set ?? null),
      ['A2', null]
    );

    // The refusal is remembered: the next day asks without the field, from the first try.
    stub.setDay('2026-12-05');
    await manager.refresh();
    assert.equal(countCalls(stub, '/picks/friends'), 3);
    assert.equal(stub.bodies[2].preferred_set, undefined);
  } finally {
    accountManager.getSettings = originalGetSettings;
    boosterManager.getReleasedSetIds = originalReleased;
    stub.restore();
  }
});
