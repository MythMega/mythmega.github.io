/**
 * RenamePseudoDialog - Asks for another pseudo when a publication is refused.
 *
 * Reference: `js/business/SocialManager.js` (`publishOwnCard`, `isPseudoRefusal`),
 * `js/business/ProfileManager.js` (the only writer of the display name, and the owner of the
 * reserved-name rule) and `js/business/ReservedNamesManager.js` (`settings/blockednames.json`).
 *
 * WHY IT IS GLOBAL
 *   A card is published from TWO screens: "Update My Account" on the Social page and the publish
 *   button under the trainer card on the Profile page. A dialog living inside one of them would be
 *   invisible from the other one, because a `.view` section is hidden when it is not the active
 *   page. This dialog therefore lives at the end of `main`, outside every view, and both screens
 *   open the same instance through the `renamePseudoDialog` singleton.
 *
 * CONTRACT
 *   `open({ reason, onConfirm, onCancel })` shows the dialog with one explanation
 *   (`taken` for a pseudo another account already owns, `reserved` for a word of
 *   `settings/blockednames.json`, `invalid` for a pseudo that breaks the pseudo rules, `short`
 *   for one under 3 characters) and prefills the field with the current pseudo.
 *
 *   "Réessayer" stores the typed pseudo through `ProfileManager.setIdentity()`, which enforces the
 *   reserved-name rule, then calls `onConfirm`, where the caller re-sends the card. A retry refused
 *   again keeps the dialog open with a one-line message, so the player picks another name without
 *   leaving the flow. The pseudo typed here is the one the profile keeps: the next publication
 *   therefore shows the same name on the card as the one displayed by the game.
 *
 *   "Annuler" (button, cross or Escape) closes the dialog and calls `onCancel`: the card is simply
 *   not sent, and nothing of the profile is changed.
 *
 *   When the pseudo is refused as reserved (a banned word), the dialog also offers to report the
 *   block: one button builds and sends a state report whose note carries
 *   `tentative pseudo "<pseudo>"`, so the administrator can add the pseudo to
 *   `derogated_usernames` of the worker's `bans.json` when the block is a mistake.
 *
 * The inline messages are deliberately SHORT ("ce pseudo est réservé, veuillez mettre un autre
 * pseudo"): they sit under the field, not in a second dialog.
 */

import i18n from '../../utils/I18n.js';
import profileManager, {
  PROFILE_ERROR_CODES,
  ProfileError,
  getProfileErrorMessageKey,
} from '../../business/ProfileManager.js';
import socialManager, {
  SOCIAL_ERROR_CODES,
  SOCIAL_USERNAME_MIN_LENGTH,
  SocialError,
  getSocialErrorMessageKey,
} from '../../business/SocialManager.js';
import { isPseudoFormatValid } from '../../business/PseudoRules.js';
import reportManager from '../../business/ReportManager.js';
import Modal from './Modal.js';

export class RenamePseudoDialog extends Modal {
  /**
   * @param {Document|HTMLElement} [rootElement=document] - Where the markup is looked up. Kept
   *   injectable so the dialog can be built from a fragment in a test page.
   */
  constructor(rootElement = typeof document === 'undefined' ? null : document) {
    super('RenamePseudoDialog');
    /** @type {Document|HTMLElement|null} Where the markup is looked up (`Modal` owns `root`). */
    this.rootElement = rootElement;
    /** @type {HTMLElement|null} */
    this.modal = null;
    /** @type {HTMLElement|null} */
    this.reasonElement = null;
    /** @type {HTMLFormElement|null} */
    this.form = null;
    /** @type {HTMLInputElement|null} */
    this.input = null;
    /** @type {HTMLElement|null} */
    this.errorElement = null;
    /** @type {HTMLButtonElement|null} */
    this.submitButton = null;
    /** @type {HTMLElement|null} */
    this.reportBlock = null;
    /** @type {HTMLButtonElement|null} */
    this.reportButton = null;
    /** @type {HTMLElement|null} */
    this.reportFeedbackElement = null;
    /** @type {HTMLElement[]} */
    this.cancelButtons = [];
    /** @type {HTMLElement[]} */
    this.closeButtons = [];
    this.isBound = false;
    this.isBusy = false;
    /** @type {(() => Promise<unknown>|unknown)|null} */
    this.onConfirm = null;
    /** @type {(() => void)|null} */
    this.onCancel = null;
    /** @type {'taken'|'reserved'|'invalid'|'short'} */
    this.reason = 'taken';
    /** @type {boolean} True when the dialog was dismissed instead of confirmed. */
    this.cancelled = false;
    /** @type {string} Pseudo the publication was refused for, quoted in the report note. */
    this.attemptedName = '';
    /** @type {boolean} True while the refusal report is being sent. */
    this.isReporting = false;
  }

