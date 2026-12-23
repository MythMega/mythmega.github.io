/**
 * NotificationCenter - Queue of the game notifications (progress and experience).
 *
 * Reference: `js/UI/components/GameNotifier.js` (what is announced, and when).
 *
 * WHAT IT IS (and what it is NOT)
 *   The toasts (`js/UI/components/Toast.js`) acknowledge an ACTION the player just performed
 *   ("profile saved", "card purchased") and stack at the BOTTOM of the screen. This component
 *   announces what the game GRANTED (a collection moving forward, experience earned): it sits at
 *   the top — top right in landscape, top center on a portrait screen — and shows ONE notification
 *   at a time.
 *
 * QUEUE
 *   Notifications are queued, never stacked: a booster opening can grant experience AND move two
 *   collections forward at once, and three cards sliding over the booster would be unreadable.
 *   The first item of the queue is displayed for the DURATION THE PLAYER CHOSE in the settings
 *   (`settings.notificationDuration`, in seconds, `NOTIFICATION_DURATION_MS` by default), then the
 *   next one takes its place. A KIND the player switched off (`settings.notificationTypes`) is
 *   dropped on arrival, so a silenced family never even waits in the queue. A `priority` item (a collection discovered while the reveal is playing) is news
 *   the player must read AT THE MOMENT its card is turned over: it therefore jumps to the front of
 *   the queue AND interrupts the message on screen, which goes back to the front of its own band and
 *   is shown again (for a full duration) once the discoveries have been read.
 *
 * GROUPING
 *   Items that carry a `merge` rule of the same kind fold into ONE line while they wait (several
 *   quests opening the same day, several titles of one evaluation, a run of level-ups). The display
 *   pass runs at the end of the task, so a whole burst is folded before anything is painted.
 *
 * DISMISSAL
 *   A notification disappears on its own after the chosen duration, and immediately when it
 *   is clicked, tapped, activated from the keyboard (Enter/Space) or swiped sideways on a touch
 *   screen. Dismissing always reveals the next queued item.
 *
 * FOCUS MODE (pause)
 *   While a booster is opened or a Mine Pick is chosen, the chrome is hidden and a notification
 *   could SPOIL the reveal (a trophy earned by the card being turned over). `FocusMode` pauses the
 *   queue for the duration of the ritual: the message on screen is taken back, every pushed item
 *   waits, and the queue resumes - and plays them - as soon as the chrome comes back.
 *
 * TEXT
 *   Unlike `Toast`, this component carries RESOLVED strings: a notification mixes data (a trophy or
 *   card name) with translated labels, so the caller (`GameNotifier`) owns the translation and the
 *   component stays a pure renderer. It re-reads nothing on a language switch: a notification
 *   only lives a few seconds.
 *
 * Styling lives in `css/components/notifications.css`.
 */

import soundManager, { UI_SOUNDS } from '../../utils/SoundManager.js';
import { truncatePercent } from '../../utils/Percent.js';
import notificationHistory, {
  normalizeNotificationCards,
} from '../../utils/NotificationHistory.js';

/** Notification kinds, exposed as `data-type` in the DOM. */
export const NOTIFICATION_TYPES = Object.freeze({
  /** A collection trophy moved forward (or was completed) by the cards just discovered. */
  COLLECTION: 'collection',
  /** Experience earned, or a level reached. */
  EXPERIENCE: 'experience',
  /** A player TITLE became selectable (a level reached, or a collection trophy unlocked). */
  TITLE: 'title',
  /** An Illager quest reached its requirement and waits to be claimed. */
  QUEST: 'quest',
  /** A trade was proposed, answered, accepted, closed or expired. */
  TRADE: 'trade',
  /** A followed player took a card from one of the packs of this account. */
  FRIEND: 'friend',
});

/** Visual variants, exposed as `data-variant` (an extra accent on top of the type). */
export const NOTIFICATION_VARIANTS = Object.freeze({
  /** Plain progress message (default). */
  DEFAULT: 'default',
  /** A collection that this very opening completed. */
  COMPLETE: 'complete',
  /** A level reached: the amount of experience is no longer the point. */
  LEVEL: 'level',
});

/** Id of the container element created on demand. */
export const NOTIFICATION_CONTAINER_ID = 'notification-center';

/** Class of the container element. */
export const NOTIFICATION_CONTAINER_CLASS = 'notifications';

