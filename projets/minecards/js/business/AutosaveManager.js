/**
 * AutosaveManager - uploads the online save after every action that must reach the other devices.
 *
 * Reference: `SaveSyncManager` (the upload), `AccountManager` (`autosave` and
 * `autosaveTriggers`) and `SettingsView` (the switches).
 *
 * WHY IT EXISTS
 *   The online backup was manual: a player who bought a card on one device and closed the page
 *   before pressing "Envoyer ma sauvegarde en ligne" lost that action on the other device. This
 *   manager listens to every flow that changes the save in a way the other device must see: a
 *   card gained or lost, an item used, the trainer card published, an online action (follow,
 *   like, trade action), the last block of the mine, a daily quest claimed, a booster opening,
 *   a purchase, a reward or a friend pick. It sends the same `.save` file once the action is
 *   committed.
 *
 * ONLY FOR AN ONLINE ACCOUNT
 *   Nothing is uploaded until the worker says the account already has an online save
 *   (`SaveSyncManager.getLastSaveDate()`): autosave completes an existing backup, it never
 *   creates one. That answer is cached for the session, and an upload performed by hand (or by
 *   autosave itself) marks the account as online without another read.
 *
 * DEBOUNCE (2 SECONDS)
 *   One action may emit several events (an opening announces the pack and its cards, a sale
 *   announces itself and its card): the upload is therefore delayed by 2 seconds after the LAST
 *   event. Every new event cancels the previous timer and restarts it, so a burst still sends
 *   one request, with the latest state of the save. The upload never runs twice at once: an
 *   action arriving during an upload is served by a second upload once the first finished.
 *
 * BATCHES
 *   A bulk booster opening or a group sale/purchase writes one transaction per card and emits
 *   one event per transaction. The view wraps the loop in `beginBatch()` / `endBatch()`: while
 *   a batch is open, no timer runs, and a single upload is armed when the batch closes - at the
 *   moment the whole transaction is saved locally.
 */

import { AUTOSAVE_ACTIONS, AUTOSAVE_ACTION_IDS } from './AccountManager.js';
import { saveSyncManager } from './SaveSyncManager.js';
import socialManager from './SocialManager.js';
import eventBus, { EVENTS } from '../utils/EventBus.js';

/**
 * Delay before the upload, in milliseconds.
 *
 * Two seconds after the last event: a new event restarts the timer (and cancels the older
 * upload), so a burst of actions always produces ONE upload with the final state of the save.
 */
export const AUTOSAVE_DELAY_MS = 2000;

