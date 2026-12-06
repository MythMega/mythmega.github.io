/**
 * HeaderView - the application bar at the top of every screen.
 *
 * Reference: `css/base.css` (`.app-header`), `index.html` (the bar itself),
 * `js/utils/DateSyncManager.js` (the trusted clock), `js/utils/ThemeIcons.js` (the two inks of the
 * counters) and `js/UI/components/AppMenu.js` (the menu that carries what the bar drops).
 *
 * WHY THIS MODULE. The bar lived in `js/app.js`, mixed with the boot, the router and the views:
 * about 500 lines of rendering for the avatar, the level ring, the pseudo, the clock, the three
 * counters and the measurement that drops what no longer fits. It reads the store only to paint,
 * decides nothing about the account, and the application needs three calls on it: `init()` (the
 * subscriptions), a `refresh*()` per value of the boot over the still-covered screen, and `reset()`
 * when an account leaves. Everything the bar does NOT own - the connection pill, the daily chapter
 * rollover, the account reset, the quest walkthrough - is reached through the host callbacks it is
 * built with, so those dependencies stay visible in one place instead of being implicit `this.`
 * calls into the application object.
 *
 * ONE ROW, NEVER WRAPPING. The bar is a single row (`css/base.css`), so "not wide enough" is the
 * overflow of that row. `bindCompaction()` measures it and drops what the floating menu can carry
 * (the clock first, then the actions), because no media query can know the length of a pseudo or
 * the number of digits of a counter.
 */

import eventBus, { EVENTS } from '../../utils/EventBus.js';
import i18n from '../../utils/I18n.js';
import { applyThemeIcons } from '../../utils/ThemeIcons.js';
import { formatCompactNumber } from '../../utils/CompactNumber.js';
import profileManager from '../../business/ProfileManager.js';
import sparksManager from '../../business/SparksManager.js';
import tradeManager, { TRADE_MAX_ENDER_EYES } from '../../business/TradeManager.js';
import likesManager from '../../business/LikesManager.js';

/** Pseudo the header shows until the player chose one. */
const DEFAULT_PLAYER_NAME = 'Steve';

/** Selector of the Sparks balance of the header. */
const HEADER_SPARKS_SELECTORS = Object.freeze({
  VALUE: '[data-header-sparks-value]',
});

/** Selector of the Ender Eyes balance of the header (the trade currency). */
const HEADER_ENDER_EYES_SELECTORS = Object.freeze({
  VALUE: '[data-header-ender-eyes-value]',
});

/** Selectors of the like counter of the header (hidden until an authenticated read succeeds). */
const HEADER_LIKES_SELECTORS = Object.freeze({
  WIDGET: '[data-header-likes]',
  TRACK: '[data-header-likes-track]',
});

/** Longest roll of the like counter, in steps: above it the new number is simply written. */
const HEADER_LIKES_MAX_ROLL = 10;

/** Selectors of the identity of the header: the avatar, the level on its corner and its ring. */
const HEADER_IDENTITY_SELECTORS = Object.freeze({
  ROOT: '[data-header-identity]',
  AVATAR: '[data-header-avatar]',
  IMAGE: '[data-header-avatar-image]',
  INITIAL: '[data-header-avatar-initial]',
  LEVEL: '[data-header-avatar-level]',
  LABEL: '[data-header-identity-label]',
});

/** Selector of the pseudo of the header, right of the avatar (see `css/base.css`). */
const HEADER_PLAYER_SELECTOR = '[data-header-player]';

/** Selector of the application bar, whose width decides what it can still show. */
const HEADER_SELECTOR = '.app-header';

/** Selector of the row of chips of the bar, the part that must never wrap. */
const HEADER_STATS_SELECTOR = '.app-header__stats';

/**
 * The bar of the application, and the only code that writes in it.
 */
