/**
 * Tests of the yearly recap window, year list, period and counter subtraction.
 *
 * Reference: `js/business/YearlyRecapManager.js` and `blockyrecap.html`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import configLoader from '../../js/utils/ConfigLoader.js';
import { YearlyRecapManager } from '../../js/business/YearlyRecapManager.js';

const SCHEDULE = Object.freeze({
  firstYear: 2026,
  startMonth: 12,
  startDay: 6,
  endMonth: 12,
  endDay: 31,
});

/** UTC instant of one calendar day, at the given hour. */
function at(year, month, day, hour = 12) {
  return Date.UTC(year, month - 1, day, hour);
}

test('the recap window opens on December 6 and closes at the end of December 31', () => {
  const window = YearlyRecapManager.getWindowForYear(SCHEDULE, 2026);
  assert.equal(new Date(window.start).toISOString(), '2026-12-06T00:00:00.000Z');
  assert.equal(new Date(window.end).toISOString(), '2026-12-31T23:59:59.999Z');
  assert.equal(YearlyRecapManager.getOpenWindow(SCHEDULE, window.start - 1), null);
  assert.equal(YearlyRecapManager.getOpenWindow(SCHEDULE, window.start).year, 2026);
  assert.equal(YearlyRecapManager.getOpenWindow(SCHEDULE, window.end).year, 2026);
  assert.equal(YearlyRecapManager.getOpenWindow(SCHEDULE, window.end + 1), null);
});

test('a window that runs into the next year keeps the year it opened for', () => {
  const schedule = { ...SCHEDULE, endMonth: 1, endDay: 5 };
  const open = YearlyRecapManager.getOpenWindow(schedule, at(2027, 1, 2));
  assert.equal(open?.year, 2026);
  assert.equal(YearlyRecapManager.getOpenWindow(schedule, at(2027, 1, 6)), null);
});

test('the year picker only lists years whose window already opened', () => {
  assert.deepEqual(YearlyRecapManager.getAvailableYears(SCHEDULE, at(2026, 12, 6)), [2026]);
  assert.deepEqual(YearlyRecapManager.getAvailableYears(SCHEDULE, at(2027, 12, 6)), [2026, 2027]);
  assert.deepEqual(YearlyRecapManager.getAvailableYears(SCHEDULE, at(2026, 12, 5)), []);
});

test('aheadPreviewDays opens the year for its countdown before the real window', () => {
  const schedule = { ...SCHEDULE, aheadPreviewDays: 5 };
  const preview = YearlyRecapManager.getPreviewWindow(schedule, at(2026, 12, 2));
  assert.equal(preview?.year, 2026);
  assert.equal(preview?.daysLeft, 4);
  assert.equal(new Date(preview.start).toISOString(), '2026-12-06T00:00:00.000Z');
  assert.equal(YearlyRecapManager.getPreviewWindow(schedule, at(2026, 11, 30)), null);
  assert.equal(YearlyRecapManager.getPreviewWindow(schedule, at(2026, 12, 6)), null);
  assert.deepEqual(YearlyRecapManager.getVisibleYears(schedule, at(2026, 12, 2)), [2026]);
  assert.deepEqual(YearlyRecapManager.getVisibleYears(schedule, at(2026, 11, 30)), []);
});

test('without aheadPreviewDays the page stays closed before the window', () => {
  assert.equal(YearlyRecapManager.getPreviewWindow(SCHEDULE, at(2026, 12, 2)), null);
  assert.deepEqual(YearlyRecapManager.getVisibleYears(SCHEDULE, at(2026, 12, 2)), []);
});