/** Class of one notification. */
export const NOTIFICATION_CLASS = 'notification';

/** Class applied while a notification leaves (drives the exit animation of the stylesheet). */
export const NOTIFICATION_LEAVING_CLASS = 'is-leaving';

/** How long one notification stays on screen before the next one is shown, in milliseconds. */
export const NOTIFICATION_DURATION_MS = 3000;

/** Duration of the exit animation, in milliseconds (must match the stylesheet). */
export const NOTIFICATION_EXIT_MS = 220;

/** Horizontal travel (pixels) that dismisses a notification by swipe. */
export const NOTIFICATION_SWIPE_PX = 40;

/**
 * Builds the card strip of a notification (and of the journal entry that records it).
 *
 * The goal is shared by the toast and the settings journal: a friend-pick notification shows the
 * whole booster when it is known, the chosen card highlighted, or the single card when the
 * booster is gone. The input cards are display descriptors `{ key, name, image, rarity, chosen }`
 * already normalized by `NotificationHistory`; the helper sanitizes them again so both callers are
 * safe. With `showNames: false` (the compact toast) the names stay in `alt` and `title` only.
 *
 * @param {unknown} cards - Display cards to paint.
 * @param {object} [options] - Rendering options.
 * @param {boolean} [options.showNames=true] - Print the card name under each illustration.
 * @returns {HTMLElement|null} The strip, or null when there is no usable card or no DOM.
 */
export function buildNotificationCardsElement(cards, { showNames = true } = {}) {
  const list = normalizeNotificationCards(cards);
  if (list.length === 0) return null;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;

  const strip = document.createElement('div');
  strip.className = 'notification-cards';
  strip.dataset.count = String(list.length);
  list.forEach((card) => {
    const tile = document.createElement('div');
    tile.className = 'notification-cards__card';
    if (card.chosen) tile.classList.add('is-chosen');
    if (card.rarity > 0) tile.dataset.rarity = String(card.rarity);
    tile.title = card.name || card.key;

    if (card.image !== '') {
      const image = document.createElement('img');
      image.className = 'notification-cards__image';
      image.src = card.image;
      image.alt = card.name || card.key;
      image.loading = 'lazy';
      image.decoding = 'async';
      tile.appendChild(image);
    } else {
      const fallback = document.createElement('span');
      fallback.className = 'notification-cards__fallback';
      fallback.textContent = card.name || card.key;
      tile.appendChild(fallback);
    }

    if (showNames && card.name !== '') {
      const name = document.createElement('span');
      name.className = 'notification-cards__name';
      name.textContent = card.name;
      tile.appendChild(name);
    }
    strip.appendChild(tile);
  });
  return strip;
}

export class NotificationCenter {
  constructor() {
    /** @type {object[]} Items waiting for their turn (the first one is the next displayed). */
    this.queue = [];
    /** @type {HTMLElement|null} Notification currently displayed. */
    this.current = null;
    /** @type {object|null} Item displayed (kept to put it back in the queue when it is interrupted). */
    this.currentItem = null;
    /** @type {number|null} Auto-dismiss timer of the displayed notification. */
    this.timer = null;
    /** @type {Array<{target: EventTarget, type: string, handler: EventListener}>} Touch bindings. */
    this.bindings = [];
    /** @type {number|null} Horizontal travel of the running swipe, in pixels. */
    this.swipeDelta = 0;
    /** @type {number|null} Horizontal position where the running swipe started. */
    this.swipeStartX = null;
    /** @type {number} How long one notification stays on screen, in milliseconds. */
    this.durationMs = NOTIFICATION_DURATION_MS;
    /** @type {Set<string>} Kinds the player allows (`settings.notificationTypes`). */
    this.enabledTypes = new Set(Object.values(NOTIFICATION_TYPES));
    /** @type {Function|null} What an actionable notification does when it is clicked. */
    this.actionHandler = null;
    /** @type {boolean} True when a display pass is already scheduled for the end of the task. */
    this.showScheduled = false;
    /** @type {boolean} True while focus mode holds every notification back. */
    this.paused = false;
  }

  /**
   * Tells whether the queue is held by focus mode.
   *
   * @returns {boolean} True while nothing may be displayed.
   */
  isPaused() {
    return this.paused;
  }

