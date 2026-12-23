/**
 * SaveSyncBoot - The boot-time check of the online save, the offer to load a newer one, and the
 * automatic publication and online save of an online account once the boot is complete.
 *
 * Reference: `SaveSyncState` (local synchronization date and decision rule), `SaveSyncManager`
 * (worker reads, downloads and uploads), `SocialManager` (online account code and trainer card),
 * `AutosaveManager` (the automatic upload hold) and `js/app.js` (the `ConfirmPopup` and `Toast`
 * callbacks injected here).
 *
 * WHY IT EXISTS
 *   The boot check has one timing rule that is easy to break: no automatic upload may overwrite
 *   the remote save before the player answered the offer. `AutosaveManager.suspend()` is taken
 *   BEFORE the account and remote date are read, kept while the offer is on screen, and released
 *   with `discardPending: true` after a refusal or a load attempt (boot events observed during
 *   the offer must not upload immediately). This module owns that sequence and receives its
 *   collaborators by injection, so the whole startup journey is tested offline with stubs and
 *   without a DOM.
 *
 *   Once that recovery workflow is settled, an online account (one that already has its secret
 *   code) publishes its trainer card and uploads its save in the background on every launch. A
 *   local-only account is never turned into an online one behind the player's back.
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
   * @param {{getAuthCode: () => Promise<string>, publishOwnCard: () => Promise<object>}} dependencies.socialManager
   *   - Online account code and trainer card publication.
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
    socialManager,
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
    /** @type {{getAuthCode: () => Promise<string>, publishOwnCard: () => Promise<object>}} */
    this.socialManager = socialManager;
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
   * When no offer is on screen (no newer remote save, first check, or no online save yet), the
   * recovery workflow is settled: an online account publishes its trainer card and uploads its
   * save right away, while the hold is still taken so the publication event cannot arm a second
   * upload. The pending boot events are dropped once that save succeeded.
   *
   * @returns {Promise<void>} Resolves once the check, any offer and the boot online sync finished.
   */
  async checkNewerOnlineSave() {
    this.autosaveManager.suspend();
    let offering = false;
    let syncAtBoot = false;
    let saved = false;
    try {
      // The online status is decided BEFORE any worker read: `getLastSaveDate()` creates a secret
      // code for an account that has none, and a local-only account must stay untouched.
      let online = false;
      try {
        online = (await this.socialManager.getAuthCode()) !== '';
      } catch (error) {
        this.warn('[App] The online account could not be read for the online save check.', error);
        return;
      }
      if (!online) return;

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

      if (!last?.exists || typeof last.savedAt !== 'string' || last.savedAt === '') {
        // No online save yet: an account with a published trainer card is still online and gets
        // its first automatic save (a local-only account is left untouched by `syncOnlineAccount`).
        syncAtBoot = true;
        return;
      }

      // The account has an online save: autosave may complete it without asking the worker again.
      this.autosaveManager.uploadedBefore = true;

      const decision = decideOnlineSaveCheck(last, readSaveSyncState(uuid));
      if (decision.action === 'adopt') {
        // First check on this device: adopt the remote date as the reference, without loading it.
        recordSyncedSave(uuid, decision.savedAt);
        syncAtBoot = true;
        return;
      }
      if (decision.action !== 'offer') {
        syncAtBoot = true;
        return;
      }

      // The offer holds the automatic upload and the boot sync until the player answers.
      this.offerNewerOnlineSave(uuid, decision.savedAt);
      offering = true;
    } finally {
      if (!offering) {
        if (syncAtBoot) {
          const result = await this.syncOnlineAccount();
          saved = result.saved;
        }
        // After a successful boot save the pending events are already in the uploaded save.
        this.autosaveManager.resume({ discardPending: saved });
      }
    }
  }

  /**
   * Publishes the trainer card and uploads the save of an online account at boot.
   *
   * An "online account" is an account that already has its secret code
   * (`SocialManager.getAuthCode()`): a local-only account is never turned into an online one by
   * this background pass. Each step is best effort and independent - a refused card publication
   * (pseudo rules, network) must not prevent the save from being sent, and a failure is logged
   * without interrupting the boot.
   *
   * The caller keeps the automatic upload hold while this runs, so the `PROFILE_CARD_PUBLISHED`
   * event emitted by a successful publication cannot arm a second upload.
   *
   * @returns {Promise<{online: boolean, published: boolean, saved: boolean}>} What succeeded.
   */
  async syncOnlineAccount() {
    let online = false;
    try {
      online = (await this.socialManager.getAuthCode()) !== '';
    } catch (error) {
      this.warn('[App] The online account could not be read at boot.', error);
      return { online: false, published: false, saved: false };
    }
    if (!online) return { online: false, published: false, saved: false };

    let published = false;
    try {
      await this.socialManager.publishOwnCard();
      published = true;
      this.log('[App] Trainer card published automatically at boot.');
    } catch (error) {
      this.warn('[App] The trainer card could not be published at boot.', error);
    }

    let saved = false;
    try {
      const result = await this.saveSyncManager.uploadCurrentSave();
      saved = true;
      this.log(`[App] Online save uploaded automatically at boot (${result?.savedAt ?? 'unknown date'}).`);
    } catch (error) {
      this.warn('[App] The online save could not be uploaded at boot.', error);
    }
    return { online: true, published, saved };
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
   * The recovery workflow is now settled (the player chose to keep the local save): an online
   * account publishes its trainer card and uploads its save right away, still under the hold
   * kept by the offer, then the hold is released with the pending boot events dropped once that
   * save succeeded. A local-only account simply releases the hold.
   *
   * @param {string} uuid - Account UUID.
   * @param {string} savedAt - Remote datetime that was refused.
   * @returns {Promise<{online: boolean, published: boolean, saved: boolean}>} What the boot sync did.
   */
  async declineNewerOnlineSave(uuid, savedAt) {
    recordDeclinedRemoteSave(uuid, savedAt);
    this.log(`[App] The newer online save (${savedAt}) was refused: the local save stays.`);
    const result = await this.syncOnlineAccount();
    this.autosaveManager.resume({ discardPending: result.saved === true });
    this.log(
      result.saved
        ? `[App] The local save replaced the refused online save (${savedAt}) at boot.`
        : `[App] The refused online save (${savedAt}) stays online until the next upload.`
    );
    return result;
  }
}

export default SaveSyncBoot;
