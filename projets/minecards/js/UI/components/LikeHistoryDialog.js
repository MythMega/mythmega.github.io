/**
 * LikeHistoryDialog - the like history of the account: the last likes received and sent.
 *
 * The history comes from `like_daily_target`, read by the worker in one authenticated request. A
 * liker this account does not follow yet carries a button of its own: following is a decision,
 * never a side effect of opening the dialog. Both lists are painted on every read, so switching
 * tabs is instant and never re-asks the worker.
 *
 * The view owns the markup, the dialog owns the painting: it receives the elements it fills and the
 * few actions it cannot perform alone (following a liker, crediting the friendship XP, deciding who
 * is already a friend). The shell itself comes from `index.html` and is handed to the shared
 * `Modal` base, so `Escape`, the backdrop, the focus and the `Tab` trap are the base's.
 */

import i18n from '../../utils/I18n.js';
import likesManager, { LIKES_ERROR_CODES } from '../../business/LikesManager.js';
import { getSocialErrorMessageKey, safeSocialAssetPath } from '../../business/SocialManager.js';
import Modal from './Modal.js';

export class LikeHistoryDialog extends Modal {
  /**
   * @param {object} elements - The modal of `index.html`, as the view found it.
   * @param {HTMLElement} elements.modal - Overlay of the dialog.
   * @param {HTMLElement} elements.received - List of the likes received.
   * @param {HTMLElement} elements.sent - List of the likes sent.
   * @param {HTMLElement} elements.feedback - Line reporting a refusal or a success.
   * @param {Array<HTMLElement>} elements.tabs - Side selectors.
   * @param {Array<HTMLElement>} elements.panels - The two sides.
   * @param {object} deps - Actions of the view.
   * @param {(uuid: string) => boolean} deps.isFriend - True when the account already follows.
   * @param {(uuid: string) => Promise<void>} deps.follow - Adds the player, then refreshes the view.
   * @param {(history: object) => Promise<void>} deps.recordFriendship - Credits the friendship XP.
   * @param {(value: unknown) => string} deps.formatDate - Day formatter of the view.
   * @param {() => boolean} deps.isBusy - True while another action of the view runs.
   * @param {(busy: boolean) => void} deps.setBusy - Sets that flag.
   */
  constructor({ modal, received, sent, feedback, tabs, panels }, deps) {
    super('LikeHistoryDialog');
    this.modal = modal;
    // The overlay ships in `index.html`: it is only handed to the base, never recreated.
    this.attach({ root: modal, dialog: modal.querySelector('.modal__dialog') ?? modal });
    this.received = received;
    this.sent = sent;
    this.feedback = feedback;
    this.tabs = tabs;
    this.panels = panels;
    this.deps = deps;
    /** True while the history request runs: the button refuses a second opening. */
    this.isLoading = false;
    /** Last history read from the worker, kept so a follow can repaint the dialog in place. */
    this.history = { received: [], sent: [] };
  }