test('an invalid shared year falls back to the open or calendar year', () => {
  const stored = [2026, 2027];
  assert.equal(YearlyRecapManager.resolveSharedYear(2025, stored, 2026), 2026);
  assert.equal(YearlyRecapManager.resolveSharedYear(2028, stored, 2026), 2026);
  assert.equal(YearlyRecapManager.resolveSharedYear(Number.NaN, stored, 2026), 2026);
  // A year of the stored range is kept, even when it is not the current one.
  assert.equal(YearlyRecapManager.resolveSharedYear(2027, stored, 2026), 2027);
  // Without a parameter, the historical default stays the newest published year.
  assert.equal(YearlyRecapManager.resolveSharedYear(null, stored, 2026), 2027);
  // A hole in the range is invalid unless it is the fallback year.
  assert.equal(YearlyRecapManager.resolveSharedYear(2027, [2026, 2028], 2028), 2028);
  assert.equal(YearlyRecapManager.resolveSharedYear(2028, [2026, 2027], 2028), 2028);
  assert.equal(YearlyRecapManager.resolveSharedYear(2025, [2026, 2027], 2028), 2028);
});

test('in January, a shared link of a cross-year window falls back to the year it opened for', () => {
  // December 6 to January 5: the page is still showing the 2026 recap on January 3, 2027.
  const schedule = { ...SCHEDULE, endMonth: 1, endDay: 5 };
  const january = at(2027, 1, 3);
  const stored = [2026, 2027];

  assert.equal(YearlyRecapManager.getOpenWindow(schedule, january)?.year, 2026);

  // An out-of-range or malformed year falls back to the OPEN year, not to the calendar year: the
  // shared link then displays exactly the recap the page itself shows.
  assert.equal(YearlyRecapManager.resolveSharedYearAt(2028, stored, schedule, january), 2026);
  assert.equal(YearlyRecapManager.resolveSharedYearAt(Number.NaN, stored, schedule, january), 2026);
  assert.equal(YearlyRecapManager.resolveSharedYearAt(2019, stored, schedule, january), 2026);
  // A published year is still honoured, so the picker is not frozen on the fallback.
  assert.equal(YearlyRecapManager.resolveSharedYearAt(2027, stored, schedule, january), 2027);
  // Without a year parameter, the historical default (newest published) is kept.
  assert.equal(YearlyRecapManager.resolveSharedYearAt(null, stored, schedule, january), 2027);

  // Once the window is closed, the calendar year takes over as the fallback.
  const closed = at(2027, 2, 1);
  assert.equal(YearlyRecapManager.getOpenWindow(schedule, closed), null);
  assert.equal(YearlyRecapManager.resolveSharedYearAt(2028, stored, schedule, closed), 2027);
});

test('the manager follows the window configured in settings/config.json', async () => {
  const raw = JSON.parse(
    await readFile(new URL('../../settings/config.json', import.meta.url), 'utf8')
  );
  const previous = configLoader.cachedConfig;
  configLoader.cachedConfig = raw;
  try {
    const schedule = await new YearlyRecapManager().getSchedule();
    assert.deepEqual(schedule, {
      firstYear: raw.yearlyRecap.firstYear,
      startMonth: raw.yearlyRecap.startMonth,
      startDay: raw.yearlyRecap.startDay,
      endMonth: raw.yearlyRecap.endMonth,
      endDay: raw.yearlyRecap.endDay,
      aheadPreviewDays: raw.yearlyRecap.aheadPreviewDays,
    });

    // The real opening instant comes from that file, not from a constant in the code.
    const start = YearlyRecapManager.getWindowForYear(schedule, schedule.firstYear).start;
    assert.equal(YearlyRecapManager.canShareYear(schedule, schedule.firstYear, start - 1), false);
    assert.equal(YearlyRecapManager.canShareYear(schedule, schedule.firstYear, start), true);
  } finally {
    configLoader.cachedConfig = previous;
  }
});

test('a recap can only be shared inside the real window', () => {
  const schedule = { ...SCHEDULE, aheadPreviewDays: 5 };
  assert.equal(YearlyRecapManager.canShareYear(schedule, 2026, at(2026, 12, 5)), false);
  assert.equal(YearlyRecapManager.canShareYear(schedule, 2026, at(2026, 12, 2)), false);
  assert.equal(YearlyRecapManager.canShareYear(schedule, 2026, at(2026, 12, 6)), true);
  assert.equal(YearlyRecapManager.canShareYear(schedule, 2026, at(2026, 12, 31, 23)), true);
  assert.equal(YearlyRecapManager.canShareYear(schedule, 2026, at(2027, 1, 1)), false);
  assert.equal(YearlyRecapManager.canShareYear(schedule, 2025, at(2026, 12, 10)), false);
  // An older year stays shareable while the current window is open: the picker displays it.
  assert.equal(YearlyRecapManager.canShareYear(schedule, 2026, at(2027, 12, 10)), true);
  assert.equal(YearlyRecapManager.canShareYear(schedule, 2028, at(2027, 12, 10)), false);
});

