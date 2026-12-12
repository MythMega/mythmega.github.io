/**
 * Quest event publishers - the code that really announces a step of a quest.
 *
 * Reference: `js/utils/EventBus.js` (the names), `js/business/IllagerQuestManager.js` (the
 * listeners), `js/business/WishlistManager.js` and `js/business/LikesManager.js` (the publishers
 * that run here), `js/UI/views/InfoView.js` and `js/UI/components/FriendBinderDialog.js` (the two
 * that live in a page).
 *
 * WHY THIS FILE EXISTS
 *   A quest moves only when its publisher names the SAME event as its listener. A typo on either
 *   side - `INFO_PAGE_OPENED` written `INFO_PAGE_OPEN` - is silent: the objective simply never
 *   moves, and nothing fails. `illager_quest_wiring.test.mjs` covers the listener half by firing
 *   the event itself; these tests cover the other half, so the pair is checked from both ends.
 *
 * HOW
 *   The wishlist and the likes publishers are run for real, against the in-memory storage and a
 *   stubbed worker. The information page and the friend binder carry their emit inside a view and a
 *   modal, which need a DOM this project does not ship in its tests: their line is therefore read
 *   from the source, which is enough to catch a wrong constant name or an emit left behind a return.
 *   A last test walks `js/` and proves that EVERY event the quest manager listens to is declared and
 *   published somewhere, so a new listener cannot arrive without its publisher.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { installFakeStorage, resetStorage } from './helpers/fake_storage.mjs';
import eventBus, { EVENTS } from '../../js/utils/EventBus.js';
import wishlistManager from '../../js/business/WishlistManager.js';
import likesManager, { LIKES_BATCH_SIZE } from '../../js/business/LikesManager.js';
import friendshipManager from '../../js/business/FriendshipManager.js';
import socialManager from '../../js/business/SocialManager.js';

installFakeStorage();

/** Root of the application modules, walked by the exhaustive test. */
const JS_ROOT = fileURLToPath(new URL('../../js/', import.meta.url));

const UUID = '38cc0f6a-a0e9-43d1-9c30-1c239d64af48';
const FRIEND = '211d06bb-6cb7-492a-9d55-10a3d58d2885';
const KEY = 'SERIE-A1 / W001_classic';

/**
 * Records every payload of one event until `stop()` is called.
 *
 * @param {string} eventName - One of `EVENTS`.
 * @returns {{seen: unknown[], stop: Function}} The collected payloads, and its unsubscribe.
 */
function capture(eventName) {
  const seen = [];
  const off = eventBus.on(eventName, (payload) => seen.push(payload));
  return { seen, stop: off };
}

/**
 * Lists every module under a directory, recursively.
 *
 * @param {string} directory - Absolute path to walk.
 * @returns {string[]} Absolute paths of the `.js` files.
 */
function listModules(directory) {
  const found = [];
  readdirSync(directory).forEach((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) found.push(...listModules(full));
    else if (name.endsWith('.js')) found.push(full);
  });
  return found;
}

/**
 * Replaces the collaborators a likes call uses, so no network and no real save is touched.
 *
 * @param {object} overrides - Methods to replace, keyed by name (`request` and `recordLikes` go to
 *   `socialManager` and `friendshipManager`, the others to `likesManager`).
 * @returns {Function} Puts every original method back.
 */
function stubLikes(overrides) {
  const restores = [];
  const replace = (target, name, value) => {
    restores.push([target, name, target[name]]);
    target[name] = value;
  };
  ['getCredentials', 'hasLikedToday', 'getLikedTargets', 'rememberLikes', 'recordStats'].forEach(
    (name) => {
      if (overrides[name]) replace(likesManager, name, overrides[name]);
    }
  );
  if (overrides.request) replace(socialManager, 'request', overrides.request);
  if (overrides.recordLikes) replace(friendshipManager, 'recordLikes', overrides.recordLikes);
  return () => {
    restores.reverse().forEach(([target, name, value]) => {
      target[name] = value;
    });
  };
}

test('WishlistManager announces an addition, and only an addition', async () => {
  resetStorage();
  const spy = capture(EVENTS.WISHLIST_CARD_ADDED);
  try {
    assert.equal(await wishlistManager.add(KEY), true);
    assert.deepEqual(spy.seen, [null], 'one event, without a payload');

    assert.equal(await wishlistManager.add(KEY), false, 'the card is already wished for');
    assert.equal(spy.seen.length, 1, 'a card already wished for is not announced twice');

    assert.equal(await wishlistManager.remove(KEY), true);
    assert.equal(spy.seen.length, 1, 'a removal never counts');
  } finally {
    spy.stop();
  }
});

