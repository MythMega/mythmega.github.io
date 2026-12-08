/**
 * admin-password.js - the password of the four administration pages, in one place
 * (`index.html`, `cards.html`, `save-editor.html` and `reports.html`).
 *
 * Only its SHA-256 digest lives here: changing the password means changing this one constant, and no
 * page can keep a stale copy of it.
 *
 * Regenerate the digest (nothing is sent anywhere):
 *   node -e "crypto.subtle.digest('SHA-256', new TextEncoder().encode(process.argv[1])).then((d) => console.log(Buffer.from(d).toString('hex')))" 'the new password'
 *
 * It is not a security boundary - the digest is public, like the pages it guards - only a door that
 * keeps a passer-by out. What protects the data is the worker's `x-admin-key`, which never enters
 * this repository.
 */

/** SHA-256 (hex) of the admin password. */
const PASSWORD_HASH = '19768d6a62452099c450e0e7d1ba4be25597c2669dcab5fea88fe73ae74ca39e';

/**
 * Tells whether a typed password is the administration password.
 *
 * @param {string} typed - Value of the password field.
 * @returns {Promise<boolean>} True when it matches.
 * @throws {Error} When hashing is impossible (an insecure context), so the page can say why.
 */
export async function checkAdminPassword(typed) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('crypto.subtle est indisponible : servez la page en HTTPS ou sur localhost.');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(typed));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex === PASSWORD_HASH;
}