test('sharePersonalRecap refuses a closed window without any network call', async () => {
  const manager = new YearlyRecapManager();
  manager.getSchedule = async () => ({ ...SCHEDULE, aheadPreviewDays: 5 });
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error('the network must not be reached');
  };
  try {
    const result = await manager.sharePersonalRecap(
      '00000000-0000-4000-8000-000000000001',
      'AUTH123456789012',
      2026,
      { profile: { name: 'Steve' } },
      at(2026, 12, 5)
    );
    assert.deepEqual(result, { status: 'closed' });
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('sharePersonalRecap sends the stats only once the window is open', async () => {
  const manager = new YearlyRecapManager();
  manager.getSchedule = async () => ({ ...SCHEDULE, aheadPreviewDays: 5 });
  const realFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    return new Response(JSON.stringify({ ok: true, year: 2026 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const result = await manager.sharePersonalRecap(
      '00000000-0000-4000-8000-000000000001',
      'auth123456789012',
      2026,
      { profile: { name: 'Steve' } },
      at(2026, 12, 6)
    );
    assert.equal(result.status, 'ok');
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /\/yearlyrecap\/share$/);
    const body = JSON.parse(requests[0].options.body);
    assert.equal(body.uuid, '00000000-0000-4000-8000-000000000001');
    assert.equal(body.auth_code, 'AUTH123456789012');
    assert.equal(body.year, 2026);
    assert.equal(body.stats.profile.name, 'Steve');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('subtracting a baseline never goes below zero and keeps the peaks', () => {
  const current = {
    boosters: 12,
    likesSent: 4,
    friendsPeak: 9,
    bestfriendXp: 260,
    distinctCards: 40,
    cardsDrawn: { a: 2, b: 1, c: 4 },
    boostersBySet: { A1: 9, A2: 3 },
    picksByRarity: { 3: 4, 6: 1 },
    tradesByRarity: { 2: 5 },
    friendXp: { alice: 30, bob: 4 },
  };
  const baseline = {
    boosters: 5,
    likesSent: 9,
    friendsPeak: 3,
    bestfriendXp: 100,
    distinctCards: 10,
    cardsDrawn: { a: 1, d: 3 },
    boostersBySet: { A1: 4, A2: 5 },
    picksByRarity: { 3: 1 },
    tradesByRarity: { 2: 1, 3: 2 },
    friendXp: { alice: 10, carol: 7 },
  };
  const recap = YearlyRecapManager.subtract(current, baseline);
  assert.equal(recap.boosters, 7);
  assert.equal(recap.likesSent, 0);
  assert.equal(recap.friendsPeak, 9);
  assert.equal(recap.bestfriendXp, 260);
  assert.equal(recap.distinctCards, 3);
  assert.deepEqual(recap.boostersBySet, { A1: 5 });
  assert.deepEqual(recap.picksByRarity, { 3: 3, 6: 1 });
  assert.deepEqual(recap.tradesByRarity, { 2: 4 });
  assert.deepEqual(recap.friendXp, { alice: 20, bob: 4 });
});

test('an account created after a year has no recap of that year', () => {
  assert.equal(YearlyRecapManager.getAccountYear('2027-03-12T10:00:00.000Z'), 2027);
  assert.equal(YearlyRecapManager.getAccountYear('2026-01-01'), 2026);
  assert.equal(YearlyRecapManager.getAccountYear('not a date'), null);
});

test('a malformed counter block reads as zero', () => {
  const counters = YearlyRecapManager.normalizeCounters({ boosters: -3, likesSent: 'x' });
  assert.equal(counters.boosters, 0);
  assert.equal(counters.likesSent, 0);
  assert.deepEqual(counters.boostersBySet, {});
});