/** Sources of `CARDS_OBTAINED` that trigger an automatic upload. */
export const AUTOSAVE_CARD_SOURCES = Object.freeze({
  purchase: AUTOSAVE_ACTIONS.PURCHASE,
  illager: AUTOSAVE_ACTIONS.ILLAGER,
  trader: AUTOSAVE_ACTIONS.TRADER,
  dailyreward: AUTOSAVE_ACTIONS.DAILY_REWARD,
  redeem: AUTOSAVE_ACTIONS.CODE,
  minepick: AUTOSAVE_ACTIONS.MINE_PICK,
  // A card received through a trade, a gift distribution or a level reward is a gain too: the
  // other device must see it without waiting for another action.
  trade: AUTOSAVE_ACTIONS.TRADE,
  gift: AUTOSAVE_ACTIONS.GIFT,
  levelreward: AUTOSAVE_ACTIONS.LEVEL_REWARD,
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
    /** @type {number} Depth of the open batches (bulk opening, group sale/purchase). */
    this.batchDepth = 0;
    /** @type {boolean} True while one upload is running. */
    this.uploading = false;
    /**
     * True while automatic uploads are held (the boot check and the "newer online save" offer).
     * Events keep their pending action but no timer runs until `resume()` releases the hold.
     * @type {boolean}
     */
    this.suspended = false;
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
   * Binds every event that must reach the online backup.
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
      // A card taken from a pack of this account pays friendship XP in the local save.
      eventBus.on(EVENTS.FRIEND_PICK_TAKEN, () => this.schedule(AUTOSAVE_ACTIONS.FRIEND_PICK)),
      eventBus.on(EVENTS.TRADE_COMPLETED, () => this.schedule(AUTOSAVE_ACTIONS.TRADE)),
      // Losing a card: a sale removes copies, a trade action locks or returns the offered card.
      eventBus.on(EVENTS.CARD_SOLD, () => this.schedule(AUTOSAVE_ACTIONS.SALE)),
      eventBus.on(EVENTS.TRADE_ACTION, () => this.schedule(AUTOSAVE_ACTIONS.ONLINE)),
      // Using an item from the inventory consumes it and changes the save.
      eventBus.on(EVENTS.ENDER_PEARL_USED, () => this.schedule(AUTOSAVE_ACTIONS.ITEM)),
      eventBus.on(EVENTS.GOLDEN_PICKAXE_USED, () => this.schedule(AUTOSAVE_ACTIONS.ITEM)),
      eventBus.on(EVENTS.BUNDLE_USED, () => this.schedule(AUTOSAVE_ACTIONS.ITEM)),
      // Publishing the trainer card and the other online actions (follow, like) write the save
      // after the worker accepted them.
      eventBus.on(EVENTS.PROFILE_CARD_PUBLISHED, () => this.schedule(AUTOSAVE_ACTIONS.PUBLISH)),
      eventBus.on(EVENTS.FOLLOW_ADDED, () => this.schedule(AUTOSAVE_ACTIONS.ONLINE)),
      eventBus.on(EVENTS.FOLLOW_REMOVED, () => this.schedule(AUTOSAVE_ACTIONS.ONLINE)),
      eventBus.on(EVENTS.FRIEND_LIKED, () => this.schedule(AUTOSAVE_ACTIONS.ONLINE)),
      // The mine announces the block it just broke: reaching zero remaining blocks is an action
      // the other device must see. The other `MINING_UPDATED` payouts (craft, reward) carry no
      // `broke` flag and never trigger this upload.
      eventBus.on(EVENTS.MINING_UPDATED, (payload) => {
        if (payload?.broke === true && payload?.remaining === 0) {
          this.schedule(AUTOSAVE_ACTIONS.MINE_EMPTY);
        }
      }),
      // A claim of a DAILY quest (the dated Illager quests keep their own flow).
      eventBus.on(EVENTS.ILLAGER_QUESTS_UPDATED, (payload) => {
        if (payload?.claimed === true && payload?.daily === true) {
          this.schedule(AUTOSAVE_ACTIONS.DAILY_QUEST);
        }
      }),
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
   * Opens a batch: no upload is armed until the matching `endBatch()`.
   *
   * Used by the flows that write one transaction per card (bulk booster opening, group sale and
   * group purchase): their events reset the timer while the loop runs, and one upload is armed
   * once at the end, when the whole batch is saved locally.
   *
   * @returns {void}
   */
  beginBatch() {
    if (this.batchDepth === 0 && this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.batchDepth += 1;
  }

  /**
   * Closes the innermost batch and arms the single upload once the outermost batch closes.
   *
   * @returns {void}
   */
  endBatch() {
    if (this.batchDepth <= 0) return;
    this.batchDepth -= 1;
    if (
      this.batchDepth === 0 &&
      !this.suspended &&
      this.pendingAction &&
      this.timer === null
    ) {
      this.armTimer();
    }
  }

  /**
   * Holds every automatic upload until `resume()` releases the hold.
   *
   * Used during the boot check: a boot event (the friend packs, for example) can schedule an
   * upload, and that upload must not overwrite a newer online save before the player answered
   * the offer. The pending action is kept, so `resume()` arms it when there is nothing to ask.
   *
   * @returns {void}
   */
  suspend() {
    this.suspended = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Releases the hold taken by `suspend()`.
   *
   * @param {object} [options] - Resume options.
   * @param {boolean} [options.discardPending=false] - Drops the action observed while the hold was
   *   active (the player kept their local save after a newer online save was offered). The next
   *   real action schedules a fresh upload.
   * @returns {void}
   */
  resume({ discardPending = false } = {}) {
    if (!this.suspended) return;
    this.suspended = false;
    if (discardPending) {
      this.pendingAction = null;
      this.queuedAction = null;
      if (this.timer !== null) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      return;
    }
    if (this.batchDepth === 0 && this.pendingAction && this.timer === null) {
      this.armTimer();
    }
  }

  /**
   * Schedules one upload, cancelling the older timer so the delay counts from the LAST event.
   *
   * @param {string} action - One of `AUTOSAVE_ACTIONS`.
   * @returns {void}
   */
  schedule(action) {
    if (this.enabled !== true) return;
    if (this.triggers[action] !== true) return;
    this.pendingAction = action;
    // Inside a batch the timer is armed once by `endBatch()`, never mid-loop. While suspended
    // (boot check or newer-save offer) `resume()` decides whether the action is armed or dropped.
    if (this.suspended || this.batchDepth > 0) return;
    this.armTimer();
  }

  /**
   * (Re)starts the 2-second debounce timer, cancelling the upload already pending.
   *
   * @returns {void}
   */
  armTimer() {
    if (this.suspended) return;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, AUTOSAVE_DELAY_MS);
  }

  /**
   * Uploads the save when the account is online.
   *
   * Failures are logged, never shown: this runs behind an action the player already completed,
   * and a failed autosave must not turn a purchase into an error dialog. The result still carries
   * the request state AND the exact server datetime taken into account for the save, so callers
   * (and diagnostics) can read both without a second request.
   *
   * @returns {Promise<{status: 'ok'|'skipped'|'queued'|'offline'|'error', savedAt: string|null}>}
   *   `status` is the request state; `savedAt` is the worker datetime (`saved_at`) stored for
   *   this upload when `status` is `ok`, otherwise null.
   */
  async flush() {
    // A held manager never uploads by itself: the pending action stays for `resume()` to decide.
    if (this.suspended) return { status: 'skipped', savedAt: null };
    const action = this.pendingAction;
    this.pendingAction = null;
    if (!action) return { status: 'skipped', savedAt: null };
    if (this.uploading) {
      this.queuedAction = action;
      return { status: 'queued', savedAt: null };
    }

    this.uploading = true;
    let result = { status: 'skipped', savedAt: null };
    try {
      if (this.enabled !== true || this.triggers[action] !== true) return result;
      if (!(await this.hasUploadedBefore())) {
        result = { status: 'offline', savedAt: null };
        return result;
      }
      const upload = await saveSyncManager.uploadCurrentSave();
      result = { status: 'ok', savedAt: upload?.savedAt ?? null };
      this.log(`Save uploaded after "${action}" (${result.savedAt ?? 'date inconnue'}).`);
      return result;
    } catch (error) {
      result = { status: 'error', savedAt: null };
      console.warn('[AutosaveManager] The automatic upload failed.', error);
      return result;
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
   * deletion of its data, which reloads the application. A local-only account (no secret code)
   * is answered offline WITHOUT any worker read: `getLastSaveDate()` would create a secret code
   * and make the account look online, while autosave must never turn a local account online.
   *
   * @returns {Promise<boolean>} True when the worker holds at least one save.
   */
  async hasUploadedBefore() {
    if (this.uploadedBefore !== null) return this.uploadedBefore;
    const authCode = await socialManager.getAuthCode().catch(() => '');
    if (authCode === '') {
      this.uploadedBefore = false;
      return false;
    }
    const { exists } = await saveSyncManager.getLastSaveDate();
    this.uploadedBefore = exists === true;
    return this.uploadedBefore;
  }
}

/** Shared instance, started by `app.js`. */
export const autosaveManager = new AutosaveManager();

export default autosaveManager;
