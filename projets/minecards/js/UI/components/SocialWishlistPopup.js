/**
 * SocialWishlistPopup - the wishlist of a followed player, in its own overlay.
 *
 * The entries are resolved by `SocialView.renderDetailWishlist()`: the wish keys the worker returns
 * for that account, the card of each key (read from the LOCAL catalogue, so the owner sees the same
 * artwork they know) and how many copies the viewer owns. The dialog only draws them.
 *
 * The tiles are the ones of the trade dialogs (`.trade__card` plus the `.trade__card-wish` badge),
 * so a wish reads the same wherever the player meets it. Each tile keeps the three states of the
 * wishlist: a card the viewer does not own at all is dimmed but still named, a single copy is greyed
 * with its count, and several copies keep the normal colour (it is the tradable one).
 *
 * Built on the shared `Modal` base: `Escape`, a backdrop click and the close button dismiss it, the
 * focus enters it and comes back to the wishlist button that opened it, and `Tab` stays inside. The
 * content belongs to one friend, so the markup is created per opening and thrown away once the
 * dialog closes.
 */

import i18n from '../../utils/I18n.js';
import cardLanguage from '../../utils/CardLanguage.js';
import { createCardVisual } from '../../utils/CardSourceManager.js';
import Modal from './Modal.js';

export class SocialWishlistPopup extends Modal {
  /** The markup belongs to the opened friend, so it is rebuilt on every opening. */
  constructor() {
    super('SocialWishlistPopup');
  }

  /**
   * Opens the wishlist of the player that was opened.
   *
   * @param {Array<{key: string, card: object|null, quantity: number}>|null|undefined} entries -
   *   Wishes, already resolved against the local catalogue. An empty list opens nothing: the view
   *   only offers the button when the friend has wishes.
   * @returns {void}
   */
  open(entries) {
    const list = Array.isArray(entries) ? entries : [];
    if (list.length === 0 || this.isOpen()) return;

    const { dialog } = this.buildShell({
      className: 'wishlist-cards-popup',
      dataset: { socialWishlistPopup: '' },
      labelledBy: 'social-wishlist-popup-title',
    });

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'social-wishlist-popup-title';
    title.textContent = i18n.t('social.wishlist.title');

    const actions = document.createElement('div');
    actions.className = 'modal__actions';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn btn--primary';
    close.dataset.socialWishlistClose = '';
    close.textContent = i18n.t('social.detail.close');
    actions.appendChild(close);

    dialog.append(title, this.buildGrid(list), actions);
    close.addEventListener('click', () => this.handleDismiss());
    super.open({ initialFocus: close });
  }

  /**
   * Throws the markup away: it belonged to the friend that was opened.
   *
   * The base has already hidden the overlay and taken it off the stack when this runs.
   *
   * @returns {void}
   */
  handleClose() {
    this.dispose();
  }

  /**
   * Builds the grid of wishes, one tile per key.
   *
   * @param {Array<{key: string, card: object|null, quantity: number}>} entries - Wishes to draw.
   * @returns {HTMLUListElement} The `<ul>` of tiles.
   */
  buildGrid(entries) {
    const grid = document.createElement('ul');
    grid.className = 'wishlist-cards-popup__grid';

    entries.forEach(({ key, card, quantity }) => {
      const name = card ? card.getName(cardLanguage.getLang()) : key;
      const item = document.createElement('li');
      item.className = 'wishlist-cards-popup__item';
      // `missing`: not owned at all, `single`: owned once, `many`: at least one copy is tradable.
      item.dataset.state = quantity === 0 ? 'missing' : quantity === 1 ? 'single' : 'many';
      if (card) item.dataset.rarity = String(card.rarity);
      item.title = name;

      const tile = document.createElement('div');
      tile.className = 'trade__card';
      if (card) {
        tile.appendChild(createCardVisual(card, {
          className: 'trade__card-image',
          alt: name,
          loading: 'lazy',
          decoding: 'async',
        }));
      } else {
        const fallback = document.createElement('img');
        fallback.className = 'trade__card-image is-missing';
        fallback.src = i18n.resolveImagePath('assets/img/card_back.webp');
        fallback.alt = key;
        fallback.loading = 'lazy';
        fallback.decoding = 'async';
        tile.appendChild(fallback);
      }

      const body = document.createElement('span');
      body.className = 'trade__card-body';
      const label = document.createElement('strong');
      label.className = 'trade__card-name';
      label.textContent = name;
      const detail = document.createElement('span');
      detail.className = 'trade__card-detail';
      detail.textContent =
        quantity > 0
          ? i18n.t('social.wishlist.owned', { count: quantity })
          : i18n.t('social.wishlist.none');
      body.append(label, detail);
      tile.appendChild(body);

      const badge = document.createElement('span');
      badge.className = 'trade__card-wish';
      badge.textContent = i18n.t('trade.wishlist.badge');

      item.append(tile, badge);
      grid.appendChild(item);
    });

    return grid;
  }
}

export default SocialWishlistPopup;
