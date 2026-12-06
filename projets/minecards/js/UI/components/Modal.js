/**
 * Modal - the shared behaviour of the dialogs the game appends to `<body>`.
 *
 * Reference: `css/components/modal.css` (the shell it styles), `js/UI/components/ChangelogPopup.js`
 * and `js/UI/components/CardDetailPopup.js` (the first two dialogs built on it).
 *
 * WHY THIS CLASS. Eighteen dialogs are built node by node, and each of them recopied the same four
 * decisions: the backdrop click dismisses, `Escape` dismisses, the focus moves into the dialog and
 * comes back to the element that opened it, and (nowhere) `Tab` must stay inside. The last one was
 * missing everywhere: a keyboard player could tab out of a dialog into the page behind it, which is
 * invisible and unreachable. This class owns those four rules once.
 *
 * STACKING. The dialogs are not mutually exclusive (the daily board can open a card detail, the
 * changelog can open over a settings panel). A module-level stack keeps the rule readable: `Escape`
 * and `Tab` are handled by the TOPMOST dialog only, and a dialog that closes restores the focus to
 * the element that was focused when it opened. A single capturing `keydown` listener serves every
 * dialog, so no dialog can race another for the same key.
 *
 * USAGE. A dialog either builds its shell through `buildShell()` (which creates the overlay, the
 * dialog box, the roles and the dismiss wiring), or keeps its own markup and hands it over with
 * `attach()`; in both cases `open()`/`close()` own the stack, the focus and the visibility. The
 * subclass overrides `handleDismiss()` when a dismissal has to answer something (a cancel, a "no"),
 * and `handleOpen()`/`handleClose()` for repainting.
 */

import i18n from '../../utils/I18n.js';

/** Dialogs currently on screen, oldest first: the last one is the one that gets the keys. */
const openModals = [];

/** @type {boolean} True once the shared capturing key listener was installed. */
let listening = false;

/** Selector of what the focus trap considers focusable inside a dialog. */
const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"]), ' +
  '[contenteditable="true"]';

/**
 * Lists the elements a `Tab` may move to inside one dialog, in document order.
 *
 * @param {HTMLElement|null} dialog - Dialog box.
 * @returns {HTMLElement[]} Visible, enabled elements (empty when the dialog holds none).
 */
function focusableElements(dialog) {
  if (!dialog) return [];
  return [...dialog.querySelectorAll(FOCUSABLE)].filter((element) => {
    if (!(element instanceof HTMLElement)) return false;
    if (element.hidden || element.getClientRects().length === 0) return false;
    return element.tabIndex >= 0 || element instanceof HTMLAnchorElement;
  });
}

/**
 * Handles `Escape` and `Tab` for the topmost dialog.
 *
 * @param {KeyboardEvent} event - Key event, captured on `document`.
 * @returns {void}
 */