  /**
   * Pauses or resumes the queue.
   *
   * Pausing takes back the message on screen (it is not read as "dismissed": it goes back to the
   * front of its band) and stops the auto-dismiss timer, so a notification cannot reveal a trophy
   * while a booster is being opened. Resuming displays the next item immediately.
   *
   * @param {boolean} active - True to hold the notifications, false to release them.
   * @returns {void}
   */
  setPaused(active) {
    if (active === true) {
      if (this.paused) return;
      this.paused = true;
      this.suspendCurrent();
      this.log('Queue paused (focus mode).');
      return;
    }
    if (!this.paused) return;
    this.paused = false;
    this.log('Queue resumed.');
    this.showNext();
  }

  /**
   * Removes the displayed notification without revealing the next one.
   *
   * The item is put back at the front of its own priority band: it was already being read, so it
   * must come back before the messages queued after it once focus mode ends.
   *
   * @returns {void}
   */
  suspendCurrent() {
    const element = this.current;
    const item = this.currentItem;
    if (!element) return;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.current = null;
    this.currentItem = null;
    this.unbindAll(element);
    // No exit animation here: the notification must be gone BEFORE the booster takes the screen.
    element.remove();
    if (item) this.requeue(item);
  }

  /**
   * Registers what an actionable notification does.
   *
   * The component never navigates by itself: an item carries a plain `action` object and the
   * application decides what it means (see `handleNotificationAction()` of `js/app.js`), which
   * keeps this renderer free of any dependency on the router or on a view.
   *
   * @param {Function|null} handler - Receives the `action` of the clicked item.
   * @returns {void}
   */
  setActionHandler(handler) {
    this.actionHandler = typeof handler === 'function' ? handler : null;
  }

  /**
   * Runs the action of one notification.
   *
   * A throwing handler must never keep the notification on screen: it is logged and the message is
   * dismissed anyway, exactly like a notification without an action.
   *
   * @param {object} action - Action of the dismissed item.
   * @returns {void}
   */
  runAction(action) {
    if (!this.actionHandler || !action || typeof action !== 'object') return;
    try {
      this.actionHandler(action);
    } catch (error) {
      console.warn('[NotificationCenter] The notification action failed.', error);
    }
  }

  /**
   * Sets how long one notification stays on screen.
   *
   * The settings screen stores whole SECONDS; the queue schedules milliseconds. The value is
   * clamped to a readable window (half a second to a minute), so a hand-edited save can neither
   * flash a message away nor freeze the queue.
   *
   * @param {number} seconds - Duration, in seconds.
   * @returns {number} The applied duration, in milliseconds.
   */
  setDurationSeconds(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return this.durationMs;
    this.durationMs = Math.min(60000, Math.max(500, Math.round(seconds * 1000)));
    this.log(`Notification duration: ${this.durationMs} ms.`);
    return this.durationMs;
  }

  /**
   * Applies the per-kind switches of the settings.
   *
   * A missing kind reads as enabled, like every other preference of the game: only an explicit
   * `false` silences one. Unknown keys are ignored, and the order of `NOTIFICATION_TYPES` always
   * decides what the queue accepts.
   *
   * @param {Record<string, boolean>|null|undefined} types - Enabled kinds.
   * @returns {void}
   */
  setEnabledTypes(types) {
    const source = types && typeof types === 'object' && !Array.isArray(types) ? types : {};
    this.enabledTypes = new Set(
      Object.values(NOTIFICATION_TYPES).filter((type) => source[type] !== false)
    );
    this.log(`Enabled notification types: ${[...this.enabledTypes].join(', ') || 'none'}.`);
  }

  /**
   * Tells whether one kind of notification is allowed.
   *
   * @param {string} type - Notification kind (`data-type`).
   * @returns {boolean} True when the queue may display it.
   */
  isTypeEnabled(type) {
    return this.enabledTypes.has(type);
  }

  /**
   * Logs with the component prefix.
   *
   * @param {...unknown} args - Values forwarded to `console.info`.
   * @returns {void}
   */
  log(...args) {
    console.info('[NotificationCenter]', ...args);
  }

  /**
   * Checks that a runtime can display notifications.
   *
   * @returns {boolean} True when a DOM is available.
   */
  isSupported() {
    return typeof document !== 'undefined' && typeof document.createElement === 'function';
  }