  /**
   * Reads the markup and attaches the listeners, once per page.
   *
   * The dialog is only ever opened by a refused publication, so it binds on the first `open()`
   * instead of costing a lookup at boot.
   *
   * @returns {boolean} True when the markup is available.
   * @throws {Error} When the markup is incomplete.
   */
  bind() {
    if (this.isBound) return true;
    if (!this.rootElement || typeof this.rootElement.querySelector !== 'function') return false;

    this.modal = this.rootElement.querySelector('[data-rename-pseudo-modal]');
    if (!this.modal) return false;

    const query = (selector) => this.modal.querySelector(selector);
    this.reasonElement = query('[data-rename-pseudo-reason]');
    this.form = query('[data-rename-pseudo-form]');
    this.input = query('[data-rename-pseudo-input]');
    this.errorElement = query('[data-rename-pseudo-error]');
    this.submitButton = query('[data-rename-pseudo-submit]');
    this.reportBlock = query('[data-rename-pseudo-report-block]');
    this.reportButton = query('[data-rename-pseudo-report]');
    this.reportFeedbackElement = query('[data-rename-pseudo-report-feedback]');
    this.cancelButtons = [...this.modal.querySelectorAll('[data-rename-pseudo-cancel]')];
    this.closeButtons = [...this.modal.querySelectorAll('[data-rename-pseudo-close]')];

    const missing = [
      ['[data-rename-pseudo-reason]', this.reasonElement],
      ['[data-rename-pseudo-form]', this.form],
      ['[data-rename-pseudo-input]', this.input],
      ['[data-rename-pseudo-error]', this.errorElement],
      ['[data-rename-pseudo-submit]', this.submitButton],
      ['[data-rename-pseudo-report-block]', this.reportBlock],
      ['[data-rename-pseudo-report]', this.reportButton],
      ['[data-rename-pseudo-report-feedback]', this.reportFeedbackElement],
    ]
      .filter(([, element]) => !element)
      .map(([selector]) => selector);
    if (missing.length > 0) {
      throw new Error('RenamePseudoDialog markup is incomplete, missing: ' + missing.join(', ') + '.');
    }

    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit();
    });
    [...this.cancelButtons, ...this.closeButtons].forEach((button) => {
      button.addEventListener('click', () => this.close());
    });
    if (this.reportButton) {
      this.reportButton.addEventListener('click', () => void this.sendPseudoReport());
    }
    this.input.addEventListener('input', () => this.setError(null));
    // The backdrop, `Escape`, the focus trap and the focus restore come from `Modal`: this
    // dialog only says which box is its overlay and which one is its dialog.
    this.attach({
      root: this.modal,
      dialog: this.modal.querySelector('.modal__dialog') ?? this.modal,
    });

    this.isBound = true;
    return true;
  }

  /**
   * Opens the dialog for one refusal.
   *
   * @param {object} [options] - Opening options.
   * @param {'taken'|'reserved'|'invalid'|'short'} [options.reason='taken'] - Why the publication was refused.
   * @param {(() => Promise<unknown>|unknown)|null} [options.onConfirm=null] - Called once the new
   *   pseudo is stored: the caller re-sends the card there.
   * @param {(() => void)|null} [options.onCancel=null] - Called when the dialog is closed without
   *   a successful retry.
   * @returns {Promise<void>} Resolves once the dialog is on screen.
   */
  async open({ reason = 'taken', onConfirm = null, onCancel = null } = {}) {
    if (!this.bind()) return;

    const reasons = ['taken', 'reserved', 'invalid', 'short'];
    this.reason = reasons.includes(reason) ? reason : 'taken';
    this.onConfirm = typeof onConfirm === 'function' ? onConfirm : null;
    this.onCancel = typeof onCancel === 'function' ? onCancel : null;
    this.setBusy(false);
    this.setError(null);
    if (this.reasonElement) {
      const reasonKey = {
        invalid: 'social.rename.reason.invalid',
        reserved: 'social.rename.reason.reserved',
        short: 'social.rename.reason.short',
        taken: 'social.rename.reason.taken',
      };
      this.reasonElement.textContent = i18n.t(reasonKey[this.reason]);
    }

    // Only a reserved (banned) pseudo can be derogated: the report button is offered there.
    this.attemptedName = '';
    this.isReporting = false;
    this.setReportFeedback(null);
    if (this.reportBlock) this.reportBlock.hidden = this.reason !== 'reserved';
    if (this.reportButton) {
      this.reportButton.disabled = false;
      this.reportButton.textContent = i18n.t('social.rename.report');
    }

    // The field starts on the current pseudo: the player usually only needs to change one word,
    // and seeing the refused name is what tells them which account they are fighting for.
    this.input.value = '';
    this.cancelled = false;
    super.open({ initialFocus: this.input });
    try {
      const profile = await profileManager.getProfile();
      this.attemptedName = typeof profile?.name === 'string' ? profile.name : '';
      this.input.value = this.attemptedName;
    } catch (error) {
      console.warn('[RenamePseudoDialog] The current pseudo could not be read.', error);
    }
    this.input.select();
  }

  /**
   * Builds and sends a state report about the refused pseudo.
   *
   * The note names the attempted pseudo (`tentative pseudo "..."`): the administrator reads it in
   * the report list and adds the pseudo to `derogated_usernames` of the worker's `bans.json` when
   * the block is a mistake. One click sends everything, no dialog and no typed note.
   *
   * @returns {Promise<void>} Resolves once the answer is displayed (or the failure announced).
   */
  async sendPseudoReport() {
    if (this.isReporting || !this.reportButton) return;
    const name = this.attemptedName || this.input?.value.trim() || '';
    if (name === '') return;

    this.isReporting = true;
    this.reportButton.disabled = true;
    this.reportButton.textContent = i18n.t('social.rename.reportSending');
    this.setReportFeedback(null);
    try {
      const answer = await reportManager.sendStateReport(`tentative pseudo "${name}"`);
      this.setReportFeedback(i18n.t('social.rename.reportSent', { code: answer.code }), 'info');
    } catch (error) {
      console.error('[RenamePseudoDialog] The refusal report could not be sent.', error);
      this.setReportFeedback(i18n.t('social.rename.reportFailed'), 'error');
    } finally {
      this.isReporting = false;
      this.reportButton.disabled = false;
      this.reportButton.textContent = i18n.t('social.rename.report');
    }
  }

  /**
   * Writes (or clears) the answer of the refusal report under its button.
   *
   * @param {string|null} message - Text to display, or null to clear it.
   * @param {'info'|'error'} [tone='info'] - Tone of the line.
   * @returns {void}
   */
  setReportFeedback(message, tone = 'info') {
    const element = this.reportFeedbackElement;
    if (!element) return;
    element.hidden = !message;
    element.textContent = message ?? '';
    if (message) element.dataset.tone = tone;
    else element.removeAttribute('data-tone');
  }

  /**
   * Stores the typed pseudo, then lets the caller re-send the card.
   *
   * @returns {Promise<void>} Resolves once the attempt finished (successfully or not).
   */
  async submit() {
    if (this.isBusy || !this.isBound || !this.input) return;
    const name = this.input.value.trim();
    if (name === '') {
      this.setError('social.rename.required');
      this.input.focus();
      return;
    }
    // The publication refuses a pseudo shorter than `SOCIAL_USERNAME_MIN_LENGTH`: saying it here
    // saves a round trip, and the player reads the rule under the field they are typing in.
    if (name.length < SOCIAL_USERNAME_MIN_LENGTH) {
      this.setError('social.rename.tooShort');
      this.input.focus();
      return;
    }
    if (!isPseudoFormatValid(name)) {
      this.setError('social.rename.invalid');
      this.input.focus();
      return;
    }

    this.setBusy(true);
    this.setError(null);
    try {
      // The reserved-name rule lives in the profile manager: this dialog must not re-implement it,
      // otherwise a change of `settings/blockednames.json` would only reach one of the two screens.
      await profileManager.setIdentity({ name });
      if (this.onConfirm) await this.onConfirm();
      this.finish();
    } catch (error) {
      this.setError(this.resolveErrorKey(error));
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Maps a failure of the retry to the one-line message shown under the field.
   *
   * @param {unknown} error - Error thrown by the profile write or by the publication.
   * @returns {string} An i18n key.
   */
  resolveErrorKey(error) {
    if (error instanceof ProfileError) {
      if (error.code === PROFILE_ERROR_CODES.RESERVED_NAME) return 'social.rename.reserved';
      if (error.code === PROFILE_ERROR_CODES.INVALID_NAME) return 'social.rename.invalid';
      return getProfileErrorMessageKey(error);
    }
    if (error instanceof SocialError) {
      if (error.code === SOCIAL_ERROR_CODES.USERNAME_TAKEN) return 'social.rename.taken';
      if (error.code === SOCIAL_ERROR_CODES.RESERVED_USERNAME) return 'social.rename.reserved';
      if (error.code === SOCIAL_ERROR_CODES.INVALID_USERNAME) return 'social.rename.invalid';
      if (error.code === SOCIAL_ERROR_CODES.USERNAME_TOO_SHORT) return 'social.rename.tooShort';
      return getSocialErrorMessageKey(error);
    }
    console.error('[RenamePseudoDialog] The publication could not be retried.', error);
    return 'social.rename.failed';
  }

  /**
   * Closes the dialog after a successful retry, without calling `onCancel`.
   *
   * @returns {void}
   */
  finish() {
    if (!this.isOpen()) return;
    this.cancelled = false;
    super.close();
  }

  /**
   * Reports an abandoned publication once the dialog is hidden.
   *
   * A retry that succeeded cleared `cancelled`, so only a real dismissal calls `onCancel`.
   *
   * @returns {void}
   */
  handleClose() {
    this.setError(null);
    this.setBusy(false);
    this.setReportFeedback(null);
    this.isReporting = false;
    this.attemptedName = '';
    const cancel = this.cancelled ? this.onCancel : null;
    this.cancelled = false;
    this.onConfirm = null;
    this.onCancel = null;
    if (cancel) cancel();
  }

  /**
   * Closes the dialog and reports the abandoned publication.
   *
   * @returns {void}
   */
  close() {
    if (!this.isOpen()) return;
    this.cancelled = true;
    super.close();
  }

  /**
   * Writes (or clears) the one-line message under the field.
   *
   * @param {string|null} key - i18n key, or null to clear it.
   * @returns {void}
   */
  setError(key) {
    if (!this.errorElement) return;
    if (!key) {
      this.errorElement.hidden = true;
      this.errorElement.textContent = '';
      this.errorElement.removeAttribute('data-tone');
      return;
    }
    this.errorElement.hidden = false;
    this.errorElement.textContent = i18n.t(key);
    this.errorElement.dataset.tone = 'error';
  }

  /**
   * Freezes the dialog while a retry runs: one publication at a time.
   *
   * @param {boolean} value - True while the request runs.
   * @returns {void}
   */
  setBusy(value) {
    this.isBusy = Boolean(value);
    if (this.submitButton) this.submitButton.disabled = this.isBusy;
    if (this.form) this.form.toggleAttribute('aria-busy', this.isBusy);
  }
}

/** Shared instance: one dialog for every screen that publishes a trainer card. */
export const renamePseudoDialog = new RenamePseudoDialog();

export default renamePseudoDialog;
