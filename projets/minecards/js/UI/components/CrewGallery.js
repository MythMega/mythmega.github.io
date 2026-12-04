/**
 * CrewGallery - the trainer card of every followed player, three per row.
 *
 * Each card is the very `ProfileCard` of the profile page, rebuilt from the public card of the
 * friend (`SocialManager.buildRemoteCardModel()`), and it opens the same dialog as the row of the
 * Follow List (the `data-social-crew-friend` button is delegated by the view). The gallery is built
 * ONCE, when its tab opens, and dropped by `reload()` when the list changes.
 *
 * The cards are drawn in a plain loop: measured with fifty friends under ~4x and ~9x CPU
 * throttling, cutting it into animation frames changed the longest block by nothing (160 vs 156 ms
 * at ~4x, 334 vs 436 ms at ~9x), because `buildRemoteCardModel()` and `render()` already yield
 * between two cards.
 */

import i18n from '../../utils/I18n.js';
import socialManager from '../../business/SocialManager.js';
import { ProfileCard } from './ProfileCard.js';
import { friendLabel } from '../../utils/FriendLabel.js';

export class CrewGallery {
  /**
   * @param {object} elements - The three empty hosts of `index.html`.
   * @param {HTMLElement} elements.gallery - List receiving the tiles.
   * @param {HTMLElement} elements.empty - Line shown when nobody is followed.
   * @param {HTMLElement} elements.feedback - Line reporting the cards that failed.
   * @param {() => object[]} elements.friends - Published cards of the followed players, in order.
   */
  constructor({ gallery, empty, feedback, friends }) {
    this.gallery = gallery;
    this.empty = empty;
    this.feedback = feedback;
    this.friends = friends;
    /** True once the gallery was built for the current list. */
    this.rendered = false;
    /** @type {ProfileCard[]} Cards on screen, destroyed by `clear()`. */
    this.cards = [];
  }

  /**
   * Draws every followed card, once.
   *
   * @returns {Promise<void>} Resolves once every card is drawn (or skipped).
   */
  async render() {
    if (this.rendered) return;
    // One reset path: the cards, the empty line and the error line of the previous build.
    this.clear();
    this.rendered = true;
    const cards = this.friends();
    this.empty.hidden = cards.length > 0;

    let failures = 0;
    for (const card of cards) {
      // The gallery can be dropped while a card is drawn (a reload, a torn down view): the rest of
      // the list belongs to a state nobody looks at any more.
      if (!this.rendered) return;
      try {
        const model = await socialManager.buildRemoteCardModel(card);
        const item = document.createElement('li');
        item.className = 'social__gallery-item';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'social__gallery-open';
        button.dataset.socialCrewFriend = card.uuid;
        button.setAttribute(
          'aria-label',
          i18n.t(
            'social.friend.aria',
            friendLabel(card.username || i18n.t('profile.anonymous'), card.level)
          )
        );
        const host = document.createElement('div');
        host.className = 'social__gallery-card';
        button.appendChild(host);
        item.appendChild(button);
        this.gallery.appendChild(item);
        const profileCard = new ProfileCard(host);
        // The layout the friend PUBLISHED (classic or full art): a gallery card is their card.
        profileCard.setLayout(model.layout);
        await profileCard.render(model);
        profileCard.applyStage();
        this.cards.push(profileCard);
      } catch (error) {
        failures += 1;
        console.warn(`[CrewGallery] The card of "${card.username}" could not be drawn.`, error);
      }
    }
    if (failures > 0) {
      this.feedback.hidden = false;
      this.feedback.textContent = i18n.t('social.crew.error');
      this.feedback.dataset.tone = 'error';
    }
  }

  /**
   * Drops the gallery: every card is destroyed and the next opening rebuilds them.
   *
   * @returns {void}
   */
  clear() {
    this.rendered = false;
    this.cards.forEach((card) => card.destroy());
    this.cards = [];
    this.gallery.textContent = '';
    this.empty.hidden = true;
    this.feedback.hidden = true;
    this.feedback.textContent = '';
    this.feedback.removeAttribute('data-tone');
  }
}

export default CrewGallery;
