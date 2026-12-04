/**
 * Tests of `js/business/SetSchedule.js`.
 *
 * Three catalogues (trophies, titles, profile icons) are read one file per set, and a set announced
 * months ahead ships none of them. These tests lock the decision the three managers rely on: a set
 * is read only from its release day, and a catalogue that is missing before that day is normal.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  announceUnreleasedSets,
  isSetReleased,
  splitSetsByRelease,
  trustedUtcDay,
} from '../../js/business/SetSchedule.js';

test('a set without a readable release day is available right away', () => {
  assert.equal(isSetReleased(null, '2026-12-04'), true);
  assert.equal(isSetReleased('', '2026-12-04'), true);
  assert.equal(isSetReleased(undefined, '2026-12-04'), true);
  // Malformed days are documented as "available now" in `settings/cardsets.json`.
  assert.equal(isSetReleased('16-01-2027', '2026-12-04'), true);
});

test('a set is read from its release day, never before it', () => {
  assert.equal(isSetReleased('2027-01-16', '2026-12-04'), false);
  assert.equal(isSetReleased('2026-12-05', '2026-12-04'), false);
  assert.equal(isSetReleased('2026-12-04', '2026-12-04'), true);
  assert.equal(isSetReleased('2026-10-27', '2026-12-04'), true);
});

test('the split keeps the declaration order and names the sets still to come', () => {
  const { released, upcoming } = splitSetsByRelease(
    [
      { id: 'A1', releaseDate: '2026-10-27' },
      { id: 'A2', releaseDate: null },
      { id: 'A3', releaseDate: '2027-01-16' },
      { id: '', releaseDate: '2027-02-01' },
    ],
    '2026-12-04'
  );

  assert.deepEqual(released, ['A1', 'A2']);
  assert.deepEqual(upcoming, [{ id: 'A3', releaseDate: '2027-01-16' }]);
});

test('the skip is announced once per set, as an INFO', () => {
  const lines = [];
  const original = console.info;
  console.info = (...args) => lines.push(args.join(' '));
  try {
    announceUnreleasedSets('TrophyManager', [{ id: 'A3', releaseDate: '2027-01-16' }], 'its collection trophies');
  } finally {
    console.info = original;
  }

  assert.deepEqual(lines, [
    '[TrophyManager] Set "A3" is not released yet (release day 2027-01-16): ' +
      'its collection trophies are not loaded yet, which is expected.',
  ]);
});

test('the day comes from the clock synchroniser, with the local day as a last resort', () => {
  assert.equal(trustedUtcDay({ getCurrentUtcDay: () => '2026-12-24' }), '2026-12-24');
  assert.match(trustedUtcDay({ getCurrentUtcDay: () => 'not a day' }), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(trustedUtcDay({}), /^\d{4}-\d{2}-\d{2}$/);
});
