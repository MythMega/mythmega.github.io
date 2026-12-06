/**
 * "Remove this card from the wishlist?" - the dialog shown after a trade.
 *
 * A card received in a trade is exactly the moment a wishlist entry may become pointless, but it
 * is also a card the player may want to keep hoping for in another printing. So the game asks
 * instead of deciding, unless the player switched `wishlistAutoRemoveTrade` on (OFF by default).
 *
 * The dialog is built here, node by node, and resolves one of three answers:
 *   - `no`     keep the wish;
 *   - `once`   remove it this time only;
 *   - `always` remove it now AND turn the setting on, so the next trades stop asking.
 *
 * A backdrop click or Escape answers `no`: closing the dialog must never erase a wish.
 *
 * Reference: `WishlistManager.handleTradeReceived()` and `TradeView.claim()`.
 */

import i18n from '../../utils/I18n.js';
import Modal from './Modal.js';

/** The three answers of the dialog. */
export const WISHLIST_POPUP_ANSWERS = Object.freeze({
  NO: 'no',
  ONCE: 'once',
  ALWAYS: 'always',
});

/**
 * Shows the dialog and waits for the answer.
 *
 * @param {{cardName?: string}} [options] - Card that was received.
 * @returns {Promise<'no'|'once'|'always'>} The answer (`no` when the dialog was dismissed).
 */
export async function askWishlistRemoval({ cardName = '' } = {}) {
  return new Promise((resolve) => {
    // One dialog per question, built on the shared shell: it brings the backdrop, `Escape`, the
    // focus trap and the focus restore, and it is removed from the page when the answer is given.
    const modal = new Modal('WishlistRemovePopup');
    const { dialog } = modal.buildShell({
      className: 'wishlist-popup',
      dataset: { wishlistPopup: '' },
      labelledBy: 'wishlist-popup-title',
    });

    // The cross is the "keep it" answer: every dialog of the game carries one in its header.
    const closeButton = modal.buildCloseButton(i18n.t('social.detail.close'));
    closeButton.dataset.wishlistAnswer = WISHLIST_POPUP_ANSWERS.NO;

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'wishlist-popup-title';
    title.textContent = i18n.t('trade.wishlist.title');

    const body = document.createElement('p');
    body.className = 'wishlist-popup__body';
    body.textContent = i18n.t('trade.wishlist.body', {
      card: cardName !== '' ? cardName : i18n.t('trade.wishlist.unknownCard'),
    });

    const actions = document.createElement('div');
    actions.className = 'modal__actions wishlist-popup__actions';

    const options = [
      { answer: WISHLIST_POPUP_ANSWERS.NO, key: 'trade.wishlist.no', variant: 'ghost' },
      { answer: WISHLIST_POPUP_ANSWERS.ONCE, key: 'trade.wishlist.once', variant: 'primary' },
      { answer: WISHLIST_POPUP_ANSWERS.ALWAYS, key: 'trade.wishlist.always', variant: 'ghost' },
    ];
    const buttons = [];

    const close = (answer) => {
      // `dispose()` hides the dialog (giving the focus back) and removes it from the page; a second
      // click cannot happen, the buttons leave with it.
      modal.dispose();
      resolve(answer);
    };

    modal.handleDismiss = () => close(WISHLIST_POPUP_ANSWERS.NO);

    options.forEach((option) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn btn--${option.variant}`;
      button.dataset.wishlistAnswer = option.answer;
      button.textContent = i18n.t(option.key);
      button.addEventListener('click', () => close(option.answer));
      buttons.push(button);
      actions.appendChild(button);
    });

    dialog.append(closeButton, title, body, actions);

    // The "keep it" answer takes the focus: the safe choice is the one a stray Enter picks.
    modal.open({ initialFocus: buttons[0] });
  });
}

export default askWishlistRemoval;
