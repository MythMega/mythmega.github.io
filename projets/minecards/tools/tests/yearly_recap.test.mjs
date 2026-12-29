/**
 * Tests of the yearly recap window, year list, period and counter subtraction.
 *
 * Reference: `js/business/YearlyRecapManager.js` and `blockyrecap.html`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import configLoader from '../../js/utils/ConfigLoader.js';
import storageRepository from '../../js/models/StorageRepository.js';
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

test('the last completed years stay readable after the window closes', () => {
  // Still inside the 2026 window: nothing is archived yet.
  assert.deepEqual(YearlyRecapManager.getReadableYears(SCHEDULE, at(2026, 12, 31)), []);
  assert.deepEqual(YearlyRecapManager.getReadableYears(SCHEDULE, at(2026, 12, 5)), []);
  // From 1 January the menu entry leaves, but the Statistics button still opens the 2026 recap.
  assert.deepEqual(YearlyRecapManager.getReadableYears(SCHEDULE, at(2027, 1, 1, 0)), [2026]);
  assert.deepEqual(YearlyRecapManager.getReadableYears(SCHEDULE, at(2027, 6, 15)), [2026]);
  // December 2027: the 2027 window is not over yet, only 2026 is readable.
  assert.deepEqual(YearlyRecapManager.getReadableYears(SCHEDULE, at(2027, 12, 10)), [2026]);
  assert.deepEqual(YearlyRecapManager.getReadableYears(SCHEDULE, at(2028, 1, 2)), [2026, 2027]);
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

test('a stats document must agree with the year it is published under', () => {
  assert.equal(YearlyRecapManager.isShareableStats({ profile: { name: 'Steve' } }, 2026), true);
  assert.equal(YearlyRecapManager.isShareableStats({ year: 2026, period: null }, 2026), true);
  assert.equal(
    YearlyRecapManager.isShareableStats(
      { year: 2026, period: { from: '2026-01-01', to: '2026-12-31' } },
      2026
    ),
    true
  );
  assert.equal(YearlyRecapManager.isShareableStats({ year: 2027 }, 2026), false);
  assert.equal(
    YearlyRecapManager.isShareableStats(
      { year: 2026, period: { from: '2026-01-01', to: '2027-01-01' } },
      2026
    ),
    false
  );
  assert.equal(
    YearlyRecapManager.isShareableStats(
      { year: 2026, period: { from: '2026-12-31', to: '2026-01-01' } },
      2026
    ),
    false
  );
  assert.equal(
    YearlyRecapManager.isShareableStats(
      { year: 2026, period: { from: '2026-02-30', to: '2026-03-01' } },
      2026
    ),
    false
  );
  assert.equal(YearlyRecapManager.isShareableStats(null, 2026), false);
});

test('sharePersonalRecap refuses inconsistent stats without any network call', async () => {
  const manager = new YearlyRecapManager();
  manager.getSchedule = async () => ({ ...SCHEDULE, aheadPreviewDays: 5 });
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error('the network must not be reached');
  };
  try {
    for (const stats of [
      { year: 2027, profile: { name: 'Steve' } },
      { year: 2026, period: { from: '2026-01-01', to: '2027-01-01' } },
    ]) {
      const result = await manager.sharePersonalRecap(
        '00000000-0000-4000-8000-000000000001',
        'AUTH123456789012',
        2026,
        stats,
        at(2026, 12, 20)
      );
      assert.deepEqual(result, { status: 'error' });
    }
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a finished year is frozen at December 31 even in a cross-year window', async () => {
  const manager = new YearlyRecapManager();
  const current = YearlyRecapManager.normalizeCounters({ boosters: 5 });
  const empty = YearlyRecapManager.normalizeCounters(null);
  manager.collectCounters = async () => current;

  // Archive written by an old January boot: its end is clamped to the recap year.
  manager.readState = async () => ({
    baseline: { year: 2027, capturedAt: '2027-01-02T10:00:00.000Z', counters: current },
    archives: {
      2026: {
        year: 2026,
        archivedAt: '2027-01-02T10:00:00.000Z',
        from: '2026-01-01',
        to: '2027-01-02',
        counters: current,
      },
    },
    profiles: {},
    openedYears: [],
  });
  const archived = await manager.getPersonalRecap(2026, {
    firstYear: 2026,
    openYear: 2027,
    nowMs: at(2027, 1, 2),
  });
  assert.equal(archived.source, 'archive');
  assert.deepEqual(archived.period, { from: '2026-01-01', to: '2026-12-31' });

  // Before the next boot has archived the year, the baseline itself is frozen at 31 December.
  manager.readState = async () => ({
    baseline: { year: 2026, capturedAt: '2026-01-01T00:00:00.000Z', counters: empty },
    archives: {},
    profiles: {},
    openedYears: [],
  });
  const ended = await manager.getPersonalRecap(2026, {
    firstYear: 2026,
    openYear: 2026,
    nowMs: at(2027, 1, 2),
  });
  assert.equal(ended.source, 'baseline');
  assert.equal(ended.counters.boosters, 5);
  assert.equal(ended.period.to, '2026-12-31');

  // During the year itself the same baseline stays live.
  const live = await manager.getPersonalRecap(2026, {
    firstYear: 2026,
    openYear: 2026,
    nowMs: at(2026, 12, 20),
  });
  assert.equal(live.source, 'baseline');
  assert.equal(live.period.to, '2026-12-20');

  // A later year needs its own archive: the 2026 baseline never counts today under 2027.
  const older = await manager.getPersonalRecap(2027, {
    firstYear: 2026,
    openYear: 2028,
    nowMs: at(2028, 1, 2),
  });
  assert.equal(older.source, 'missing');
});

test('an archived year keeps its frozen avatar, title and level, and reads null when absent', async () => {
  const manager = new YearlyRecapManager();
  const current = YearlyRecapManager.normalizeCounters({ boosters: 5 });
  manager.collectCounters = async () => current;
  manager.readState = async () => ({
    baseline: { year: 2027, capturedAt: '2027-01-02T10:00:00.000Z', counters: current },
    archives: {
      2026: {
        year: 2026,
        archivedAt: '2027-01-02T10:00:00.000Z',
        from: '2026-01-01',
        to: '2026-12-31',
        identity: {
          icon: 'assets/img/profile/default/steve.png',
          photo: '',
          title: 'level-3',
          titleText: 'Cubiste',
          level: 7,
          progress: 0.4,
        },
        counters: current,
      },
      2025: {
        year: 2025,
        archivedAt: '2026-01-02T10:00:00.000Z',
        from: '2025-01-01',
        to: '2025-12-31',
        counters: current,
      },
    },
    profiles: {},
    openedYears: [],
  });
  const frozen = await manager.getPersonalRecap(2026, {
    firstYear: 2026,
    openYear: 2027,
    nowMs: at(2027, 1, 2),
  });
  assert.equal(frozen.source, 'archive');
  assert.deepEqual(frozen.identity, {
    icon: 'assets/img/profile/default/steve.png',
    photo: '',
    title: 'level-3',
    titleText: 'Cubiste',
    level: 7,
    progress: 0.4,
  });

  // An archive written before the frozen identity existed reads as null: the caller falls back to
  // the current avatar, title and level.
  const old = await manager.getPersonalRecap(2025, {
    firstYear: 2026,
    openYear: 2027,
    nowMs: at(2027, 1, 2),
  });
  assert.equal(old.source, 'archive');
  assert.equal(old.identity, null);
});

test('archiving a year stores its frozen identity beside the counters', async () => {
  const manager = new YearlyRecapManager();
  manager.readState = async () => ({
    baseline: {
      year: 2026,
      capturedAt: '2026-01-01T00:00:00.000Z',
      counters: YearlyRecapManager.normalizeCounters(null),
    },
    archives: {},
    profiles: {},
    openedYears: [],
  });
  manager.collectCounters = async () => YearlyRecapManager.normalizeCounters({ boosters: 7 });
  manager.collectIdentity = async () => ({
    icon: 'assets/img/profile/default/steve.png',
    photo: '',
    title: 'level-3',
    titleText: 'Cubiste',
    level: 4,
    progress: 0.5,
  });
  manager.getSchedule = async () => ({ ...SCHEDULE, aheadPreviewDays: 5 });
  const writes = [];
  const original = storageRepository.setUserState;
  storageRepository.setUserState = async (key, value) => {
    writes.push({ key, value });
  };
  try {
    const changed = await manager.ensureBaseline(at(2027, 1, 1, 8));
    assert.equal(changed, true);
    assert.equal(writes.length, 1);
    const archived = writes[0].value.archives['2026'];
    assert.equal(archived.to, '2026-12-31');
    assert.deepEqual(archived.identity, {
      icon: 'assets/img/profile/default/steve.png',
      photo: '',
      title: 'level-3',
      titleText: 'Cubiste',
      level: 4,
      progress: 0.5,
    });
  } finally {
    storageRepository.setUserState = original;
  }
});

test('the boot baseline archives the identity without evaluating the trophies', async () => {
  const manager = new YearlyRecapManager();
  manager.readState = async () => ({
    baseline: {
      year: 2026,
      capturedAt: '2026-01-01T00:00:00.000Z',
      counters: YearlyRecapManager.normalizeCounters(null),
    },
    archives: {},
    profiles: {},
    openedYears: [],
  });
  manager.collectCounters = async () => YearlyRecapManager.normalizeCounters({ boosters: 7 });
  let seenOptions = null;
  manager.collectIdentity = async (options) => {
    seenOptions = options;
    return { icon: 'steve.png', photo: '', title: 'level-3', titleText: 'Cubiste', level: null, progress: 0 };
  };
  manager.getSchedule = async () => ({ ...SCHEDULE, aheadPreviewDays: 5 });
  const writes = [];
  const original = storageRepository.setUserState;
  storageRepository.setUserState = async (key, value) => {
    writes.push({ key, value });
  };
  try {
    const changed = await manager.ensureBaseline(at(2027, 1, 1, 8));
    assert.equal(changed, true);
    assert.deepEqual(seenOptions, { includeLevel: false });
    assert.equal(writes[0].value.archives['2026'].identity.level, null);

    // Once the boot evaluation gives the level, the fresh archive is completed.
    const stored = writes[0].value;
    manager.readState = async () => JSON.parse(JSON.stringify(stored));
    const frozen = await manager.freezeArchivedLevel({ level: 8, progress: 0.3 }, at(2027, 1, 1, 8));
    assert.equal(frozen, true);
    assert.equal(writes.length, 2);
    const identity = writes[1].value.archives['2026'].identity;
    assert.equal(identity.level, 8);
    assert.equal(identity.progress, 0.3);
    assert.equal(identity.title, 'level-3');

    // An archive written on another boot day is never rewritten with today's level.
    manager.readState = async () => JSON.parse(JSON.stringify(stored));
    const stale = await manager.freezeArchivedLevel({ level: 9, progress: 0.6 }, at(2027, 2, 3, 8));
    assert.equal(stale, false);
    assert.equal(writes.length, 2);
  } finally {
    storageRepository.setUserState = original;
  }
});

test('a shared document freezes avatar, title and level but keeps the current pseudo', () => {
  const doc = YearlyRecapManager.buildSharedStatsDocument({
    year: 2026,
    profile: { name: 'Current', icon: 'current.png', photo: '', title: 'current-title' },
    profileTitle: 'Current Title',
    level: { level: 12, progress: 0.5 },
    identity: {
      icon: 'frozen.png',
      photo: '',
      title: 'frozen-title',
      titleText: 'Frozen Title',
      level: 9,
      progress: 0.25,
    },
  });
  assert.equal(doc.profile.name, 'Current');
  assert.equal(doc.profile.icon, 'frozen.png');
  assert.equal(doc.profile.title, 'frozen-title');
  assert.equal(doc.profile.titleText, 'Frozen Title');
  assert.equal(doc.profile.level, 9);
  assert.equal(doc.profile.progress, 0.25);

  // Without frozen data, the document keeps the current values.
  const fallback = YearlyRecapManager.buildSharedStatsDocument({
    year: 2026,
    profile: { name: 'Current', icon: 'current.png', title: 'current-title' },
    profileTitle: 'Current Title',
    level: { level: 12, progress: 0.5 },
  });
  assert.equal(fallback.profile.name, 'Current');
  assert.equal(fallback.profile.icon, 'current.png');
  assert.equal(fallback.profile.title, 'current-title');
  assert.equal(fallback.profile.titleText, 'Current Title');
  assert.equal(fallback.profile.level, 12);
  assert.equal(fallback.profile.progress, 0.5);

  // A partial frozen identity falls back field by field.
  const partial = YearlyRecapManager.buildSharedStatsDocument({
    year: 2026,
    profile: { name: 'Current', icon: 'current.png', title: 'current-title' },
    profileTitle: 'Current Title',
    level: { level: 12, progress: 0.5 },
    identity: { icon: 'frozen.png' },
  });
  assert.equal(partial.profile.icon, 'frozen.png');
  assert.equal(partial.profile.title, 'current-title');
  assert.equal(partial.profile.titleText, 'Current Title');
  assert.equal(partial.profile.level, 12);

  // A frozen title id never borrows the text of the current title, nor the reverse.
  const onlyId = YearlyRecapManager.buildSharedStatsDocument({
    year: 2026,
    profile: { name: 'Current', icon: 'current.png', title: 'current-title' },
    profileTitle: 'Current Title',
    level: { level: 12, progress: 0.5 },
    identity: { title: 'frozen-title' },
  });
  assert.equal(onlyId.profile.title, 'frozen-title');
  assert.equal(onlyId.profile.titleText, '');
  const onlyText = YearlyRecapManager.buildSharedStatsDocument({
    year: 2026,
    profile: { name: 'Current', icon: 'current.png', title: 'current-title' },
    profileTitle: 'Current Title',
    level: { level: 12, progress: 0.5 },
    identity: { titleText: 'Frozen Text' },
  });
  assert.equal(onlyText.profile.title, '');
  assert.equal(onlyText.profile.titleText, 'Frozen Text');
});
