/**
 * BootError tests - the table of a page mixing two releases, and the table of a real bug.
 *
 * The rule moved out of `App` into `js/utils/BootErrors.js` so these cases no longer need the page:
 * the exact function the boot runs is the one exercised here.
 *
 * The two tables pin both halves of the contract:
 *   - the three shapes of a mixed page are repaired (a module that cannot be imported, a markup that
 *     no longer matches its view, a member of a `…Manager` that disappeared);
 *   - a genuine runtime error is NOT repaired: the generic shapes of a real bug, a browser API the
 *     page cannot use, a member missing on a singleton that is not a `…Manager`, an unreadable value.
 * A widened rule silently wipes every cache and reloads the player for a bug a reload cannot fix,
 * which is why the false cases are listed one by one instead of relying on one example.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { isStaleBuildError } from '../../js/utils/BootErrors.js';

/** Messages of a page that mixes two releases: each one must be repaired. */
const STALE = [
  // Shape 1: the module cannot be imported at all.
  'Failed to fetch dynamically imported module: http://127.0.0.1:8765/js/views/SocialView.js',
  'Importing a module script failed.',
  'error loading dynamically imported module',
  // Shape 2: the markup no longer matches its view.
  'SocialView markup is incomplete, missing: [data-social-list].',
  // Shape 3: a member of a `…Manager` singleton moved between the releases.
  'dateSyncManager.initLocal is not a function',
  'accountManager.readCraftedTotal is not a function',
  'miningManager.getState is not a function',
  // Shape 3: an export the other release does not declare.
  "The requested module './x.js' does not provide an export named 'y'",
];

/** Messages of a real bug, or of a browser the page cannot support: none must be repaired. */
const GENUINE = [
  // The generic shapes of a genuine runtime error, all of them a real bug.
  'Cannot read properties of null (reading "value")',
  'Cannot read properties of undefined (reading "length")',
  "undefined is not an object (evaluating 'a.b')",
  "Cannot destructure property 'x' of 'y' as it is undefined",
  // A browser API the page cannot use: the fatal panel is the honest answer, a reload fixes nothing.
  'crypto.randomUUID is not a function',
  'structuredClone is not a function',
  'performance.now is not a function',
  'Response.json is not a function',
  // A member missing on a singleton that is NOT a `…Manager`: those modules are stable, so this is
  // a real bug (and `x is not a function`, without a member, is any missing callable).
  'i18n.translate is not a function',
  'eventBus.emit is not a function',
  'this.state.foo is not a function',
  'x is not a function',
  // Failures no reload can repair.
  'Network request failed',
  'QuotaExceededError: The quota has been exceeded.',
  '',
];

test('a page mixing two releases is repaired', () => {
  for (const message of STALE) {
    assert.equal(isStaleBuildError(new Error(message)), true, message);
    assert.equal(isStaleBuildError(new TypeError(message)), true, message);
  }
});

test('a real runtime error is never repaired', () => {
  for (const message of GENUINE) {
    assert.equal(isStaleBuildError(new Error(message)), false, message);
    assert.equal(isStaleBuildError(new TypeError(message)), false, message);
  }
});

test('an error whose text cannot be read is not repaired', () => {
  // The boot can raise anything: a rejected string, an event, a value without a message.
  assert.equal(isStaleBuildError(null), false);
  assert.equal(isStaleBuildError(undefined), false);
  assert.equal(isStaleBuildError(0), false);
  assert.equal(isStaleBuildError({}), false);
  assert.equal(isStaleBuildError('dateSyncManager.initLocal is not a function'), true);
  assert.equal(
    isStaleBuildError({ message: 'dateSyncManager.initLocal is not a function' }),
    false,
    'a non-Error object is not read through its `message`'
  );
});
