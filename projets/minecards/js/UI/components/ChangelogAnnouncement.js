/**
 * ChangelogAnnouncement - the release notes of the boot and the "new version" dot.
 *
 * Reference: `js/business/ChangelogManager.js` (the state, the announced id, the unread flag),
 * `js/UI/components/ChangelogPopup.js` (the dialog), `settings/changelog.json` and
 * `js/UI/views/SettingsView.js` (the release-notes tab the dot leads to).
 *
 * WHY THIS MODULE. Three decisions used to sit in `js/app.js`: whether the newest release is due,
 * whether the player wants the dialog at all, and whether the gear of the header still carries an
 * unread dot. None of them is about the boot order; all of them are about one feature, and all of
 * them are triggered by different moments (the boot overlay is gone, a language switch, the
 * settings screen opening, the dialog being dismissed). Kept together, the rule is readable: the
 * announcement is written as ANNOUNCED before the dialog opens, and the dot is the same state read
 * the other way round.
 *
 * The dialog itself, its arrows and its dismissal belong to `ChangelogPopup`: this component only
 * decides when to hand it a version, and holds the automatic codes while it is open.
 */

import eventBus, { EVENTS } from '../../utils/EventBus.js';
import i18n from '../../utils/I18n.js';
import accountManager from '../../business/AccountManager.js';
import changelogManager from '../../business/ChangelogManager.js';
import autoClaimManager from '../../business/AutoClaimManager.js';
import changelogPopup from './ChangelogPopup.js';
import { SETTINGS_VIEW_NAME } from '../views/SettingsView.js';

/**
 * Selector of the settings button of the header, and of the dot that announces an unread release
 * note on it.
 */
const SETTINGS_NAV_SELECTOR = '[data-nav-target="settings"]';

/** Selector of the "new version" dot inside the settings button. */
const SETTINGS_BADGE_SELECTOR = '[data-settings-badge]';

/**
 * The release notes announcement and the dot of the settings button.
 */
export class ChangelogAnnouncement {
  /**
   * @param {object} [host] - What the component does not own.
   * @param {(tab: string) => void} [host.openSettings] - Opens the settings screen on one tab.
   * @param {() => boolean} [host.isCreatedThisSession] - True when the account was created now.
   */
  constructor(host = {}) {
    /** @type {object} Application callbacks. */
    this.host = host && typeof host === 'object' ? host : {};
    /** @type {boolean} True once the dot follows the page. */
    this.badgeBound = false;
  }

  /**
   * Wires the dot of the settings button.
   *
   * The settings screen is where the notes are READ in full, so opening it is what clears the dot;
   * a language switch rebuilds the label and the tooltip of the button like the rest of the bar.
   *
   * @returns {void}
   */
  init() {
    if (this.badgeBound) return;
    const button = document.querySelector(SETTINGS_NAV_SELECTOR);
    if (!button) {
      console.warn('[ChangelogAnnouncement] The settings destination is missing from index.html.');
      return;
    }
    this.badgeBound = true;
    eventBus.on(EVENTS.VIEW_CHANGED, (payload) => {
      if (payload?.view === SETTINGS_VIEW_NAME) void this.markRead();
    });
    eventBus.on(EVENTS.LANG_CHANGED, () => void this.refreshBadge());
  }

  /**
   * Announces the newest release on the first launch of that version.
   *
   * Only an EXISTING save sees it (the onboarding path records the version without a dialog), and
   * only once per version: `ChangelogManager` keeps the highest announced id in
   * `user_state["changelogAnnounced"]`, which is written BEFORE the dialog opens so a reload in
   * the middle of it cannot announce the same version twice.
   *
   * @returns {Promise<void>} Resolves once the dialog was dismissed (or skipped).
   */
  async startAnnouncement() {
    const state = await changelogManager.getAnnouncementState();
    if (!state.latest) return;

    if (this.host.isCreatedThisSession?.()) {
      await changelogManager.markAnnounced(state.latest.id);
      return;
    }
    if (!state.due) return;

    // The switch of the release-notes tab silences the dialog, but the version is recorded anyway:
    // turning it back on later announces the NEXT release instead of the whole backlog.
    if (!(await this.isAnnouncementEnabled())) {
      await changelogManager.markAnnounced(state.latest.id);
      return;
    }

    await changelogManager.markAnnounced(state.latest.id);
    // A dialog owns the screen: the automatic codes wait for it, like they wait for an extension
    // announcement or an expired currency.
    autoClaimManager.hold('changelog-popup');
    try {
      await changelogPopup.show(state.latest, {
        versions: state.versions,
        onOpenChangelog: () => this.openFullChangelog(),
      });
    } catch (error) {
      console.warn('[ChangelogAnnouncement] The release notes could not be announced.', error);
    } finally {
      autoClaimManager.release('changelog-popup');
    }
  }

  /**
   * Reads the "new version" dialog preference.
   *
   * The default is ON (`settings.announceChangelog`), so a save written before the switch existed
   * keeps seeing the dialog. An unreadable settings store fails open: showing the notes once more
   * is harmless, silently swallowing a release is not.
   *
   * @returns {Promise<boolean>} True when the dialog may open.
   */
  async isAnnouncementEnabled() {
    try {
      const settings = await accountManager.getSettings();
      return settings.announceChangelog !== false;
    } catch (error) {
      console.warn('[ChangelogAnnouncement] The release-notes preference could not be read.', error);
      return true;
    }
  }

  /**
   * Brings the full changelog forward: the settings screen, on its release-notes section.
   *
   * The router shows the settings view and the view selects its own section, so the player lands
   * on the whole history without having to look for the tab. Opening the screen also marks the
   * version as read, which is what clears the dot of the settings button.
   *
   * @returns {void}
   */
  openFullChangelog() {
    this.host.openSettings?.('more');
  }

  /**
   * Remembers the newest release note as read and clears the dot.
   *
   * @returns {Promise<void>} Resolves once the badge is refreshed.
   */
  async markRead() {
    try {
      const { latest } = await changelogManager.getUnreadState();
      if (latest) await changelogManager.markSeen(latest.id);
    } catch (error) {
      console.warn('[ChangelogAnnouncement] The read version of the release notes could not be saved.', error);
    }
    await this.refreshBadge();
  }

  /**
   * Lights (or clears) the dot that announces an unread release note.
   *
   * @returns {Promise<void>} Resolves once the button is refreshed.
   */
  async refreshBadge() {
    const button = document.querySelector(SETTINGS_NAV_SELECTOR);
    const badge = button?.querySelector(SETTINGS_BADGE_SELECTOR);
    if (!button || !badge) return;

    let unread = false;
    try {
      unread = (await changelogManager.getUnreadState()).unread;
    } catch (error) {
      console.warn('[ChangelogAnnouncement] The release notes could not be checked.', error);
    }

    badge.hidden = !unread;
    // The button is the gear of the header: the "new version" part only exists as a dot, so it is
    // spelled out in the accessible name.
    if (unread) {
      button.setAttribute('aria-label', i18n.t('nav.settings.newVersion'));
    } else {
      button.removeAttribute('aria-label');
    }
  }
}

/** Shared announcement: one dot, one dialog. */
export default ChangelogAnnouncement;
