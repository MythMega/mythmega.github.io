/**
 * admin-password.js - the admin password of every administration page, in ONE place.
 *
 * `admin/index.html`, `cards.html`, `save-editor.html` and `reports.html` all ask for the same
 * password. Only its SHA-256 digest lives here: changing the password means regenerating this one
 * constant, and no page can keep a stale copy of it.
 *
 * Regenerate the digest (nothing is sent anywhere):
 *   node -e "crypto.subtle.digest('SHA-256', new TextEncoder().encode(process.argv[1])).then((d) => console.log(Buffer.from(d).toString('hex')))" 'the new password'
 *
 * THIS IS NOT A SECURITY BOUNDARY
 * The pages are static files: the digest is public and anyone can try a password offline. It only
 * keeps a passer-by out. What actually protects the data is the worker's key (`x-admin-key`), which
 * never appears in this repository.
 */

/**
 * SHA-256 (hex) of the admin password. Only the digest is stored: the password itself appears
 * nowhere in this file.
 */
export const ADMIN_PASSWORD_HASH = '19768d6a62452099c450e0e7d1ba4be25597c2669dcab5fea88fe73ae74ca39e';

/**
 * Computes the SHA-256 hex digest of a text.
 *
 * @param {string} text - Text to hash.
 * @returns {Promise<string>} Lowercase hex digest.
 * @throws {Error} When `crypto.subtle` is unavailable (an insecure context).
 */
export async function sha256Hex(text) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('crypto.subtle est indisponible : servez la page en HTTPS ou sur localhost.');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Compares two strings without an early exit (avoids leaking the matching prefix length).
 *
 * @param {string} left - First string.
 * @param {string} right - Second string.
 * @returns {boolean} True when both are identical.
 */
function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

/**
 * Tells whether a typed password is the administration password.
 *
 * @param {string} typed - Value of the password field.
 * @returns {Promise<boolean>} True when it matches.
 * @throws {Error} When hashing is impossible (an insecure context), so the page can say why.
 */
export async function checkAdminPassword(typed) {
  const digest = await sha256Hex(typed);
  return constantTimeEqual(digest, ADMIN_PASSWORD_HASH);
}
