/**
 * ConfirmPopup - The one generic confirmation dialog of the shell.
 *
 * Reference: `css/components/modal.css` (the styles it reuses), `js/app.js` (the inventory items
 * that ask before spending something) and `js/UI/components/SlotPurchaseModal.js` (the same
 * "own markup, built lazily" approach).
 *
 * It exists because spending an item is irreversible: an Ender Pearl becomes an Ender Eye, a Golden
 * Pickaxe becomes an extra Mine Pick, and neither can be taken back. The dialog says what the click
 * does, then waits for a second one.
 *
 * The markup is built on first use and appended to `<body>`, so a screen does not have to own it,
 * and only one confirmation is ever open.
 */

import i18n from '../../utils/I18n.js';
import Modal from './Modal.js';

export class ConfirmPopup extends Modal {
  constructor() {
    super('ConfirmPopup');
    /** @type {HTMLElement|null} Line explaining what the click does. */
    this.messageElement = null;
    /** @type {HTMLElement|null} Title of the dialog. */
    this.titleElement = null;
    /** @type {HTMLButtonElement|null} Confirm button. */
    this.confirmButton = null;
    /** @type {HTMLButtonElement|null} Cancel button. */
    this.cancelButton = null;
    /** @type {(() => unknown)|null} Callback run on the confirmation. */
    this.onConfirm = null;
    /** @type {(() => unknown)|null} Callback run when the dialog is dismissed without confirming. */
    this.onCancel = null;
    /** @type {boolean} True while the confirmed action is running. */
    this.isBusy = false;
  }

  /**
   * Builds the dialog once, then reuses it.
   *
   * @returns {HTMLElement} The overlay.
   */
  ensureMarkup() {
    if (this.root) return this.root;

    const { dialog } = this.buildShell({
      dataset: { confirmPopup: '' },
      role: 'alertdialog',
      labelledBy: 'confirm-popup-title',
      describedBy: 'confirm-popup-message',
    });

    const close = this.buildCloseButton();
    close.dataset.confirmPopupClose = '';

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'confirm-popup-title';

    const body = document.createElement('div');
    body.className = 'modal__body';
    this.messageElement = document.createElement('p');
    this.messageElement.className = 'modal__text';
    this.messageElement.id = 'confirm-popup-message';
    body.appendChild(this.messageElement);

    const actions = document.createElement('div');
    actions.className = 'modal__actions';
    this.confirmButton = document.createElement('button');
    this.confirmButton.type = 'button';
    this.confirmButton.className = 'btn btn--primary';
    this.confirmButton.dataset.confirmPopupConfirm = '';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn--ghost';
    cancel.dataset.confirmPopupClose = '';
    cancel.textContent = i18n.t('inventory.cancel');
    this.cancelButton = cancel;
    actions.append(this.confirmButton, cancel);

    dialog.append(close, title, body, actions);

    // The cross is already wired by `buildCloseButton()`; the cancel button is not.
    dialog.querySelectorAll('[data-confirm-popup-close]').forEach((button) => {
      if (button === close) return;
      button.addEventListener('click', () => this.close());
    });
    this.confirmButton.addEventListener('click', () => void this.confirm());

    this.titleElement = title;
    return this.root;
  }

  /**
   * Opens the dialog on one question.
   *
   * @param {object} options - Open options.
   * @param {string} options.titleKey - Translation key of the title.
   * @param {string} options.messageKey - Translation key of the explanation.
   * @param {object} [options.params={}] - Interpolation parameters of both keys.
   * @param {string} [options.confirmKey='inventory.use'] - Translation key of the confirm button.
   * @param {string} [options.cancelKey='inventory.cancel'] - Translation key of the cancel button.
   * @param {(() => unknown)|null} [options.onConfirm=null] - Run once the player confirms.
   * @param {(() => unknown)|null} [options.onCancel=null] - Run once when the dialog is dismissed
   *   without confirming (Cancel, close cross, backdrop, Escape).
   * @returns {void}
   */
  open({
    titleKey,
    messageKey,
    params = {},
    confirmKey = 'inventory.use',
    cancelKey = 'inventory.cancel',
    onConfirm = null,
    onCancel = null,
  }) {
    this.ensureMarkup();
    this.onConfirm = typeof onConfirm === 'function' ? onConfirm : null;
    this.onCancel = typeof onCancel === 'function' ? onCancel : null;
    this.isBusy = false;
    this.titleElement.textContent = i18n.t(titleKey);
    this.messageElement.textContent = i18n.t(messageKey, params);
    this.confirmButton.textContent = i18n.t(confirmKey);
    this.confirmButton.disabled = false;
    if (this.cancelButton) this.cancelButton.textContent = i18n.t(cancelKey);
    super.open({ initialFocus: this.confirmButton });
  }

  /**
   * Closes the dialog without running its action.
   *
   * @returns {void}
   */
  close() {
    if (!this.isOpen()) return;
    const cancel = this.onCancel;
    this.onConfirm = null;
    this.onCancel = null;
    this.isBusy = false;
    if (this.confirmButton) this.confirmButton.disabled = false;
    super.close();
    // A dismissal without confirmation is a real answer for the callers that ask a question
    // with no neutral outcome (the boot's "load the newer online save?" offer records a refusal).
    if (cancel) {
      try {
        cancel();
      } catch (error) {
        console.warn('[ConfirmPopup] The cancel handler failed.', error);
      }
    }
  }

  /**
   * Runs the confirmed action, then closes the dialog.
   *
   * @returns {Promise<void>} Resolves once the action finished.
   */
  async confirm() {
    if (this.isBusy) return;
    const action = this.onConfirm;
    // The dialog is closing because the player CONFIRMED: the cancel handler must not run.
    this.onCancel = null;
    if (!action) {
      this.close();
      return;
    }
    this.isBusy = true;
    this.confirmButton.disabled = true;
    try {
      await action();
    } finally {
      this.isBusy = false;
      this.close();
    }
  }
}

/** Shared dialog: one confirmation at a time, on top of whatever screen asked for it. */
export const confirmPopup = new ConfirmPopup();

export default confirmPopup;