export class HeaderView {
  /**
   * @param {object} [host] - What the bar does not own and calls back into.
   * @param {(online: boolean|undefined) => void} [host.onConnectionStatus] - Connection pill.
   * @param {(payload: object) => void} [host.onNewUtcDay] - Daily chapter rollover at midnight.
   * @param {() => void} [host.onAccountRemoved] - The account was reset: the app releases the rest.
   * @param {(payload: object) => void} [host.onSaveImported] - A save replaced the account.
   * @param {(payload: object) => void} [host.onQuestGuide] - Walk the player to a quest.
   */
  constructor(host = {}) {
    /** @type {object} Application callbacks of the parts the bar only triggers. */
    this.host = host && typeof host === 'object' ? host : {};
    /** @type {boolean} True once the bar follows the events. */
    this.bound = false;
    /** @type {boolean} True once the identity follows the level and the profile. */
    this.identityBound = false;
    /** @type {boolean} True once the bar measures its own width. */
    this.compactionBound = false;
    /** @type {HTMLElement|null} The bar measured by `updateCompaction()`. */
    this.headerElement = null;
    /** @type {number|null} Pending measurement, one animation frame. */
    this.compactionFrame = null;
    /** @type {object|null} Level returned by the last trophy pass (`{level, progress, …}`). */
    this.levelSnapshot = null;
    /** @type {number} Level shown by the identity of the header (the number under the avatar). */
    this.level = 1;
    /** @type {number|null} Last likes written, `null` before the first successful read. */
    this.likes = null;
    /** @type {number|null} Pending frame of the roll of the like counter. */
    this.likesFrame = null;
  }

  /**
   * Subscribes the bar and its identity to the events they follow.
   *
   * Called once, before the time synchronization, so the very first `CLOCK_TICK` emission is
   * already displayed. Step 2 emits `CONNECTION_STATUS` and `CLOCK_TICK` so the header stays in
   * sync without any direct dependency between `DateSyncManager` and the bar.
   *
   * @returns {void}
   */
  init() {
    this.bindHeader();
    this.bindIdentity();
  }

  /**
   * Subscribes the bar to the values it paints, and to the account events of the host.
   *
   * @returns {void}
   */
  bindHeader() {
    if (this.bound) return;
    this.bound = true;
    // The three PNG counters of the header ship in two inks: this paints the one the stored theme
    // asks for, then follows every change of theme. The application applies the theme before this
    // runs, so the first pass already has its answer - no black icon flashes on a dark header.
    applyThemeIcons();
    eventBus.on(EVENTS.THEME_CHANGED, () => applyThemeIcons());
    eventBus.on(EVENTS.CONNECTION_STATUS, (payload) => {
      this.host.onConnectionStatus?.(payload?.online);
    });
    eventBus.on(EVENTS.CLOCK_TICK, (payload) => this.handleClockTick(payload));
    eventBus.on(EVENTS.SPARKS_UPDATED, (payload) => this.renderSparks(payload?.balance));
    eventBus.on(EVENTS.TRADES_UPDATED, (payload) => this.renderEnderEyes(payload?.balance));
    eventBus.on(EVENTS.LIKES_UPDATED, (payload) => this.renderLikes(payload?.likes));
    // The identity, the views and the clock belong to the account: the application releases them,
    // the bar only forwards the event.
    eventBus.on(EVENTS.ACCOUNT_REMOVED, () => this.host.onAccountRemoved?.());
    eventBus.on(EVENTS.SAVE_IMPORTED, (payload) => this.host.onSaveImported?.(payload));
    eventBus.on(EVENTS.QUEST_GUIDE_REQUESTED, (payload) => this.host.onQuestGuide?.(payload));
  }

  /**
   * Keeps the identity of the header in sync with the level and the profile.
   *
   * Two events carry it: `EXPERIENCE_UPDATED` (a trophy, an opening, a level-up) for the number and
   * the ring, `PROFILE_UPDATED` (a new pseudo or avatar) for the picture. Nothing polls: the header
   * changes when the player's progress does, and only then.
   *
   * @returns {void}
   */
  bindIdentity() {
    if (this.identityBound) return;
    this.identityBound = true;
    eventBus.on(EVENTS.EXPERIENCE_UPDATED, (payload) => this.renderLevel(payload?.level));
    eventBus.on(EVENTS.PROFILE_UPDATED, (payload) => {
      this.renderAvatar(payload?.profile);
      this.renderPlayer(payload?.profile);
    });
    // The label of the button is a sentence built here, so a language switch has to rebuild it.
    eventBus.on(EVENTS.LANG_CHANGED, () => this.renderIdentityLabel());
  }

