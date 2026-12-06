/**
 * TraderPurchaseModal - Confirmation shown before the Wandering Trader spends anything.
 *
 * Reference: `js/UI/views/MineBlockView.js` (the three trader actions),
 * `js/UI/components/Modal.js` (the shared dismiss, focus and keyboard) and
 * `css/components/modal.css`.
 *
 * A card offer, the daily Sparks offer and a resource-for-resource trade all commit
 * immediately in `TraderManager`. This dialog is the single gate in front of them: it only
 * answers "confirmed" or "cancelled", and the caller performs the transaction after a `true`.
 *
 * The markup is owned by the component because it is appended to `<body>`: it can therefore
 * stack on top of the trader dialog without depending on a view's markup. The dismissal only
 * ever answers `false`, so `Escape`, the backdrop and the cross can never confirm a purchase,
 * and the `Tab` of a keyboard player stays inside the dialog.
 */

import i18n from '../../utils/I18n.js';
import Modal from './Modal.js';

export class TraderPurchaseModal extends Modal {
  /** Builds the dialog lazily: a player who never trades never builds it. */
  constructor() {
    super('TraderPurchaseModal');
    /** @type {HTMLElement|null} Title of the dialog. */
    this.titleElement = null;
    /** @type {HTMLElement|null} Sentence naming what is about to happen. */
    this.messageElement = null;
    /** @type {HTMLElement|null} Optional second line (price, once-a-day note). */
    this.detailsElement = null;
    /** @type {HTMLButtonElement|null} Confirm button. */
    this.confirmButton = null;
    /** @type {((confirmed: boolean) => void)|null} Pending answer of `open()`. */
    this.resolver = null;
    /** @type {boolean} Answer carried from `close()` to `handleClose()`. */
    this.pendingAnswer = false;
  }

  /**
   * Builds the dialog once, then reuses it.
   *
   * @returns {HTMLElement} The overlay.
   */
  ensureMarkup() {
    if (this.root) return this.root;

    const { root, dialog } = this.buildShell({
      className: 'modal--stacked trader-confirm',
      dialogClassName: 'trader-confirm__dialog',
      dataset: { traderConfirm: '' },
      labelledBy: 'trader-confirm-title',
      describedBy: 'trader-confirm-message',
    });

    const close = this.buildCloseButton(i18n.t('mineblock.trader.confirm.cancel'));
    close.dataset.traderConfirmClose = '';

    this.titleElement = document.createElement('h2');
    this.titleElement.className = 'modal__title';
    this.titleElement.id = 'trader-confirm-title';

    this.messageElement = document.createElement('p');
    this.messageElement.className = 'trader-confirm__message';
    this.messageElement.id = 'trader-confirm-message';

    this.detailsElement = document.createElement('p');
    this.detailsElement.className = 'trader-confirm__details';

    const body = document.createElement('div');
    body.className = 'modal__body';
    body.append(this.messageElement, this.detailsElement);

    this.confirmButton = document.createElement('button');
    this.confirmButton.type = 'button';
    this.confirmButton.className = 'btn btn--primary';
    this.confirmButton.dataset.traderConfirm = '';
    this.confirmButton.textContent = i18n.t('mineblock.trader.confirm.confirm');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn--ghost';
    cancel.dataset.traderConfirmClose = '';
    cancel.textContent = i18n.t('mineblock.trader.confirm.cancel');

    const actions = document.createElement('div');
    actions.className = 'modal__actions';
    // Cancel first, confirm last: the reading order of every dialog (the safe choice on the left).
    actions.append(cancel, this.confirmButton);

    dialog.append(close, this.titleElement, body, actions);

    // The cancel controls dismiss the dialog, which answers "cancelled" (see `handleDismiss()`).
    root.querySelectorAll('[data-trader-confirm-close]').forEach((button) => {
      button.addEventListener('click', () => this.close(false));
    });
    this.confirmButton.addEventListener('click', () => this.close(true));

    return root;
  }

  /**
   * Asks the player to confirm one trader transaction.
   *
   * Opening a second confirmation cancels the first one, so a stale promise can never let an
   * older action through after the player moved on.
   *
   * @param {object} options - Content of the dialog.
   * @param {string} options.title - Title of the dialog.
   * @param {string} options.message - Sentence naming the transaction.
   * @param {string} [options.details=''] - Optional second line (price, once-a-day note).
   * @returns {Promise<boolean>} True when the player confirmed, false otherwise.
   */
  open({ title, message, details = '' }) {
    this.ensureMarkup();
    if (this.isShown) this.close(false);

    this.titleElement.textContent = title;
    this.messageElement.textContent = message;
    this.detailsElement.textContent = details;
    this.detailsElement.hidden = details === '';
    this.confirmButton.textContent = i18n.t('mineblock.trader.confirm.confirm');
    this.root.querySelectorAll('[data-trader-confirm-close]').forEach((button) => {
      if (button.classList.contains('modal__close')) {
        button.setAttribute('aria-label', i18n.t('mineblock.trader.confirm.cancel'));
      } else {
        button.textContent = i18n.t('mineblock.trader.confirm.cancel');
      }
    });

    super.open({ initialFocus: this.confirmButton });

    return new Promise((resolve) => {
      this.resolver = resolve;
    });
  }

  /**
   * Closes the dialog and answers the pending `open()`.
   *
   * @param {boolean} confirmed - True when the transaction may proceed.
   * @returns {void}
   */
  close(confirmed = false) {
    this.pendingAnswer = confirmed === true;
    if (!this.isShown) {
      this.settle(false);
      return;
    }
    super.close();
  }

  /**
   * Every dismissal answers "cancelled": `Escape`, the backdrop and the cross never buy anything.
   *
   * @returns {void}
   */
  handleDismiss() {
    this.close(false);
  }

  /**
   * Replays the entrance animation on every opening.
   *
   * @returns {void}
   */
  handleOpen() {
    if (!this.root) return;
    this.root.classList.remove('is-opening');
    void this.root.offsetWidth;
    this.root.classList.add('is-opening');
  }

  /**
   * Resolves the promise of the open dialog once the dialog is already hidden.
   *
   * @returns {void}
   */
  handleClose() {
    this.root?.classList.remove('is-opening');
    const answer = this.pendingAnswer;
    this.pendingAnswer = false;
    this.settle(answer);
  }

  /**
   * Resolves the promise of the open dialog, if any.
   *
   * @param {boolean} confirmed - Answer to give the caller.
   * @returns {void}
   */
  settle(confirmed) {
    const resolve = this.resolver;
    this.resolver = null;
    resolve?.(confirmed);
  }
}

/** Shared dialog: one confirmation at a time, stacked over the trader. */
export const traderPurchaseModal = new TraderPurchaseModal();

export default traderPurchaseModal;