  /**
   * Returns the container element, creating it on first use.
   *
   * @returns {HTMLElement|null} The container, or null when no DOM is available.
   */
  ensureContainer() {
    if (!this.isSupported()) {
      console.warn('[NotificationCenter] No DOM is available: the notification was not displayed.');
      return null;
    }

    const existing = document.getElementById(NOTIFICATION_CONTAINER_ID);
    if (existing) return existing;

    const container = document.createElement('div');
    container.id = NOTIFICATION_CONTAINER_ID;
    container.className = NOTIFICATION_CONTAINER_CLASS;
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
    this.anchorUnderHeader(container);
    return container;
  }

  /**
   * Anchors the stack just below the header.
   *
   * `--header-height` measures the bar alone: its padding, its safe area and its sticky position
   * make the real bottom differ from that token, so it is measured instead of guessed. The
   * measurement also covers the safe-area inset the header reserves for a notched device.
   *
   * @param {HTMLElement} container - Stack element.
   * @returns {void}
   */
  anchorUnderHeader(container) {
    const header = document.querySelector('.app-header');
    if (!header || typeof header.getBoundingClientRect !== 'function') return;
    const bottom = Math.round(header.getBoundingClientRect().bottom);
    if (bottom > 0) {
      container.style.setProperty('--notifications-top', `${bottom}px`);
    }
  }

  /**
   * Queues a notification and displays it when its turn comes.
   *
   * @param {object} item - Notification content (see the module header for the text rule).
   * @param {'collection'|'experience'|'title'} item.type - Notification kind (`data-type`).
   * @param {string} [item.variant='default'] - Extra accent (`data-variant`).
   * @param {string} [item.badge=''] - Short label shown above the title (e.g. "+15 XP").
   * @param {string} item.title - Main line (already translated / already a data name).
   * @param {string} [item.message=''] - Secondary line.
   * @param {number|null} [item.progress=null] - Completion ratio (0-1) drawn as a bar.
   * @param {Array<object>} [item.cards=[]] - Display cards (friend-pick booster), chosen one marked.
   * @param {object|null} [item.action=null] - What a click opens instead of only dismissing (a
   *   trade notification leads to the trade tab). Handled by `setActionHandler()`.
   * @param {object} [item.merge] - Coalescing rule of the item (see `mergeIntoWaiting()`); an item
   *   without one never merges.
   * @param {string} [item.merge.key] - Kind of message this one may merge with (e.g. `title`).
   * @param {(count: number) => string} [item.merge.title] - Text shown once several items merged;
   *   without it the merged line keeps the title of the LATEST item (a level-up keeps its level).
   * @param {boolean} [options.priority=false] - True to jump the queue (collection discoveries).
   * @returns {void}
   */
  push(item, { priority = false } = {}) {
    if (!item || typeof item !== 'object') {
      throw new TypeError('NotificationCenter.push expects an item object.');
    }
    const normalized = {
      type: Object.values(NOTIFICATION_TYPES).includes(item.type)
        ? item.type
        : NOTIFICATION_TYPES.EXPERIENCE,
      variant: Object.values(NOTIFICATION_VARIANTS).includes(item.variant)
        ? item.variant
        : NOTIFICATION_VARIANTS.DEFAULT,
      badge: typeof item.badge === 'string' ? item.badge : '',
      title: typeof item.title === 'string' ? item.title : '',
      message: typeof item.message === 'string' ? item.message : '',
      progress: Number.isFinite(item.progress) ? Math.max(0, Math.min(item.progress, 1)) : null,
      cards: normalizeNotificationCards(item.cards),
      action:
        item.action && typeof item.action === 'object' && !Array.isArray(item.action)
          ? { ...item.action }
          : null,
      /** @type {boolean} True when the item jumped the queue (kept in its own order band). */
      priority: priority === true,
      /** @type {{key: string, title: Function|null}|null} Coalescing rule of the item. */
      merge: this.readMergeRule(item.merge),
    };

    // A silenced family never enters the queue: dropping it here also keeps a disabled collection
    // notification from interrupting the message on screen.
    if (!this.isTypeEnabled(normalized.type)) {
      this.log(`Dropped "${normalized.title}" (${normalized.type} is switched off).`);
      return;
    }

    // The journal keeps the accepted notification even when a later one merges with it: the
    // player still received this message, with its own values, at this moment.
    notificationHistory.record({
      type: normalized.type,
      variant: normalized.variant,
      badge: normalized.badge,
      title: normalized.title,
      message: normalized.message,
      progress: normalized.progress,
      cards: normalized.cards,
    });

    // Several notifications of the SAME kind arriving together (the titles of one evaluation, the
    // quests that open the same day) read as one line instead of a stack of near-identical ones.
    if (normalized.merge && this.mergeIntoWaiting(normalized)) return;

    // Queued FIRST: if the new item has to interrupt the message on screen, dismissing that message
    // displays the head of the queue — which must be the new item, not the interrupted one.
    this.enqueue(normalized, normalized.priority);

    if (normalized.priority && this.current) {
      // A discovered collection is read NOW: the message on screen steps aside. It is not lost — it
      // goes back to the front of the regular items and is displayed again right after (see
      // `requeue`), with its whole duration ahead of it.
      this.requeue(this.currentItem);
      this.dismiss(this.current);
    }

    this.log(`Queued "${normalized.title}" (${normalized.type}, priority: ${priority}).`);
    this.scheduleShowNext();
  }

