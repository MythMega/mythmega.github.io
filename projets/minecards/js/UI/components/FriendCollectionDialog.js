/**
 * FriendCollectionDialog - the whole collection of a followed player, in its own overlay.
 *
 * The cards are the LOCAL catalogue (the same JSON every player ships), and the ownership is the
 * collection keys of THEIR newest online save, read through `SocialManager.getPlayerCards()` (the
 * route of the trade dialog). The quantity is deliberately not read: a card is either owned or not,
 * and a missing one is greyed, exactly like the wishlist of the same dialog.
 *
 * The overlay is built by hand rather than with `dialog.showModal()`: the game's dialogs are plain
 * overlays closed by Escape, a backdrop click and their close buttons. It is tracked while it is on
 * screen (`overlay` / `dismiss`) so that the view owning it can close it when it is torn down
 * (`destroy()`) or when the save disappears (`SOCIAL_RESET`): a dialog left behind would keep its
 * global `keydown` listener and read a friend that no longer exists.
 */

import i18n from '../../utils/I18n.js';
import cardLanguage from '../../utils/CardLanguage.js';
import { createCardVisual } from '../../utils/CardSourceManager.js';
import socialManager, { SOCIAL_ERROR_CODES } from '../../business/SocialManager.js';
import collectionManager from '../../business/CollectionManager.js';
import { CARD_RARITY, getRarityLabel, readRarity } from '../../classes/Card.js';

export class FriendCollectionDialog {
  constructor() {
    /**
     * @type {HTMLElement|null} The overlay, null when the dialog is not on screen. It is set before
     * the data is read, so it is also what makes a second click a no-op.
     */
    this.overlay = null;
    /** @type {(() => void)|null} Closes that overlay; null when it is not on screen. */
    this.dismiss = null;
  }

  /**
   * Opens the collection of one followed player.
   *
   * @param {{uuid: string, username?: string}|null|undefined} friend - Published card of the player.
   * @returns {Promise<void>} Resolves once the dialog is drawn (or its error is shown).
   */
  async open(friend) {
    if (!friend || this.overlay) return;

    const uuid = friend.uuid;
    const name = friend.username || i18n.t('profile.anonymous');
    const overlay = document.createElement('div');
    overlay.className = 'modal social-collection-popup';
    overlay.dataset.socialCollectionPopup = '';

    const dialog = document.createElement('div');
    dialog.className = 'modal__dialog modal__dialog--wide';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'social-collection-title');

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'modal__close';
    closeButton.dataset.socialCollectionClose = '';
    closeButton.setAttribute('aria-label', i18n.t('social.detail.close'));
    closeButton.textContent = '×';

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'social-collection-title';
    title.textContent = i18n.t('social.collection.title', { name });

    const body = document.createElement('div');
    body.className = 'modal__body social-collection';

    const feedback = document.createElement('p');
    feedback.className = 'feedback';
    feedback.dataset.socialCollectionFeedback = '';
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;

    const search = document.createElement('label');
    search.className = 'field';
    const searchLabel = document.createElement('span');
    searchLabel.className = 'field__label';
    searchLabel.textContent = i18n.t('collection.filter.search');
    const searchInput = document.createElement('input');
    searchInput.className = 'field__input';
    searchInput.type = 'search';
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;
    searchInput.placeholder = i18n.t('collection.filter.searchPlaceholder');
    search.append(searchLabel, searchInput);

    const statusGroup = document.createElement('div');
    statusGroup.className = 'social-collection__filters';
    statusGroup.setAttribute('role', 'group');
    statusGroup.setAttribute('aria-label', i18n.t('collection.filter.status'));

    const setField = document.createElement('label');
    setField.className = 'field';
    const setLabel = document.createElement('span');
    setLabel.className = 'field__label';
    setLabel.textContent = i18n.t('collection.filter.set');
    const setSelect = document.createElement('select');
    setSelect.className = 'field__input';
    setField.append(setLabel, setSelect);