function handleKeyDown(event) {
  const top = openModals[openModals.length - 1];
  if (!top) return;

  if (event.key === 'Escape') {
    if (event.defaultPrevented) return;
    event.preventDefault();
    // The dialog behind this one must not close as well: the event stops here.
    event.stopImmediatePropagation();
    top.handleDismiss();
    return;
  }

  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
  const items = focusableElements(top.dialog);
  if (items.length === 0) {
    event.preventDefault();
    top.dialog.focus();
    return;
  }

  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const inside = top.dialog.contains(active);

  if (event.shiftKey) {
    if (!inside || active === first) {
      event.preventDefault();
      last.focus();
    }
    return;
  }
  if (!inside || active === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Installs the shared key listener once.
 *
 * @returns {void}
 */
function ensureKeyListener() {
  if (listening) return;
  document.addEventListener('keydown', handleKeyDown, true);
  listening = true;
}

/**
 * Shared dialog behaviour: shell, visibility, focus, stack.
 */
export class Modal {
  /**
   * @param {string} name - Name used as the log prefix (`ChangelogPopup`).
   */
  constructor(name) {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new TypeError('A modal needs a non-empty name.');
    }
    /** @type {string} Log prefix. */
    this.name = name.trim();
    /** @type {HTMLElement|null} Overlay on `<body>`, created on the first opening. */
    this.root = null;
    /** @type {HTMLElement|null} Dialog box inside the overlay. */
    this.dialog = null;
    /** @type {Element|null} Element focused before this dialog opened. */
    this.previousFocus = null;
    /** @type {boolean} True while this dialog sits on the stack. */
    this.isShown = false;
  }

  /**
   * Logs with the prefix of the dialog.
   *
   * @param {...unknown} args - Values forwarded to `console.info`.
   * @returns {void}
   */
  log(...args) {
    console.info(`[${this.name}]`, ...args);
  }

  /**
   * Tells whether the dialog is on screen.
   *
   * The dialogs of the game have always exposed `isOpen()`, so the base owns that name: the flag
   * itself is the private `isShown` field, because a boolean and a method cannot share one name.
   *
   * @returns {boolean} True when the dialog is visible.
   */
  isOpen() {
    return this.isShown;
  }

  /**
   * Builds the overlay and the dialog box, appends them to `<body>` and wires the backdrop.
   *
   * The markup is created once: a dialog is reused across openings, and only its content is
   * repainted. The caller fills `this.dialog` and keeps its own references to the nodes it needs.
   *
   * @param {object} [options] - Shell options.
   * @param {string} [options.className=''] - Extra class of the overlay (`changelog-popup`).
   * @param {string} [options.dialogClassName=''] - Extra class of the dialog box.
   * @param {Record<string, string>} [options.dataset={}] - `data-*` attributes of the overlay.
   * @param {string} [options.role='dialog'] - ARIA role of the box (`dialog`, `alertdialog`).
   * @param {string|null} [options.labelledBy=null] - Id of the element naming the dialog.
   * @param {string|null} [options.describedBy=null] - Id of the element describing the dialog.
   * @returns {{root: HTMLElement, dialog: HTMLElement}} The two boxes, empty.
   */
  buildShell({
    className = '',
    dialogClassName = '',
    dataset = {},
    role = 'dialog',
    labelledBy = null,
    describedBy = null,
  } = {}) {
    const root = document.createElement('div');
    root.className = className === '' ? 'modal' : `modal ${className}`;
    Object.entries(dataset ?? {}).forEach(([key, value]) => {
      root.dataset[key] = value;
    });
    root.hidden = true;

    const dialog = document.createElement('div');
    dialog.className = dialogClassName === '' ? 'modal__dialog' : `modal__dialog ${dialogClassName}`;
    dialog.setAttribute('role', role);
    dialog.setAttribute('aria-modal', 'true');
    if (labelledBy) dialog.setAttribute('aria-labelledby', labelledBy);
    if (describedBy) dialog.setAttribute('aria-describedby', describedBy);
    // A dialog with no focusable control still has to receive the focus, so the trap has a home.
    dialog.tabIndex = -1;

    root.append(dialog);
    document.body.append(root);
    this.root = root;
    this.dialog = dialog;
    this.attach({ root, dialog });
    return { root, dialog };
  }

  /**
   * Wires the behaviour of the dialog to a shell the caller built itself.
   *
   * Passing the boxes keeps the existing markup of a dialog untouched: only the dismiss, the focus
   * and the keyboard come from this class.
   *
   * @param {object} shell - The two boxes.
   * @param {HTMLElement} shell.root - Overlay.
   * @param {HTMLElement} shell.dialog - Dialog box.
   * @returns {void}
   */
  attach({ root, dialog }) {
    this.root = root;
    this.dialog = dialog;
    if (dialog && dialog.tabIndex < 0) dialog.tabIndex = -1;
    root.addEventListener('click', (event) => {
      if (event.target === root) this.handleDismiss();
    });
  }

  /**
   * Shows the dialog and puts it on top of the stack.
   *
   * @param {object} [options] - Opening options.
   * @param {HTMLElement|null} [options.initialFocus=null] - Element to focus (the first focusable
   *   inside the dialog when omitted).
   * @returns {void}
   */
  open({ initialFocus = null } = {}) {
    if (!this.root) return;
    if (!this.isShown) {
      this.previousFocus = document.activeElement;
      openModals.push(this);
      this.isShown = true;
      ensureKeyListener();
    }
    this.root.hidden = false;
    this.handleOpen();
    // The caller's target may be a disabled control (the confirm button of a purchase the balance
    // does not cover): a disabled button cannot take the focus, so the first focusable of the
    // dialog takes it instead of leaving the focus on the page behind.
    const requested =
      initialFocus instanceof HTMLElement &&
      !initialFocus.disabled &&
      initialFocus.getClientRects().length > 0
        ? initialFocus
        : null;
    (requested ?? focusableElements(this.dialog)[0] ?? this.dialog)?.focus();
  }

  /**
   * Hides the dialog, leaves the stack and gives the focus back.
   *
   * @returns {void}
   */
  close() {
    if (!this.isShown) return;
    this.isShown = false;
    const index = openModals.indexOf(this);
    if (index >= 0) openModals.splice(index, 1);
    if (this.root) this.root.hidden = true;

    const previous = this.previousFocus;
    this.previousFocus = null;
    this.handleClose();

    if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    // A stacked dialog was opened from a control of the one under it: the element that had the
    // focus may be gone, so the dialog that is now on top takes it back.
    else openModals[openModals.length - 1]?.dialog?.focus();
  }

  /**
   * Answers a dismissal (backdrop, `Escape`, close cross). Overridden by the dialogs whose closing
   * carries an answer; the default closes.
   *
   * @returns {void}
   */
  handleDismiss() {
    this.close();
  }

  /**
   * Hook run once the dialog is visible. The default does nothing.
   *
   * @returns {void}
   */
  handleOpen() {}

  /**
   * Hook run after the dialog was hidden, before the focus is restored.
   *
   * @returns {void}
   */
  handleClose() {}

  /**
   * Removes the overlay from the page. Used when the dialog is only meant to be shown once.
   *
   * @returns {void}
   */
  dispose() {
    if (this.isShown) this.close();
    this.root?.remove();
    this.root = null;
    this.dialog = null;
    this.previousFocus = null;
  }

  /**
   * Builds the close cross every dialog of the game carries, already wired.
   *
   * @param {string} [label='×'] - Accessible label (icon buttons have no text to announce).
   * @returns {HTMLButtonElement} The button, ready to be appended to the dialog.
   */
  buildCloseButton(label = '×') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'modal__close';
    button.textContent = '×';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => this.handleDismiss());
    return button;
  }
}

export default Modal;
