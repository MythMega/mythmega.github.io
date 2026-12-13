/**
 * CrewGallery - the trainer card of the player and of every followed player, three per row.
 *
 * Each card is the very `ProfileCard` of the profile page, rebuilt from the public card of the
 * friend (`SocialManager.buildRemoteCardModel()`) or, for the first tile, from the LOCAL profile
 * (`ProfileCardManager.build()`). A friend's card opens the same dialog as the row of the Follow
 * List (the `data-social-crew-friend` button is delegated by the view); the card of the player is
 * not a button, there is no dialog to open on yourself. The gallery is built ONCE, when its tab
 * opens, and dropped by `reload()` or by a friendship that moved its order.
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
   * @param {() => Promise<object|null>} elements.self - Model of the card of the player.
   * @param {(uuid: string) => Promise<object[]>} elements.featured - Trophies a friend pinned,
   *   resolved through the local catalogue (the ones the published card only carries as ids).
   */
  constructor({ gallery, empty, feedback, friends, self, featured }) {
    this.gallery = gallery;
    this.empty = empty;
    this.feedback = feedback;
    this.friends = friends;
    this.self = self;
    this.featured = featured;
    /** True once the gallery was built for the current list. */
    this.rendered = false;
    /**
     * Build counter: a build that a `clear()` (a reload, a friendship that moved the order)
     * overtook stops before appending anything, instead of drawing a SECOND copy of the tiles.
     */
    this.build = 0;
    /** @type {ProfileCard[]} Cards on screen, destroyed by `clear()`. */
    this.cards = [];
  }

  /**
   * Draws the card of the player, then every followed card, once.
   *
   * @returns {Promise<void>} Resolves once every card is drawn (or skipped).
   */
  async render() {
    if (this.rendered) return;
    // One reset path: the cards, the empty line and the error line of the previous build.
    this.clear();
    this.rendered = true;
    const build = this.build;
    const cards = this.friends();
    this.empty.hidden = cards.length > 0;

    let failures = 0;
    // The card of the player always comes first: the gallery opens on the reader, then on the crew.
    // It scrolls with the other tiles.
    try {
      const model = await this.self();
      if (build !== this.build) return;
      if (model)
        await this.appendTile({ model, label: i18n.t('social.crew.self'), self: true, build });
    } catch (error) {
      failures += 1;
      console.warn('[CrewGallery] The card of the player could not be drawn.', error);
    }

    for (const card of cards) {
      // The gallery can be dropped while a card is drawn (a reload, a torn down view): the rest of
      // the list belongs to a state nobody looks at any more.
      if (build !== this.build) return;
      try {
        const model = await socialManager.buildRemoteCardModel(card);
        // The pinned trophies are ids on the published card: without this line the tile closes on
        // an empty description, which is what the gallery kept showing for a friend who has some.
        model.featuredTrophies = await this.featured(card.uuid);
        await this.appendTile({
          model,
          build,
          uuid: card.uuid,
          label: i18n.t(
            'social.friend.aria',
            friendLabel(card.username || i18n.t('profile.anonymous'), card.level)
          ),
        });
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
   * Appends one tile: the host of the card, drawn by a fresh `ProfileCard`.
   *
   * A followed card is a button opening its dialog; the card of the player is a plain cell with a
   * caption, so the keyboard never stops on something that has nothing to open.
   *
   * @param {object} tile - One tile.
   * @param {object} tile.model - Card model accepted by `ProfileCard.render()`.
   * @param {string} [tile.uuid] - UUID of the friend (absent for the card of the player).
   * @param {string} tile.label - Accessible name, and the caption of the own card.
   * @param {boolean} [tile.self] - True for the card of the player.
   * @param {number} tile.build - Build that asked for the tile (see `this.build`).
   * @returns {Promise<void>} Resolves once the card is drawn.
   */
  async appendTile({ model, uuid = '', label, self = false, build }) {
    const item = document.createElement('li');
    item.className = 'social__gallery-item';

    const host = document.createElement('div');
    host.className = 'social__gallery-card';
    if (self) {
      item.appendChild(host);
      const caption = document.createElement('span');
      caption.className = 'social__gallery-self-label';
      caption.textContent = label;
      item.appendChild(caption);
    } else {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'social__gallery-open';
      button.dataset.socialCrewFriend = uuid;
      button.setAttribute('aria-label', label);
      button.appendChild(host);
      item.appendChild(button);
    }
    this.gallery.appendChild(item);

    const profileCard = new ProfileCard(host);
    // The layout the friend PUBLISHED (classic or full art): a gallery card is their card.
    profileCard.setLayout(model.layout);
    await profileCard.render(model);
    // The gallery can be dropped while this card is drawn (a reload, a trade that moved the order):
    // the tile and its shadow tree then belong to a build nobody looks at any more.
    if (build !== this.build) {
      profileCard.destroy();
      item.remove();
      return;
    }
    profileCard.applyStage();
    this.cards.push(profileCard);
  }

  /**
   * Drops the gallery: every card is destroyed and the next opening rebuilds them.
   *
   * @returns {void}
   */
  clear() {
    this.rendered = false;
    this.build += 1;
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
