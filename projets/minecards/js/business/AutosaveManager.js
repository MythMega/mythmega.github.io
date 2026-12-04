/**
 * AutosaveManager - uploads the online save after an action that gains a card.
 *
 * Reference: `SaveSyncManager` (the upload), `AccountManager` (`autosave` and
 * `autosaveTriggers`) and `SettingsView` (the switches).
 *
 * WHY IT EXISTS
 *   The online backup was manual: a player who bought a card on one device and closed the page
 *   before pressing "Envoyer ma sauvegarde en ligne" lost that action on the other device. This
 *   manager listens to the flows that hand out a card and sends the same `.save` file once the
 *   action is committed.
 *
 * ONLY FOR AN ONLINE ACCOUNT
 *   Nothing is uploaded until the worker says the account already has an online save
 *   (`SaveSyncManager.getLastSaveDate()`): autosave completes an existing backup, it never
 *   creates one. That answer is cached for the session, and an upload performed by hand (or by
 *   autosave itself) marks the account as online without another read.
 *
 * COALESCING
 *   One action may emit several events (an opening announces the pack and its cards): the upload
 *   is therefore debounced and never runs twice at once. The last action is kept so a new event
 *   arriving during an upload is served by a second upload once the first finished.
 */

import { AUTOSAVE_ACTIONS, AUTOSAVE_ACTION_IDS } from './AccountManager.js';
import { saveSyncManager } from './SaveSyncManager.js';
import eventBus, { EVENTS } from '../utils/EventBus.js';

/**
 * Delay before the upload, in milliseconds.
 *
 * Long enough to collapse the events of one action: a booster announces itself and its cards in
 * the same tick, and a debounce that fired on the first one would upload twice.
 */
export const AUTOSAVE_DELAY_MS = 1200;

/** Sources of `CARDS_OBTAINED` that trigger an automatic upload. */
export const AUTOSAVE_CARD_SOURCES = Object.freeze({
  purchase: AUTOSAVE_ACTIONS.PURCHASE,
  illager: AUTOSAVE_ACTIONS.ILLAGER,
  trader: AUTOSAVE_ACTIONS.TRADER,
  dailyreward: AUTOSAVE_ACTIONS.DAILY_REWARD,
  redeem: AUTOSAVE_ACTIONS.CODE,
  minepick: AUTOSAVE_ACTIONS.MINE_PICK,
});

export class AutosaveManager {
  constructor() {
    /** @type {boolean} The `settings.autosave` switch. */
    this.enabled = true;
    /** @type {Record<string, boolean>} One switch per action. */
    this.triggers = Object.fromEntries(AUTOSAVE_ACTION_IDS.map((id) => [id, true]));
    /** @type {boolean} True once `start()` bound the listeners. */
    this.started = false;
    /** @type {ReturnType<typeof setTimeout>|null} Pending debounce. */
    this.timer = null;
    /** @type {string|null} Last action observed, uploaded when the timer fires. */
    this.pendingAction = null;
    /** @type {boolean} True while one upload is running. */
    this.uploading = false;
    /** @type {string|null} Action that arrived during that upload, served by a second one. */
    this.queuedAction = null;
    /**
     * `null` until the worker answered whether the account has an online save, then the answer.
     * @type {boolean|null}
     */
    this.uploadedBefore = null;
    /** @type {Function[]} Event unsubscribers. */
    this.unsubscribers = [];
  }

  /**
   * Logs with the manager prefix.
   *
   * @param {...unknown} args - Values forwarded to `console.info`.
   * @returns {void}
   */
  log(...args) {
    console.info('[AutosaveManager]', ...args);
  }

