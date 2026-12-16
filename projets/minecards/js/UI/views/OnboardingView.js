/**
 * OnboardingView - First-launch screen: create a local save or import a `.save` file.
 *
 * Reference: `.docs/main.md` section 3.A and `.docs/steps/1.md` point 8.
 *
 * The view is displayed only when `AccountManager.hasAccount()` is false. While it is shown,
 * the application header and the bottom navigation stay hidden: the body carries the
 * `is-onboarding` class, which `css/base.css` uses to hide both bars.
 *
 * IDENTITY STEP
 *   "Créer une nouvelle sauvegarde" first opens an identity step instead of writing the save at
 *   once: the avatars the default catalogue unlocks from the first launch (`getOnboardingAvatars()`)
 *   and the pseudo, refused when it contains a word of `settings/blockednames.json` or when the
 *   worker's `/lookup` already answers it. "Créer mon compte" stores both with the account;
 *   "Choisir plus tard" creates the save with an empty profile, exactly like the old one-tap flow.
 *
 * Import (step 6): `SaveFile.importFromFile()` decodes, validates and writes the whole save
 * (UUID included), then reloads the page. No confirmation is asked here: without an account
 * there is nothing to lose. The settings view, which replaces an existing account, asks for one.
 */

import { EVENTS } from '../../utils/EventBus.js';
import i18n from '../../utils/I18n.js';
import accountManager from '../../business/AccountManager.js';
import profileIconManager from '../../business/ProfileIconManager.js';
import profileManager, { PROFILE_NAME_MAX_LENGTH } from '../../business/ProfileManager.js';
import socialManager from '../../business/SocialManager.js';
import { findReservedName } from '../../business/ReservedNamesManager.js';
import { isPseudoFormatValid } from '../../business/PseudoRules.js';
import { saveFile, getSaveErrorMessageKey, SAVE_EXTENSION } from '../../classes/SaveFile.js';
import saveSyncManager, {
  formatSyncTimestamp,
  getSaveSyncErrorMessageKey,
  normalizeSyncAuthCode,
} from '../../business/SaveSyncManager.js';
import { hasPendingRedeem } from '../../utils/DeepLink.js';
import View from './View.js';

/** Name of the view section, matching `data-view="onboarding"` in `index.html`. */
export const ONBOARDING_VIEW_NAME = 'onboarding';

/** Body class hiding the header and the bottom navigation during onboarding. */
export const BODY_ONBOARDING_CLASS = 'is-onboarding';

/**
 * Avatars every account owns from the first launch.
 *
 * They are the default catalogue entries without a `requiredLevel` nor a `price`, except the
 * `defaultProfile` one (the game logo, not an avatar): nothing is copied here, so an icon added
 * to `settings/default_profile_icons.json` reaches the identity step without a code change. The
 * catalogue order is kept.
 *
 * The rest of the catalogue stays on the profile page, where the levels and the prices are known.
 *
 * @returns {Promise<Array<{name: string, icon: string}>>} The unlocked avatars.
 * @throws {Error} When the catalogue cannot be read.
 */
export async function getOnboardingAvatars() {
  const { default: icons } = await profileIconManager.loadCatalog();
  return icons
    .filter((icon) => icon.requiredLevel === 0 && icon.price === 0 && !icon.defaultProfile)
    .map((icon) => ({ name: icon.name, icon: icon.file }));
}

