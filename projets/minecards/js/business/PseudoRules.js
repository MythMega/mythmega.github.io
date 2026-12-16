/**
 * PseudoRules - The rules a pseudo must follow.
 *
 * The same rules live in the worker (`src/cardService.ts`, minecard.backend): the client refuses
 * a bad pseudo before sending it, and the worker refuses it again so a modified client cannot
 * publish one. Both sides must stay identical.
 *
 * RULES
 *   - Letters A-Za-z, digits and `_`, `-`, `'` only: no space, dot, slash, backslash or degree sign.
 *   - At least 3 letters, with at least 2 different letters (case-insensitive).
 */

/** Characters a pseudo may contain (the input is trimmed before the test). */
export const PSEUDO_ALLOWED_PATTERN = /^[A-Za-z0-9_'-]+$/;

/** Minimum number of letters a pseudo must hold. */
export const PSEUDO_MIN_LETTERS = 3;

/** Minimum number of different letters a pseudo must hold. */
export const PSEUDO_MIN_DISTINCT_LETTERS = 2;

/**
 * Tells whether a pseudo follows the rules.
 *
 * An empty value is refused: callers that allow clearing a name check emptiness before calling.
 *
 * @param {unknown} value - Candidate pseudo.
 * @returns {boolean} True when the pseudo is allowed.
 */
export function isPseudoFormatValid(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (text === '' || !PSEUDO_ALLOWED_PATTERN.test(text)) return false;
  const letters = text.match(/[A-Za-z]/g) ?? [];
  if (letters.length < PSEUDO_MIN_LETTERS) return false;
  const distinct = new Set(letters.map((letter) => letter.toLowerCase()));
  return distinct.size >= PSEUDO_MIN_DISTINCT_LETTERS;
}