  /**
   * Opens the dialog and reads the history.
   *
   * @returns {Promise<void>} Resolves once the dialog is drawn (or its error is shown).
   */
  async open() {
    if (this.isLoading) return;
    this.isLoading = true;
    this.setFeedback(null);
    this.renderPlaceholder();
    super.open();

    try {
      this.history = await likesManager.getHistory();
      await this.deps.recordFriendship(this.history);
      this.render();
    } catch (error) {
      console.warn('[LikeHistoryDialog] The like history could not be loaded.', error);
      this.history = { received: [], sent: [] };
      this.render();
      this.setFeedback(
        error?.code === LIKES_ERROR_CODES.NO_ACCOUNT
          ? 'social.history.noAccount'
          : 'social.history.error',
        'error'
      );
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * Follows the liker whose button was clicked, then repaints the history in place.
   *
   * The player stays free to ignore a liker: nothing here runs on its own. A refusal (a full Follow
   * List, a vanished card) only reports itself in the dialog.
   *
   * @param {string} uuid - UUID of the liker.
   * @param {HTMLButtonElement} button - Button that was clicked (disabled while the call runs).
   * @returns {Promise<void>} Resolves once the row is repainted (or the refusal shown).
   */
  async followFromHistory(uuid, button) {
    if (uuid === '' || this.deps.isBusy()) return;
    this.deps.setBusy(true);
    button.disabled = true;
    const name = this.history.received.find((entry) => entry.uuid === uuid)?.username
      || i18n.t('profile.anonymous');
    try {
      await this.deps.follow(uuid);
      this.render();
      this.setFeedback('social.history.followed', 'info', { name });
    } catch (error) {
      console.warn('[LikeHistoryDialog] The liker could not be followed.', error);
      this.setFeedback(getSocialErrorMessageKey(error), 'error');
      button.disabled = false;
    } finally {
      this.deps.setBusy(false);
    }
  }

  /**
   * Shows one side of the like history.
   *
   * @param {string} name - `data-social-history-tab` value (`received` or `sent`).
   * @returns {void}
   */
  showTab(name) {
    if (typeof name !== 'string') return;
    this.tabs.forEach((tab) => {
      const active = tab.dataset.socialHistoryTab === name;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    this.panels.forEach((panel) => {
      panel.hidden = panel.dataset.socialHistoryPanel !== name;
    });
  }

  /**
   * Paints both sides of the last read.
   *
   * Only the received side offers to add a liker: a heart received from a stranger must never
   * become a friend without a click.
   *
   * @returns {void}
   */
  render() {
    this.renderList(
      this.received,
      this.history.received,
      'social.history.received.empty',
      { offerFollow: true }
    );
    this.renderList(this.sent, this.history.sent, 'social.history.sent.empty');
  }

  /**
   * Closes the like history dialog.
   *
   * @returns {void}
   */
  close() {
    if (!this.isOpen()) return;
    this.setFeedback(null);
    super.close();
  }

  /**
   * Paints a loading row on both sides of the history.
   *
   * @returns {void}
   */
  renderPlaceholder() {
    [this.received, this.sent].forEach((host) => {
      host.textContent = '';
      const item = document.createElement('li');
      item.className = 'social__history-empty';
      item.textContent = i18n.t('social.history.loading');
      host.appendChild(item);
    });
  }

  /**
   * Paints one side of the history.
   *
   * @param {HTMLElement|null} host - List to fill.
   * @param {object[]} entries - Normalized entries.
   * @param {string} emptyKey - Translation key shown when there is nothing to list.
   * @param {object} [options] - Row options.
   * @param {boolean} [options.offerFollow=false] - Offers to add the likers that are not friends.
   * @returns {void}
   */
  renderList(host, entries, emptyKey, { offerFollow = false } = {}) {
    host.textContent = '';
    if (entries.length === 0) {
      const item = document.createElement('li');
      item.className = 'social__history-empty';
      item.textContent = i18n.t(emptyKey);
      host.appendChild(item);
      return;
    }
    entries.forEach((entry) => host.appendChild(this.buildRow(entry, { offerFollow })));
  }

  /**
   * Builds one row of the history: the avatar of the other player, their name, the moment of the
   * like, and, when they are not a friend, either an "add as friend" button or a badge.
   *
   * @param {{uuid: string, username: string, profilePicture: string, rarity: number, day: string,
   *   likedAt: string}} entry - Normalized entry.
   * @param {object} [options] - Row options.
   * @param {boolean} [options.offerFollow=false] - Draws the button instead of the badge.
   * @returns {HTMLLIElement} The row.
   */
  buildRow(entry, { offerFollow = false } = {}) {
    const item = document.createElement('li');
    item.className = 'social__history-item';
    item.dataset.rarity = String(entry.rarity);

    const avatar = document.createElement('span');
    avatar.className = 'social__history-avatar';
    avatar.dataset.rarity = String(entry.rarity);
    const path = safeSocialAssetPath(entry.profilePicture);
    if (path !== '') {
      const image = document.createElement('img');
      image.className = 'social__history-avatar-image';
      image.src = i18n.resolveImagePath(path);
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', () => image.remove());
      avatar.appendChild(image);
    } else {
      const fallback = document.createElement('span');
      fallback.textContent = (entry.username || '?').slice(0, 1).toUpperCase();
      avatar.appendChild(fallback);
    }

    const identity = document.createElement('span');
    identity.className = 'social__history-identity';
    const name = document.createElement('span');
    name.className = 'social__history-name';
    name.textContent = entry.username || i18n.t('profile.anonymous');
    const date = document.createElement('span');
    date.className = 'social__history-date';
    date.textContent = this.formatDateTime(entry.likedAt) || this.deps.formatDate(entry.day);
    identity.append(name, date);

    item.append(avatar, identity);
    if (!this.deps.isFriend(entry.uuid)) {
      if (offerFollow && entry.username !== '') {
        const follow = document.createElement('button');
        follow.type = 'button';
        follow.className = 'btn btn--ghost social__history-follow';
        follow.dataset.socialHistoryFollow = entry.uuid;
        follow.textContent = i18n.t('social.history.addFriend');
        follow.setAttribute('aria-label', i18n.t('social.history.addFriendNamed', { name: entry.username }));
        item.appendChild(follow);
      } else {
        const badge = document.createElement('span');
        badge.className = 'social__history-badge';
        badge.textContent = i18n.t('social.history.notFriend');
        item.appendChild(badge);
      }
    }
    return item;
  }

  /**
   * Formats the worker timestamp of a like, with its time.
   *
   * @param {unknown} value - Raw `liked_at` (`YYYY-MM-DD HH:MM:SS`, UTC).
   * @returns {string} A localized date and time, or an empty string.
   */
  formatDateTime(value) {
    if (typeof value !== 'string' || value === '') return '';
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? `${value.replace(' ', 'T')}Z`
      : value;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(i18n.getLang(), {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(date);
  }

  /**
   * Displays a feedback line inside the dialog.
   *
   * @param {string|null} key - Translation key, or null to clear.
   * @param {'info'|'warning'|'error'} [tone='info'] - Visual tone.
   * @param {object|null} [params=null] - Interpolation values.
   * @returns {void}
   */
  setFeedback(key, tone = 'info', params = null) {
    if (!key) {
      this.feedback.hidden = true;
      this.feedback.textContent = '';
      this.feedback.removeAttribute('data-tone');
      return;
    }
    this.feedback.hidden = false;
    this.feedback.textContent = i18n.t(key, params);
    this.feedback.dataset.tone = tone;
  }
}

export default LikeHistoryDialog;
