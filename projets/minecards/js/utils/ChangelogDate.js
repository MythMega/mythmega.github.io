/**
 * ChangelogDate - How old a release note is, in the words of the interface.
 *
 * `settings/changelog.json` dates its versions as UTC days (`DD-MM-YYYY`); `ConfigLoader` turns them
 * into the `YYYY-MM-DD` this module reads. A note dated in the FUTURE is not "old": the newest
 * release of the file is often written a day before it opens, so it says "à venir" instead of
 * counting backwards.
 *
 * The units are the ones the changelog speaks: whole days under a month, whole months under a year,
 * then years. Nothing here touches the DOM or the translation table (`formatChangelogAge` takes the
 * `translate` function it needs), which is what keeps the arithmetic testable in Node.
 */

/** Milliseconds in one UTC day. */
const DAY_MS = 86_400_000;

/**
 * Reads a UTC day (`YYYY-MM-DD`).
 *
 * @param {unknown} day - The day.
 * @returns {number} Its instant (UTC midnight), or NaN when it cannot be read.
 */
function parseUtcDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return Number.NaN;
  return Date.parse(`${day}T00:00:00.000Z`);
}

/**
 * Counts the whole months between two instants.
 *
 * A month counts only once its day is reached: from the 30th of October to the 4th of December is
 * one month and four days, not two months.
 *
 * @param {Date} from - Older day.
 * @param {Date} to - Newer day.
 * @returns {number} The whole months between them.
 */
function monthsBetween(from, to) {
  let months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  if (to.getUTCDate() < from.getUTCDate()) months -= 1;
  return Math.max(0, months);
}

/**
 * Says how old one release is.
 *
 * The unit is chosen for the caller, so the interface only has to translate it: `today`, `upcoming`,
 * `day`/`days`, `month`/`months`, `year`/`years`. Singular and plural are separate units because
 * English and French both need a different sentence for one.
 *
 * @param {string} day - Release day (`YYYY-MM-DD`).
 * @param {number} [now=Date.now()] - Reference instant, in milliseconds.
 * @returns {{unit: string, count: number}|null} The age, or null when the day cannot be read.
 */
export function relativeChangelogAge(day, now = Date.now()) {
  const time = parseUtcDay(day);
  if (!Number.isFinite(time)) return null;

  const today = Math.floor((Number.isFinite(now) ? now : Date.now()) / DAY_MS) * DAY_MS;
  const days = Math.round((today - time) / DAY_MS);
  if (days < 0) return { unit: 'upcoming', count: -days };
  if (days === 0) return { unit: 'today', count: 0 };

  const months = monthsBetween(new Date(time), new Date(today));
  if (months < 1) return { unit: days === 1 ? 'day' : 'days', count: days };
  if (months < 12) return { unit: months === 1 ? 'month' : 'months', count: months };

  const years = Math.floor(months / 12);
  return { unit: years === 1 ? 'year' : 'years', count: years };
}

/**
 * Builds the sentence of one release age ("il y a 3 mois", "à venir").
 *
 * @param {string} day - Release day (`YYYY-MM-DD`).
 * @param {(key: string, params?: object) => string} translate - Translation function (`i18n.t`).
 * @param {number} [now=Date.now()] - Reference instant, in milliseconds.
 * @returns {string} The sentence, or an empty string when the day cannot be read.
 */
export function formatChangelogAge(day, translate, now = Date.now()) {
  const age = relativeChangelogAge(day, now);
  if (!age) return '';
  if (age.unit === 'today' || age.unit === 'upcoming') {
    return translate(`settings.changelog.age.${age.unit}`);
  }
  return translate(`settings.changelog.age.${age.unit}`, { count: age.count });
}