    const rarityGroup = document.createElement('div');
    rarityGroup.className = 'social-collection__filters';
    rarityGroup.setAttribute('role', 'group');
    rarityGroup.setAttribute('aria-label', i18n.t('collection.filter.rarity'));

    const count = document.createElement('p');
    count.className = 'social-collection__count';
    count.setAttribute('role', 'status');

    const grid = document.createElement('ul');
    grid.className = 'social-collection__grid';

    const empty = document.createElement('p');
    empty.className = 'placeholder';
    empty.textContent = i18n.t('collection.empty');
    empty.hidden = true;

    body.append(feedback, search, statusGroup, setField, rarityGroup, count, grid, empty);

    const actions = document.createElement('div');
    actions.className = 'modal__actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'btn btn--primary';
    done.dataset.socialCollectionClose = '';
    done.textContent = i18n.t('social.detail.close');
    actions.appendChild(done);

    dialog.append(closeButton, title, body, actions);
    overlay.appendChild(dialog);

    let closed = false;
    const dismiss = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      // Whichever way it closed (cross, Escape, backdrop, its own button, a teardown of the view),
      // the dialog forgets itself here, so a caller never acts on a dead node.
      this.overlay = null;
      this.dismiss = null;
    };
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      dismiss();
    };
    closeButton.addEventListener('click', dismiss);
    done.addEventListener('click', dismiss);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) dismiss();
    });
    document.addEventListener('keydown', onKey, true);

    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.dismiss = dismiss;
    closeButton.focus();

    try {
      const [view, remote] = await Promise.all([
        collectionManager.getCollectionView(),
        socialManager.getPlayerCards(uuid),
      ]);
      if (!remote.exists) {
        feedback.hidden = false;
        feedback.textContent = i18n.t('social.collection.noSave');
        return;
      }

      const owned = new Set(remote.cards);
      const lang = cardLanguage.getLang();
      const nameOf = (entry) => entry.card?.getName(lang) ?? entry.cardId ?? entry.key;
      const sets = Object.values(view.sets ?? {}).sort((left, right) =>
        String(left.name ?? left.setId).localeCompare(String(right.name ?? right.setId))
      );
      const allSets = document.createElement('option');
      allSets.value = '';
      allSets.textContent = i18n.t('collection.filter.allSets');
      setSelect.appendChild(allSets);
      sets.forEach((set) => {
        const option = document.createElement('option');
        option.value = set.setId;
        option.textContent = set.name ?? set.label ?? set.setId;
        setSelect.appendChild(option);
      });

      let status = '';
      [
        { value: '', label: i18n.t('collection.filter.allStatuses') },
        { value: 'owned', label: i18n.t('collection.filter.statusOwned') },
        { value: 'missing', label: i18n.t('collection.filter.statusMissing') },
      ].forEach((option) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'collection-filter__option';
        button.textContent = option.label;
        button.dataset.socialCollectionStatus = option.value;
        button.setAttribute('aria-pressed', String(option.value === status));
        button.classList.toggle('is-active', option.value === status);
        statusGroup.appendChild(button);
      });

      // The rarities are a multiple choice, like the collection page: a player looking for the
      // epic and the legendary cards at once should not have to look twice. Nothing pressed means
      // every rarity, so the group needs no "all" button to get back to the whole collection.
      const rarities = new Set();
      for (let rarity = CARD_RARITY.MIN; rarity <= CARD_RARITY.MAX; rarity += 1) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'collection-filter__option';
        button.textContent = getRarityLabel(rarity, (key) => i18n.t(key));
        button.dataset.socialCollectionRarity = String(rarity);
        button.setAttribute('aria-pressed', 'false');
        rarityGroup.appendChild(button);
      }

      const paint = () => {
        const query = searchInput.value.trim().toLowerCase();
        const setId = setSelect.value;
        const shown = (view.entries ?? []).filter((entry) => {
          const isOwned = owned.has(entry.key);
          if (status === 'owned' && !isOwned) return false;
          if (status === 'missing' && isOwned) return false;
          if (setId !== '' && entry.set !== setId) return false;
          if (rarities.size > 0) {
            // A card whose rarity cannot be read stays visible (see `readRarity()`).
            const rarity = readRarity(entry.rarity);
            if (rarity !== null && !rarities.has(rarity)) return false;
          }
          if (query !== '' && !nameOf(entry).toLowerCase().includes(query)) return false;
          return true;
        });
        grid.textContent = '';
        shown.forEach((entry) => {
          grid.appendChild(this.buildTile(entry, owned.has(entry.key), nameOf(entry)));
        });
        count.textContent = i18n.t('social.collection.count', {
          shown: shown.length,
          total: (view.entries ?? []).length,
        });
        empty.hidden = shown.length > 0;
      };

      statusGroup.addEventListener('click', (event) => {
        const button = event.target instanceof Element
          ? event.target.closest('[data-social-collection-status]')
          : null;
        if (!button) return;
        status = button.dataset.socialCollectionStatus ?? '';
        [...statusGroup.children].forEach((child) => {
          const active = child === button;
          child.setAttribute('aria-pressed', String(active));
          child.classList.toggle('is-active', active);
        });
        paint();
      });
      rarityGroup.addEventListener('click', (event) => {
        const button = event.target instanceof Element
          ? event.target.closest('[data-social-collection-rarity]')
          : null;
        if (!button) return;
        const value = Number(button.dataset.socialCollectionRarity);
        const active = !rarities.has(value);
        if (active) rarities.add(value);
        else rarities.delete(value);
        button.setAttribute('aria-pressed', String(active));
        button.classList.toggle('is-active', active);
        paint();
      });
      searchInput.addEventListener('input', paint);
      setSelect.addEventListener('change', paint);
      paint();
    } catch (error) {
      console.warn('[FriendCollectionDialog] The collection of the opened player could not be read.', error);
      feedback.hidden = false;
      feedback.textContent = i18n.t(
        error?.code === SOCIAL_ERROR_CODES.NO_ACCOUNT
          ? 'social.collection.noAccount'
          : 'social.collection.error'
      );
    }
  }

  /**
   * Closes the dialog when it is on screen: a torn down view, a save that disappeared.
   *
   * @returns {void}
   */
  close() {
    this.dismiss?.();
  }

  /**
   * Builds one card of the collection dialog: its illustration over its name.
   *
   * The tile reuses the card of the trade dialogs (`.trade__card` + `.trade__card-image`), so a card
   * reads the same wherever the player meets it. A card the friend does not own keeps its name and is
   * simply greyed (see `css/views/social.css`): hiding it would make an incomplete collection look
   * complete.
   *
   * @param {object} entry - Entry from `CollectionManager.getCollectionView()`.
   * @param {boolean} isOwned - True when the friend owns the card.
   * @param {string} name - Display name of the card.
   * @returns {HTMLLIElement} The tile.
   */
  buildTile(entry, isOwned, name) {
    const item = document.createElement('li');
    item.className = 'social-collection__item';
    item.dataset.state = isOwned ? 'owned' : 'missing';

    const tile = document.createElement('div');
    tile.className = 'trade__card';
    if (entry.card) {
      item.dataset.rarity = String(entry.card.rarity ?? 1);
      tile.appendChild(createCardVisual(entry.card, {
        className: 'trade__card-image',
        alt: name,
        loading: 'lazy',
        decoding: 'async',
      }));
    } else {
      const fallback = document.createElement('img');
      fallback.className = 'trade__card-image is-missing';
      fallback.src = i18n.resolveImagePath('assets/img/card_back.webp');
      fallback.alt = name;
      fallback.loading = 'lazy';
      fallback.decoding = 'async';
      tile.appendChild(fallback);
    }

    const label = document.createElement('span');
    label.className = 'social-collection__name';
    label.textContent = name;

    item.append(tile, label);
    return item;
  }
}

export default FriendCollectionDialog;