export class OnboardingView extends View {
  /**
   * @param {HTMLElement} rootElement - The onboarding `<section>`.
   * @param {object} [options] - View options.
   * @param {() => (void|Promise<void>)} [options.onAccountCreated=null] - Called after a
   *   successful account creation so the application can switch to its main UI.
   */
  constructor(rootElement, { onAccountCreated = null } = {}) {
    super('OnboardingView');
    if (!rootElement || typeof rootElement.querySelector !== 'function') {
      throw new TypeError('OnboardingView requires the onboarding section element.');
    }

    this.root = rootElement;
    this.onAccountCreated = onAccountCreated;

    this.createButton = this.root.querySelector('[data-onboarding-action="create"]');
    this.importButton = this.root.querySelector('[data-onboarding-action="import"]');
    this.fileInput = this.root.querySelector('[data-onboarding-file]');
    this.onlineButton = this.root.querySelector('[data-onboarding-action="online"]');
    this.onlineModal = this.root.querySelector('[data-onboarding-online-modal]');
    this.onlineTitle = this.root.querySelector('[data-onboarding-online-title]');
    this.onlineHelp = this.root.querySelector('[data-onboarding-online-help]');
    this.onlineForm = this.root.querySelector('[data-onboarding-online-form]');
    this.onlineUuidLabel = this.root.querySelector('[data-onboarding-online-uuid-label]');
    this.onlineCodeLabel = this.root.querySelector('[data-onboarding-online-code-label]');
    this.onlineUuidInput = this.root.querySelector('[data-onboarding-online-uuid]');
    this.onlineCodeInput = this.root.querySelector('[data-onboarding-online-code]');
    this.onlineFeedback = this.root.querySelector('[data-onboarding-online-feedback]');
    this.onlineClose = this.root.querySelector('[data-onboarding-online-close]');
    this.onlineCancel = this.root.querySelector('[data-onboarding-online-cancel]');
    this.onlineConfirm = this.root.querySelector('[data-onboarding-online-confirm]');
    this.languageContainer = this.root.querySelector('[data-onboarding-languages]');
    this.feedbackElement = this.root.querySelector('[data-onboarding-feedback]');
    this.pendingElement = this.root.querySelector('[data-onboarding-pending]');
    this.mainActions = this.root.querySelector('[data-onboarding-main-actions]');
    this.identityPanel = this.root.querySelector('[data-onboarding-identity]');
    this.identityNameInput = this.root.querySelector('[data-onboarding-pseudo]');
    this.identityFeedback = this.root.querySelector('[data-onboarding-identity-feedback]');
    this.identitySubmit = this.root.querySelector('[data-onboarding-action="confirm"]');
    this.identityLater = this.root.querySelector('[data-onboarding-action="later"]');
    this.avatarContainer = this.root.querySelector('[data-onboarding-avatars]');
    /** @type {HTMLElement[]} Buttons of the identity step, built from the catalogue. */
    this.avatarButtons = [];

    this.assertMarkup();

    /** @type {Map<string, HTMLElement>} Language buttons, keyed by language code. */
    this.languageButtons = new Map();
    /** @type {boolean} Guards against double taps while an account is being created. */
    this.isBusy = false;
    /** @type {{uuid: string, authCode: string}|null} Credentials typed in the online dialog. */
    this.onlineCredentials = null;
    /** @type {'form'|'confirm'} Step of the online dialog. */
    this.onlineStep = 'form';
    /** @type {string|null} Server date of the save the dialog offers to load. */
    this.onlineSavedAt = null;
    /**
     * The two inline messages, one entry per place. The stored `key` is re-rendered on
     * `LANG_CHANGED`, so no caller has to translate its own message.
     * @type {Record<'main'|'identity', {element: HTMLElement, key: string|null,
     *   tone: 'info'|'error'}>}
     */
    this.messages = {
      main: { element: this.feedbackElement, key: null, tone: 'info' },
      identity: { element: this.identityFeedback, key: null, tone: 'info' },
    };
    /** @type {string} Path of the avatar chosen on the identity step ('' when none is offered). */
    this.selectedIcon = '';
  }

  /**
   * Verifies that the markup matches the contract expected by this view.
   *
   * @returns {void}
   * @throws {Error} When a required element is missing from `index.html`.
   */
  assertMarkup() {
    this.requireMarkup([
      ['data-onboarding-action="create"', this.createButton],
      ['data-onboarding-action="import"', this.importButton],
      ['data-onboarding-action="online"', this.onlineButton],
      ['data-onboarding-online-modal', this.onlineModal],
      ['data-onboarding-online-title', this.onlineTitle],
      ['data-onboarding-online-help', this.onlineHelp],
      ['data-onboarding-online-form', this.onlineForm],
      ['data-onboarding-online-uuid-label', this.onlineUuidLabel],
      ['data-onboarding-online-code-label', this.onlineCodeLabel],
      ['data-onboarding-online-uuid', this.onlineUuidInput],
      ['data-onboarding-online-code', this.onlineCodeInput],
      ['data-onboarding-online-feedback', this.onlineFeedback],
      ['data-onboarding-online-close', this.onlineClose],
      ['data-onboarding-online-cancel', this.onlineCancel],
      ['data-onboarding-online-confirm', this.onlineConfirm],
      ['data-onboarding-file', this.fileInput],
      ['data-onboarding-languages', this.languageContainer],
      ['data-onboarding-feedback', this.feedbackElement],
      ['data-onboarding-pending', this.pendingElement],
      ['data-onboarding-main-actions', this.mainActions],
      ['data-onboarding-identity', this.identityPanel],
      ['data-onboarding-pseudo', this.identityNameInput],
      ['data-onboarding-identity-feedback', this.identityFeedback],
      ['data-onboarding-action="confirm"', this.identitySubmit],
      ['data-onboarding-action="later"', this.identityLater],
      ['data-onboarding-avatars', this.avatarContainer],
    ]);
  }

