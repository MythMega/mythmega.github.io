/**
 * BootErrors - the detection of a page that mixes two releases of the game.
 *
 * WHY IT IS A MODULE OF ITS OWN
 *   The rule used to live in `App.isStaleBuildError()`, which made it unreachable under Node: the
 *   class pulls the whole game in (the views, the DOM, the storage), so the only way to check the
 *   table was to boot the page and retype the regexp by hand. The function below reads one error
 *   and nothing else, which is what lets `tools/tests/boot_errors.test.mjs` pin the cases that must
 *   be repaired AND the ones that must not.
 *
 * WHAT A MIXED PAGE LOOKS LIKE
 *   A page loads `index.html` and then its modules; when the browser hands back a module kept from
 *   the previous release, the two no longer agree, and that disagreement has three shapes:
 *   1. the module cannot be imported at all (it changed under the page's feet);
 *   2. the markup no longer matches the module that reads it (`ProfileView markup is
 *      incomplete…`);
 *   3. the module calls an API that MOVED between the two releases: the stale copy asks for a
 *      MEMBER of a `…Manager` singleton the page no longer has (`dateSyncManager.initLocal is
 *      not a function`), or imports an export the other release does not declare. This is what
 *      used to stop the boot on the fatal panel for a page a reload repairs.
 *
 * WHY THE MATCH STAYS NARROW
 *   The missing member must be a member of one of the project's `…Manager` modules (the convention
 *   every business module of this game follows), so a browser API the page cannot use
 *   (`crypto.randomUUID is not a function`, `structuredClone is not a function` on an old WebView)
 *   keeps the fatal panel instead of wiping every cache for nothing. The generic shapes of a real
 *   bug are deliberately absent too: `Cannot read properties of undefined`, a destructuring of
 *   null, and Safari's `undefined is not an object` - which is how Safari words any read of an
 *   undefined property, not a missing method (it says "is not a function" for that one). A member
 *   missing on a singleton that is NOT a `…Manager` (`i18n`, `eventBus`, a view) is not matched
 *   either: those modules are stable, so it is a real bug.
 *
 * WHAT THIS RULE CANNOT TELL APART
 *   A genuine `TypeError` on a `…Manager` still looks like shape 3, which is why the caller
 *   (`App.repairStaleBuild`) repairs at most ONCE per session: a real bug then costs one reload
 *   and reaches the fatal panel, never a reload loop.
 */

/**
 * Shapes of a page mixing two releases, as the runtime words them in an error message.
 *
 * Every alternative is a message a browser or the game itself produces for a module of the
 * previous release: nothing here matches a generic runtime error (see the header).
 */
const STALE_BUILD_PATTERN =
  /markup is incomplete|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|does not provide an export named|\b\w+Manager\.\w+ is not a function/i;

/**
 * Tells whether an error comes from a page mixing two releases of the game.
 *
 * @param {unknown} error - Error raised by the boot (a string is read as its own message).
 * @returns {boolean} True when reloading is worth a try.
 */
export function isStaleBuildError(error) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return STALE_BUILD_PATTERN.test(message);
}

export default isStaleBuildError;