  /**
   * Draws the identity of the header from the saved profile and the level of the boot pass.
   *
   * @returns {Promise<void>} Resolves once both halves are drawn (a failure only logs).
   */
  async refreshIdentity() {
    let profile = null;
    try {
      profile = await profileManager.getProfile();
    } catch (error) {
      console.warn('[HeaderView] The profile of the header could not be read.', error);
    }
    this.renderAvatar(profile);
    this.renderPlayer(profile);
    this.renderLevel(this.levelSnapshot);
  }

  /**
   * Remembers the level returned by the boot trophy pass, which `refreshIdentity()` paints.
   *
   * @param {{level?: number, progress?: number}|null} snapshot - `TrophyManager.resolveLevel()`.
   * @returns {void}
   */
  setLevel(snapshot) {
    this.levelSnapshot = snapshot ?? null;
  }

  /**
   * Writes the pseudo of the player in the header, first after the avatar.
   *
   * The wide bar reads `pseudo, clock, counters` (see `css/base.css`): the pseudo names the player
   * as soon as the game is open, and the clock follows it. A player who never chose a name is
   * `Steve`, and an account that is leaving (reset, imported save) falls back to it, so the header
   * never keeps the name of a save that is gone.
   *
   * @param {object|null} profile - Stored profile (`{name}`), or null after a reset.
   * @returns {void}
   */
  renderPlayer(profile) {
    const player = document.querySelector(HEADER_PLAYER_SELECTOR);
    if (!player) return;
    const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
    player.textContent = name === '' ? DEFAULT_PLAYER_NAME : name;
    player.hidden = false;
  }

  /**
   * Draws the avatar (or the initial of the pseudo) of the header.
   *
   * The picture is the same one the profile page shows: the chosen icon, or the `photo` URL of a
   * profile written by an older version. Without either, the first letter of the pseudo takes over -
   * the empty circle of a player who never picked an icon must not look like a broken image.
   *
   * @param {object|null} profile - Stored profile (`{name, icon, photo}`), or null after a reset.
   * @returns {void}
   */
  renderAvatar(profile) {
    const root = document.querySelector(HEADER_IDENTITY_SELECTORS.ROOT);
    if (!root) return;
    const image = root.querySelector(HEADER_IDENTITY_SELECTORS.IMAGE);
    const initial = root.querySelector(HEADER_IDENTITY_SELECTORS.INITIAL);
    if (!image || !initial) return;

    const icon = typeof profile?.icon === 'string' ? profile.icon.trim() : '';
    const photo = typeof profile?.photo === 'string' ? profile.photo.trim() : '';
    const path = icon !== '' ? icon : photo;
    const name = typeof profile?.name === 'string' ? profile.name : '';

    if (path !== '') {
      if (image.getAttribute('src') !== path) image.src = path;
      image.hidden = false;
      initial.hidden = true;
      image.alt = '';
    } else {
      image.hidden = true;
      initial.hidden = false;
      // Same rule as the profile page: the pseudo, or the anonymous name it falls back to.
      const display = name.trim() !== '' ? name.trim() : i18n.t('profile.anonymous');
      initial.textContent = display.slice(0, 1).toUpperCase();
    }
  }