test('LikesManager announces a like the worker accepted', async () => {
  const restore = stubLikes({
    getCredentials: async () => ({ uuid: UUID, authCode: 'CODE' }),
    hasLikedToday: async () => false,
    rememberLikes: async () => {},
    recordStats: async () => {},
    recordLikes: async () => {},
    request: async () => ({ likes: 7 }),
  });
  const spy = capture(EVENTS.FRIEND_LIKED);
  try {
    const result = await likesManager.like(FRIEND);
    assert.equal(result.likes, 7);
    assert.deepEqual(spy.seen, [{ count: 1 }]);
  } finally {
    spy.stop();
    restore();
  }
});

test('a batch like announces one event per chunk the worker accepted', async () => {
  const targets = Array.from(
    { length: LIKES_BATCH_SIZE + 5 },
    (_, position) => `friend-${position}`
  );
  const restore = stubLikes({
    getCredentials: async () => ({ uuid: UUID, authCode: 'CODE' }),
    getLikedTargets: async () => new Set(),
    rememberLikes: async () => {},
    recordStats: async () => {},
    recordLikes: async () => {},
    request: async (url, options) => ({
      liked: JSON.parse(options.body).target_uuids,
      already: [],
      unknown: [],
      likes: {},
    }),
  });
  const spy = capture(EVENTS.FRIEND_LIKED);
  try {
    const result = await likesManager.likeEveryone(targets);
    assert.equal(result.liked.length, targets.length);
    assert.deepEqual(
      spy.seen.map((payload) => payload.count),
      [LIKES_BATCH_SIZE, 5],
      'a chunk announces its own count, so a failure halfway keeps what was paid'
    );
  } finally {
    spy.stop();
    restore();
  }
});

test('a friend the worker had already counted does not announce anything', async () => {
  const restore = stubLikes({
    getCredentials: async () => ({ uuid: UUID, authCode: 'CODE' }),
    getLikedTargets: async () => new Set(),
    rememberLikes: async () => {},
    recordStats: async () => {},
    recordLikes: async () => {},
    request: async (url, options) => ({
      liked: [],
      already: JSON.parse(options.body).target_uuids,
      unknown: [],
      likes: {},
    }),
  });
  const spy = capture(EVENTS.FRIEND_LIKED);
  try {
    await likesManager.likeEveryone([FRIEND]);
    assert.deepEqual(spy.seen, []);
  } finally {
    spy.stop();
    restore();
  }
});

test('InfoView announces INFO_PAGE_OPENED when the page is displayed', () => {
  const source = readFileSync(path.join(JS_ROOT, 'UI/views/InfoView.js'), 'utf8');
  assert.match(
    source,
    /import eventBus, \{ EVENTS \} from '\.\.\/\.\.\/utils\/EventBus\.js';/,
    'the view imports the bus'
  );
  const subscribe = source.indexOf('EVENTS.VIEW_CHANGED');
  const emit = source.indexOf('eventBus.emit(EVENTS.INFO_PAGE_OPENED');
  assert.ok(subscribe > 0, 'the view follows the router');
  assert.ok(emit > subscribe, 'the visit is announced from the display, not from elsewhere');
});

test('FriendBinderDialog announces FRIEND_BINDER_OPENED once the binder is shown', () => {
  const source = readFileSync(path.join(JS_ROOT, 'UI/components/FriendBinderDialog.js'), 'utf8');
  const shown = source.indexOf('super.open(');
  const emit = source.indexOf('eventBus.emit(EVENTS.FRIEND_BINDER_OPENED');
  assert.ok(shown > 0, 'the dialog announces the display of its modal');
  assert.ok(emit > shown, 'the event follows the display of the page');
});

test('every event the quest manager listens to is declared and published', () => {
  const managerSource = readFileSync(
    path.join(JS_ROOT, 'business/IllagerQuestManager.js'),
    'utf8'
  );
  const listened = [...managerSource.matchAll(/eventBus\.on\(EVENTS\.([A-Z_]+)/g)].map(
    (match) => match[1]
  );
  assert.ok(listened.length > 10, 'the manager listens to its whole set of events');

  const published = listModules(JS_ROOT)
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');

  listened.forEach((name) => {
    assert.equal(EVENTS[name], name, `"${name}" must be declared in EventBus`);
    assert.match(
      published,
      new RegExp(`eventBus\\.emit\\(EVENTS\\.${name}\\b`),
      `"${name}" is listened to, so something must publish it`
    );
  });
});
