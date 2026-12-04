/**
 * Release ages of the changelog.
 *
 * The rules these tests keep out:
 *   - a release counts in whole days under a month, in whole months under a year, then in years;
 *   - a month counts only once its day is reached (30 October to 4 December is ONE month);
 *   - a release dated in the future says so instead of counting backwards;
 *   - an unreadable day has no age at all.
 *
 * Run with `npm test`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { formatChangelogAge, relativeChangelogAge } from '../../js/utils/ChangelogDate.js';

/** Reference instant of the suite: 4 December 2026, 15:30 UTC. */
const NOW = Date.parse('2026-12-04T15:30:00.000Z');

test('a release counts in days, then months, then years', () => {
  assert.deepEqual(relativeChangelogAge('2026-12-04', NOW), { unit: 'today', count: 0 });
  assert.deepEqual(relativeChangelogAge('2026-12-03', NOW), { unit: 'day', count: 1 });
  assert.deepEqual(relativeChangelogAge('2026-11-23', NOW), { unit: 'days', count: 11 });
  assert.deepEqual(relativeChangelogAge('2026-11-01', NOW), { unit: 'month', count: 1 });
  // One whole month (the 30th of November) and four days: a second month is not reached.
  assert.deepEqual(relativeChangelogAge('2026-10-30', NOW), { unit: 'month', count: 1 });
  assert.deepEqual(relativeChangelogAge('2026-10-04', NOW), { unit: 'months', count: 2 });
  assert.deepEqual(relativeChangelogAge('2025-12-04', NOW), { unit: 'year', count: 1 });
  assert.deepEqual(relativeChangelogAge('2024-01-15', NOW), { unit: 'years', count: 2 });
});

test('a release dated in the future is announced, not counted backwards', () => {
  assert.deepEqual(relativeChangelogAge('2026-12-05', NOW), { unit: 'upcoming', count: 1 });
});

test('an unreadable day has no age at all', () => {
  assert.equal(relativeChangelogAge('2026-13-01', NOW), null);
  assert.equal(relativeChangelogAge('04/12/2026', NOW), null);
  assert.equal(relativeChangelogAge('', NOW), null);
  assert.equal(relativeChangelogAge(null, NOW), null);
});

test('the sentence is the translation of the unit', () => {
  const translate = (key, params) => `${key}|${params?.count ?? ''}`;

  assert.equal(formatChangelogAge('2026-12-04', translate, NOW), 'settings.changelog.age.today|');
  assert.equal(formatChangelogAge('2026-12-05', translate, NOW), 'settings.changelog.age.upcoming|');
  assert.equal(formatChangelogAge('2026-12-03', translate, NOW), 'settings.changelog.age.day|1');
  assert.equal(formatChangelogAge('2026-11-23', translate, NOW), 'settings.changelog.age.days|11');
  assert.equal(formatChangelogAge('2026-11-01', translate, NOW), 'settings.changelog.age.month|1');
  assert.equal(formatChangelogAge('2026-10-04', translate, NOW), 'settings.changelog.age.months|2');
  assert.equal(formatChangelogAge('2025-12-04', translate, NOW), 'settings.changelog.age.year|1');
  assert.equal(formatChangelogAge('2024-01-15', translate, NOW), 'settings.changelog.age.years|2');
  assert.equal(formatChangelogAge('not-a-day', translate, NOW), '');
});