  /**
   * Draws the level and the progress of that level around the avatar of the header.
   *
   * @param {{level?: number, progress?: number}|null} level - Value of `TrophyManager.resolveLevel()`.
   * @returns {void}
   */
  renderLevel(level) {
    const root = document.querySelector(HEADER_IDENTITY_SELECTORS.ROOT);
    if (!root) return;
    const number = root.querySelector(HEADER_IDENTITY_SELECTORS.LEVEL);
    const avatar = root.querySelector(HEADER_IDENTITY_SELECTORS.AVATAR);

    const current = Number.isInteger(level?.level) && level.level > 0 ? level.level : 1;
    this.level = current;
    if (number) number.textContent = String(current);

    // The ring is a share of a circle: it is clamped here rather than trusted, so an out-of-range
    // progress can never paint a full ring over an empty level (or wrap around the wrong way).
    const raw = Number.isFinite(level?.progress) ? level.progress : 0;
    const percent = Math.min(100, Math.max(0, raw * 100));
    if (avatar) avatar.style.setProperty('--level-progress', String(Number(percent.toFixed(2))));

    this.renderIdentityLabel();
  }

  /**
   * Writes the spoken name of the identity button ("Profil - niveau 7").
   *
   * The level is written twice in the markup (the number and this label) because the number is
   * `aria-hidden`: a screen reader would otherwise announce a lone "7" next to nothing.
   *
   * @returns {void}
   */
  renderIdentityLabel() {
    const label = document.querySelector(HEADER_IDENTITY_SELECTORS.LABEL);
    if (!label) return;
    label.textContent = i18n.t('header.identity.label', { level: this.level });
  }

  /**
   * Follows one trusted clock tick.
   *
   * `DateSyncManager` is the single one-second timer of the application: the header only watches
   * the day the tick carries, so the daily reward dot is renewed at midnight UTC.
   *
   * @param {{utc: Date, formatted: string, timeUntilReset: string}|null} payload - Tick payload.
   * @returns {void}
   */
  handleClockTick(payload) {
    this.renderClock(payload);
    if (!payload || typeof payload.formatted !== 'string') return;
    this.host.onNewUtcDay?.(payload);
  }

  /**
   * Writes the trusted UTC time in the clock of the header.
   *
   * The time comes from `DateSyncManager` only: the header runs no timer of its own, so a device
   * clock moved by the player can never change what is displayed. The seconds live in their own
   * span, which the stylesheet drops on a portrait screen (`hh:mm` there, `hh:mm:ss` on a wide
   * one). A tick without a usable time (never anchored, offline) resets the pill to `--:--`.
   *
   * @param {{utc?: Date, formatted?: string}|null} payload - `CLOCK_TICK` payload.
   * @returns {void}
   */
  renderClock(payload) {
    const clock = document.querySelector('[data-header-clock]');
    if (!clock) return;
    const time = clock.querySelector('[data-header-clock-time]');
    const seconds = clock.querySelector('[data-header-clock-seconds]');
    const formatted = typeof payload?.formatted === 'string' ? payload.formatted : '';
    const valid = /^\d{2}:\d{2}:\d{2}$/.test(formatted);
    if (time) time.textContent = valid ? formatted.slice(0, 5) : '--:--';
    if (seconds) seconds.textContent = valid ? formatted.slice(5) : ':--';
    if (valid && payload.utc instanceof Date) {
      clock.setAttribute('datetime', payload.utc.toISOString());
    } else {
      clock.removeAttribute('datetime');
    }
  }

  /**
   * Reads the Sparks balance and writes it in the header.
   *
   * The value is read once at boot, then every change goes through `SPARKS_UPDATED`, which every
   * credit and debit already publishes. The header therefore never polls the database.
   *
   * @returns {Promise<void>} Resolves once the balance was drawn (a failure only logs).
   */
  async refreshSparks() {
    try {
      this.renderSparks(await sparksManager.getBalance());
    } catch (error) {
      console.warn('[HeaderView] The Sparks balance of the header could not be read.', error);
    }
  }

  /**
   * Writes the Sparks balance in the header.
   *
   * @param {number|null|undefined} balance - Current balance, or null to clear it.
   * @returns {void}
   */
  renderSparks(balance) {
    const value = document.querySelector(HEADER_SPARKS_SELECTORS.VALUE);
    if (!value) return;
    const amount = Number.isFinite(balance) ? Math.max(0, balance) : 0;
    value.textContent = formatCompactNumber(amount, i18n.getLang());
  }

