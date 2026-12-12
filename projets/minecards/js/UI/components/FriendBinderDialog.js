/**
 * FriendBinderDialog - the binder a followed player shares, opened from their card dialog.
 *
 * The page is drawn from the decoded share code alone: the cover card is the backdrop and every
 * slot holds the illustration of its card. The identity of the dialog stays the friend's card: the
 * `user` block of the code is ignored on purpose.
 */

import i18n from '../../utils/I18n.js';
import eventBus, { EVENTS } from '../../utils/EventBus.js';
import Modal from './Modal.js';

export class FriendBinderDialog extends Modal {
  /**
   * @param {object} elements - The modal of `index.html`, as the view found it.
   * @param {HTMLElement} elements.modal - Overlay of the dialog.
   * @param {HTMLElement} elements.title - Heading showing the binder name.
   * @param {HTMLElement} elements.page - Page carrying the `--binder-backdrop` property.
   * @param {HTMLElement} elements.slots - List of the nine slots.
   * @param {Array<HTMLElement>} elements.closeButtons - Buttons closing the dialog.
   */
  constructor({ modal, title, page, slots, closeButtons }) {
    super('FriendBinderDialog');
    this.modal = modal;
    this.title = title;
    this.page = page;
    this.slots = slots;
    this.closeButtons = closeButtons;
    this.attach({ root: modal, dialog: modal.querySelector('.modal__dialog') ?? modal });
  }

  /**
   * Opens the binder of one decoded share code.
   *
   * @param {object|null} payload - Value of `decodeBinderCode()`.
   * @returns {void}
   */
  open(payload) {
    if (!payload) return;

    const cards = Array.isArray(payload.cards) ? payload.cards : [];
    const slots = Array.isArray(payload.slots) ? payload.slots : [];
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    this.title.textContent = name !== '' ? name : i18n.t('social.binder.untitled');

    // The backdrop is the `Background` of the representative card, exactly like the read-only page
    // of a shared binder.
    const cover = cards[payload.cover ?? -1];
    if (typeof cover?.b === 'string' && cover.b !== '') {
      this.page.style.setProperty('--binder-backdrop', `url("${cover.b}")`);
    } else {
      this.page.style.removeProperty('--binder-backdrop');
    }

    this.slots.textContent = '';
    slots.forEach((index) => {
      // A `null` slot and an index the code never carried are the same thing: an empty slot.
      const master = cards[index] ?? null;
      const item = document.createElement('li');
      item.className = 'social__binder-slot';
      if (!master) {
        item.classList.add('is-empty');
      } else {
        const image = document.createElement('img');
        image.className = 'social__binder-card';
        image.src = i18n.resolveImagePath(String(master.l ?? ''));
        image.alt = this.cardName(master);
        image.loading = 'lazy';
        image.decoding = 'async';
        item.dataset.rarity = String(master.r ?? 1);
        item.appendChild(image);
      }
      this.slots.appendChild(item);
    });

    super.open({ initialFocus: this.closeButtons[0] ?? null });
    // The visit is the objective: the `OpenFriendBinder` quest counts it, and only once the page
    // is really displayed (a code that was only read is not an opening).
    eventBus.emit(EVENTS.FRIEND_BINDER_OPENED, null);
    this.log('Binder of the opened player displayed.');
  }

  /**
   * Picks the display name of a card of a decoded binder.
   *
   * @param {object} master - Compact card of the share code.
   * @returns {string} The name in the active language, falling back to the card id.
   */
  cardName(master) {
    const names = master?.n && typeof master.n === 'object' ? master.n : {};
    const lang = i18n.getLang();
    return names[lang] || names.fr || names.en || Object.values(names)[0] || String(master?.i ?? '');
  }
}

export default FriendBinderDialog;
