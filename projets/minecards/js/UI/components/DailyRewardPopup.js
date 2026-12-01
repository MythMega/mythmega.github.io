/**
 * DailyRewardPopup - The board of the daily connection rewards.
 *
 * Reference: `js/business/DailyRewardManager.js` (the data, the run and the claim) and
 * `css/components/daily-reward.css` (the look and the claim animations).
 *
 * The dialog is appended to `<body>`: it opens from the header button as well as by itself after a
 * booster opening, whatever view the player is on. It carries the `modal` class so the shared
 * interface sounds of `js/utils/UiSounds.js` play on open and close for free, and it is built once:
 * a second opening re-renders the board instead of mounting a second dialog.
 *
 * THE BOARD
 * One tile per day of the chapter: the day number, the texture of its reward, an aura for the
 * rewards that deserve one (gold for a booster and the Void Dust, pink for the Ultima and a card),
 * a check for a day already claimed and a ring for the day of today. Clicking a tile PREVIEWS that
 * day in the line under the board; the "claim" button only acts on the day of today.
 *
 * THE CLAIM
 * A reward is granted by the manager, never here. This class only decides what to show: the
 * extension picker when a booster could go to several sets, then the animation of the kind granted
 * (a puff for an item, a shake for a booster, a flip for a card) before the board is redrawn.
 */

import dailyRewardManager, {
  DAILY_REWARD_AURAS,
  DAILY_REWARD_ERRORS,
  DAILY_REWARD_KINDS,
  DAILY_REWARD_MODES,
  DEFAULT_CHAPTER_IMAGE,
  HIDDEN_REWARD_ICON,
  DailyRewardManager,
} from '../../business/DailyRewardManager.js';
import illagerShopManager from '../../business/IllagerShopManager.js';
import eventBus, { EVENTS } from '../../utils/EventBus.js';
import i18n from '../../utils/I18n.js';
import { truncatePercent } from '../../utils/Percent.js';
import cardLanguage from '../../utils/CardLanguage.js';
import soundManager, { UI_SOUNDS } from '../../utils/SoundManager.js';
import { themeIcon } from '../../utils/ThemeIcons.js';
import { applyCardGlow, clearCardGlow } from '../../utils/Shine.js';
import { getRarityLabel } from '../../classes/Card.js';
import cardRoulettePopup from './CardRoulettePopup.js';
import cardDetailPopup from './CardDetailPopup.js';
import Toast from './Toast.js';
import { createCardVisual } from '../../utils/CardSourceManager.js';

/** Class of the overlay, which is also a `.modal` for the shared dialog sounds. */
export const DAILY_REWARD_CLASS = 'daily-reward';

/** How long one claim animation runs before the board is redrawn, in milliseconds. */
const CLAIM_ANIMATION_MS = 1700;

