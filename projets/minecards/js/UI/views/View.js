/**
 * View - the shared skeleton of the screens of the game.
 *
 * Reference: `.docs/main.md` (the `js/UI/views` layer), `js/utils/EventBus.js`, `js/app.js` (the
 * owner of the view lifecycle).
 *
 * WHY THIS CLASS. Every screen needs the same five things: a prefixed log, a listener registry that
 * `destroy()` can unwind, an EventBus subscription registry with the same guarantee, a markup
 * contract checked once at start-up, and a cleanup hook for what only that screen owns (a timer, a
 * component, a map of buttons). Recopying them in every view is how the small divergences appeared:
 * a `listen()` that dropped its options, a `destroy()` that forgot a map, an error message worded
 * its own way. The class keeps one implementation, so a fix lands everywhere.
 *
 * A view never destroys itself: the application owns the lifecycle (`app.js`) and calls
 * `destroy()`, which runs the `cleanup()` hook first, then unwinds the listeners and the
 * subscriptions. Screens stay responsible for their own markup contract (`assertMarkup()`) and for
 * their own initialisation order, because those are the parts that differ.
 */

import eventBus from '../../utils/EventBus.js';

export class View {
  /**
   * @param {string} name - Name used as the log prefix and in the markup error (`CollectionView`).
   */
  constructor(name) {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new TypeError('A view needs a non-empty name.');
    }
    /** @type {string} Log prefix of the screen. */
    this.name = name.trim();
    /** @type {boolean} True between `init()` and `destroy()`. */
    this.isInitialized = false;
    /** @type {boolean} True while this screen is the one on display. */
    this.isActive = false;
    /** @type {Array<{target: EventTarget, type: string, handler: EventListener,
     *   options: boolean|AddEventListenerOptions}>} Listeners to remove on `destroy()`. */
    this.bindings = [];
    /** @type {Function[]} EventBus unsubscribers, unwound in reverse order of subscription. */
    this.unsubscribers = [];
  }

  /**
   * Logs with the prefix of the view.
   *
   * @param {...unknown} args - Values forwarded to `console.info`.
   * @returns {void}
   */
  log(...args) {
    console.info(`[${this.name}]`, ...args);
  }

  /**
   * Registers a DOM listener and remembers it for `destroy()`.
   *
   * The options are kept with the listener: a `capture` listener removed without them is never
   * removed at all, which is exactly the leak a registry is meant to prevent.
   *
   * @param {EventTarget} target - Event target.
   * @param {string} type - Event type.
   * @param {EventListener} handler - Listener.
   * @param {boolean|AddEventListenerOptions} [options=false] - Listener options.
   * @returns {void}
   */
  listen(target, type, handler, options = false) {
    target.addEventListener(type, handler, options);
    this.bindings.push({ target, type, handler, options });
  }

  /**
   * Subscribes to one EventBus event and remembers the unsubscriber.
   *
   * @param {string} event - Event name (a `EVENTS` member).
   * @param {(payload: unknown) => void} handler - Listener.
   * @returns {void}
   */
  subscribe(event, handler) {
    this.unsubscribers.push(eventBus.on(event, handler));
  }

  /**
   * Checks the markup contract of the screen and reports every missing element at once.
   *
   * @param {Array<[string, Element|null|undefined]>} contract - `[selector, element]` pairs read
   *   from `index.html`.
   * @returns {void}
   * @throws {Error} When a required element is missing.
   */
  requireMarkup(contract) {
    const missing = (Array.isArray(contract) ? contract : [])
      .filter(([, element]) => !element)
      .map(([selector]) => selector);
    if (missing.length > 0) {
      throw new Error(`${this.name} markup is incomplete, missing: ${missing.join(', ')}.`);
    }
  }

  /**
   * Releases what only this screen owns (timers, components, maps). Overridden by the views that
   * need it; the base implementation does nothing.
   *
   * It runs before the listeners and the subscriptions are unwound, so a hook may still touch the
   * DOM and the bus.
   *
   * @returns {void}
   */
  cleanup() {}

  /**
   * Stops the view: runs the cleanup hook, removes every listener and every subscription.
   *
   * @returns {void}
   */
  destroy() {
    this.log('Destroying the view.');
    this.cleanup();
    this.bindings.forEach(({ target, type, handler, options }) => {
      target.removeEventListener(type, handler, options);
    });
    this.bindings = [];
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    this.unsubscribers = [];
    this.isInitialized = false;
    this.isActive = false;
  }
}

export default View;