  /**
   * Schedules the display pass at the end of the current task.
   *
   * The notifications of one burst are pushed synchronously (every quest that opens, every title
   * of one evaluation). Waiting for the end of the task lets `mergeIntoWaiting()` fold them BEFORE
   * the first one is painted, so the player reads one grouped line instead of a first item followed
   * by its group. The delay is a microtask, never visible.
   *
   * @returns {void}
   */
  scheduleShowNext() {
    if (this.showScheduled) return;
    this.showScheduled = true;
    queueMicrotask(() => {
      this.showScheduled = false;
      this.showNext();
    });
  }

  /**
   * Adds an item to the queue, in its own band.
   *
   * The queue is ordered in two bands: the PRIORITY items first (the discoveries of the reveal),
   * then the regular ones. Inside a band, the order is the arrival order.
   *
   * @param {object} item - Normalized item (see `push`).
   * @param {boolean} priority - True for a priority item.
   * @returns {void}
   */
  enqueue(item, priority) {
    if (!priority) {
      this.queue.push(item);
      return;
    }
    // Inserted BEFORE the first regular item, and AFTER the priority items already waiting: two
    // collections discovered by the same opening keep the order in which their cards came up.
    const index = this.queue.findIndex((queued) => queued.priority !== true);
    if (index === -1) {
      this.queue.push(item);
    } else {
      this.queue.splice(index, 0, item);
    }
  }

  /**
   * Reads the coalescing rule of an item.
   *
   * A rule is a plain key plus, optionally, the function that writes the merged title: the
   * component never translates anything itself, so the caller stays in charge of the wording (see
   * `GameNotifier`).
   *
   * @param {object|null|undefined} merge - `merge` field of the pushed item.
   * @returns {{key: string, title: Function|null}|null} The rule, or null.
   */
  readMergeRule(merge) {
    if (!merge || typeof merge !== 'object') return null;
    if (typeof merge.key !== 'string' || merge.key === '') return null;
    return {
      key: merge.key,
      title: typeof merge.title === 'function' ? merge.title : null,
    };
  }

  /**
   * Folds an item into a waiting item of the same kind, when there is one.
   *
   * Only the QUEUE is searched: the notification on screen is already painted, so a new arrival
   * starts a new group instead of rewriting it. The merged item keeps its place and its priority
   * band; only its count and its title change.
   *
   * @param {object} item - Normalized item being pushed.
   * @returns {boolean} True when the item was folded into another one.
   */
  mergeIntoWaiting(item) {
    const waiting = this.queue.find(
      (queued) => queued.priority === item.priority && queued.merge?.key === item.merge.key
    );
    if (!waiting) return false;
    waiting.count = (Number.isInteger(waiting.count) ? waiting.count : 1) + 1;
    waiting.title = item.merge.title ? item.merge.title(waiting.count) : item.title;
    this.log(`Merged "${item.title}" into a waiting ${item.merge.key} (${waiting.count}).`);
    return true;
  }

  /**
   * Puts an interrupted item back at the FRONT of the regular band.
   *
   * Front, and not the back: it was already being read, so it must come back before the experience
   * notifications that were queued after it. Behind the priority band, so the discoveries that
   * interrupt it are still displayed first.
   *
   * @param {object|null} item - Item that was on screen.
   * @returns {void}
   */
  requeue(item) {
    if (!item) return;
    // Before the first regular item, after every priority one: an item already being read keeps
    // its band (see `suspendCurrent`).
    const index = this.queue.findIndex((queued) => queued.priority !== true);
    if (index === -1) {
      this.queue.push(item);
    } else {
      this.queue.splice(index, 0, item);
    }
  }

