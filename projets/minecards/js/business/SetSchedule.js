/**
 * SetSchedule - when a booster set joins the game.
 *
 * Reference: `settings/cardsets.json` (its `releaseDate` field is documented in the file itself),
 * `js/business/BoosterManager.js` (`getSetAvailability()`, the per-set answer the booster picker
 * works with) and `js/business/DateSyncManager.js` (the trusted UTC day, never the device clock).
 *
 * WHY THIS MODULE EXISTS
 * Three catalogues are read as ONE FILE PER SET: collection trophies (`data/trophies/<set>.json`),
 * unlockable titles (`data/titles/<set>.json`) and profile icons (`data/profile_icons/<set>.json`).
 * A set announced months ahead has nothing to grant yet, so reading its files costs requests for
 * data no player can reach, and a file that was not generated yet (a set added without running
 * `tools/sync_catalogs.py`) turns into a warning about a catalogue that cannot exist. This module
 * is the single answer to "does this set exist yet?", so the three managers read a set from its
 * release day and say once, in an INFO, why the others were skipped.
 *
 * Two ISO days (`YYYY-MM-DD`) are compared as strings: they sort chronologically, so no Date object
 * and no time zone can make a release slip by a day.
 */

import dateSyncManager from './DateSyncManager.js';

/** Shape of a released day (`YYYY-MM-DD`). */
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Reads the current day from the clock synchroniser.
 *
 * The game never trusts the device clock for a release: `DateSyncManager` provides the shared UTC
 * day, and the local date is only a last resort (first launch, before the first sync).
 *
 * @param {{getCurrentUtcDay?: () => unknown}} [source] - Clock synchroniser (overridable for tests).
 * @returns {string} The trusted UTC day (`YYYY-MM-DD`).
 */
export function trustedUtcDay(source = dateSyncManager) {
  const trusted = source?.getCurrentUtcDay?.();
  if (typeof trusted === 'string' && DAY_PATTERN.test(trusted)) return trusted;
  return new Date().toISOString().slice(0, 10);
}

/**
 * Tells whether a set may exist in the game today.
 *
 * A missing, empty or malformed release day means "available right away": that is the contract of
 * `settings/cardsets.json`, where a set only carries a date when it is scheduled.
 *
 * @param {string|null} releaseDate - Release day of the set (`YYYY-MM-DD`), when known.
 * @param {string} [today] - Day to compare against (defaults to `trustedUtcDay()`).
 * @returns {boolean} True when the set is released (its catalogues may be read).
 */
export function isSetReleased(releaseDate, today = trustedUtcDay()) {
  if (typeof releaseDate !== 'string' || !DAY_PATTERN.test(releaseDate)) return true;
  return releaseDate <= today;
}

/**
 * Announces, once per set, why a catalogue was not read.
 *
 * An INFO rather than a warning: a set announced months ahead ships no catalogue file yet, which
 * is expected. A released set that fails to load still warns in its own manager.
 *
 * @param {string} source - Tag of the calling manager, shown in brackets (`TrophyManager`, ...).
 * @param {Array<{id: string, releaseDate: string}>} upcoming - Sets still to come.
 * @param {string} catalogue - What was skipped, as the subject of the sentence.
 * @returns {void}
 */
export function announceUnreleasedSets(source, upcoming, catalogue) {
  for (const set of upcoming) {
    console.info(
      `[${source}] Set "${set.id}" is not released yet (release day ${set.releaseDate}): ` +
        `${catalogue} are not loaded yet, which is expected.`
    );
  }
}

/**
 * Splits the sets of `settings/cardsets.json` into the ones that exist and the ones still to come.
 *
 * The declaration order of the file is kept on both sides, and an entry without an identifier is
 * dropped: it names no catalogue anyway.
 *
 * @param {Array<{id: string, releaseDate: string|null}>} sets - Sets, as read by `ConfigLoader`.
 * @param {string} [today] - Day to compare against (defaults to `trustedUtcDay()`).
 * @returns {{released: string[], upcoming: Array<{id: string, releaseDate: string}>}} Released
 *   set ids, and the sets still to come with their release day.
 */
export function splitSetsByRelease(sets, today = trustedUtcDay()) {
  const released = [];
  const upcoming = [];
  for (const set of Array.isArray(sets) ? sets : []) {
    const id = typeof set?.id === 'string' ? set.id : '';
    if (id === '') continue;
    const releaseDate = typeof set.releaseDate === 'string' ? set.releaseDate : null;
    if (isSetReleased(releaseDate, today)) released.push(id);
    else upcoming.push({ id, releaseDate });
  }
  return { released, upcoming };
}
