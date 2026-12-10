/**
 * Default booster extension tests - the extension the opening screen starts on.
 *
 * The rule has two halves, and both are pinned here:
 *   - the extension of the LAST booster the player opened, read from the opening history
 *     (`user_state["boosterHistory"]`, most recent entry first);
 *   - when that extension is gone, or when nothing was ever opened, the HIGHEST id of the listed
 *     catalogue (`A2` above `A1`, `A10` above `A2`), which is the newest extension.
 *
 * The history itself is written by `BoosterManager.openBooster()` and covered by
 * `resource_safety_boosters.test.mjs`; here the store is simply seeded.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage, resetStorage } from './helpers/fake_storage.mjs';
import boosterManager, { BoosterManager } from '../../js/business/BoosterManager.js';
import { USER_STATE_KEYS } from '../../js/business/AccountManager.js';

installFakeStorage();

/**
 * Builds one history entry, newest first in the store.
 *
 * @param {string} setId - Extension of the opening.
 * @returns {object} The entry.
 */
function historyEntry(setId) {
  return { code: null, setId, openedAt: '2026-12-09T10:00:00.000Z', godpack: false, keys: [] };
}

test('the last opened extension wins when it is still listed', () => {
  assert.equal(BoosterManager.pickDefaultSetId(['A1', 'A2'], 'A1'), 'A1');
  assert.equal(BoosterManager.pickDefaultSetId(['A2', 'A1'], 'A1'), 'A1');
});

test('an extension that is no longer listed falls back on the highest id', () => {
  assert.equal(BoosterManager.pickDefaultSetId(['A1', 'A2'], 'B7'), 'A2');
});

test('without any opening, the highest id is selected', () => {
  assert.equal(BoosterManager.pickDefaultSetId(['A1', 'A2'], null), 'A2');
  assert.equal(BoosterManager.pickDefaultSetId(['A2', 'A1'], null), 'A2');
});

test('the highest id is read as a number, not as a string', () => {
  assert.equal(BoosterManager.pickDefaultSetId(['A1', 'A10', 'A2'], null), 'A10');
});

test('an empty catalogue has no default extension', () => {
  assert.equal(BoosterManager.pickDefaultSetId([], 'A1'), null);
  assert.equal(BoosterManager.pickDefaultSetId(null, null), null);
  assert.equal(BoosterManager.pickDefaultSetId([null, 42, ''], null), null);
});

test('the last opened extension comes from the newest history entry', async () => {
  resetStorage({ user_state: { [USER_STATE_KEYS.BOOSTER_HISTORY]: [historyEntry('A2'), historyEntry('A1')] } });

  assert.equal(await boosterManager.getLastOpenedSetId(), 'A2');
});

test('an account that never opened a booster has no last extension', async () => {
  resetStorage({});

  assert.equal(await boosterManager.getLastOpenedSetId(), null);
});

test('a malformed history reads as no last extension', async () => {
  resetStorage({
    user_state: {
      [USER_STATE_KEYS.BOOSTER_HISTORY]: [{ setId: 'A1' }, { nope: true }, 'A2'],
    },
  });

  assert.equal(await boosterManager.getLastOpenedSetId(), null);
});

test('the last opened extension and the highest id combine into one default', async () => {
  resetStorage({
    user_state: { [USER_STATE_KEYS.BOOSTER_HISTORY]: [historyEntry('A1')] },
  });
  const listed = ['A1', 'A2'];

  assert.equal(
    BoosterManager.pickDefaultSetId(listed, await boosterManager.getLastOpenedSetId()),
    'A1'
  );

  resetStorage({});
  assert.equal(
    BoosterManager.pickDefaultSetId(listed, await boosterManager.getLastOpenedSetId()),
    'A2'
  );
});