  /**
   * Builds the language selector and binds every interaction.
   *
   * @returns {Promise<void>} Resolves once the selector is rendered.
   * @throws {Error} When the language list cannot be loaded.
   */
  async init() {
    await this.renderLanguageSelector();
    this.bindEvents();
    this.subscribe(EVENTS.LANG_CHANGED, () => this.refreshFeedback());
    this.syncLanguageButtons();
    this.renderPendingNotice();
  }

  /**
   * Shows the neutral notice explaining that a `?Redeem=` code is waiting for the account.
   *
   * The code itself is never displayed: the banner only tells the player that it will be checked
   * after the save is created or imported (step 10 point 4.2).
   *
   * @returns {void}
   */
  renderPendingNotice() {
    this.pendingElement.hidden = !hasPendingRedeem();
  }

  /**
   * Renders one button per language declared in `config.json`.
   *
   * @returns {Promise<void>} Resolves once the buttons exist.
   * @throws {Error} When `config.json` cannot be loaded.
   */
  async renderLanguageSelector() {
    const options = await i18n.getLanguageOptions();
    this.languageContainer.textContent = '';
    this.languageButtons.clear();

    options.forEach(({ code, label }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lang-switch__option';
      button.dataset.lang = code;
      button.textContent = label;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => this.handleLanguageChange(code));
      this.languageContainer.appendChild(button);
      this.languageButtons.set(code, button);
    });
  }

  /**
   * Reflects the active language on the selector buttons.
   *
   * @returns {void}
   */
  syncLanguageButtons() {
    const current = i18n.getLang();
    this.languageButtons.forEach((button, code) => {
      const isActive = code === current;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
  }

  /**
   * Attaches every DOM listener (registration is tracked for `destroy()`).
   *
   * @returns {void}
   */
  bindEvents() {
    this.listen(this.createButton, 'click', () => void this.openIdentityStep());
    this.listen(this.identitySubmit, 'click', () => this.handleIdentitySubmit());
    this.listen(this.identityLater, 'click', () => this.handleCreateLater());
    // Enter in the pseudo field is the keyboard equivalent of "Créer mon compte"; an IME
    // composition confirms its candidate, it does not validate the form.
    this.listen(this.identityNameInput, 'keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      this.handleIdentitySubmit();
    });
    this.listen(this.importButton, 'click', () => this.handleImportClick());
    this.listen(this.fileInput, 'change', (event) => this.handleFileSelected(event));
    this.listen(this.onlineButton, 'click', () => this.openOnlineModal());
    this.listen(this.onlineClose, 'click', () => this.closeOnlineModal());
    this.listen(this.onlineCancel, 'click', () => this.closeOnlineModal());
    this.listen(this.onlineConfirm, 'click', () => this.handleOnlineConfirm());
    this.listen(this.onlineModal, 'click', (event) => {
      if (event?.target === this.onlineModal) {
        this.closeOnlineModal();
      }
    });
  }

  /**
   * Displays the onboarding screen and hides the app chrome (header and bottom navigation).
   *
   * @returns {void}
   */
  show() {
    console.info('[OnboardingView] Showing the onboarding screen.');
    document.body.classList.add(BODY_ONBOARDING_CLASS);
    this.root.classList.add('is-active');
    this.root.setAttribute('aria-hidden', 'false');
  }

  /**
   * Hides the onboarding screen and restores the app chrome.
   *
   * @returns {void}
   */
  hide() {
    document.body.classList.remove(BODY_ONBOARDING_CLASS);
    this.root.classList.remove('is-active');
    this.root.setAttribute('aria-hidden', 'true');
  }

  /**
   * Switches the language at runtime (no reload) and keeps the selector in sync.
   *
   * The language is only persisted in `user_state["settings"]` once the account exists;
   * `AccountManager.createAccount()` reads the language applied here.
   *
   * @param {string} code - Language code of the clicked button.
   * @returns {Promise<void>} Resolves once the language has been applied.
   */
  async handleLanguageChange(code) {
    if (this.isBusy || code === i18n.getLang()) return;

    this.setBusy(true);
    try {
      await i18n.setLang(code);
    } catch (error) {
      console.error('[OnboardingView] Unable to switch the language.', error);
      this.setFeedback('error.unexpected', 'error');
    } finally {
      this.setBusy(false);
      this.syncLanguageButtons();
    }
  }

  /**
   * Replaces the main onboarding actions with the identity step (avatar + pseudo).
   *
   * @returns {Promise<void>} Resolves once the avatars are on screen.
   */
  async openIdentityStep() {
    if (this.isBusy) return;
    this.setFeedback(null);
    this.setIdentityFeedback(null);
    this.mainActions.hidden = true;
    this.identityPanel.hidden = false;
    // The field takes the focus before the catalogue is read: a slow (or failed) read must never
    // leave the player in a step they cannot type in.
    this.identityNameInput.focus();
    await this.renderAvatars();
  }

  /**
   * Builds one button per avatar the catalogue unlocks from the first launch, once.
   *
   * A catalogue that cannot be read leaves the step usable: the pseudo is still stored, with no
   * avatar, exactly like "Choisir plus tard".
   *
   * @returns {Promise<void>} Resolves once the buttons exist (or the failure is reported).
   */
  async renderAvatars() {
    if (this.avatarButtons.length > 0) return;

    let avatars = [];
    try {
      avatars = await getOnboardingAvatars();
    } catch (error) {
      console.warn('[OnboardingView] The avatar catalogue could not be read.', error);
    }

    const buttons = avatars.map((avatar) => this.buildAvatarButton(avatar));
    this.avatarContainer.replaceChildren(...buttons);
    this.avatarButtons = buttons;
    buttons.forEach((button) => {
      this.listen(button, 'click', () => this.selectAvatar(button.dataset.onboardingAvatar));
    });
    this.selectedIcon = avatars[0]?.icon ?? '';
    this.syncAvatarButtons();
  }

  /**
   * Builds the button of one avatar: the catalogue image, its name, and its pressed state.
   *
   * @param {{name: string, icon: string}} avatar - Catalogue entry.
   * @returns {HTMLButtonElement} The button, not yet bound.
   */
  buildAvatarButton(avatar) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'onboarding__avatar';
    // The path is the value the profile stores, so the button carries no derived id.
    button.dataset.onboardingAvatar = avatar.icon;
    button.setAttribute('aria-pressed', 'false');

    const image = document.createElement('img');
    image.src = avatar.icon;
    image.alt = avatar.name;
    image.width = 72;
    image.height = 72;

    const label = document.createElement('span');
    label.textContent = avatar.name;

    button.append(image, label);
    return button;
  }

  /**
   * Wears one of the avatars offered by the identity step.
   *
   * @param {string} icon - Catalogue path of the avatar.
   * @returns {void}
   */
  selectAvatar(icon) {
    const known = this.avatarButtons.some((button) => button.dataset.onboardingAvatar === icon);
    if (this.isBusy || !known) return;
    this.selectedIcon = icon;
    this.syncAvatarButtons();
  }

  /**
   * Reflects the chosen avatar on the buttons (active style and pressed state).
   *
   * @returns {void}
   */
  syncAvatarButtons() {
    this.avatarButtons.forEach((button) => {
      const active = this.selectedIcon !== ''
        && button.dataset.onboardingAvatar === this.selectedIcon;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  /**
   * Creates the account after checking the typed pseudo, locally and on the worker.
   *
   * The word list is the one the profile save enforces (`ReservedNamesManager`), and the online
   * check is the worker's `GET /lookup`, the route a publication already relies on. A failed
   * check leaves the step open: "Choisir plus tard" remains the way to create the save without a
   * name, never a silently unverified one.
   *
   * @returns {Promise<void>} Resolves when the flow finished (success or failure).
   */
  async handleIdentitySubmit() {
    if (this.isBusy) return;

    const name = this.identityNameInput.value.trim();
    if (name === '') {
      this.setIdentityFeedback('onboarding.identity.required', 'error');
      this.identityNameInput.focus();
      return;
    }
    if (name.length > PROFILE_NAME_MAX_LENGTH) {
      this.setIdentityFeedback('onboarding.identity.tooLong', 'error');
      this.identityNameInput.focus();
      return;
    }
    if (!isPseudoFormatValid(name)) {
      this.setIdentityFeedback('onboarding.identity.invalid', 'error');
      this.identityNameInput.focus();
      return;
    }

    await this.runCreation({ name, icon: this.selectedIcon });
  }

  /**
   * Creates the local save without an identity, like the old one-tap flow.
   *
   * @returns {Promise<void>} Resolves when the flow finished (success or failure).
   */
  async handleCreateLater() {
    await this.runCreation();
  }

  /**
   * Runs the shared creation flow: busy state, checks, account write and hand-over to the app.
   *
   * A supplied identity is checked first (reserved words, then the worker). Its write failure
   * must not strand the player: the account exists, so the application starts and the profile page
   * can set the name later.
   *
   * @param {{name: string, icon: string}|null} [identity=null] - Chosen name and avatar.
   * @returns {Promise<void>} Resolves once the application took over (or the failure is shown).
   */
  async runCreation(identity = null) {
    if (this.isBusy) return;

    this.setBusy(true, identity ? 'onboarding.identity.checking' : 'onboarding.creating');
    this.setFeedback(null);
    this.setIdentityFeedback(null);
    try {
      if (identity && !(await this.checkPseudo(identity.name))) return;
      await accountManager.createAccount();
      if (identity) await this.storeIdentity(identity);
      if (typeof this.onAccountCreated === 'function') {
        await this.onAccountCreated();
      }
    } catch (error) {
      console.error('[OnboardingView] Account creation failed.', error);
      this.setIdentityFeedback('onboarding.create.error', 'error');
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Tells whether a pseudo may be used, and shows why when it may not.
   *
   * @param {string} name - Trimmed pseudo.
   * @returns {Promise<boolean>} True when the name is free.
   */
  async checkPseudo(name) {
    if ((await findReservedName(name)) !== '') {
      this.setIdentityFeedback('onboarding.identity.reserved', 'error');
      return false;
    }
    try {
      if (await socialManager.isPseudoFree(name)) return true;
      this.setIdentityFeedback('onboarding.identity.taken', 'error');
    } catch (error) {
      console.warn('[OnboardingView] The pseudo could not be checked online.', error);
      this.setIdentityFeedback('onboarding.identity.checkFailed', 'error');
    }
    return false;
  }

  /**
   * Stores the identity of the new account, without failing the whole creation.
   *
   * @param {{name: string, icon: string}} identity - Chosen name and avatar.
   * @returns {Promise<void>} Resolves once the write was attempted.
   */
  async storeIdentity(identity) {
    try {
      await profileManager.setIdentity(identity);
    } catch (error) {
      console.error('[OnboardingView] The identity could not be stored.', error);
    }
  }

  /**
   * Opens the file picker for a `.save` import.
   *
   * The input value is reset first so picking the same file twice in a row still fires
   * a `change` event.
   *
   * @returns {void}
   */
  handleImportClick() {
    if (this.isBusy) return;
    this.fileInput.value = '';
    this.fileInput.click();
  }

  /**
   * Imports the chosen `.save` file, then restarts the application.
   *
   * `SaveFile.importFromFile()` overwrites the whole database in a single transaction and reloads
   * the page: the restored UUID, settings and quota are only applied by a fresh boot. Nothing is
   * changed when the file is refused (the transaction is aborted).
   *
   * @param {Event} event - `change` event of the file input.
   * @returns {Promise<void>} Resolves only when the import failed (the page reloads otherwise).
   */
  async handleFileSelected(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) {
      this.setFeedback('save.error.noFile', 'info');
      return;
    }

    if (!new RegExp(`${SAVE_EXTENSION.replace('.', '\\.')}$`, 'i').test(file.name)) {
      this.setFeedback('save.error.unsupportedFile', 'error');
      return;
    }

    this.setBusy(true);
    this.setFeedback('settings.save.importing', 'info');
    console.info(`[OnboardingView] Importing "${file.name}"…`);

    try {
      await saveFile.importFromFile(file);
    } catch (error) {
      console.error('[OnboardingView] The save could not be imported.', error);
      this.setFeedback(getSaveErrorMessageKey(error), 'error');
      this.setBusy(false);
    }
  }

  /**
   * Opens the online recovery dialog on its credential form.
   *
   * @returns {void}
   */
  openOnlineModal() {
    if (this.isBusy) return;
    this.onlineStep = 'form';
    this.onlineCredentials = null;
    this.onlineSavedAt = null;
    this.onlineUuidInput.value = '';
    this.onlineCodeInput.value = '';
    this.setOnlineFeedback(null);
    this.renderOnlineStep();
    this.onlineModal.hidden = false;
    this.onlineUuidInput.focus();
  }

  /**
   * Closes the online recovery dialog.
   *
   * @returns {void}
   */
  closeOnlineModal() {
    this.onlineModal.hidden = true;
    this.onlineStep = 'form';
    this.onlineCredentials = null;
    this.onlineSavedAt = null;
  }

  /**
   * Writes the dialog for its current step (credentials, then confirmation).
   *
   * @returns {void}
   */
  renderOnlineStep() {
    const isForm = this.onlineStep === 'form';
    this.onlineTitle.textContent = i18n.t(
      isForm ? 'onboarding.online.title' : 'save.sync.confirmTitle'
    );
    this.onlineHelp.textContent = i18n.t(
      isForm ? 'onboarding.online.help' : 'onboarding.online.confirmHelp'
    );
    this.onlineForm.hidden = !isForm;
    this.onlineUuidLabel.textContent = i18n.t('onboarding.online.uuid');
    this.onlineCodeLabel.textContent = i18n.t('onboarding.online.code');
    this.onlineUuidInput.placeholder = i18n.t('onboarding.online.uuidPlaceholder');
    this.onlineCodeInput.placeholder = i18n.t('onboarding.online.codePlaceholder');
    this.onlineCancel.textContent = i18n.t('settings.confirm.cancel');
    this.onlineConfirm.textContent = i18n.t(
      isForm ? 'onboarding.online.submit' : 'save.sync.load'
    );
    if (!isForm) {
      const { date, time } = formatSyncTimestamp(this.onlineSavedAt);
      this.setOnlineFeedback('save.sync.confirmBody', 'info', { date, time });
    }
  }

  /**
   * Checks the typed pair and, when the account has a save online, asks for the confirmation.
   *
   * @returns {Promise<void>} Resolves once the step changed (or the check failed).
   */
  async handleOnlineConfirm() {
    if (this.isBusy) return;

    if (this.onlineStep === 'confirm') {
      await this.loadOnlineSave();
      return;
    }

    const identifier = this.onlineUuidInput.value.trim();
    const authCode = normalizeSyncAuthCode(this.onlineCodeInput.value);
    if (!identifier || !authCode) {
      this.setOnlineFeedback('save.sync.error.invalidCredentials', 'error');
      return;
    }

    this.setBusy(true);
    this.setOnlineFeedback('save.sync.checking', 'info');
    try {
      const { exists, savedAt } = await saveSyncManager.getLastSaveDate({ identifier, authCode });
      if (!exists) {
        this.setOnlineFeedback('save.sync.none', 'info');
        return;
      }
      this.onlineCredentials = { identifier, authCode };
      this.onlineSavedAt = savedAt;
      this.onlineStep = 'confirm';
      this.renderOnlineStep();
    } catch (error) {
      console.error('[OnboardingView] The online save could not be found.', error);
      this.setOnlineFeedback(getSaveSyncErrorMessageKey(error), 'error');
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Downloads the online save and restarts the game with it.
   *
   * `SaveSyncManager.downloadLastSave()` validates the file and replaces the whole database, then
   * reloads the page: nothing is lost when the download is refused, because the import validates
   * before it writes.
   *
   * @returns {Promise<void>} Resolves only when the load failed.
   */
  async loadOnlineSave() {
    if (!this.onlineCredentials) {
      this.onlineStep = 'form';
      this.renderOnlineStep();
      return;
    }

    this.setBusy(true);
    this.setOnlineFeedback('save.sync.loading', 'info');
    try {
      await saveSyncManager.downloadLastSave(this.onlineCredentials);
    } catch (error) {
      console.error('[OnboardingView] The online save could not be loaded.', error);
      this.setOnlineFeedback(getSaveSyncErrorMessageKey(error), 'error');
      this.setBusy(false);
    }
  }

  /**
   * Displays a message in the online dialog.
   *
   * @param {string|null} key - i18n key, or null to clear the message.
   * @param {'info'|'error'} [tone='info'] - Visual tone, exposed as `data-tone`.
   * @param {object|null} [params=null] - Interpolation values.
   * @returns {void}
   */
  setOnlineFeedback(key, tone = 'info', params = null) {
    if (!key) {
      this.onlineFeedback.textContent = '';
      this.onlineFeedback.removeAttribute('data-tone');
      this.onlineFeedback.hidden = true;
      return;
    }
    this.onlineFeedback.textContent = i18n.t(key, params);
    this.onlineFeedback.dataset.tone = tone;
    this.onlineFeedback.hidden = false;
  }

  /**
   * Enables or disables the two actions (single source of truth for the busy state).
   *
   * @param {boolean} isBusy - Whether an operation is running.
   * @param {string|null} [busyKey=null] - i18n key shown on the create and identity buttons
   *   while busy (defaults to "onboarding.create").
   * @returns {void}
   */
  setBusy(isBusy, busyKey = null) {
    this.isBusy = isBusy;
    [
      this.createButton,
      this.importButton,
      this.onlineButton,
      this.identitySubmit,
      this.identityLater,
      ...this.avatarButtons,
    ].forEach((button) => {
      button.disabled = isBusy;
    });
    this.identityNameInput.disabled = isBusy;
    this.createButton.textContent = i18n.t(busyKey || 'onboarding.create');
    this.identitySubmit.textContent = i18n.t(
      isBusy && busyKey ? busyKey : 'onboarding.identity.submit'
    );
    this.root.setAttribute('aria-busy', isBusy ? 'true' : 'false');
  }

  /**
   * Displays a message under the main actions.
   *
   * @param {string|null} key - i18n key, or null to clear the message.
   * @param {'info'|'error'} [tone='info'] - Visual tone, exposed as `data-tone`.
   * @returns {void}
   */
  setFeedback(key, tone = 'info') {
    this.setMessage('main', key, tone);
  }

  /**
   * Displays a message in the identity step.
   *
   * @param {string|null} key - i18n key, or null to clear the message.
   * @param {'info'|'error'} [tone='info'] - Visual tone, exposed as `data-tone`.
   * @returns {void}
   */
  setIdentityFeedback(key, tone = 'info') {
    this.setMessage('identity', key, tone);
  }

  /**
   * Stores one inline message and renders it.
   *
   * @param {'main'|'identity'} target - Where the message belongs.
   * @param {string|null} key - i18n key, or null to clear it.
   * @param {'info'|'error'} [tone='info'] - Visual tone, ignored when clearing.
   * @returns {void}
   */
  setMessage(target, key, tone = 'info') {
    const message = this.messages[target];
    message.key = key;
    message.tone = key ? tone : 'info';
    this.renderMessage(target);
  }

  /**
   * Re-renders both inline messages (used after a language change).
   *
   * @returns {void}
   */
  refreshFeedback() {
    this.renderMessage('main');
    this.renderMessage('identity');
  }

  /**
   * Writes one stored message into its element.
   *
   * @param {'main'|'identity'} target - Message to render.
   * @returns {void}
   */
  renderMessage(target) {
    const { element, key, tone } = this.messages[target];
    if (!key) {
      element.textContent = '';
      element.removeAttribute('data-tone');
      element.hidden = true;
      return;
    }
    element.textContent = i18n.t(key);
    element.setAttribute('data-tone', tone);
    element.hidden = false;
  }
}
