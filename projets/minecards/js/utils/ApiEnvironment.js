/**
 * ApiEnvironment - Reads the worker environment declared by the game configuration.
 *
 * `settings/config.json` starts with `env`, either `prod` or `test`. The worker serves both
 * databases from the same URL and selects the disposable one from the `X-Minecard-Env: test`
 * header; a production request sends no header at all.
 *
 * The value is read from the configuration already loaded by the page, never fetched again:
 * `App` and the recap page load `settings/config.json` before any social, save or recap request.
 * A missing or unknown value falls back to production, so a typo can never send a player to the
 * test database by accident.
 */

import { configLoader } from './ConfigLoader.js';

/** Environment that sends no header and uses the production database. */
export const API_ENV_PROD = 'prod';

/** Environment that sends `X-Minecard-Env: test` and uses the disposable database. */
export const API_ENV_TEST = 'test';

/** Header understood by the worker to select `DB_TEST`. */
export const API_ENV_HEADER = 'X-Minecard-Env';

/**
 * Returns the environment selected by `settings/config.json`.
 *
 * @returns {'prod'|'test'} `test` only when the configuration explicitly says so.
 */
export function getApiEnvironment() {
  return configLoader.cachedConfig?.env === API_ENV_TEST ? API_ENV_TEST : API_ENV_PROD;
}

/**
 * Adds the test database header to the `headers` of a fetch request when needed.
 *
 * The three managers pass a plain object (or nothing), so the original shape is kept in
 * production: a request that never had headers still has none, which leaves the HTTP layer
 * untouched outside the test mode.
 *
 * @param {Record<string, string>} [headers] - Headers of the request.
 * @returns {Record<string, string>|undefined} The same headers, completed for the test database.
 */
export function withApiEnvironment(headers) {
  if (getApiEnvironment() !== API_ENV_TEST) return headers;
  return { ...(headers ?? {}), [API_ENV_HEADER]: API_ENV_TEST };
}