export class DailyRewardPopup {
  constructor() {
    /** @type {HTMLElement|null} Overlay. */
    this.root = null;
    /** @type {HTMLElement|null} Dialog that chooses the series when several are open. */
    this.chooser = null;
    /** @type {object|null} Last rendered snapshot. */
    this.snapshot = null;
    /** @type {string|null} Chapter the open board describes. */
    this.chapterId = null;
    /** @type {Element|null} Element focused before the chooser of the series opened. */
    this.chooserPreviousFocus = null;
    /** @type {number|null} Day previewed under the board (1-based). */
    this.selectedDay = null;
    /** @type {boolean} True while a claim is being written. */
    this.isBusy = false;
    /** @type {number|null} Pending timer of the claim animation. */
    this.timer = null;
    /** @type {Element|null} Element focused before the dialog opened. */
    this.previousFocus = null;
    /** @type {Array<{setId: string, name: string}>|null} Cached booster choices of the open dialog. */
    this.boosterChoices = null;
    /** @type {string|null} Extension picked for the booster of today, if any. */
    this.pendingSetId = null;
    /** @type {boolean} True once the markup exists. */
    this.mounted = false;
    /** @type {Function[]} */
    this.unsubscribers = [
      eventBus.on(EVENTS.DAILY_REWARDS_UPDATED, (payload) => this.handleUpdated(payload)),
      eventBus.on(EVENTS.LANG_CHANGED, () => this.handleLanguageChanged()),
      eventBus.on(EVENTS.CARD_LANG_CHANGED, () => this.handleLanguageChanged()),
      // The pack of the board is a single-ink PNG that ships in two inks (`ThemeIcons`): the board is
      // rebuilt on a theme change, exactly like it is on a language change.
      eventBus.on(EVENTS.THEME_CHANGED, () => this.handleThemeChanged()),
      // A new account means a new run: the board must never show the progress of the previous one.
      eventBus.on(EVENTS.ACCOUNT_REMOVED, () => this.clear()),
      eventBus.on(EVENTS.SAVE_IMPORTED, () => this.clear()),
    ];
    /** @type {(event: KeyboardEvent) => void} Escape handler, bound once. */
    this.handleKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      // The chooser stands on top of the board: Escape closes the topmost dialog first.
      if (this.isChooserOpen()) {
        event.preventDefault();
        this.closeChooser();
        return;
      }
      if (this.isOpen()) {
        event.preventDefault();
        this.close();
      }
    };
  }

  /**
   * Logs with the popup prefix.
   *
   * @param {...unknown} args - Values forwarded to `console.info`.
   * @returns {void}
   */
  log(...args) {
    console.info('[DailyRewardPopup]', ...args);
  }

  /**
   * Tells whether the dialog is on screen.
   *
   * @returns {boolean} True when it is open.
   */
  isOpen() {
    return Boolean(this.root) && this.root.hidden === false;
  }

  /**
   * Tells whether the chooser of the series is on screen.
   *
   * @returns {boolean} True when it is open.
   */
  isChooserOpen() {
    return Boolean(this.chooser) && this.chooser.hidden === false;
  }

  /**
   * Opens the dialog and remembers that today's offer was seen.
   *
   * @param {object} [options] - Open options.
   * @param {boolean} [options.announce=true] - Marks the day as seen (the automatic offer then stays
   *   quiet until tomorrow). False for a refresh of an already open dialog.
   * @returns {Promise<void>} Resolves once the board is displayed.
   */
  async open({ announce = true } = {}) {
    // One open series is not a question: its board opens straight away. Several are, and the
    // chooser of the series stands between the button and the board - the very gesture of the
    // binder list of the collection.
    let listing;
    try {
      listing = await dailyRewardManager.listChapters();
    } catch (error) {
      console.error('[DailyRewardPopup] The daily rewards could not be read.', error);
      Toast.error('daily.error.load');
      return;
    }

    const running = listing.chapters.filter((chapter) => chapter.status === 'active');
    if (listing.trusted && running.length > 1) {
      this.openChooser(listing, { announce });
      return;
    }

    // Nothing is open: the board announces the NEXT series, and never reopens one that is over.
    const next = listing.chapters
      .filter((chapter) => chapter.status === 'upcoming')
      .sort((left, right) => left.start.localeCompare(right.start))[0];

    await this.openChapter(running[0]?.id ?? next?.id ?? null, { announce });
  }

  /**
   * Opens the board of one chapter.
   *
   * @param {string|null} chapterId - Chapter to show (null: the one the game picks by itself).
   * @param {object} [options] - Open options.
   * @param {boolean} [options.announce=true] - Marks the day as seen (the automatic offer then stays
   *   quiet until tomorrow). False for a refresh of an already open dialog.
   * @returns {Promise<void>} Resolves once the board is displayed.
   */
  async openChapter(chapterId = null, { announce = true } = {}) {
    this.ensureMarkup();
    // A series opened while the animation of another claim is still on screen (two chapters run at
    // once, the board was closed on the animation) must never replay it: the overlay of the previous
    // reward is dropped before the new board is drawn.
    this.resetGain();
    this.closeChooser({ restoreFocus: false });
    if (!this.isOpen()) {
      if (!this.previousFocus) this.previousFocus = document.activeElement;
      this.root.hidden = false;
      document.addEventListener('keydown', this.handleKeyDown);
    }

    this.chapterId = chapterId;
    try {
      this.snapshot = await dailyRewardManager.getSnapshot(chapterId);
    } catch (error) {
      console.error('[DailyRewardPopup] The daily rewards could not be read.', error);
      Toast.error('daily.error.load');
      this.close();
      return;
    }

    this.boosterChoices = null;
    this.pendingSetId = null;
    this.selectedDay = this.snapshot.claimable ? this.snapshot.dayNumber : null;
    this.render();

    if (announce) void dailyRewardManager.markSeen();
    this.root.querySelector('[data-daily-reward-close]')?.focus();
    this.log(
      `Board displayed (${this.snapshot.chapterId ?? 'no chapter'}, day ${this.snapshot.dayNumber}).`
    );
  }

  /**
   * Absolute URL of the picture of a chapter.
   *
   * A `url()` substituted into a custom property is resolved against the STYLESHEET that draws it,
   * never against the document: the relative path of the default icon would then point inside
   * `css/components/`. The path is made absolute here, once, for the backdrop of the grid and the
   * rows of the chooser.
   *
   * @param {string|null} path - `Image` of the chapter, or null.
   * @returns {string} The absolute URL of the picture.
   */
  static absoluteImage(path) {
    const image = i18n.resolveImagePath(path || DEFAULT_CHAPTER_IMAGE);
    try {
      return new URL(image, document.baseURI).href;
    } catch (error) {
      console.warn('[DailyRewardPopup] The picture of the chapter could not be resolved.', error);
      return image;
    }
  }

  /**
   * Opens the chooser of the series.
   *
   * @param {object} listing - Return value of `DailyRewardManager.listChapters()`.
   * @param {object} [options] - Open options.
   * @param {boolean} [options.announce=true] - Marks the day as seen.
   * @returns {void}
   */
  openChooser(listing, { announce = true } = {}) {
    this.ensureChooser();
    if (!this.chooser) return;
    this.renderChooser(listing);
    if (!this.isChooserOpen()) {
      this.chooserPreviousFocus = document.activeElement;
      // The board opened from the chooser inherits the focus of the button that started it all, so
      // closing the board never drops the focus on a hidden element.
      if (!this.previousFocus) this.previousFocus = document.activeElement;
    }
    this.chooser.hidden = false;
    document.addEventListener('keydown', this.handleKeyDown);
    if (announce) void dailyRewardManager.markSeen();
    this.chooser.querySelector('[data-daily-reward-choice-close]')?.focus();
  }

  /**
   * Hides the chooser of the series.
   *
   * @param {object} [options] - Close options.
   * @param {boolean} [options.restoreFocus=true] - Gives the focus back to the opening button.
   * @returns {void}
   */
  closeChooser({ restoreFocus = true } = {}) {
    if (!this.chooser) return;
    const wasOpen = this.chooser.hidden === false;
    this.chooser.hidden = true;
    if (!this.isOpen()) document.removeEventListener('keydown', this.handleKeyDown);
    const target = this.chooserPreviousFocus;
    if (
      wasOpen &&
      restoreFocus &&
      target instanceof HTMLElement &&
      target.isConnected
    ) {
      target.focus();
    }
    if (restoreFocus) this.chooserPreviousFocus = null;
  }

  /**
   * Hides the dialog and gives the focus back.
   *
   * @returns {void}
   */
  close() {
    if (!this.root) return;
    this.closeChooser({ restoreFocus: false });
    this.root.hidden = true;
    document.removeEventListener('keydown', this.handleKeyDown);
    // Closing on the animation leaves the overlay in its "active" state: it has to be dropped here,
    // otherwise the next opening shows the reward of the previous claim all over again.
    this.resetGain();
    if (this.previousFocus instanceof HTMLElement && this.previousFocus.isConnected) {
      this.previousFocus.focus();
    }
    this.previousFocus = null;
    this.isBusy = false;
  }

  /**
   * Forgets the board (full reset, imported save, new account).
   *
   * @returns {void}
   */
  clear() {
    this.snapshot = null;
    this.chapterId = null;
    this.selectedDay = null;
    this.boosterChoices = null;
    this.pendingSetId = null;
    dailyRewardManager.reset();
    this.closeChooser({ restoreFocus: false });
    this.close();
  }

  /**
   * Opens the dialog only when the automatic offer is due.
   *
   * Called after a booster opening: the request is "the board shows up by itself once the player has
   * opened a pack that day, unless it was already read".
   *
   * @returns {Promise<boolean>} True when the dialog was opened.
   */
  async openIfDue() {
    if (this.isOpen()) return false;
    if (!(await dailyRewardManager.isPopupDue())) return false;
    await this.open();
    return true;
  }

  /**
   * Creates the shell of the dialog once.
   *
   * @returns {void}
   */
  ensureMarkup() {
    if (this.mounted && this.root) return;

    const root = document.createElement('div');
    root.className = `modal ${DAILY_REWARD_CLASS}`;
    root.hidden = true;
    root.dataset.dailyReward = '';
    root.addEventListener('click', (event) => {
      if (event.target === root) this.close();
    });

    const dialog = document.createElement('div');
    dialog.className = `modal__dialog ${DAILY_REWARD_CLASS}__dialog`;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'daily-reward-title');

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'modal__close';
    closeButton.dataset.dailyRewardClose = '';
    closeButton.textContent = '×';
    closeButton.addEventListener('click', () => this.close());

    const badge = document.createElement('p');
    badge.className = `${DAILY_REWARD_CLASS}__badge`;

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'daily-reward-title';
    title.dataset.dailyRewardTitle = '';

    const subtitle = document.createElement('p');
    subtitle.className = `${DAILY_REWARD_CLASS}__subtitle`;
    subtitle.dataset.dailyRewardSubtitle = '';

    const progress = document.createElement('div');
    progress.className = `${DAILY_REWARD_CLASS}__progress`;
    const progressFill = document.createElement('span');
    progressFill.className = `${DAILY_REWARD_CLASS}__progress-fill`;
    progressFill.dataset.dailyRewardProgress = '';
    progress.append(progressFill);

    const days = document.createElement('ul');
    days.className = `${DAILY_REWARD_CLASS}__days`;
    days.dataset.dailyRewardDays = '';
    days.addEventListener('click', (event) => this.handleBoardClick(event));
    // A long press on a tile is a claim, never a browser menu: the pictures of the board are already
    // out of the hit test, and this keeps the menu away on the surfaces that still offer one.
    days.addEventListener('contextmenu', (event) => event.preventDefault());

    // The board is the window over the picture of the chapter: the grid sits on a blurred copy of
    // it, and this wrapper is what keeps that copy behind the scrolling tiles.
    const board = document.createElement('div');
    board.className = `${DAILY_REWARD_CLASS}__board`;
    board.append(days);

    const detail = document.createElement('div');
    detail.className = `${DAILY_REWARD_CLASS}__detail`;
    detail.dataset.dailyRewardDetail = '';
    detail.addEventListener('click', (event) => this.handleDetailClick(event));

    const gain = document.createElement('div');
    gain.className = `${DAILY_REWARD_CLASS}__gain`;
    gain.dataset.dailyRewardGain = '';
    gain.hidden = true;
    gain.setAttribute('aria-hidden', 'true');
    const gainImage = document.createElement('img');
    gainImage.className = `${DAILY_REWARD_CLASS}__gain-image`;
    gainImage.dataset.dailyRewardGainImage = '';
    gainImage.alt = '';
    const gainLabel = document.createElement('p');
    gainLabel.className = `${DAILY_REWARD_CLASS}__gain-label`;
    gainLabel.dataset.dailyRewardGainLabel = '';
    gain.append(gainImage, gainLabel);

    const actions = document.createElement('div');
    actions.className = 'modal__actions';
    const claimButton = document.createElement('button');
    claimButton.type = 'button';
    claimButton.className = 'btn btn--primary';
    claimButton.dataset.dailyRewardClaim = '';
    claimButton.addEventListener('click', () => void this.handleClaim());
    const closeAction = document.createElement('button');
    closeAction.type = 'button';
    closeAction.className = 'btn btn--ghost';
    closeAction.textContent = i18n.t('daily.close');
    closeAction.addEventListener('click', () => this.close());
    actions.append(closeAction, claimButton);

    // The preview of the day comes BEFORE the board. It answers "what do I get today", and after the
    // grid of thirty days it opened below the fold, hidden behind the sticky actions band: the player
    // had to scroll to read the reward of the day. The dialog is the only scrolling box of this
    // popup (see `css/components/daily-reward.css`), so the preview comes first and stays on screen.
    dialog.append(closeButton, badge, title, subtitle, progress, detail, board, gain, actions);
    root.append(dialog);
    document.body.append(root);

    this.root = root;
    this.mounted = true;
  }

  /**
   * Creates the shell of the chooser of the series once.
   *
   * The chooser is what the daily button opens when several chapters run at the same time: one row
   * per series, drawn like the list of the binders of the collection (the blurred picture of the
   * chapter behind its name), and the board of the chosen one then opens on top of it.
   *
   * @returns {void}
   */
  ensureChooser() {
    if (this.chooser) return;

    const root = document.createElement('div');
    root.className = `modal ${DAILY_REWARD_CLASS}-choice`;
    root.hidden = true;
    root.dataset.dailyRewardChoice = '';
    root.addEventListener('click', (event) => {
      if (event.target === root) this.closeChooser();
    });

    const dialog = document.createElement('div');
    dialog.className = `modal__dialog ${DAILY_REWARD_CLASS}-choice__dialog`;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'daily-reward-choice-title');

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'modal__close';
    closeButton.dataset.dailyRewardChoiceClose = '';
    closeButton.textContent = '×';
    closeButton.addEventListener('click', () => this.closeChooser());

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'daily-reward-choice-title';
    title.textContent = i18n.t('daily.choose.title');

    const subtitle = document.createElement('p');
    subtitle.className = `${DAILY_REWARD_CLASS}-choice__subtitle`;
    subtitle.dataset.dailyRewardChoiceSubtitle = '';

    const list = document.createElement('ul');
    list.className = `${DAILY_REWARD_CLASS}-choice__list`;
    list.dataset.dailyRewardChoiceList = '';
    list.addEventListener('click', (event) => this.handleChooserClick(event));

    dialog.append(closeButton, title, subtitle, list);
    root.append(dialog);
    document.body.append(root);
    this.chooser = root;
  }

  /**
   * Draws the rows of the chooser.
   *
   * @param {object} listing - Return value of `DailyRewardManager.listChapters()`.
   * @returns {void}
   */
  renderChooser(listing) {
    if (!this.chooser) return;
    const subtitle = this.chooser.querySelector('[data-daily-reward-choice-subtitle]');
    if (subtitle) {
      subtitle.textContent = listing.trusted
        ? i18n.t('daily.choose.subtitle')
        : i18n.t('daily.untrusted');
    }

    const list = this.chooser.querySelector('[data-daily-reward-choice-list]');
    if (!list) return;
    list.textContent = '';
    // Only the chapters that are OPEN can be chosen: a series that is over or not started yet has
    // nothing to claim today, and the board would say so for no reason.
    listing.chapters
      .filter((chapter) => chapter.status === 'active')
      .forEach((chapter) => list.append(this.buildChapterRow(chapter)));
  }

  /**
   * Builds one row of the chooser: the picture of the series, its name and today's position.
   *
   * @param {object} chapter - Entry of `DailyRewardManager.listChapters()`.
   * @returns {HTMLLIElement} The row.
   */
  buildChapterRow(chapter) {
    const item = document.createElement('li');
    item.className = `${DAILY_REWARD_CLASS}-choice__item`;
    item.style.setProperty(
      '--daily-reward-choice-backdrop',
      `url("${DailyRewardPopup.absoluteImage(chapter.image)}")`
    );

    const open = document.createElement('button');
    open.type = 'button';
    open.className = `${DAILY_REWARD_CLASS}-choice__open`;
    open.dataset.dailyRewardChapter = chapter.id;

    const name = document.createElement('span');
    name.className = `${DAILY_REWARD_CLASS}-choice__name`;
    name.textContent = chapter.name;

    const day = document.createElement('span');
    day.className = `${DAILY_REWARD_CLASS}-choice__day`;
    day.textContent = i18n.t('daily.day', { day: chapter.dayNumber, total: chapter.totalDays });

    const state = document.createElement('span');
    state.className = `${DAILY_REWARD_CLASS}-choice__state`;
    state.dataset.state = chapter.claimedToday ? 'claimed' : 'claimable';
    state.textContent = i18n.t(chapter.claimedToday ? 'daily.choose.claimed' : 'daily.choose.claimable');

    open.append(name, day, state);
    open.setAttribute('aria-label', i18n.t('daily.choose.open', { name: chapter.name }));
    open.title = chapter.name;
    item.append(open);
    return item;
  }

  /**
   * Opens the series whose row was clicked.
   *
   * @param {Event} event - Click event of the chooser list.
   * @returns {void}
   */
  handleChooserClick(event) {
    const button = event.target instanceof Element
      ? event.target.closest('[data-daily-reward-chapter]')
      : null;
    if (!button) return;
    const chapterId = button.dataset.dailyRewardChapter;
    if (!chapterId) return;
    soundManager.playUi(UI_SOUNDS.SECTION_SWITCH);
    void this.openChapter(chapterId);
  }

  /**
   * Writes the last snapshot into the dialog.
   *
   * @returns {void}
   */
  render() {
    if (!this.root || !this.snapshot) return;
    const snapshot = this.snapshot;

    const badge = this.root.querySelector(`.${DAILY_REWARD_CLASS}__badge`);
    const title = this.root.querySelector('[data-daily-reward-title]');
    const subtitle = this.root.querySelector('[data-daily-reward-subtitle]');
    const fill = this.root.querySelector('[data-daily-reward-progress]');
    const claimButton = this.root.querySelector('[data-daily-reward-claim]');

    // The picture of the chapter is the backdrop of the grid only, blurred: a board belongs to its
    // series instead of looking like every other one.
    const image = DailyRewardPopup.absoluteImage(snapshot.image);
    this.root.style.setProperty('--daily-reward-image', `url("${image}")`);

    if (badge) badge.textContent = i18n.t('daily.badge');
    if (title) title.textContent = snapshot.chapter?.name ?? i18n.t('daily.titleFallback');

    if (subtitle) {
      if (!snapshot.trusted) {
        subtitle.textContent = i18n.t('daily.untrusted');
      } else if (snapshot.status === 'upcoming' && snapshot.chapter) {
        subtitle.textContent = i18n.t('daily.upcoming', { date: this.formatDay(snapshot.chapter.start) });
      } else if (!snapshot.chapter) {
        subtitle.textContent = i18n.t('daily.empty');
      } else if (snapshot.claimedToday) {
        subtitle.textContent = i18n.t('daily.claimedToday');
      } else if (snapshot.mode === DAILY_REWARD_MODES.DEFINED) {
        subtitle.textContent = i18n.t('daily.subtitleDefined', {
          day: snapshot.dayNumber,
          total: snapshot.totalDays,
          count: snapshot.claimableDays,
          date: this.formatDay(snapshot.chapter.end),
        });
      } else {
        subtitle.textContent = i18n.t('daily.subtitle', {
          day: snapshot.dayNumber,
          total: snapshot.totalDays,
          count: snapshot.claimableDays,
          date: this.formatDay(snapshot.chapter.end),
        });
      }
    }

    if (fill) {
      const percent = snapshot.totalDays > 0
        ? truncatePercent(Math.min(snapshot.progress, snapshot.totalDays) / snapshot.totalDays)
        : 0;
      fill.style.width = `${percent}%`;
    }

    this.renderDays();
    this.renderDetail();

    if (claimButton) {
      const selected = this.getSelectedDayInfo();
      const isToday = snapshot.claimable && this.selectedDay === snapshot.dayNumber;
      // The extensions of a booster are a question, not a default: while the picker is on screen
      // the only thing left to do is to answer it.
      const needsChoice = this.needsSetChoice();
      claimButton.textContent = needsChoice ? i18n.t('daily.booster.choose') : i18n.t('daily.claim');
      claimButton.disabled =
        this.isBusy || !isToday || needsChoice || selected?.unavailable === true;
      claimButton.hidden = snapshot.status !== 'active';
    }
  }

  /**
   * Draws one tile per day of the chapter.
   *
   * @returns {void}
   */
  renderDays() {
    const list = this.root?.querySelector('[data-daily-reward-days]');
    if (!list || !this.snapshot) return;
    list.textContent = '';

    this.snapshot.days.forEach((day) => {
      const item = document.createElement('li');
      item.className = `${DAILY_REWARD_CLASS}__day`;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = `${DAILY_REWARD_CLASS}__day-button`;
      button.dataset.dailyRewardDay = String(day.day);
      button.dataset.state = day.state;
      if (this.selectedDay === day.day) button.dataset.selected = 'true';

      const number = document.createElement('span');
      number.className = `${DAILY_REWARD_CLASS}__day-number`;
      number.textContent = String(day.day);

      button.append(number);

      if (day.hidden) {
        // "Hidden before unlock": the tile promises a mystery, not the prize behind it.
        const lock = document.createElement('img');
        lock.className = `${DAILY_REWARD_CLASS}__day-icon ${DAILY_REWARD_CLASS}__day-icon--hidden`;
        lock.src = HIDDEN_REWARD_ICON;
        lock.alt = '';
        lock.loading = 'lazy';
        lock.decoding = 'async';
        lock.setAttribute('aria-hidden', 'true');
        button.dataset.hidden = 'true';
        button.append(lock);
      } else if (day.svg === 'random-card') {
        button.append(this.buildRandomCardIcon(day));
      } else if (day.icon) {
        const icon = document.createElement('img');
        // The two rewards that are drawn rather than spelled (a card printing, the artwork of a pack)
        // keep their own proportions instead of the square of a pictogram: the tile is then read as
        // "a card" or "a pack" before the player reads anything.
        icon.className = `${DAILY_REWARD_CLASS}__day-icon`;
        if (day.reward?.kind === DAILY_REWARD_KINDS.CARD) {
          icon.classList.add(`${DAILY_REWARD_CLASS}__day-icon--card`);
        }
        if (day.reward?.kind === DAILY_REWARD_KINDS.BOOSTER) {
          icon.classList.add(`${DAILY_REWARD_CLASS}__day-icon--booster`);
        }
        // The icon of a reward is an interface glyph (white on the dark palettes for the pack), and a
        // card illustration still carries the `<lang>` placeholder of the catalogue.
        icon.src = i18n.resolveImagePath(themeIcon(day.icon));
        icon.alt = '';
        icon.loading = 'lazy';
        icon.decoding = 'async';
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon);
      }

      if (day.state === 'claimed') {
        const check = document.createElement('span');
        check.className = `${DAILY_REWARD_CLASS}__day-check`;
        check.textContent = '✓';
        check.setAttribute('aria-hidden', 'true');
        button.append(check);
      }

      const aura = day.aura === DAILY_REWARD_AURAS.GOLD || day.aura === DAILY_REWARD_AURAS.PINK
        ? day.aura
        : null;
      if (aura) button.dataset.aura = aura;

      button.setAttribute('aria-label', this.describeEntryLabel(day));
      button.title = button.getAttribute('aria-label');

      item.append(button);
      list.append(item);
    });
  }

  /**
   * Builds the tile of a "random card" day: a rounded card frame with a question mark.
   *
   * The tile is drawn rather than picked from `assets/img`, because its colour is information: the
   * reward wears the ink of the theme when it promises an ordinary card, and the colour of the best
   * rarity it can draw from the super rare up (`RandomCardReward.randomCardTint`).
   *
   * @param {object} day - Day entry of the snapshot (`svg`, `tint`).
   * @returns {SVGElement} The glyph, ready to append to the tile.
   */
  buildRandomCardIcon(day) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    svg.setAttribute('viewBox', '0 0 24 32');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add(`${DAILY_REWARD_CLASS}__day-icon`, `${DAILY_REWARD_CLASS}__day-icon--random`);
    svg.dataset.tint = day.tint || 'ink';

    const frame = document.createElementNS(namespace, 'rect');
    frame.setAttribute('x', '1.5');
    frame.setAttribute('y', '1.5');
    frame.setAttribute('width', '21');
    frame.setAttribute('height', '29');
    frame.setAttribute('rx', '4');
    frame.setAttribute('ry', '4');
    frame.setAttribute('fill', 'none');
    frame.setAttribute('stroke', 'currentColor');
    frame.setAttribute('stroke-width', '2.5');

    const mark = document.createElementNS(namespace, 'text');
    mark.setAttribute('x', '12');
    mark.setAttribute('y', '21');
    mark.setAttribute('text-anchor', 'middle');
    mark.setAttribute('font-size', '14');
    mark.setAttribute('font-weight', '700');
    mark.setAttribute('fill', 'currentColor');
    mark.textContent = '?';

    svg.append(frame, mark);
    return svg;
  }

  /**
   * Writes the preview of the selected day under the board.
   *
   * @returns {void}
   */
  renderDetail() {
    const detail = this.root?.querySelector('[data-daily-reward-detail]');
    if (!detail || !this.snapshot) return;
    detail.textContent = '';

    const day = this.getSelectedDayInfo();
    if (!day) return;

    const head = document.createElement('p');
    head.className = `${DAILY_REWARD_CLASS}__detail-title`;
    head.textContent = day.label;
    detail.append(head);

    // A hidden day says nothing about its prize: the only way to learn it is to claim it on the day.
    if (day.hidden) {
      const mystery = document.createElement('p');
      mystery.className = `${DAILY_REWARD_CLASS}__detail-reward`;
      mystery.textContent = i18n.t('daily.hidden.label');
      detail.append(mystery);

      const hint = document.createElement('p');
      hint.className = `${DAILY_REWARD_CLASS}__detail-state`;
      hint.dataset.state = 'hidden';
      hint.textContent = i18n.t('daily.hidden.description');
      detail.append(hint);
      return;
    }

    const reward = document.createElement('p');
    reward.className = `${DAILY_REWARD_CLASS}__detail-reward`;
    reward.textContent = this.describeReward(day);
    detail.append(reward);

    const card = this.buildDetailCard(day);
    if (card) detail.append(card);

    const state = document.createElement('p');
    state.className = `${DAILY_REWARD_CLASS}__detail-state`;
    state.dataset.state = day.state;
    state.textContent = day.unavailable
      ? i18n.t('daily.state.unavailable')
      : day.state === 'claimed'
        ? i18n.t('daily.state.claimed')
        : day.state === 'current'
          ? i18n.t('daily.state.current')
          : i18n.t('daily.state.locked');
    detail.append(state);

    // The booster picker: shown only for the reward of today, only when the file gives one and only
    // when several extensions could receive it. One choice is not a question worth asking.
    if (day.state === 'current' && this.boosterChoices && this.boosterChoices.length > 1) {
      const block = document.createElement('div');
      block.className = `${DAILY_REWARD_CLASS}__sets`;
      const hint = document.createElement('p');
      hint.className = `${DAILY_REWARD_CLASS}__sets-hint`;
      hint.textContent = i18n.t('daily.booster.pick');
      block.append(hint);
      const group = document.createElement('div');
      group.className = `${DAILY_REWARD_CLASS}__sets-row`;
      this.boosterChoices.forEach((choice) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn--ghost';
        button.dataset.dailyRewardSet = choice.setId;
        button.textContent = choice.name;
        group.append(button);
      });
      block.append(group);
      detail.append(block);
    }
  }

  /**
   * Builds the thumbnail of the card of the previewed day, when that day gives one.
   *
   * A card is the one reward of the board the player can open: its thumbnail is a button that shows
   * the card large, in the very view every card detail of the game uses (`CardDetailPopup`). A day
   * whose card the catalogue cannot resolve has no thumbnail: its tile already says the day is
   * unavailable, and there is nothing to open.
   *
   * @param {object} day - Day entry of the snapshot.
   * @returns {HTMLElement|null} The button, or null when there is no card to show.
   */
  buildDetailCard(day) {
    if (!day.card || day.reward?.kind !== DAILY_REWARD_KINDS.CARD) return null;
    const name = day.card.getName(cardLanguage.getLang());

    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${DAILY_REWARD_CLASS}__detail-card`;
    button.dataset.dailyRewardCard = 'open';
    button.setAttribute('aria-label', i18n.t('daily.card.open', { name }));
    button.title = button.getAttribute('aria-label');

    const image = createCardVisual(day.card, {
      className: `${DAILY_REWARD_CLASS}__detail-card-image`,
      alt: '',
      ariaHidden: true,
      loading: 'lazy',
      decoding: 'async',
    });
    button.appendChild(image);
    return button;
  }

  /**
   * Opens the card of the previewed day large, on top of the board.
   *
   * @returns {Promise<void>} Resolves once the popup is displayed.
   */
  async openCardPreview() {
    const day = this.getSelectedDayInfo();
    if (!day?.card) return;
    await cardDetailPopup.open(day.card, {
      rows: [[
        i18n.t('daily.card.reward'),
        i18n.t('daily.day', { day: day.day, total: this.snapshot?.totalDays ?? 0 }),
      ]],
    });
    this.log(`Card detail displayed: ${day.card.uniqueKey ?? day.card.index}.`);
  }

  /**
   * Handles a click under the board: the thumbnail of a card opens it, and anything else belongs to
   * the extension picker of a booster.
   *
   * @param {Event} event - Click event of the details area.
   * @returns {void}
   */
  handleDetailClick(event) {
    const card = event.target instanceof Element
      ? event.target.closest('[data-daily-reward-card]')
      : null;
    if (card) {
      void this.openCardPreview();
      return;
    }
    this.handleSetChoice(event);
  }

  /**
   * Returns the snapshot of the previewed day, with its label.
   *
   * @returns {object|null} The day entry, or null when the board is empty.
   */
  getSelectedDayInfo() {
    if (!this.snapshot || this.snapshot.days.length === 0) return null;
    const day = this.snapshot.days.find((entry) => entry.day === this.selectedDay);
    if (!day) return null;
    return {
      ...day,
      label: i18n.t('daily.day', { day: day.day, total: this.snapshot.totalDays }),
    };
  }

  /**
   * Selects a day of the board.
   *
   * @param {Event} event - Click event of the board.
   * @returns {void}
   */
  handleBoardClick(event) {
    const button = event.target instanceof Element
      ? event.target.closest('[data-daily-reward-day]')
      : null;
    if (!button) return;
    const day = Number(button.dataset.dailyRewardDay);
    if (!Number.isInteger(day) || day === this.selectedDay) {
      // A second tap on a booster reward opens the extension picker: that is the only way to learn
      // which sets can receive it.
      if (Number.isInteger(day) && this.isSelectedBooster(day)) void this.prepareBoosterChoice(day);
      return;
    }
    this.selectedDay = day;
    soundManager.playUi(UI_SOUNDS.REVEAL_STEP);
    this.render();
  }

  /**
   * Tells whether the claim still waits for the player to pick an extension.
   *
   * @returns {boolean} True when the booster of today could go to several sets.
   */
  needsSetChoice() {
    // A reward that names its extension (`Data` of the chapter file) asks nothing.
    if (this.snapshot?.current?.reward?.setId) return false;
    return Boolean(this.boosterChoices) && this.boosterChoices.length > 1 && !this.pendingSetId;
  }

  /**
   * Tells whether the previewed day is a booster reward of today.
   *
   * @param {number} day - 1-based day.
   * @returns {boolean} True when the day is today's, claimable, and gives a booster.
   */
  isSelectedBooster(day) {
    const snapshot = this.snapshot;
    if (!snapshot || snapshot.claimedToday) return false;
    if (day !== snapshot.dayNumber) return false;
    return snapshot.current?.reward?.kind === DAILY_REWARD_KINDS.BOOSTER;
  }

  /**
   * Loads the released extensions a booster reward can be spent on.
   *
   * @param {number} day - Day whose reward is being claimed.
   * @returns {Promise<void>} Resolves once the picker is on screen.
   */
  async prepareBoosterChoice(day) {
    this.selectedDay = day;
    if (!this.boosterChoices) {
      try {
        this.boosterChoices = await dailyRewardManager.getBoosterChoices();
      } catch (error) {
        console.error('[DailyRewardPopup] The released extensions could not be read.', error);
        this.boosterChoices = [];
      }
    }
    if (this.boosterChoices.length <= 1) {
      // One extension is not a choice: the claim picks it on its own.
      await this.handleClaim();
      return;
    }
    this.render();
  }

  /**
   * Claims the reward of today, asking for the extension of a booster when needed.
   *
   * @returns {Promise<void>} Resolves once the flow finished (success or failure).
   */
  async handleClaim() {
    if (!this.snapshot || this.isBusy) return;
    const snapshot = this.snapshot;
    if (!snapshot.claimable) return;

    // A booster reward first asks which extension receives the pack, and asking is the whole
    // point: the claim waits for `handleSetChoice()` once the question is on screen.
    if (
      snapshot.current?.reward?.kind === DAILY_REWARD_KINDS.BOOSTER &&
      !snapshot.current?.reward?.setId &&
      !this.boosterChoices
    ) {
      await this.prepareBoosterChoice(snapshot.dayNumber);
      return;
    }
    if (this.needsSetChoice()) return;

    const setId = this.pendingSetId;
    this.isBusy = true;
    const claimButton = this.root?.querySelector('[data-daily-reward-claim]');
    if (claimButton) claimButton.disabled = true;

    try {
      const result = await dailyRewardManager.claim({ chapterId: this.chapterId, setId });
      this.snapshot = result.snapshot;
      this.selectedDay = result.snapshot.claimable ? result.snapshot.dayNumber : result.snapshot.progress;
      this.boosterChoices = null;
      this.pendingSetId = null;
      // A random card is not an item in a puff: it is won at the wheel. The card is already in the
      // save at this point, the roulette only shows which one.
      if (result.kind === DAILY_REWARD_KINDS.RANDOM_CARD && result.reel) {
        this.showRoulette(result);
        return;
      }
      this.showGain(result);
    } catch (error) {
      console.error('[DailyRewardPopup] The daily reward could not be claimed.', error);
      Toast.error(DailyRewardPopup.errorKey(error));
      this.isBusy = false;
      this.render();
    }
  }

  /**
   * Maps a claim failure to a translation key.
   *
   * @param {unknown} error - Error thrown by the manager.
   * @returns {string} The key the toast displays.
   */
  static errorKey(error) {
    switch (error?.code) {
      case DAILY_REWARD_ERRORS.ALREADY_CLAIMED:
        return 'daily.error.alreadyClaimed';
      case DAILY_REWARD_ERRORS.NOT_TRUSTED:
        return 'daily.error.untrusted';
      case DAILY_REWARD_ERRORS.CONTENT_NOT_RELEASED:
        return 'daily.error.notReleased';
      case DAILY_REWARD_ERRORS.NO_SET:
      case DAILY_REWARD_ERRORS.SET_REQUIRED:
        return 'daily.error.noSet';
      default:
        return 'daily.error.claim';
    }
  }

  /**
   * Claims the booster reward on the extension the player just picked.
   *
   * @param {Event} event - Click event of the details area.
   * @returns {void}
   */
  handleSetChoice(event) {
    const button = event.target instanceof Element
      ? event.target.closest('[data-daily-reward-set]')
      : null;
    if (!button || this.isBusy) return;
    const setId = button.dataset.dailyRewardSet;
    if (!setId) return;
    this.pendingSetId = setId;
    soundManager.playUi(UI_SOUNDS.SECTION_SWITCH);
    void this.handleClaim();
  }

  /**
   * Opens the roulette of a random card reward, then redraws the board.
   *
   * The claim is ALREADY written: the wheel cannot fail, cannot be rerolled and closing it never
   * loses the card. The board is redrawn once the dialog is dismissed.
   *
   * @param {object} result - Return value of `DailyRewardManager.claim()` (`reel`, `card`, `isNew`).
   * @returns {void}
   */
  showRoulette(result) {
    if (!this.root) return;
    soundManager.playUi(UI_SOUNDS.MODAL_OPEN);
    void cardRoulettePopup
      .open({
        cards: result.reel.cards,
        winnerIndex: result.reel.winnerIndex,
        isNew: result.isNew === true,
        titleKey: 'daily.roulette.title',
      })
      .then(() => {
        this.isBusy = false;
        this.render();
      });
    this.log(`Roulette opened for "${result.card?.uniqueKey ?? '?'}".`);
  }

  /**
   * Plays the animation of the reward just granted, then redraws the board.
   *
   * @param {object} result - Return value of `DailyRewardManager.claim()`.
   * @returns {void}
   */
  showGain(result) {
    if (!this.root) return;
    const gain = this.root.querySelector('[data-daily-reward-gain]');
    const image = this.root.querySelector('[data-daily-reward-gain-image]');
    const label = this.root.querySelector('[data-daily-reward-gain-label]');

    const kind = result.kind === DAILY_REWARD_KINDS.CARD
      ? 'card'
      : result.kind === DAILY_REWARD_KINDS.BOOSTER
        ? 'booster'
        : 'item';
    const icon = DailyRewardManager.iconOf(result.reward, result.card);

    if (gain && image && label) {
      clearCardGlow(gain);
      gain.className = `${DAILY_REWARD_CLASS}__gain ${DAILY_REWARD_CLASS}__gain--${kind}`;
      gain.dataset.dailyRewardGain = '';
      if (result.card) applyCardGlow(gain, result.card);
      image.src = icon === '' ? '' : i18n.resolveImagePath(themeIcon(icon));
      image.alt = '';
      image.hidden = icon === '';
      label.textContent = this.describeResult(result);
      gain.hidden = false;
      // Re-reading the class restarts the animation when two rewards are claimed in a row (a new
      // day, a second claim after a reload): an animation already running is never replayed.
      void gain.offsetWidth;
      gain.classList.add('is-active');
    }

    soundManager.playUi(UI_SOUNDS.NOTIFICATION_SHOW);
    this.log(`Reward claimed (${result.kind} ×${result.quantity}).`);

    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.resetGain();
      this.isBusy = false;
      this.render();
    }, CLAIM_ANIMATION_MS);
  }

  /**
   * Hides the animation of the last reward and drops its pending timer.
   *
   * The overlay is a single element of the dialog, reused by every claim: left visible (its class
   * still "active") it would show the icon and the sentence of a PREVIOUS reward, and the browser
   * would replay the animation the next time the dialog is displayed.
   *
   * @returns {void}
   */
  resetGain() {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    const gain = this.root?.querySelector('[data-daily-reward-gain]');
    if (!gain) return;
    gain.classList.remove('is-active');
    gain.hidden = true;
  }

  /**
   * Sentence describing what was granted, for the animation.
   *
   * @param {object} result - Return value of the claim.
   * @returns {string} The sentence.
   */
  describeResult(result) {
    if (result.kind === DAILY_REWARD_KINDS.CARD && result.card) {
      return i18n.t('daily.gain.card', {
        name: result.card.getName(cardLanguage.getLang()),
        rarity: getRarityLabel(result.card.rarity, (key) => i18n.t(key)),
      });
    }
    if (result.kind === DAILY_REWARD_KINDS.BOOSTER) {
      return i18n.t('daily.gain.booster', { count: result.quantity, set: result.setId ?? '' });
    }
    if (result.kind === DAILY_REWARD_KINDS.BUNDLE) {
      return i18n.t('daily.gain.bundle', { count: result.quantity });
    }
    if (result.kind === DAILY_REWARD_KINDS.PEARL) {
      return i18n.t('daily.gain.pearl', { count: result.quantity });
    }
    if (result.kind === DAILY_REWARD_KINDS.GOLDEN_PICKAXE) {
      return i18n.t('daily.gain.goldenPickaxe', { count: result.quantity });
    }
    if (result.kind === DAILY_REWARD_KINDS.RESOURCE) {
      return i18n.t('daily.reward.resource', {
        count: result.quantity,
        name: i18n.t(`mineblock.resource.${result.reward.slug}`),
      });
    }
    return i18n.t('daily.reward.sparks', { count: result.quantity });
  }

  /**
   * Describes a day of the board in one sentence (used for the tooltip and the accessible name).
   *
   * @param {object} day - Day entry of the snapshot.
   * @returns {string} The sentence.
   */
  describeEntryLabel(day) {
    const label = i18n.t('daily.day', { day: day.day, total: this.snapshot?.totalDays ?? 0 });
    return day.hidden
      ? `${label} · ${i18n.t('daily.hidden.label')}`
      : `${label} · ${this.describeReward(day)}`;
  }

  /**
   * Describes the reward of a day.
   *
   * @param {object} day - Day entry of the snapshot.
   * @returns {string} The sentence.
   */
  describeReward(day) {
    const reward = day.reward;
    if (!reward) return i18n.t('daily.reward.unknown');
    switch (reward.kind) {
      case DAILY_REWARD_KINDS.SPARKS:
        return i18n.t('daily.reward.sparks', { count: reward.quantity });
      case DAILY_REWARD_KINDS.RESOURCE:
        return i18n.t('daily.reward.resource', {
          count: reward.quantity,
          name: i18n.t(`mineblock.resource.${reward.slug}`),
        });
      case DAILY_REWARD_KINDS.BOOSTER:
        return reward.setId
          ? i18n.t('daily.reward.boosterFixed', { count: reward.quantity, set: reward.setId })
          : i18n.t('daily.reward.booster', { count: reward.quantity });
      case DAILY_REWARD_KINDS.BUNDLE:
        return i18n.t('daily.reward.bundle', { count: reward.quantity });
      case DAILY_REWARD_KINDS.PEARL:
        return i18n.t('daily.reward.pearl', { count: reward.quantity });
      case DAILY_REWARD_KINDS.GOLDEN_PICKAXE:
        return i18n.t('daily.reward.goldenPickaxe', { count: reward.quantity });
      case DAILY_REWARD_KINDS.CARD:
        if (!day.card) return i18n.t('daily.reward.cardUnknown', { index: reward.cardId });
        return i18n.t('daily.reward.card', {
          name: day.card.getName(cardLanguage.getLang()),
          rarity: getRarityLabel(day.card.rarity, (key) => i18n.t(key)),
        });
      case DAILY_REWARD_KINDS.CUSTOM_CURRENCY: {
        // The name of a currency lives in the Illager Shop data files: the chapter only names the
        // ID, and the raw ID is the fallback when those files were never read.
        const currency = illagerShopManager.getCurrency(reward.currencyId);
        return i18n.t('daily.reward.currency', {
          count: reward.quantity,
          name: currency?.name ?? reward.currencyId,
        });
      }
      case DAILY_REWARD_KINDS.RANDOM_CARD:
        // The card is drawn at claim time: the board can only promise a count, never a name.
        return i18n.t('daily.reward.randomCard', { count: reward.quantity });
      default:
        return i18n.t('daily.reward.unknown');
    }
  }

  /**
   * Formats a `YYYY-MM-DD` day the way the active language writes dates.
   *
   * @param {string|null} day - The day.
   * @returns {string} The formatted day (the raw value when it cannot be parsed).
   */
  formatDay(day) {
    if (typeof day !== 'string') return '';
    const time = Date.parse(`${day}T00:00:00.000Z`);
    if (!Number.isFinite(time)) return day;
    try {
      return new Intl.DateTimeFormat(i18n.getLang(), { day: 'numeric', month: 'long' }).format(
        new Date(time)
      );
    } catch (error) {
      console.warn('[DailyRewardPopup] The date could not be formatted.', error);
      return day;
    }
  }

  /**
   * Repaints the board when a claim happened elsewhere (another tab, the settings screen).
   *
   * @param {object|null} snapshot - Snapshot carried by the event.
   * @returns {void}
   */
  handleUpdated(payload) {
    if (!this.isOpen()) return;
    const snapshot = payload?.snapshot ?? null;
    // A code moves EVERY progressive run and its event names no chapter: the open board re-reads
    // its own instead of showing a position that is already stale.
    if (snapshot && !payload?.chapterId) {
      void this.refresh();
      return;
    }
    // A claim on ANOTHER chapter must not repaint this board with someone else's run.
    if (snapshot && snapshot.chapterId && snapshot.chapterId !== this.chapterId) return;
    if (snapshot) this.snapshot = snapshot;
    this.render();
  }

  /**
   * Re-reads the chapter the open board shows and repaints it.
   *
   * @returns {Promise<void>} Resolves once the board is up to date (or left as it was on failure).
   */
  async refresh() {
    if (!this.isOpen()) return;
    try {
      this.snapshot = await dailyRewardManager.getSnapshot(this.chapterId);
      this.render();
    } catch (error) {
      console.warn('[DailyRewardPopup] The board could not be refreshed.', error);
    }
  }

  /**
   * Re-renders the open board in the new language.
   *
   * @returns {void}
   */
  handleLanguageChanged() {
    if (this.isOpen()) this.render();
  }

  /**
   * Repaints the open board in the new palette.
   *
   * The snapshot holds catalogue paths, not the paths of the files being drawn, so a redraw is all a
   * theme change needs: every tile re-asks `themeIcon()` and lands on the right twin.
   *
   * @returns {void}
   */
  handleThemeChanged() {
    if (this.isOpen()) this.render();
  }

  /**
   * Releases the subscriptions and removes the dialog.
   *
   * @returns {void}
   */
  destroy() {
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    this.unsubscribers = [];
    document.removeEventListener('keydown', this.handleKeyDown);
    this.root?.remove();
    this.root = null;
    this.chooser?.remove();
    this.chooser = null;
    this.mounted = false;
    this.snapshot = null;
    this.chapterId = null;
  }
}

/** Shared instance used by the application bootstrap. */
export const dailyRewardPopup = new DailyRewardPopup();

export default dailyRewardPopup;
