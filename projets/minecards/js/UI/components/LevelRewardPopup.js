/**
 * LevelRewardPopup - The board of the one-shot level rewards.
 *
 * Reference: `js/business/LevelRewardManager.js` (the data and the claim) and
 * `css/components/level-reward.css` (the look).
 *
 * The dialog is appended to `<body>` and opened from the floating menu, under the daily rewards. It
 * carries the `modal` class so the shared interface sounds play on open and close for free.
 *
 * THE BOARD
 * ONE scroll: the stages follow each other on a single frieze, their picture painted behind the
 * bars, zoomed, slightly blurred and faded into the next one at every change of stage. Each level
 * is a horizontal BAR on the frieze, spaced apart so reaching the next one takes some scrolling. A
 * bar shows its level and the pictures of its rewards; a milestone level shows its own picture
 * (`Icon` of the file) inside the frame of `assets/img/levels/frame/leveliconframe.png`, and a
 * level without one shows no badge at all. A reward picture sits on the plate of its kind (gold
 * while it can be claimed, grey once it is) with its count in the corner, like a stack of the
 * hotbar. Clicking it CLAIMS the whole level and floats "+N item" above the bar (a card is revealed
 * by the roulette instead), unless it is a known card: its picture then opens the card sheet.
 * Clicking the level itself selects the step, which the claim button and the booster picker use.
 *
 * Nothing is granted here: `LevelRewardManager.claim()` writes the whole step in one transaction.
 * This class only shows the extension picker of a booster whose set the file leaves open.
 */

import levelRewardManager, { LEVEL_REWARD_ERRORS } from '../../business/LevelRewardManager.js';
import { DAILY_REWARD_KINDS } from '../../business/DailyRewardManager.js';
import eventBus, { EVENTS } from '../../utils/EventBus.js';
import i18n from '../../utils/I18n.js';
import cardLanguage from '../../utils/CardLanguage.js';
import { themeIcon } from '../../utils/ThemeIcons.js';
import soundManager, { UI_SOUNDS } from '../../utils/SoundManager.js';
import { getRarityLabel } from '../../classes/Card.js';
import Toast from './Toast.js';
import cardRoulettePopup from './CardRoulettePopup.js';
import cardDetailPopup from './CardDetailPopup.js';

/** Length of the "+N item" puff and of its animation, in milliseconds (a fallback for `animationend`). */
const GAIN_LIFETIME_MS = 1800;

/** Class of the overlay, which is also a `.modal` for the shared dialog sounds. */
export const LEVEL_REWARD_CLASS = 'level-reward';

