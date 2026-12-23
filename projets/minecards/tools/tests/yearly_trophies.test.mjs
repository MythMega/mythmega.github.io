/**
 * Yearly (Blocky Recap) trophies tests.
 *
 * `data/trophies/yearly.json` declares one trophy per year, unlocked once the player opened their
 * own Blocky Recap of that year. The tests pin the three rules behind it:
 *   - opening the recap page records the year once (`YearlyRecapManager.recordOpenedYear`), without
 *     losing the baseline, the archives or the friend profiles stored in the same state;
 *   - `TrophyManager.buildYearlyTrophies` unlocks only the opened years, under the `yearly`
 *     category and the `recap` group, and carries `HideIfUnobtained`;
 *   - an unlocked trophy is permanent and its XP follows its rarity, like every other trophy.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage, readState, resetStorage } from './helpers/fake_storage.mjs';
import { USER_STATE_KEYS } from '../../js/business/AccountManager.js';
import yearlyRecapManager from '../../js/business/YearlyRecapManager.js';
import { TROPHY_CATEGORIES, TrophyManager } from '../../js/business/TrophyManager.js';

installFakeStorage();

/** The 2026 entry as `data/trophies/yearly.json` declares it. */
const YEARLY_ENTRY = {
  HideIfUnobtained: true,
  Name: '2026 Blocky Recap',
  Rarity: 'diamond',
  Year: 2026,
  Experience: null,
  Icon: './assets/img/trophy/recap/2026.webp',
};

/** Context accepted by `TrophyManager.buildTrophies` for a yearly-only catalogue. */
function buildContext(openedYears = []) {
  return {
    sets: [],
    ownedKeys: new Set(),
    openedRecapYears: new Set(openedYears),
    boostersOpenedBySet: {},
    experiencePerTrophy: { diamond: 500, bronze: 25 },
    levelling: { defaultLevel: 1, baseRequiredExpToLevelUp: 100, incrementRequiredXpBy: 25 },
  };
}

test('recordOpenedYear stores the year once and keeps the rest of the recap state', async () => {
  resetStorage({
    user_state: {
      [USER_STATE_KEYS.YEARLY_RECAP]: {
        version: 1,
        baseline: { year: 2026, capturedAt: '2026-01-01T00:00:00.000Z', counters: {} },
        archives: { 2025: { year: 2025, archivedAt: '', from: '', to: '', counters: {} } },
        profiles: { 'friend-uuid': { username: 'Alex', avatar: 'a', fetchedAt: '2026-12-01T00:00:00.000Z' } },
      },
    },
  });

  assert.equal(await yearlyRecapManager.recordOpenedYear(2026), true);
  const state = readState(USER_STATE_KEYS.YEARLY_RECAP);
  assert.deepEqual(state.openedYears, [2026]);
  // The other pieces of the same record survive the write.
  assert.equal(state.baseline.year, 2026);
  assert.equal(state.archives['2025'].year, 2025);
  assert.equal(state.profiles['friend-uuid'].username, 'Alex');

  // A second opening of the same year writes nothing.
  assert.equal(await yearlyRecapManager.recordOpenedYear(2026), false);
  // Malformed years are refused instead of being stored.
  assert.equal(await yearlyRecapManager.recordOpenedYear(12), false);
  assert.equal(await yearlyRecapManager.recordOpenedYear('abc'), false);
  assert.deepEqual(readState(USER_STATE_KEYS.YEARLY_RECAP).openedYears, [2026]);

  // A later year is appended, oldest first.
  assert.equal(await yearlyRecapManager.recordOpenedYear(2027), true);
  assert.deepEqual(readState(USER_STATE_KEYS.YEARLY_RECAP).openedYears, [2026, 2027]);
  assert.deepEqual((await yearlyRecapManager.readState()).openedYears, [2026, 2027]);
});

test('buildYearlyTrophies unlocks the opened year only', () => {
  const manager = new TrophyManager();

  const locked = manager.buildYearlyTrophies([YEARLY_ENTRY], buildContext());
  assert.equal(locked.length, 1);
  const [secret] = locked;
  assert.equal(secret.category, TROPHY_CATEGORIES.YEARLY);
  assert.equal(secret.group, 'recap');
  assert.equal(secret.groupKey, 'trophy.group.recap');
  assert.equal(secret.name, '2026 Blocky Recap');
  assert.equal(secret.year, 2026);
  assert.equal(secret.rarity, 'diamond');
  assert.equal(secret.icon, 'assets/img/trophy/recap/2026.webp');
  assert.equal(secret.descriptionKey, 'trophy.yearly.desc');
  assert.equal(secret.unlocked, false);
  assert.equal(secret.progress, 0);
  assert.equal(secret.hideIfUnobtained, true);
  // Hidden from the catalogue while it is locked, shown once it is unlocked.
  assert.equal(TrophyManager.isDisplayable(secret), false);

  const opened = manager.buildYearlyTrophies([YEARLY_ENTRY], buildContext([2026]));
  assert.equal(opened[0].unlocked, true);
  assert.equal(opened[0].progress, 1);
  assert.equal(opened[0].params.current, 1);
  assert.equal(opened[0].params.year, 2026);
  assert.equal(TrophyManager.isDisplayable(opened[0]), true);
});

test('buildYearlyTrophies skips an entry without a valid year', () => {
  const manager = new TrophyManager();
  const trophies = manager.buildYearlyTrophies(
    [YEARLY_ENTRY, { Name: 'Broken', Rarity: 'gold', Year: 'soon' }],
    buildContext([2026])
  );
  assert.equal(trophies.length, 1);
  assert.equal(trophies[0].year, 2026);
});

test('buildTrophies includes the yearly family and keeps an unlocked trophy permanent', () => {
  const manager = new TrophyManager();
  const catalog = { boosters: {}, global: {}, collection: new Map(), yearly: [YEARLY_ENTRY] };

  const unlocked = manager.buildTrophies(catalog, buildContext([2026]), {});
  assert.equal(unlocked.length, 1);
  assert.equal(unlocked[0].category, TROPHY_CATEGORIES.YEARLY);
  assert.equal(unlocked[0].unlocked, true);
  // Its XP follows its rarity: `Experience: null` in the file, diamond in the config.
  assert.equal(unlocked[0].experience, 500);

  // The year is no longer in `openedYears` (an imported save, a rewound state): the stored unlock
  // keeps the trophy earned, exactly like every other family.
  const id = unlocked[0].id;
  const permanent = manager.buildTrophies(catalog, buildContext([]), {
    [id]: { unlockedAt: '2026-12-20T10:00:00.000Z', experience: 500 },
  });
  assert.equal(permanent[0].unlocked, true);
  assert.equal(permanent[0].unlockedAt, '2026-12-20T10:00:00.000Z');
});
