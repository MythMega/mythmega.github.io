/**
 * BoosterShare - Builds the URL of the read-only page of a shared booster.
 *
 * The page (`booster.html`) reads the code, the card language and the optional identity of the
 * author. Two screens open it (the opening summary and the history of the statistics), so the URL
 * is built here once instead of in each view.
 */

/**
 * Builds the absolute URL of `booster.html` for one code.
 *
 * @param {string} code - The `minecards:` code of the pack.
 * @param {object} [options] - Page options.
 * @param {string} [options.lang='fr'] - Card language (`fr` or `en`).
 * @param {{name?: string, icon?: string, photo?: string}|null} [options.profile=null] - Optional
 *   player identity.
 * @returns {URL} The share page URL.
 * @throws {TypeError} When the code is not a non-empty string.
 */
export function buildBoosterShareUrl(code, { lang = 'fr', profile = null } = {}) {
  if (typeof code !== 'string' || code.trim() === '') {
    throw new TypeError('BoosterShare.buildBoosterShareUrl expects a non-empty booster code.');
  }

  const url = new URL('booster.html', window.location.href);
  url.searchParams.set('code', code.trim());
  url.searchParams.set('lang', lang === 'en' ? 'en' : 'fr');

  const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
  if (name !== '') url.searchParams.set('username', name);

  const picture =
    typeof profile?.icon === 'string' && profile.icon !== ''
      ? profile.icon
      : typeof profile?.photo === 'string'
        ? profile.photo
        : '';
  if (picture !== '') {
    url.searchParams.set('profileiconurl', new URL(picture, window.location.href).href);
  }

  return url;
}

export default buildBoosterShareUrl;
