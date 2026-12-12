/**
 * BoosterActionsMenu - The small "+" that folds save, share and copy behind one button.
 *
 * The single-opening summary already has its own menu. This component is the same idea for a pack
 * that lives in a list (a past opening of the statistics, a pack of a bulk recap): one compact
 * toggle per pack, and a menu that closes as soon as the player clicks elsewhere or presses Escape.
 *
 * Only one menu is open at a time. The document listeners are installed once, on the first menu
 * created, so a list of ten entries does not add ten outside-click handlers.
 */

import i18n from '../../utils/I18n.js';

/** The menu currently open, or null. */
let openMenu = null;

/** True once the document listeners are installed. */
let listening = false;

/** Suffix of the `aria-controls` identifiers. */
let menuCount = 0;

/**
 * Closes the open menu.
 *
 * @param {boolean} [restoreFocus=false] - True to put the focus back on the "+".
 * @returns {void}
 */
function closeOpenMenu(restoreFocus = false) {
  if (!openMenu) return;
  const root = openMenu;
  openMenu = null;
  const toggle = root.querySelector('[data-booster-actions-toggle]');
  const menu = root.querySelector('[data-booster-actions-menu]');
  if (menu) menu.hidden = true;
  if (toggle) {
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }
}

/**
 * Installs the outside-click and Escape listeners, once.
 *
 * @returns {void}
 */
function listenOnce() {
  if (listening || typeof document === 'undefined') return;
  listening = true;

  document.addEventListener('pointerdown', (event) => {
    if (!openMenu) return;
    if (openMenu.contains(event.target)) return;
    closeOpenMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !openMenu) return;
    event.preventDefault();
    closeOpenMenu(true);
  });
}

/**
 * Builds the "+" and its menu for one booster.
 *
 * @param {object} options - Menu options.
 * @param {(action: 'save'|'share'|'copy') => void} options.onSelect - Called by the three actions.
 * @param {boolean} [options.canSave=true] - False disables "save".
 * @param {boolean} [options.canShare=true] - False disables "share".
 * @param {boolean} [options.canCopy=true] - False disables "copy".
 * @param {'start'|'end'} [options.align='start'] - Side of the "+" the menu lines up with.
 * @returns {HTMLElement} The wrapper to append.
 */
export function createBoosterActionsMenu({
  onSelect,
  canSave = true,
  canShare = true,
  canCopy = true,
  align = 'start',
} = {}) {
  listenOnce();

  const root = document.createElement('div');
  root.className = `booster-actions booster-actions--${align}`;

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btn btn--ghost booster-actions__toggle';
  toggle.dataset.boosterActionsToggle = '';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', i18n.t('opening.moreActions'));
  toggle.title = i18n.t('opening.moreActions');
  const glyph = document.createElement('span');
  glyph.className = 'booster-actions__glyph';
  glyph.setAttribute('aria-hidden', 'true');
  glyph.textContent = '+';
  toggle.appendChild(glyph);

  const menu = document.createElement('div');
  menu.className = 'booster-actions__menu';
  menu.dataset.boosterActionsMenu = '';
  menu.hidden = true;
  menuCount += 1;
  const menuId = `booster-actions-menu-${menuCount}`;
  menu.id = menuId;
  toggle.setAttribute('aria-controls', menuId);

  /**
   * Adds one action to the menu.
   *
   * @param {'save'|'share'|'copy'} action - Action name.
   * @param {string} label - Button text.
   * @param {boolean} enabled - False leaves the button visible but disabled.
   * @returns {void}
   */
  const addAction = (action, label, enabled) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn--ghost btn--small';
    button.dataset.boosterAction = action;
    button.textContent = label;
    button.disabled = !enabled;
    button.addEventListener('click', () => {
      // The menu closes before the action runs: the view may repaint the whole list, and the focus
      // must not stay on a button that is about to leave the document.
      closeOpenMenu(true);
      onSelect?.(action);
    });
    menu.appendChild(button);
  };

  addAction('save', i18n.t('opening.save'), canSave);
  addAction('share', i18n.t('opening.share'), canShare);
  addAction('copy', i18n.t('opening.copyCode'), canCopy);

  toggle.addEventListener('click', () => {
    if (openMenu === root) {
      closeOpenMenu(true);
      return;
    }
    closeOpenMenu();
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    openMenu = root;
    const first = Array.from(menu.querySelectorAll('button')).find((button) => !button.disabled);
    first?.focus({ preventScroll: true });
  });

  root.append(toggle, menu);
  return root;
}

export default createBoosterActionsMenu;
