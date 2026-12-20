/**
 * SaveSyncBoot - The boot-time check of the online save and the offer to load a newer one.
 *
 * Reference: `SaveSyncState` (local synchronization date and decision rule), `SaveSyncManager`
 * (worker reads and downloads), `AutosaveManager` (the automatic upload hold) and `js/app.js`
 * (the `ConfirmPopup` and `Toast` callbacks injected here).
 *
 * WHY IT EXISTS
 *   The boot check has one timing rule that is easy to break: no automatic upload may overwrite
 *   the remote save before the player answered the offer. `AutosaveManager.suspend()` is taken
 *   BEFORE the account and remote date are read, kept while the offer is on screen, and released
 *   with `discardPending: true` after a refusal or a load attempt (boot events observed during
 *   the offer must not upload immediately). This module owns that sequence and receives its
 *   collaborators by injection, so the whole startup journey is tested offline with stubs and
 *   without a DOM.
 */

import { formatSyncTimestamp, getSaveSyncErrorMessageKey } from './SaveSyncManager.js';
import {
  decideOnlineSaveCheck,
  readSaveSyncState,
  recordDeclinedRemoteSave,
  recordSyncedSave,
} from './SaveSyncState.js';

export class SaveSyncBoot {
  /**
   * @param {object} dependencies - Collaborators of the boot check.
   * @param {{getUuid: () => Promise<string|null>}} dependencies.accountManager - Reads the local
   *   account UUID.
   * @param {{getLastSaveDate: Function, downloadLastSave: Function}} dependencies.saveSyncManager
   *   - Worker reads and download.
   * @param {{suspend: Function, resume: Function, uploadedBefore: boolean|null}} dependencies.autosaveManager
   *   - Automatic upload manager.
   * @param {{open: Function}} dependencies.confirmDialog - Opens the confirmation dialog and wires
   *   `onConfirm` / `onCancel` to the handlers below.
   * @param {(key: string) => void} dependencies.showError - Displays a failure toast.
   * @param {(...args: unknown[]) => void} [dependencies.log] - Info logger.
   * @param {(...args: unknown[]) => void} [dependencies.warn] - Warning logger.
   * @param {(...args: unknown[]) => void} [dependencies.error] - Error logger.
   */
  constructor({
    accountManager,
    saveSyncManager,
    autosaveManager,
    confirmDialog,
    showError,
    log,
    warn,
    error,
  }) {
    /** @type {{getUuid: () => Promise<string|null>}} */
    this.accountManager = accountManager;
    /** @type {{getLastSaveDate: Function, downloadLastSave: Function}} */
    this.saveSyncManager = saveSyncManager;
    /** @type {{suspend: Function, resume: Function, uploadedBefore: boolean|null}} */
    this.autosaveManager = autosaveManager;
    /** @type {{open: Function}} */
    this.confirmDialog = confirmDialog;
    /** @type {(key: string) => void} */
    this.showError = showError;
    /** @type {(...args: unknown[]) => void} */
    this.log = typeof log === 'function' ? log : (...args) => console.info(...args);
    /** @type {(...args: unknown[]) => void} */
    this.warn = typeof warn === 'function' ? warn : (...args) => console.warn(...args);
    /** @type {(...args: unknown[]) => void} */
    this.error = typeof error === 'function' ? error : (...args) => console.error(...args);
  }

  /**
   * Checks once, after the boot, whether the online save is newer than the local reference.
   *
   * `AutosaveManager.suspend()` is taken before any read: a boot event (friend packs, a pick,
   * ...) must not upload while the check and the offer are in progress. The hold is released in
   * `finally` unless an offer is on screen, which keeps it until the player answers.
   *
   * @returns {Promise<void>} Resolves once the check and any offer finished.
   */
  async checkNewerOnlineSave() {
    this.autosaveManager.suspend();
    let offering = false;
    try {
      let uuid = null;
      try {
        uuid = await this.accountManager.getUuid();
      } catch (error) {
        this.warn('[App] The account could not be read for the online save check.', error);
        return;
      }
      if (!uuid) return;

      let last = null;
      try {
        last = await this.saveSyncManager.getLastSaveDate();
      } catch (error) {
        this.warn('[App] The online save date could not be read.', error);
        return;
      }
      if (!last?.exists || typeof last.savedAt !== 'string' || last.savedAt === '') return;

      // The account has an online save: autosave may complete it without asking the worker again.
      this.autosaveManager.uploadedBefore = true;

      const decision = decideOnlineSaveCheck(last, readSaveSyncState(uuid));
      if (decision.action === 'adopt') {
        // First check on this device: adopt the remote date as the reference, without loading it.
        recordSyncedSave(uuid, decision.savedAt);
        return;
      }
      if (decision.action !== 'offer') return;

      this.offerNewerOnlineSave(uuid, decision.savedAt);
      offering = true;
    } finally {
      if (!offering) this.autosaveManager.resume();
    }
  }

  /**
   * Asks the player whether to load a newer online save found at boot.
   *
   * @param {string} uuid - Account UUID owning the remote save.
   * @param {string} savedAt - Server datetime (`saved_at`) of the newer remote save.
   * @returns {void}
   */
  offerNewerOnlineSave(uuid, savedAt) {
    const { date, time } = formatSyncTimestamp(savedAt);
    this.confirmDialog.open({
      titleKey: 'save.sync.remoteNewerTitle',
      messageKey: 'save.sync.remoteNewerBody',
      params: { date, time },
      confirmKey: 'save.sync.load',
      cancelKey: 'save.sync.keepLocal',
      onConfirm: () => this.loadNewerOnlineSave(),
      onCancel: () => this.declineNewerOnlineSave(uuid, savedAt),
    });
    this.log(`[App] A newer online save (${savedAt}) is offered to the player.`);
  }

  /**
   * Loads the newer online save offered at boot.
   *
   * `SaveSyncManager.downloadLastSave()` validates the file, replaces the local game, stores the
   * server date as the new local reference and reloads the page. On failure the local game is
   * untouched and the reason is shown as a toast.
   *
   * @returns {Promise<void>} Resolves once the load failed (a success reloads the page).
   */
  async loadNewerOnlineSave() {
    try {
      await this.saveSyncManager.downloadLastSave();
    } catch (error) {
      this.error('[App] The newer online save could not be loaded.', error);
      this.showError(getSaveSyncErrorMessageKey(error));
    } finally {
      // A successful load reloads the page; after a failure the local save stays, and the next
      // real action must be able to upload it (boot actions observed during the offer are dropped).
      this.autosaveManager.resume({ discardPending: true });
    }
  }

  /**
   * Records that the player refused to load a newer online save.
   *
   * @param {string} uuid - Account UUID.
   * @param {string} savedAt - Remote datetime that was refused.
   * @returns {void}
   */
  declineNewerOnlineSave(uuid, savedAt) {
    recordDeclinedRemoteSave(uuid, savedAt);
    // Boot actions observed before the refusal must not upload immediately: the next real action
    // is the one that overwrites the remote save, as the dialog promises.
    this.autosaveManager.resume({ discardPending: true });
    this.log(
      `[App] The newer online save (${savedAt}) was refused: the next automatic upload will overwrite it.`
    );
  }
}

export default SaveSyncBoot;