  /**
   * Displays the next queued notification when nothing is on screen.
   *
   * @returns {void}
   */
  showNext() {
    if (this.paused || this.current || this.queue.length === 0) return;

    const container = this.ensureContainer();
    if (!container) {
      this.queue = [];
      return;
    }
    // Re-measured on every display: the header wraps differently after a rotation or a language
    // change, and the notification must never cover it.
    this.anchorUnderHeader(container);

    const item = this.queue.shift();
    const element = this.buildElement(item);
    this.current = element;
    this.currentItem = item;
    // Only the elements that are NOT leaving are swept away: a notification that is fading out keeps
    // its place until its animation ends (it is positioned absolutely, see the stylesheet).
    Array.from(container.children).forEach((child) => {
      if (!child.classList.contains(NOTIFICATION_LEAVING_CLASS)) child.remove();
    });
    container.appendChild(element);
    // One ping per displayed notification, not per queued one: a burst of discoveries stays
    // readable instead of turning into a machine gun.
    soundManager.playUi(UI_SOUNDS.NOTIFICATION_SHOW);

    // The item is clickable and swiped: the listeners die with the element, so they are removed
    // from the binding list as soon as the notification leaves. A click on an actionable item
    // opens what it describes (the trade tab), then dismisses it like any other message.
    this.bind(element, 'click', () => {
      if (item.action) this.runAction(item.action);
      this.dismiss(element);
    });
    this.bind(element, 'keydown', (event) => this.handleKeydown(event, element));
    this.bind(element, 'touchstart', (event) => this.handleTouchStart(event), { passive: true });
    this.bind(element, 'touchmove', (event) => this.handleTouchMove(event), { passive: true });
    this.bind(element, 'touchend', () => this.handleTouchEnd(element));
    this.bind(element, 'touchcancel', () => this.handleTouchEnd(element));

    this.timer = window.setTimeout(() => this.dismiss(element), this.durationMs);
    this.log(`Displayed "${item.title}" (${this.queue.length} item(s) left in the queue).`);
  }

  /**
   * Builds the DOM of one notification.
   *
   * @param {object} item - Normalized item (see `push`).
   * @returns {HTMLElement} The element, ready to be inserted.
   */
  buildElement(item) {
    const element = document.createElement('div');
    element.className = NOTIFICATION_CLASS;
    element.dataset.type = item.type;
    element.dataset.variant = item.variant;
    element.tabIndex = 0;
    // The whole card dismisses the notification, so the accessible name says so.
    element.setAttribute('aria-label', item.title);
    // An actionable message is a link to somewhere: it says so with the cursor, so a desktop
    // player knows the click does more than closing it.
    if (item.action) element.classList.add('is-actionable');

    if (item.badge !== '') {
      const badge = document.createElement('span');
      badge.className = 'notification__badge';
      badge.textContent = item.badge;
      element.appendChild(badge);
    }

    const title = document.createElement('p');
    title.className = 'notification__title';
    title.textContent = item.title;
    element.appendChild(title);

    if (item.cards.length > 0) {
      const cards = buildNotificationCardsElement(item.cards, { showNames: false });
      if (cards) element.appendChild(cards);
    }

    if (item.message !== '') {
      const message = document.createElement('p');
      message.className = 'notification__message';
      message.textContent = item.message;
      element.appendChild(message);
    }

    if (item.progress !== null) {
      const track = document.createElement('div');
      track.className = 'notification__track';
      const fill = document.createElement('div');
      fill.className = 'notification__fill';
      const percent = truncatePercent(item.progress);
      fill.style.width = `${percent}%`;
      fill.setAttribute('role', 'progressbar');
      fill.setAttribute('aria-valuemin', '0');
      fill.setAttribute('aria-valuemax', '100');
      fill.setAttribute('aria-valuenow', String(percent));
      track.appendChild(fill);
      element.appendChild(track);
    }

    return element;
  }