  /**
   * Takes the stored preferences without another read of the account.
   *
   * Called at boot and after every switch of the settings screen, so a change applies to the next
   * action instead of the next reload.
   *
   * @param {{autosave?: boolean, autosaveTriggers?: Record<string, boolean>}} [settings] - Part of
   *   the account settings.
   * @returns {void}
   */
  applySettings(settings = {}) {
    this.enabled = settings.autosave !== false;
    const triggers = settings.autosaveTriggers ?? {};
    this.triggers = Object.fromEntries(
      AUTOSAVE_ACTION_IDS.map((id) => [id, triggers[id] !== false])
    );
  }

  /**
   * Binds the events that hand out cards.
   *
   * @returns {void}
   */
  start() {
    if (this.started) return;
    this.started = true;
    this.unsubscribers.push(
      eventBus.on(EVENTS.CARDS_OBTAINED, (payload) => this.handleCardsObtained(payload)),
      eventBus.on(EVENTS.BOOSTER_OPENED, () => this.schedule(AUTOSAVE_ACTIONS.BOOSTER)),
      // The friend packs arrive from the worker and are written in the save: uploading right away is
      // what lets the OTHER device see them without waiting for a pick. Its own switch, like every
      // source: a player who does not want this upload can silence it alone.
      eventBus.on(EVENTS.FRIEND_PICKS_UPDATED, () => this.schedule(AUTOSAVE_ACTIONS.FRIEND_PICK)),
      eventBus.on(EVENTS.TRADE_COMPLETED, () => this.schedule(AUTOSAVE_ACTIONS.TRADE)),
      // A manual upload is the proof the account is online: no need to ask the worker again.
      eventBus.on(EVENTS.SAVE_UPLOADED, () => {
        this.uploadedBefore = true;
      })
    );
    this.log('Ready.');
  }

  /**
   * Translates a `CARDS_OBTAINED` source into its autosave action.
   *
   * @param {{source?: string}} [payload] - Event payload.
   * @returns {void}
   */
  handleCardsObtained(payload) {
    const source = typeof payload?.source === 'string' ? payload.source : '';
    const action = AUTOSAVE_CARD_SOURCES[source];
    if (action) this.schedule(action);
  }

  /**
   * Schedules one upload, coalescing the events of the same action.
   *
   * @param {string} action - One of `AUTOSAVE_ACTIONS`.
   * @returns {void}
   */
  schedule(action) {
    if (this.enabled !== true) return;
    if (this.triggers[action] !== true) return;
    this.pendingAction = action;
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, AUTOSAVE_DELAY_MS);
  }

  /**
   * Uploads the save when the account is online.
   *
   * Failures are logged, never shown: this runs behind an action the player already completed,
   * and a failed autosave must not turn a purchase into an error dialog.
   *
   * @returns {Promise<void>} Resolves once the attempt finished.
   */
  async flush() {
    const action = this.pendingAction;
    this.pendingAction = null;
    if (!action) return;
    if (this.uploading) {
      this.queuedAction = action;
      return;
    }

    this.uploading = true;
    try {
      if (this.enabled !== true || this.triggers[action] !== true) return;
      if (!(await this.hasUploadedBefore())) return;
      await saveSyncManager.uploadCurrentSave();
      this.log(`Save uploaded after "${action}".`);
    } catch (error) {
      console.warn('[AutosaveManager] The automatic upload failed.', error);
    } finally {
      this.uploading = false;
      if (this.queuedAction) {
        const queuedAction = this.queuedAction;
        this.queuedAction = null;
        this.schedule(queuedAction);
      }
    }
  }

  /**
   * Tells whether the account already has an online save.
   *
   * The answer is cached for the session: the only way an account stops being online is the
   * deletion of its data, which reloads the application.
   *
   * @returns {Promise<boolean>} True when the worker holds at least one save.
   */
  async hasUploadedBefore() {
    if (this.uploadedBefore !== null) return this.uploadedBefore;
    const { exists } = await saveSyncManager.getLastSaveDate();
    this.uploadedBefore = exists === true;
    return this.uploadedBefore;
  }
}

/** Shared instance, started by `app.js`. */
export const autosaveManager = new AutosaveManager();

export default autosaveManager;