export class LevelRewardPopup {
  constructor() {
    /** @type {HTMLElement|null} Overlay. */
    this.root = null;
    /** @type {object|null} Last rendered snapshot. */
    this.snapshot = null;
    /** @type {string|null} Step the claim button and the booster picker act on. */
    this.selectedStepId = null;
    /** @type {Array<{setId: string, name: string}>|null} Released extensions of a booster. */
    this.boosterChoices = null;
    /** @type {string|null} Extension picked for the boosters of the selected step. */
    this.pendingSetId = null;
    /** @type {boolean} True while a claim is being written. */
    this.isBusy = false;
    /** @type {Element|null} Element focused before the dialog opened. */
    this.previousFocus = null;
    /** @type {boolean} True once the markup exists. */
    this.mounted = false;
    /** @type {HTMLElement|null} Extension picker of a booster, above the board. */
    this.setPopup = null;
    /** @type {Function[]} */
    this.unsubscribers = [
      eventBus.on(EVENTS.LEVEL_REWARDS_UPDATED, () => void this.refresh()),
      eventBus.on(EVENTS.LANG_CHANGED, () => this.render()),
      eventBus.on(EVENTS.THEME_CHANGED, () => this.render()),
      eventBus.on(EVENTS.ACCOUNT_REMOVED, () => this.clear()),
      eventBus.on(EVENTS.SAVE_IMPORTED, () => this.clear()),
    ];
    /** @type {(event: KeyboardEvent) => void} Escape handler, bound once. */
    this.handleKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      // The extension picker is the topmost dialog: Escape closes it before the board.
      if (this.setPopup) {
        event.preventDefault();
        this.closeSetPopup();
        return;
      }
      if (!this.isOpen()) return;
      event.preventDefault();
      this.close();
    };
  }

  /** Tells whether the dialog is on screen. */
  isOpen() {
    return Boolean(this.root) && this.root.hidden === false;
  }

  /**
   * Opens the dialog and reads the level, the claims and the rewards.
   *
   * @returns {Promise<void>} Resolves once the board is displayed (or closed on a load failure).
   */
  async open() {
    this.ensureMarkup();
    if (!this.isOpen()) {
      if (!this.previousFocus) this.previousFocus = document.activeElement;
      this.root.hidden = false;
      document.addEventListener('keydown', this.handleKeyDown);
    }

    this.isBusy = false;
    this.pendingSetId = null;
    try {
      this.snapshot = await levelRewardManager.getSnapshot();
    } catch (error) {
      console.error('[LevelRewardPopup] The level rewards could not be read.', error);
      Toast.error('level.error.load');
      this.close();
      return;
    }

    try {
      this.boosterChoices = await levelRewardManager.getBoosterChoices();
    } catch (error) {
      console.warn('[LevelRewardPopup] The released extensions could not be read.', error);
      this.boosterChoices = [];
    }

    this.selectDefaultStep();
    this.render();
    this.revealReachedLevel();
    this.root.querySelector('[data-level-reward-close]')?.focus();
  }

  /** Closes the dialog and gives the focus back to the menu button. */
  close() {
    if (!this.root) return;
    this.closeSetPopup();
    this.root.hidden = true;
    document.removeEventListener('keydown', this.handleKeyDown);
    this.pendingSetId = null;
    const target = this.previousFocus;
    this.previousFocus = null;
    if (target instanceof HTMLElement && target.isConnected) target.focus();
  }

  /** Forgets the board (full reset, imported save, new account). */
  clear() {
    this.snapshot = null;
    this.selectedStepId = null;
    this.boosterChoices = null;
    this.pendingSetId = null;
    levelRewardManager.reset();
    this.close();
  }

  /** Creates the shell of the dialog once. */
  ensureMarkup() {
    if (this.mounted && this.root) return;

    const root = document.createElement('div');
    root.className = `modal ${LEVEL_REWARD_CLASS}`;
    root.hidden = true;
    root.dataset.levelReward = '';
    root.addEventListener('click', (event) => {
      if (event.target === root) this.close();
    });

    const dialog = document.createElement('div');
    dialog.className = `modal__dialog modal__dialog--wide ${LEVEL_REWARD_CLASS}__dialog`;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'level-reward-title');

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'modal__close';
    closeButton.dataset.levelRewardClose = '';
    closeButton.textContent = '×';
    closeButton.addEventListener('click', () => this.close());

    const badge = document.createElement('p');
    badge.className = `${LEVEL_REWARD_CLASS}__badge`;
    badge.dataset.levelRewardBadge = '';

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'level-reward-title';
    title.dataset.levelRewardTitle = '';

    const subtitle = document.createElement('p');
    subtitle.className = `${LEVEL_REWARD_CLASS}__subtitle`;
    subtitle.dataset.levelRewardSubtitle = '';

    const stages = document.createElement('div');
    stages.className = `${LEVEL_REWARD_CLASS}__stages`;
    stages.dataset.levelRewardStages = '';
    stages.addEventListener('click', (event) => this.handleStagesClick(event));

    const actions = document.createElement('div');
    actions.className = 'modal__actions';
    const closeAction = document.createElement('button');
    closeAction.type = 'button';
    closeAction.className = 'btn btn--ghost';
    closeAction.dataset.levelRewardDismiss = '';
    closeAction.addEventListener('click', () => this.close());
    const claimButton = document.createElement('button');
    claimButton.type = 'button';
    claimButton.className = 'btn btn--primary';
    claimButton.dataset.levelRewardClaim = '';
    claimButton.addEventListener('click', () => void this.handleClaim());
    actions.append(closeAction, claimButton);

    dialog.append(closeButton, badge, title, subtitle, stages, actions);
    root.append(dialog);
    document.body.append(root);

    this.root = root;
    this.mounted = true;
  }

  /** Selects the first claimable step, else the highest reached one, else the first step. */
  selectDefaultStep() {
    const steps = this.flatSteps();
    this.selectedStepId =
      steps.find((step) => step.state === 'claimable')?.id ??
      [...steps].reverse().find((step) => step.state === 'claimed')?.id ??
      steps[0]?.id ??
      null;
    this.pendingSetId = null;
  }

  /** Every step of the snapshot, in the order of the file. */
  flatSteps() {
    return this.snapshot?.stages.flatMap((stage) => stage.steps) ?? [];
  }

  /**
   * Returns the selected step.
   *
   * @returns {object|null} The step, or null when the board is empty.
   */
  getSelectedStep() {
    return this.flatSteps().find((step) => step.id === this.selectedStepId) ?? null;
  }

  /** Writes the snapshot into the dialog. */
  render() {
    if (!this.root || !this.snapshot) return;
    const badge = this.root.querySelector('[data-level-reward-badge]');
    const title = this.root.querySelector('[data-level-reward-title]');
    const subtitle = this.root.querySelector('[data-level-reward-subtitle]');
    const dismiss = this.root.querySelector('[data-level-reward-dismiss]');

    if (badge) badge.textContent = i18n.t('level.badge');
    if (title) title.textContent = i18n.t('level.title');
    if (dismiss) dismiss.textContent = i18n.t('level.close');
    if (subtitle) {
      subtitle.textContent = this.snapshot.claimableCount > 0
        ? i18n.t('level.subtitle', {
            level: this.snapshot.level,
            count: this.snapshot.claimableCount,
          })
        : i18n.t('level.subtitleNone', { level: this.snapshot.level });
    }

    this.renderStages();
    this.renderClaimButton();
  }

  /**
   * Opens the frieze on the highest level the player has reached, centred.
   *
   * The board would start at level 1 otherwise, and a player at level 63 would have to drag the
   * whole frieze to find where they stand. The scroller clamps the scroll by itself near both ends.
   *
   * @returns {void}
   */
  revealReachedLevel() {
    const board = this.root?.querySelector('[data-level-reward-stages]');
    if (!board || !this.snapshot) return;

    const steps = this.flatSteps();
    const target = steps
      .filter((step) => step.level <= this.snapshot.level)
      .reduce((best, step) => (step.level > best.level ? step : best), steps[0]);
    if (!target) return;

    const item = board
      .querySelector(`[data-level-reward-step="${target.id}"]`)
      ?.closest(`.${LEVEL_REWARD_CLASS}__step-item`);
    if (!item) return;

    // The browser owns the layout math: it stays right while the dialog is still rising, where an
    // ancestor transform rescales the rects but not the scroll offsets.
    item.scrollIntoView({ block: 'center' });
  }

  /** Draws the stages of the frieze. */
  renderStages() {
    const container = this.root?.querySelector('[data-level-reward-stages]');
    if (!container || !this.snapshot) return;
    container.textContent = '';

    this.snapshot.stages.forEach((stage) => {
      const section = document.createElement('section');
      section.className = `${LEVEL_REWARD_CLASS}__stage`;
      if (stage.background) {
        section.style.setProperty(
          `--${LEVEL_REWARD_CLASS}-stage-image`,
          `url("${LevelRewardPopup.absoluteImage(stage.background)}")`
        );
      }

      const head = document.createElement('header');
      head.className = `${LEVEL_REWARD_CLASS}__stage-head`;

      const name = document.createElement('h3');
      name.className = `${LEVEL_REWARD_CLASS}__stage-name`;
      name.textContent = stage.name;

      const progress = document.createElement('span');
      progress.className = `${LEVEL_REWARD_CLASS}__stage-progress`;
      progress.textContent = i18n.t('level.stage.progress', {
        claimed: stage.claimedCount,
        total: stage.steps.length,
      });

      head.append(name, progress);
      section.append(head);

      const list = document.createElement('ul');
      list.className = `${LEVEL_REWARD_CLASS}__steps`;

      if (stage.steps.length === 0) {
        const item = document.createElement('li');
        item.className = `${LEVEL_REWARD_CLASS}__step-item`;
        const empty = document.createElement('p');
        empty.className = `${LEVEL_REWARD_CLASS}__stage-empty`;
        empty.textContent = i18n.t('level.stage.comingSoon');
        item.append(empty);
        list.append(item);
      } else {
        stage.steps.forEach((step) => list.append(this.buildStep(step)));
      }

      section.append(list);
      container.append(section);
    });
  }

  /**
   * Builds one bar of the board.
   *
   * @param {object} step - Step of the snapshot.
   * @returns {HTMLLIElement} The bar.
   */
  buildStep(step) {
    const item = document.createElement('li');
    item.className = `${LEVEL_REWARD_CLASS}__step-item`;
    item.dataset.state = step.state;

    const bar = document.createElement('div');
    bar.className = `${LEVEL_REWARD_CLASS}__step`;
    bar.dataset.state = step.state;
    if (this.selectedStepId === step.id) bar.dataset.selected = 'true';

    // Only a milestone level wears a picture, inside the shared square frame. Every other level
    // starts straight with its number.
    if (step.icon) {
      const badge = document.createElement('span');
      badge.className = `${LEVEL_REWARD_CLASS}__step-badge`;
      badge.setAttribute('aria-hidden', 'true');
      const image = document.createElement('img');
      image.className = `${LEVEL_REWARD_CLASS}__step-icon`;
      image.src = LevelRewardPopup.absoluteImage(step.icon);
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      badge.append(image);
      bar.append(badge);
    }

    // The level itself previews the step; its rewards claim it.
    const select = document.createElement('button');
    select.type = 'button';
    select.className = `${LEVEL_REWARD_CLASS}__step-select`;
    select.dataset.levelRewardStep = step.id;
    select.setAttribute('aria-label', this.describeStepLabel(step));
    select.title = select.getAttribute('aria-label');

    const level = document.createElement('span');
    level.className = `${LEVEL_REWARD_CLASS}__step-level`;
    level.textContent = i18n.t('level.levelShort', { level: step.level });
    select.append(level);
    bar.append(select);

    const rewards = document.createElement('span');
    rewards.className = `${LEVEL_REWARD_CLASS}__step-rewards`;
    step.entries.forEach((entry, index) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `${LEVEL_REWARD_CLASS}__step-reward`;
      chip.dataset.levelRewardReward = step.id;
      chip.dataset.levelRewardEntry = String(index);
      chip.dataset.state = step.state;
      // A card stays clickable even when the level is out of reach: its sheet is information.
      chip.disabled =
        (step.state === 'locked' || Boolean(entry.unavailable)) && !entry.card;
      const label = this.describeReward(entry);
      chip.title = `${label} - ${this.stateLabel(step)}`;
      chip.setAttribute('aria-label', chip.title);

      // The plate of the slot: gold while the reward is owed, grey once it is claimed.
      const frame = this.frameOf(entry.reward, step.state);
      if (frame) {
        chip.style.setProperty(
          `--${LEVEL_REWARD_CLASS}-slot-frame`,
          `url("${LevelRewardPopup.absoluteImage(frame)}")`
        );
      }

      if (entry.icon) {
        const image = document.createElement('img');
        image.className = `${LEVEL_REWARD_CLASS}__step-reward-icon`;
        // `resolveImagePath` fills the `<lang>` of an illustration with the card language.
        image.src = i18n.resolveImagePath(themeIcon(entry.icon));
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        chip.append(image);
      } else {
        chip.textContent = '?';
      }

      // The count in the corner, like a stack of the crafting hotbar.
      const count = document.createElement('span');
      count.className = `${LEVEL_REWARD_CLASS}__step-count`;
      count.textContent = String(entry.reward.quantity);
      count.setAttribute('aria-hidden', 'true');
      chip.append(count);

      rewards.append(chip);
    });
    bar.append(rewards);

    if (step.state === 'claimed') {
      const check = document.createElement('span');
      check.className = `${LEVEL_REWARD_CLASS}__step-check`;
      check.textContent = '✓';
      check.setAttribute('aria-hidden', 'true');
      bar.append(check);
    }

    item.append(bar);
    return item;
  }

  /**
   * Family of a reward, naming the plate of its slot.
   *
   * @param {object} reward - Normalized reward.
   * @returns {'items'|'card'|'booster'} The family.
   */
  kindOf(reward) {
    if (
      reward.kind === DAILY_REWARD_KINDS.CARD ||
      reward.kind === DAILY_REWARD_KINDS.RANDOM_CARD
    ) {
      return 'card';
    }
    if (reward.kind === DAILY_REWARD_KINDS.BOOSTER) return 'booster';
    return 'items';
  }

  /**
   * Plate of the slot of a reward, read from the `Frames` block of the file.
   *
   * @param {object} reward - Normalized reward.
   * @param {'claimed'|'claimable'|'locked'} state - State of the step.
   * @returns {string|null} The path, or null when the file declares no plate.
   */
  frameOf(reward, state) {
    const frames = this.snapshot?.frames;
    if (!frames) return null;
    const group = state === 'claimed' ? frames.claimed : frames.unclaimed;
    return group?.[this.kindOf(reward)] ?? null;
  }

  /**
   * Sentence read by a screen reader for one tile.
   *
   * @param {object} step - Step of the snapshot.
   * @returns {string} The label.
   */
  describeStepLabel(step) {
    return i18n.t('level.step.aria', {
      level: step.level,
      state: this.stateLabel(step),
    });
  }

  /**
   * Translated state of a step.
   *
   * @param {object} step - Step of the snapshot.
   * @returns {string} The state sentence.
   */
  stateLabel(step) {
    if (step.entries.some((entry) => entry.unavailable)) return i18n.t('level.state.unavailable');
    if (step.state === 'claimed') return i18n.t('level.state.claimed');
    if (step.state === 'claimable') return i18n.t('level.state.claimable');
    return i18n.t('level.state.locked', { level: step.level });
  }

  /**
   * Opens the extension picker of a booster, above the board.
   *
   * The choice is a QUESTION, not a claim: cancelling the popup leaves the level untouched, so the
   * reward can be claimed later. It is a nested dialog (appended after the board, so it paints on
   * top of it) rather than a row of buttons inside the board, where a stray click on a level
   * claimed it before the extension was chosen.
   *
   * @param {object} step - Step whose boosters need an extension.
   * @returns {void}
   */
  openSetPopup(step) {
    this.closeSetPopup();

    const overlay = document.createElement('div');
    overlay.className = `modal modal--stacked ${LEVEL_REWARD_CLASS}__pick`;
    overlay.dataset.levelRewardPick = '';

    const dialog = document.createElement('div');
    dialog.className = `modal__dialog ${LEVEL_REWARD_CLASS}__pick-dialog`;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'level-reward-pick-title');

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'level-reward-pick-title';
    title.textContent = i18n.t('level.booster.pick');

    const list = document.createElement('div');
    list.className = `${LEVEL_REWARD_CLASS}__pick-list`;
    (this.boosterChoices ?? []).forEach((choice) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn--ghost';
      button.dataset.levelRewardPickSet = choice.setId;
      button.textContent = choice.name;
      button.addEventListener('click', () => void this.confirmSetChoice(step, choice.setId));
      list.append(button);
    });

    const actions = document.createElement('div');
    actions.className = 'modal__actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn--ghost';
    cancel.dataset.levelRewardPickCancel = '';
    cancel.textContent = i18n.t('level.booster.cancel');
    cancel.addEventListener('click', () => this.closeSetPopup());
    actions.append(cancel);

    dialog.append(title, list, actions);
    overlay.append(dialog);
    // A backdrop click cancels too: the same gesture as everywhere else in the game.
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) this.closeSetPopup();
    });
    document.body.append(overlay);
    this.setPopup = overlay;
    list.querySelector('button')?.focus();
  }

  /**
   * Claims the waiting step with the extension picked in the popup.
   *
   * @param {object} step - Step that asked for an extension.
   * @param {string} setId - Chosen extension.
   * @returns {Promise<void>} Resolves once the claim finished.
   */
  async confirmSetChoice(step, setId) {
    this.pendingSetId = setId;
    this.closeSetPopup();
    // No anchor: `render()` replaced the reward picture when the popup opened, so the puff of the
    // claim rises from the middle of the screen instead of a stale element.
    await this.claimStep(step);
  }

  /**
   * Closes the extension picker without claiming anything.
   *
   * @returns {void}
   */
  closeSetPopup() {
    this.setPopup?.remove();
    this.setPopup = null;
  }

  /** Writes the label and availability of the claim button. */
  renderClaimButton() {
    const button = this.root?.querySelector('[data-level-reward-claim]');
    if (!button) return;
    const step = this.getSelectedStep();

    if (!step) {
      button.hidden = true;
      return;
    }
    button.hidden = false;

    const needsSet = this.needsSetChoice(step);
    button.textContent = needsSet ? i18n.t('level.booster.choose') : i18n.t('level.claim');
    // A step that still has to choose its extension stays clickable: the click opens the picker.
    button.disabled =
      this.isBusy ||
      step.state !== 'claimable' ||
      step.entries.some((entry) => entry.unavailable);
  }

  /**
   * Tells whether the boosters of the step still wait for a set.
   *
   * @param {object} step - Step of the snapshot.
   * @returns {boolean} True when the player has to pick an extension first.
   */
  needsSetChoice(step) {
    if (!this.boosterChoices || this.boosterChoices.length <= 1 || this.pendingSetId) return false;
    return step.entries.some(
      (entry) => entry.reward.kind === DAILY_REWARD_KINDS.BOOSTER && !entry.reward.setId
    );
  }

  /**
   * Handles a click on the frieze.
   *
   * @param {Event} event - Click event of the stages container.
   * @returns {void}
   */
  handleStagesClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const chip = target.closest('[data-level-reward-reward]');
    const bar = target.closest('[data-level-reward-step]');
    const stepId = chip?.dataset.levelRewardReward ?? bar?.dataset.levelRewardStep ?? null;
    if (!stepId) return;

    const step = this.flatSteps().find((entry) => entry.id === stepId);
    if (!step) return;

    if (chip) {
      const entry = step.entries[Number(chip.dataset.levelRewardEntry)] ?? null;
      // The picture of a known card opens its sheet, whatever the state of the level.
      if (entry?.card) {
        void cardDetailPopup.open(entry.card);
        return;
      }
      // Any other picture is the claim: the whole step is granted at once, then its rewards puff
      // above the bar (a drawn card opens the roulette).
      if (step.state === 'claimable') {
        void this.claimStep(step, chip);
        return;
      }
    }

    if (stepId === this.selectedStepId) {
      // A second tap on the level of a step that can be claimed claims it too.
      if (!chip) void this.claimStep(step);
      return;
    }

    this.selectedStepId = stepId;
    this.pendingSetId = null;
    soundManager.playUi(UI_SOUNDS.SECTION_SWITCH);
    this.render();
  }

  /**
   * Handles a click on the extension picker of a booster.
   *
   * @param {Event} event - Click event of the sets block.
   * @returns {void}
   */
  /** Claims the previewed step. */
  async handleClaim() {
    await this.claimStep(this.getSelectedStep());
  }

  /**
   * Claims a step and plays what it gave.
   *
   * @param {object|null} step - Step of the snapshot.
   * @param {Element|null} [anchor=null] - Reward picture that was clicked (the puff rises from it).
   * @returns {Promise<void>} Resolves once the board is redrawn and the gains are playing.
   */
  async claimStep(step, anchor = null) {
    if (!step || step.state !== 'claimable' || this.isBusy) return;
    if (this.needsSetChoice(step)) {
      // A booster that still has to pick its extension is a question, not a claim: the popup it
      // opens can be cancelled, which leaves the level unclaimed for later.
      this.selectedStepId = step.id;
      this.render();
      this.openSetPopup(step);
      return;
    }

    // Read the anchor before the board is redrawn: the node is replaced by `render()`.
    const anchorRect = anchor instanceof Element ? anchor.getBoundingClientRect() : null;
    this.isBusy = true;
    this.renderClaimButton();
    try {
      const result = await levelRewardManager.claim(step.id, { setId: this.pendingSetId });
      soundManager.playUi(UI_SOUNDS.REVEAL_STEP);
      Toast.success('level.claimedToast', { params: { level: step.level } });
      this.snapshot = await levelRewardManager.getSnapshot();
      this.pendingSetId = null;
      this.selectedStepId =
        this.flatSteps().find((entry) => entry.state === 'claimable')?.id ?? step.id;
      this.isBusy = false;
      this.render();
      this.showGain(step, anchorRect);
      if (Array.isArray(result.cards) && result.cards.length > 0) this.showCards(result);
    } catch (error) {
      console.error('[LevelRewardPopup] The level reward could not be claimed.', error);
      Toast.error(LevelRewardPopup.errorKey(error), {
        params: { level: error?.details?.level ?? step.level },
      });
      this.isBusy = false;
      this.render();
    }
  }

  /**
   * Floats "+N item" above the bar of a step just claimed.
   *
   * @param {object} step - Step that was claimed (its rewards are the ones just granted).
   * @param {DOMRect|null} rect - Position of the reward picture that was clicked.
   * @returns {void}
   */
  showGain(step, rect) {
    if (!this.root) return;
    const left = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const top = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    let offset = 0;

    step.entries.forEach((entry) => {
      const isCard =
        entry.reward.kind === DAILY_REWARD_KINDS.CARD ||
        entry.reward.kind === DAILY_REWARD_KINDS.RANDOM_CARD;
      if (isCard) return;

      const label = document.createElement('span');
      label.className = `${LEVEL_REWARD_CLASS}__float`;
      label.textContent = `+${this.describeReward(entry)}`;
      label.style.left = `${left + offset}px`;
      label.style.top = `${top}px`;
      label.setAttribute('aria-hidden', 'true');
      this.root.append(label);
      offset += 8;
      label.addEventListener('animationend', () => label.remove(), { once: true });
      window.setTimeout(() => label.remove(), GAIN_LIFETIME_MS);
    });
  }

  /**
   * Reveals the cards of a claim at the roulette (the draw is already written).
   *
   * @param {object} result - Return value of `LevelRewardManager.claim()`.
   * @returns {void}
   */
  showCards(result) {
    const reel = result.reel ?? { cards: result.cards, winnerIndex: 0 };
    soundManager.playUi(UI_SOUNDS.MODAL_OPEN);
    void cardRoulettePopup.open({
      cards: reel.cards,
      winnerIndex: reel.winnerIndex,
      titleKey: 'level.roulette.title',
    });
  }

  /**
   * Maps a claim failure to a translation key.
   *
   * @param {unknown} error - Error thrown by the manager.
   * @returns {string} The key the toast displays.
   */
  static errorKey(error) {
    switch (error?.code) {
      case LEVEL_REWARD_ERRORS.ALREADY_CLAIMED:
        return 'level.error.alreadyClaimed';
      case LEVEL_REWARD_ERRORS.LOCKED:
        return 'level.error.locked';
      case LEVEL_REWARD_ERRORS.CONTENT_NOT_RELEASED:
        return 'daily.error.notReleased';
      case LEVEL_REWARD_ERRORS.NO_SET:
        return 'daily.error.noSet';
      case LEVEL_REWARD_ERRORS.NO_STEP:
        return 'level.error.noReward';
      default:
        return 'level.error.claim';
    }
  }

  /**
   * Describes one reward: the label of its slot, its puff and its tooltip.
   *
   * @param {object} entry - `{ reward, card }` of the snapshot.
   * @returns {string} The sentence.
   */
  describeReward(entry) {
    const reward = entry.reward;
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
        if (!entry.card) return i18n.t('daily.reward.cardUnknown', { index: reward.cardId });
        return i18n.t('daily.reward.card', {
          name: entry.card.getName(cardLanguage.getLang()),
          rarity: getRarityLabel(entry.card.rarity, (key) => i18n.t(key)),
        });
      case DAILY_REWARD_KINDS.RANDOM_CARD:
        return i18n.t('daily.reward.randomCard', { count: reward.quantity });
      default:
        return i18n.t('daily.reward.unknown');
    }
  }

  /**
   * Re-reads the board after a claim made elsewhere.
   *
   * @returns {Promise<void>} Resolves once the board is up to date (or left as it was on failure).
   */
  async refresh() {
    if (!this.isOpen()) return;
    try {
      this.snapshot = await levelRewardManager.getSnapshot();
      if (!this.getSelectedStep()) this.selectDefaultStep();
      this.render();
    } catch (error) {
      console.warn('[LevelRewardPopup] The board could not be refreshed.', error);
    }
  }

  /**
   * Absolute URL of a stage background.
   *
   * A `url()` substituted into a custom property resolves against the stylesheet, never against the
   * document: the path is made absolute here, once.
   *
   * @param {string} path - `Background` of the stage.
   * @returns {string} The absolute URL.
   */
  static absoluteImage(path) {
    try {
      return new URL(path, document.baseURI).href;
    } catch (error) {
      console.warn('[LevelRewardPopup] The stage picture could not be resolved.', error);
      return path;
    }
  }

  /** Releases the subscriptions and removes the dialog. */
  destroy() {
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    this.unsubscribers = [];
    document.removeEventListener('keydown', this.handleKeyDown);
    this.closeSetPopup();
    this.root?.remove();
    this.root = null;
    this.mounted = false;
    this.snapshot = null;
    this.selectedStepId = null;
  }
}

/** Shared instance used by the application bootstrap. */
export const levelRewardPopup = new LevelRewardPopup();

export default levelRewardPopup;