  /**
   * Dismisses a notification and reveals the next one.
   *
   * Passing the ELEMENT (and not the item) is what makes the ghost click of a touch swipe
   * harmless: the click that follows the swipe targets an element that is no longer displayed, so
   * the notification shown in the meantime is not closed by accident.
   *
   * @param {HTMLElement|null} element - Element to remove.
   * @returns {void}
   */
  dismiss(element) {
    if (!element || element !== this.current) return;

    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.current = null;
    this.currentItem = null;
    this.unbindAll(element);

    // The element is left in the DOM for its exit animation, but it no longer takes a place, so the
    // next notification is displayed AT ONCE: the player waits one duration per message, not one
    // duration plus an animation.
    element.classList.add(NOTIFICATION_LEAVING_CLASS);
    window.setTimeout(() => element.remove(), NOTIFICATION_EXIT_MS);
    this.showNext();
  }

  /**
   * Handles the keyboard activation of a notification (Enter/Space dismiss it).
   *
   * @param {Event} event - Key event.
   * @param {HTMLElement} element - Notification that received the event.
   * @returns {void}
   */
  handleKeydown(event, element) {
    const key = event?.key;
    if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar') return;
    event.preventDefault();
    if (this.currentItem?.action) this.runAction(this.currentItem.action);
    this.dismiss(element);
  }

  /**
   * Starts a horizontal swipe.
   *
   * @param {TouchEvent} event - Touch event.
   * @returns {void}
   */
  handleTouchStart(event) {
    const touch = event?.touches?.[0];
    if (!touch) return;
    this.swipeStartX = touch.clientX;
    this.swipeDelta = 0;
  }

  /**
   * Follows a horizontal swipe (the card follows the finger, so the gesture is visible).
   *
   * @param {TouchEvent} event - Touch event.
   * @returns {void}
   */
  handleTouchMove(event) {
    const touch = event?.touches?.[0];
    if (!touch || this.swipeStartX === null || !this.current) return;
    this.swipeDelta = touch.clientX - this.swipeStartX;
    this.current.style.transform = `translateX(${this.swipeDelta}px)`;
    this.current.style.opacity = String(Math.max(0.35, 1 - Math.abs(this.swipeDelta) / 160));
  }

  /**
   * Ends a swipe: far enough sideways dismisses the notification, otherwise it returns to place.
   *
   * @param {HTMLElement} element - Notification that was being swiped.
   * @returns {void}
   */
  handleTouchEnd(element) {
    const travelled = Math.abs(this.swipeDelta);
    this.swipeStartX = null;
    this.swipeDelta = 0;
    if (element !== this.current) return;

    if (travelled >= NOTIFICATION_SWIPE_PX) {
      this.dismiss(element);
      return;
    }
    element.style.transform = '';
    element.style.opacity = '';
  }

  /**
   * Attaches a listener to an element and remembers it, so it can be released with the element.
   *
   * @param {HTMLElement} target - Element receiving the listener.
   * @param {string} type - Event name.
   * @param {EventListener} handler - Callback.
   * @param {object} [options] - `addEventListener` options.
   * @returns {void}
   */
  bind(target, type, handler, options = undefined) {
    target.addEventListener(type, handler, options);
    this.bindings.push({ target, type, handler, options });
  }

  /**
   * Releases every listener attached to one element (the element is about to be removed).
   *
   * @param {HTMLElement} element - Element whose listeners are released.
   * @returns {void}
   */
  unbindAll(element) {
    const remaining = [];
    this.bindings.forEach((binding) => {
      if (binding.target === element) {
        binding.target.removeEventListener(binding.type, binding.handler, binding.options);
        return;
      }
      remaining.push(binding);
    });
    this.bindings = remaining;
  }

  /**
   * Empties the queue and removes the displayed notification (used by a full reset).
   *
   * @returns {void}
   */
  clear() {
    this.queue = [];
    this.paused = false;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.current) {
      this.unbindAll(this.current);
      this.current.remove();
      this.current = null;
    }
    this.currentItem = null;
    if (this.isSupported()) {
      document.getElementById(NOTIFICATION_CONTAINER_ID)?.remove();
    }
  }

  /**
   * Counts the notifications waiting for their turn (the displayed one excluded).
   *
   * @returns {number} The queue length.
   */
  getQueuedCount() {
    return this.queue.length;
  }

  /**
   * Counts the notifications currently displayed (0 or 1).
   *
   * @returns {number} The displayed count.
   */
  getVisibleCount() {
    return this.current ? 1 : 0;
  }
}

/** Shared instance used by `GameNotifier` and by `app.js`. */
export const notificationCenter = new NotificationCenter();

export default notificationCenter;