  /**
   * Reads the cached Ender Eyes balance and writes it in the header.
   *
   * The balance is owned by the worker (max 5, +1 per UTC day) and cached in `user_state["trades"]`
   * by `TradeManager`. The header therefore shows the last known value, then follows every refresh
   * through `TRADES_UPDATED`: no request is made just to paint the bar.
   *
   * @returns {Promise<void>} Resolves once the balance was drawn (a failure only logs).
   */
  async refreshEnderEyes() {
    try {
      const state = await tradeManager.getState();
      this.renderEnderEyes(state.enderEyes);
    } catch (error) {
      console.warn('[HeaderView] The Ender Eyes balance of the header could not be read.', error);
    }
  }

  /**
   * Reads the likes received (and claims the like bonus) for the header counter.
   *
   * The read is authenticated because it consumes the whole units of `bonus_from_like`: an account
   * that was never published online has no secret code, the worker refuses it, and the widget stays
   * hidden. A failure is never fatal: the rest of the header keeps working.
   *
   * @returns {Promise<void>} Resolves once the counter was drawn or hidden.
   */
  async refreshLikes() {
    try {
      // `sync()` publishes `LIKES_UPDATED`, which is what paints the counter: rendering here too
      // would rebuild the strip a second time and leave the roll translated on a single row.
      await likesManager.sync();
    } catch (error) {
      this.hideLikes();
      console.info(
        '[HeaderView] The like counter of the header is unavailable.',
        error?.message ?? error
      );
    }
  }

  /**
   * Writes the likes received in the header, rolling the number up when it grew.
   *
   * The value is never 0-hidden: once the first read succeeded the counter stays, because a player
   * without a like still has the feature. The strip of numbers only holds the steps of the roll
   * (at most `HEADER_LIKES_MAX_ROLL`); a bigger jump writes the final value directly.
   *
   * @param {number|null|undefined} likes - New count.
   * @returns {void}
   */
  renderLikes(likes) {
    const widget = document.querySelector(HEADER_LIKES_SELECTORS.WIDGET);
    const track = document.querySelector(HEADER_LIKES_SELECTORS.TRACK);
    if (!widget || !track) return;

    const target = Math.max(0, Math.trunc(Number(likes) || 0));
    // The first successful read rolls from zero: the widget then shows how many hearts it holds,
    // instead of appearing on a static number after a page load.
    const previous = Number.isInteger(this.likes) ? this.likes : 0;
    const steps =
      target > previous && target - previous <= HEADER_LIKES_MAX_ROLL ? target - previous : 0;

    // The strip is laid out before being moved: the roll then only translates the track, which
    // keeps the animation on the compositor and leaves the pill untouched.
    // A render can land while the previous roll is still pending: cancelling it keeps the strip
    // and the transform of ONE render, instead of a queued frame moving a freshly rebuilt track.
    if (this.likesFrame) cancelAnimationFrame(this.likesFrame);
    this.likesFrame = null;
    track.style.transition = 'none';
    track.style.transform = 'translateY(0)';
    track.textContent = '';
    const first = steps > 0 ? previous + 1 : target;
    for (let value = first; value <= target; value += 1) {
      const row = document.createElement('span');
      row.className = 'app-header__likes-digit';
      row.textContent = formatCompactNumber(value, i18n.getLang());
      track.appendChild(row);
    }

    widget.hidden = false;
    this.likes = target;
    if (steps === 0) return;
    this.likesFrame = requestAnimationFrame(() => {
      this.likesFrame = null;
      track.style.transition = '';
      // The strip holds `steps` rows, so the LAST one sits `steps - 1` rows below the window's top.
      track.style.transform = `translateY(-${steps - 1}em)`;
    });
  }

  /**
   * Hides the like counter, for an account that cannot read it.
   *
   * @returns {void}
   */
  hideLikes() {
    const widget = document.querySelector(HEADER_LIKES_SELECTORS.WIDGET);
    if (widget) widget.hidden = true;
    if (this.likesFrame) cancelAnimationFrame(this.likesFrame);
    this.likesFrame = null;
    this.likes = null;
  }

  /**
   * Writes the Ender Eyes balance in the header.
   *
   * @param {number|null|undefined} balance - Last known balance, or null before the first read.
   * @returns {void}
   */
  renderEnderEyes(balance) {
    const value = document.querySelector(HEADER_ENDER_EYES_SELECTORS.VALUE);
    if (!value) return;
    // A missing balance is the initial stock: the worker opens the trade account with 5 Eyes, so a
    // player who never refreshed still sees the truth instead of a zero.
    const amount = Number.isFinite(balance)
      ? Math.min(TRADE_MAX_ENDER_EYES, Math.max(0, balance))
      : TRADE_MAX_ENDER_EYES;
    value.textContent = String(amount);
  }

  /**
   * Resets the bar to its placeholder state, for an account that is leaving.
   *
   * Shared by the full reset (`ACCOUNT_REMOVED`) and the save import (`SAVE_IMPORTED`), both of
   * which call it through the application: the next account paints its own identity on top of a
   * clean circle instead of inheriting the avatar and the level of a save that is not its own.
   *
   * @returns {void}
   */
  reset() {
    this.setLevel(null);
    this.renderAvatar(null);
    this.renderPlayer(null);
    this.renderLevel(null);
    this.renderClock(null);
    this.renderSparks(0);
  }

  /**
   * Drops the parts of the bar that the floating menu can carry.
   *
   * The bar is ONE row and never wraps (`css/base.css`), so "not wide enough" is the overflow of
   * that row: it is measured on the bar itself, which also catches a long pseudo or a five-digit
   * counter - widths no media query can know. The clock goes first (the menu prints the same UTC
   * time), then the inventory and the daily rewards, which the menu lists as rows of their own.
   *
   * @returns {void}
   */
  bindCompaction() {
    if (this.compactionBound) return;
    const header = document.querySelector(HEADER_SELECTOR);
    if (!header) return;
    this.compactionBound = true;
    this.headerElement = header;
    this.updateCompaction();
    window.addEventListener('resize', () => this.scheduleCompaction());
    // The width the bar NEEDS moves without the bar being resized: a longer pseudo, a language
    // switch, a counter that gains a digit. Each of those repaints the header, so it is re-measured.
    [EVENTS.LANG_CHANGED, EVENTS.PROFILE_UPDATED, EVENTS.SPARKS_UPDATED, EVENTS.LIKES_UPDATED].forEach(
      (name) => eventBus.on(name, () => this.scheduleCompaction())
    );
  }

  /**
   * Measures the bar on the next frame.
   *
   * Those events can fire several times in one tick (a save import repaints the whole header): one
   * measurement per frame is enough, and it runs after the browser has laid the bar out.
   *
   * @returns {void}
   */
  scheduleCompaction() {
    if (this.compactionFrame !== null) return;
    this.compactionFrame = window.requestAnimationFrame(() => {
      this.compactionFrame = null;
      this.updateCompaction();
    });
  }

  /**
   * Applies the widest step that keeps the bar on one row.
   *
   * @returns {void}
   */
  updateCompaction() {
    const header = this.headerElement;
    if (!header) return;
    header.dataset.compact = 'full';
    if (!this.isTight()) return;
    header.dataset.compact = 'clock';
    if (!this.isTight()) return;
    header.dataset.compact = 'actions';
  }

  /**
   * Indicates whether the bar is too tight for what it shows.
   *
   * The bar never wraps and never grows: the pseudo shrinks into an ellipsis, and the chips keep
   * their width. What no longer fits therefore overflows its scroll box, which is what is measured
   * here - first on the bar (the counters pushing the pseudo out), then on the row of chips left to
   * itself. The one pixel of slack absorbs the rounding of a fractional layout.
   *
   * @returns {boolean} True when something no longer fits.
   */
  isTight() {
    const header = this.headerElement;
    if (!header) return false;
    if (header.scrollWidth > header.clientWidth + 1) return true;
    const stats = header.querySelector(HEADER_STATS_SELECTOR);
    if (!stats) return false;
    return stats.scrollWidth > stats.clientWidth + 1;
  }
}

/** Shared bar of the application. */
export default HeaderView;
