/**
 * StatsView - Booster count, completion, rarity distribution, account value ("Points"), most
 * drawn card, Mine Pick counters and the last openings.
 *
 * Reference: `.docs/steps/5.md` point 3. Reads `user_state["stats"]`, `user_state["boosterHistory"]`,
 * `user_state["minePick"]` (through `MinePickManager`) and the collection (via
 * `CollectionManager`). Only booster draws feed the opening counters: redeem/gift cards (steps 7 and
 * 8) and minepick-picked cards never touch `stats` — the Mine Pick keeps its own counters, because a
 * pick is not an opened booster.
 *
 * A PAGE OF ITS OWN
 *   These panels used to be a block at the bottom of the profile (`[data-panel="stats"]`) and, before
 *   that, a destination of the bottom bar. They are now the `stats` router view
 *   (`[data-view="stats"]`), opened from the small button of the profile and left with the back
 *   button under the title: the page shows nothing but the statistics, and it owns its lifecycle
 *   again (it follows `VIEW_CHANGED`, plus `LANG_CHANGED`, `BOOSTER_OPENED` and `MINE_PICK_UPDATED`).
 *
 * The history panel shows the last `boosters.historySize` (10) openings with their shareable
 * `minecards:` code, the trusted UTC date of the opening and the 5 cards: each thumbnail opens the
 * shared card detail popup (effects on), exactly like a pick of the Mine Pick history, and the code
 * is copied on click.
 */

import { EVENTS } from '../../utils/EventBus.js';
import i18n from '../../utils/I18n.js';
import cardLanguage from '../../utils/CardLanguage.js';
import { percentLabel, truncatePercent } from '../../utils/Percent.js';
import collectionManager from '../../business/CollectionManager.js';
import boosterManager, { SAVED_OPENINGS_SIZE } from '../../business/BoosterManager.js';
import { storageRepository, STORES } from '../../models/StorageRepository.js';
import { AccountManager, USER_STATE_KEYS } from '../../business/AccountManager.js';
import minePickManager from '../../business/MinePickManager.js';
import {
  SPARKS_EARNED_SOURCES,
  SPARKS_SPENT_SOURCES,
} from '../../business/SparksManager.js';
import miningManager from '../../business/MiningManager.js';
import tradeManager from '../../business/TradeManager.js';
import accountValueManager from '../../business/AccountValueManager.js';
import trophyManager from '../../business/TrophyManager.js';
import profileManager from '../../business/ProfileManager.js';
import { CARD_RARITY, getRarityLabel } from '../../classes/Card.js';
import { writeToClipboard } from '../../utils/Clipboard.js';
import { buildBoosterShareUrl } from '../../utils/BoosterShare.js';
import Toast from '../components/Toast.js';
import { createBoosterActionsMenu } from '../components/BoosterActionsMenu.js';
import { applyCardGlow } from '../../utils/Shine.js';
import cardDetailPopup from '../components/CardDetailPopup.js';
import { createCardVisual } from '../../utils/CardSourceManager.js';
import View from './View.js';

/** View name, matching `data-view="stats"` in `index.html`. */
export const STATS_VIEW_NAME = 'stats';

/** View the back button returns to: the profile, which carries the button that opens this page. */
export const STATS_BACK_VIEW = 'profile';

/** Number of past openings displayed. */
export const STATS_HISTORY_SIZE = 10;

/**
 * Terms of the account value ("Points") shown in the Points panel, as returned by
 * `AccountValueManager.build()`. Rows are sorted by descending value at render time; this order
 * only breaks ties.
 */
export const STATS_POINT_SOURCES = Object.freeze([
  'cardSaleValue',
  'distinctRarityValue',
  'bonusBoosterValue',
  'sparks',
  'resourceValue',
  'bundleValue',
  'customCurrencyValue',
  'profileCustomizationValue',
  'friendshipValue',
  'likeValue',
  'levelValue',
]);

export class StatsView extends View {
  /**
   * @param {HTMLElement} rootElement - The statistics `<section>` (`[data-view="stats"]`).
   * @param {object} [options] - View options.
   * @param {(viewName: string) => void} [options.onNavigate] - Called by the back button to switch
   *   view: the router belongs to `app.js`, which passes its `show()`.
   */
  constructor(rootElement, { onNavigate = null, onReplay = null } = {}) {
    super('StatsView');
    if (!rootElement || typeof rootElement.querySelector !== 'function') {
      throw new TypeError('StatsView requires the stats section element.');
    }

    this.root = rootElement;
    /** @type {((viewName: string) => void)|null} */
    this.onNavigate = typeof onNavigate === 'function' ? onNavigate : null;
    /** @type {((entry: object) => boolean)|null} Replays a saved opening in the opening view. */
    this.onReplay = typeof onReplay === 'function' ? onReplay : null;
    this.backButton = this.root.querySelector('[data-stats-back]');
    this.feedbackElement = this.root.querySelector('[data-stats-feedback]');
    this.boostersElement = this.root.querySelector('[data-stats-boosters]');
    this.godpacksElement = this.root.querySelector('[data-stats-godpacks]');
    this.levelElement = this.root.querySelector('[data-stats-level]');
    this.questsElement = this.root.querySelector('[data-stats-quests]');
    this.connectionsElement = this.root.querySelector('[data-stats-connections]');
    this.likesSentElement = this.root.querySelector('[data-stats-likes-sent]');
    this.likesReceivedElement = this.root.querySelector('[data-stats-likes-received]');
    this.craftedElement = this.root.querySelector('[data-stats-crafted]');
    this.completionGlobalElement = this.root.querySelector('[data-stats-completion-global]');
    this.completionSetsElement = this.root.querySelector('[data-stats-completion-sets]');
    this.rarityElement = this.root.querySelector('[data-stats-rarity]');
    this.soldElement = this.root.querySelector('[data-stats-sold]');
    this.soldTotalElement = this.root.querySelector('[data-stats-sold-total]');
    this.sparksSummaryElement = this.root.querySelector('[data-stats-sparks-summary]');
    this.sparksEarnedElement = this.root.querySelector('[data-stats-sparks-earned]');
    this.sparksSpentElement = this.root.querySelector('[data-stats-sparks-spent]');
    this.pointsSummaryElement = this.root.querySelector('[data-stats-points-summary]');
    this.pointsElement = this.root.querySelector('[data-stats-points]');
    this.topElement = this.root.querySelector('[data-stats-top]');
    this.historyElement = this.root.querySelector('[data-stats-history]');
    this.historyEmptyElement = this.root.querySelector('[data-stats-history-empty]');
    this.savedElement = this.root.querySelector('[data-stats-saved]');
    this.savedEmptyElement = this.root.querySelector('[data-stats-saved-empty]');
    this.savedCountElement = this.root.querySelector('[data-stats-saved-count]');
    this.minepickSummaryElement = this.root.querySelector('[data-stats-minepick-summary]');
    this.minepickRarityElement = this.root.querySelector('[data-stats-minepick-rarity]');
    this.minepickRarestElement = this.root.querySelector('[data-stats-minepick-rarest]');
    this.minepickHistoryElement = this.root.querySelector('[data-stats-minepick-history]');
    this.miningSummaryElement = this.root.querySelector('[data-stats-mining-summary]');
    this.miningBlocksElement = this.root.querySelector('[data-stats-mining-blocks]');
    this.miningResourcesElement = this.root.querySelector('[data-stats-mining-resources]');
    this.tradeSummaryElement = this.root.querySelector('[data-stats-trade-summary]');
    this.tradeClosedElement = this.root.querySelector('[data-stats-trade-closed]');
    this.tradeRarityElement = this.root.querySelector('[data-stats-trade-rarity]');

    /** @type {Array<{code: string|null, setId: string, openedAt: string|null, godpack: boolean, set: object|null, cards: Array}>} */
    this.historyEntries = [];
    /** @type {Array<{id: string, setId: string, openedAt: string|null, godpack: boolean, set: object|null, cards: Array}>} */
    this.savedEntries = [];
    this.assertMarkup();

    /** @type {boolean} True while the view is loading its data. */
    this.isLoading = false;
  }

  /**
   * Verifies that the markup matches the contract expected by this view.
   *
   * @returns {void}
   * @throws {Error} When a required element is missing from `index.html`.
   */
  assertMarkup() {
    this.requireMarkup([
      ['[data-stats-back]', this.backButton],
      ['[data-stats-boosters]', this.boostersElement],
      ['[data-stats-godpacks]', this.godpacksElement],
      ['[data-stats-level]', this.levelElement],
      ['[data-stats-quests]', this.questsElement],
      ['[data-stats-connections]', this.connectionsElement],
      ['[data-stats-likes-sent]', this.likesSentElement],
      ['[data-stats-likes-received]', this.likesReceivedElement],
      ['[data-stats-crafted]', this.craftedElement],
      ['[data-stats-completion-global]', this.completionGlobalElement],
      ['[data-stats-completion-sets]', this.completionSetsElement],
      ['[data-stats-rarity]', this.rarityElement],
      ['[data-stats-sold]', this.soldElement],
      ['[data-stats-sold-total]', this.soldTotalElement],
      ['[data-stats-sparks-summary]', this.sparksSummaryElement],
      ['[data-stats-sparks-earned]', this.sparksEarnedElement],
      ['[data-stats-sparks-spent]', this.sparksSpentElement],
      ['[data-stats-points-summary]', this.pointsSummaryElement],
      ['[data-stats-points]', this.pointsElement],
      ['[data-stats-top]', this.topElement],
      ['[data-stats-history]', this.historyElement],
      ['[data-stats-saved]', this.savedElement],
      ['[data-stats-minepick-summary]', this.minepickSummaryElement],
      ['[data-stats-minepick-rarity]', this.minepickRarityElement],
      ['[data-stats-minepick-history]', this.minepickHistoryElement],
      ['[data-stats-mining-summary]', this.miningSummaryElement],
      ['[data-stats-mining-blocks]', this.miningBlocksElement],
      ['[data-stats-mining-resources]', this.miningResourcesElement],
      ['[data-stats-trade-summary]', this.tradeSummaryElement],
      ['[data-stats-trade-closed]', this.tradeClosedElement],
      ['[data-stats-trade-rarity]', this.tradeRarityElement],
    ]);
  }

  /**
   * Subscribes to the events and loads the first render.
   *
   * @returns {Promise<void>} Resolves once the first render finished.
   */
  async init() {
    if (this.isInitialized) return;
    this.isInitialized = true;
    this.log('Initializing…');
    this.bindEvents();
    this.subscribeToEvents();
    await this.reload();
    this.log('Ready.');
  }

  /**
   * Attaches the DOM listeners of the history panel (delegated) and of the detail modal.
   *
   * @returns {void}
   */
  bindEvents() {
    this.listen(this.backButton, 'click', () => this.onNavigate?.(STATS_BACK_VIEW));
    this.listen(this.historyElement, 'click', (event) => this.handleHistoryClick(event));
    this.listen(this.savedElement, 'click', (event) => this.handleSavedClick(event));
    this.log('DOM listeners bound.');
  }

  /**
   * Subscribes to the application events the view depends on.
   *
   * @returns {void}
   */
  subscribeToEvents() {
    this.subscribe(EVENTS.VIEW_CHANGED, (payload) => {
      if (!payload || typeof payload.view !== 'string') return;
      if (payload.view === STATS_VIEW_NAME) {
        this.handleViewActivated();
      } else if (payload.previousView === STATS_VIEW_NAME) {
        this.handleViewDeactivated();
      }
    });
    this.subscribe(EVENTS.LANG_CHANGED, () => this.handleLanguageChanged());
    this.subscribe(EVENTS.CARD_LANG_CHANGED, () => this.handleLanguageChanged());
    // An opening moves every counter of the page: it is only repainted while it is on screen, since
    // the activation of the view reloads it anyway.
    this.subscribe(EVENTS.BOOSTER_OPENED, () => {
      if (this.isActive) this.handleBoosterOpened();
    });
    // The Sparks ledger moves with every sale and purchase, wherever it happens: the panel
    // follows while the page is on screen, like the counters above.
    this.subscribe(EVENTS.SPARKS_UPDATED, () => {
      if (this.isActive) this.handleBoosterOpened();
    });
    // A mine pick writes a card and its own counters: the dedicated panel follows it, but only
    // while the panels are displayed (the activation of the view reloads them anyway).
    this.subscribe(EVENTS.MINE_PICK_UPDATED, () => {
      if (this.isActive) this.handleBoosterOpened();
    });
    // A block broken on the mine screen moves its own counters: the panel follows, but only while
    // the panels are displayed (the activation of the view reloads them anyway).
    this.subscribe(EVENTS.MINING_UPDATED, () => {
      if (this.isActive) this.handleBoosterOpened();
    });
    // A trade changes its local counters (and the Ender Eyes balance): the panel follows while it is
    // on screen, and the activation of the view reloads it anyway.
    this.subscribe(EVENTS.TRADES_UPDATED, () => {
      if (this.isActive) this.handleBoosterOpened();
    });
    this.log('Event subscriptions registered.');
  }

  /**
   * Reloads the stats and the completion, then re-renders every panel.
   *
   * @returns {Promise<void>} Resolves once the view is rendered (or the error shown).
   */
  async reload() {
    if (this.isLoading) return;
    this.isLoading = true;
    this.setFeedback(null);
    this.log('Loading the statistics…');
    try {
      const stats = (await storageRepository.getItem(STORES.USER_STATE, USER_STATE_KEYS.STATS)) ?? {};
      // The level is derived from the experience and the unlocked trophies, so it is read from the
      // trophy evaluation rather than copied into `stats`: the panel and the profile can never show
      // two different levels.
      const trophyState = await trophyManager.getSummary();
      const view = await collectionManager.getCollectionView();
      const history = await boosterManager.getBoosterHistory(STATS_HISTORY_SIZE);
      const saved = await boosterManager.getSavedOpenings();
      const minepick = await minePickManager.getState();
      // The picked cards are resolved before the panel is drawn: a pick of an extension that the
      // collection view does not list (an upcoming set) still has a card to show.
      const minepickCards = await StatsView.resolveMinePickCards(minepick, view);
      const trading = await tradeManager.getState();
      const mining = await miningManager.getState({ lang: cardLanguage.getLang() });
      const miningBlocks = await miningManager.listBlocks(cardLanguage.getLang());
      const miningResources = await miningManager.listResources();
      const points = await this.loadAccountValue(view, stats, trophyState?.level?.level);
      this.renderBoosters(stats);
      this.renderProgress(stats, trophyState.level?.level);
      this.renderCompletion(view);
      this.renderRarity(stats);
      this.renderSold(stats);
      this.renderSparks(stats);
      this.renderPoints(points);
      this.renderTop(stats, view);
      this.renderMinePick(minepick, view, minepickCards);
      this.renderMining(mining, miningBlocks, miningResources);
      this.renderTrades(trading);
      this.renderHistory(history);
      this.renderSaved(saved);
    } catch (error) {
      console.error('[StatsView] The statistics could not be loaded.', error);
      this.setFeedback('stats.error.load', 'error');
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * Renders the booster counter.
   *
   * @param {object} stats - Raw `user_state["stats"]` value.
   * @returns {void}
   */
  renderBoosters(stats) {
    const count = Number.isFinite(stats?.boostersOpened) ? stats.boostersOpened : 0;
    this.boostersElement.textContent = String(Math.max(0, count));
    const godpacks = Number.isFinite(stats?.godpacksOpened) ? stats.godpacksOpened : 0;
    this.godpacksElement.textContent = i18n.t('stats.godpacks', { count: Math.max(0, godpacks) });
  }

  /**
   * Renders the account-wide progression counters (level, completed quests and connection days).
   *
   * @param {object} stats - Raw `user_state["stats"]` value.
   * @param {unknown} level - Level returned by the trophy evaluation.
   * @returns {void}
   */
  renderProgress(stats, level) {
    const safeLevel = Number.isInteger(level) && level > 0 ? level : 1;
    const quests = Number.isInteger(stats?.questsCompleted) && stats.questsCompleted >= 0
      ? stats.questsCompleted
      : 0;
    const connections =
      Number.isInteger(stats?.daysConnected) && stats.daysConnected >= 0 ? stats.daysConnected : 0;
    this.levelElement.textContent = String(safeLevel);
    this.questsElement.textContent = String(quests);
    this.connectionsElement.textContent = String(connections);
    // Both counters are kept by `LikesManager` from what the worker answers, so a save that never
    // went online simply shows zero.
    const likesSent =
      Number.isInteger(stats?.likesSent) && stats.likesSent >= 0 ? stats.likesSent : 0;
    const likesReceived =
      Number.isInteger(stats?.likesReceived) && stats.likesReceived >= 0 ? stats.likesReceived : 0;
    this.likesSentElement.textContent = String(likesSent);
    this.likesReceivedElement.textContent = String(likesReceived);
    // Items crafted in the crafting table, every result type together (`CraftManager`). Read through
    // `AccountManager`: the raw total can lag behind its per-result detail (see
    // `readCraftedTotal`), and this page must show the same number as the medals.
    this.craftedElement.textContent = String(AccountManager.readCraftedTotal(stats));
  }

  /**
   * Renders the global completion line and one native bar per extension.
   *
   * The promo groups are skipped: they have no completion to compare.
   *
   * @param {{completion: object, sets: object}} view - Collection view from the manager.
   * @returns {void}
   */
  renderCompletion(view) {
    // Promo groups carry an empty counter: they are never drawn, so there is no ratio to draw and
    // a 0/0 bar would only be noise (see `CollectionManager`).
    const ratedSets = Object.values(view?.sets ?? {}).filter((set) => set?.promo !== true);
    const total = view?.completion?.total ?? 0;
    const owned = view?.completion?.owned ?? 0;
    if (total === 0) {
      this.completionGlobalElement.textContent = i18n.t('stats.completion.empty');
    } else {
      const percent = percentLabel(owned / total);
      // The collection page prints the same line: one template, so the two pages cannot drift.
      this.completionGlobalElement.textContent = i18n.t('collection.progress', { owned, total, percent });
    }

    this.completionSetsElement.textContent = '';
    ratedSets
      .sort((left, right) => String(left.name ?? left.setId).localeCompare(String(right.name ?? right.setId)))
      .forEach((set) => {
        this.completionSetsElement.appendChild(
          this.buildBar(set.name ?? set.setId, set.completion?.owned ?? 0, set.completion?.total ?? 0)
        );
      });
  }

  /**
   * Renders one native bar per rarity from `stats.drawsByRarity`.
   *
   * @param {object} stats - Raw `user_state["stats"]` value.
   * @returns {void}
   */
  renderRarity(stats) {
    const draws = stats?.drawsByRarity ?? {};
    const rarities = Array.from({ length: CARD_RARITY.MAX }, (_, index) => CARD_RARITY.MIN + index);
    const total = rarities.reduce((sum, rarity) => sum + (Number(draws[String(rarity)]) || 0), 0);
    this.rarityElement.textContent = '';
    if (total === 0) {
      this.rarityElement.textContent = i18n.t('stats.rarity.empty');
      return;
    }
    rarities.forEach((rarity) => {
      const count = Number(draws[String(rarity)]) || 0;
      const label = getRarityLabel(rarity, (key) => i18n.t(key));
      this.rarityElement.appendChild(this.buildBar(label, count, total));
    });
  }

  /**
   * Renders one native bar per rarity from `stats.soldByRarity`.
   *
   * Same shape as the draws panel on purpose: the two read against each other, and a missing
   * counter (a save from before sales were recorded) simply shows the empty line.
   *
   * @param {object} stats - Raw `user_state["stats"]` value.
   * @returns {void}
   */
  renderSold(stats) {
    const sold = stats?.soldByRarity ?? {};
    const rarities = Array.from({ length: CARD_RARITY.MAX }, (_, index) => CARD_RARITY.MIN + index);
    const total = rarities.reduce((sum, rarity) => sum + (Number(sold[String(rarity)]) || 0), 0);
    this.soldTotalElement.textContent = i18n.t('stats.sold.total', { count: total });
    this.soldTotalElement.hidden = total === 0;
    this.soldElement.textContent = '';
    if (total === 0) {
      this.soldElement.textContent = i18n.t('stats.sold.empty');
      return;
    }
    rarities.forEach((rarity) => {
      const count = Number(sold[String(rarity)]) || 0;
      const label = getRarityLabel(rarity, (key) => i18n.t(key));
      this.soldElement.appendChild(this.buildBar(label, count, total));
    });
  }

  /**
   * Renders the Sparks ledger: the totals, the net balance and both per-origin breakdowns.
   *
   * The signed net is written here rather than in the dictionaries: the sign is the same in
   * every language, only the surrounding sentence is translated.
   *
   * @param {object} stats - Raw `user_state["stats"]` value.
   * @returns {void}
   */
  renderSparks(stats) {
    const earned = Math.max(0, Number(stats?.sparksEarned) || 0);
    const spent = Math.max(0, Number(stats?.sparksSpent) || 0);
    const net = earned - spent;
    this.sparksSummaryElement.textContent = i18n.t('stats.sparks.summary', {
      earned,
      spent,
      net: net === 0 ? '0' : `${net > 0 ? '+' : '−'}${Math.abs(net)}`,
    });
    this.renderSources(
      this.sparksEarnedElement,
      stats?.sparksEarnedBySource,
      SPARKS_EARNED_SOURCES,
      'stats.sparks.empty.earned'
    );
    this.renderSources(
      this.sparksSpentElement,
      stats?.sparksSpentBySource,
      SPARKS_SPENT_SOURCES,
      'stats.sparks.empty.spent'
    );
  }

  /**
   * Computes the account value ("Points") and its per-source breakdown.
   *
   * `AccountValueManager.build()` reads every account source itself and a missing source counts
   * zero, so the only failure left is an unreadable save. The panel then shows its empty line
   * instead of breaking the whole statistics page.
   *
   * @param {{entries: object[]}} view - Collection view from the manager.
   * @param {object} stats - Raw `user_state["stats"]` value (its received likes are a points term).
   * @param {unknown} level - Level returned by the trophy evaluation.
   * @returns {Promise<object|null>} The breakdown of `AccountValueManager.build()`, or null.
   */
  async loadAccountValue(view, stats, level) {
    try {
      return await accountValueManager.build({
        entries: view?.entries ?? [],
        level: Number.isInteger(level) && level > 0 ? level : 1,
        likes: Math.max(0, Number(stats?.likesReceived) || 0),
      });
    } catch (error) {
      console.warn('[StatsView] The account value could not be computed.', error);
      return null;
    }
  }

  /**
   * Renders the Points panel: the exact total and one bar per source that contributes points.
   *
   * The sources are the terms of the account value formula (`AccountValueManager`), sorted from
   * the biggest to the smallest so the main source reads first. A zero term is left out, like the
   * Sparks origins above: the panel answers "where do my points come from". Each row shows the
   * exact amount with the separators of the active language, and its share of the total.
   *
   * @param {object|null} breakdown - Value returned by `loadAccountValue()`.
   * @returns {void}
   */
  renderPoints(breakdown) {
    const total = Math.max(0, Math.trunc(Number(breakdown?.total) || 0));
    this.pointsElement.textContent = '';
    if (!breakdown || total === 0) {
      this.pointsSummaryElement.textContent = '';
      this.pointsElement.textContent = i18n.t('stats.points.empty');
      return;
    }
    this.pointsSummaryElement.textContent = i18n.t('stats.points.summary', {
      total: StatsView.formatPoints(total),
    });
    STATS_POINT_SOURCES.map((key) => ({
      key,
      value: Math.max(0, Math.trunc(Number(breakdown[key]) || 0)),
    }))
      .filter((row) => row.value > 0)
      .sort((left, right) => right.value - left.value)
      .forEach((row) => {
        this.pointsElement.appendChild(
          this.buildPointsBar(i18n.t(`stats.points.source.${row.key}`), row.value, total)
        );
      });
  }

  /**
   * Formats an exact point amount with the separators of the active language.
   *
   * The Points panel details where the points come from, so it keeps every digit, unlike the
   * compact total of the profile card: `12 345` in French, `12,345` in English.
   *
   * @param {number} value - Point amount.
   * @returns {string} The exact amount as text.
   */
  static formatPoints(value) {
    const amount = Math.max(0, Math.trunc(Number(value) || 0));
    const lang = String(i18n.getLang() ?? 'fr').toLowerCase();
    try {
      return new Intl.NumberFormat(lang.startsWith('fr') ? 'fr' : 'en').format(amount);
    } catch (error) {
      console.warn('[StatsView] The point amount could not be formatted.', error);
      return String(amount);
    }
  }

  /**
   * Builds one row of the Points panel: label, exact amount with its share, and a bar.
   *
   * @param {string} label - Source label.
   * @param {number} points - Points of this source.
   * @param {number} total - Account total.
   * @returns {HTMLElement} The bar row.
   */
  buildPointsBar(label, points, total) {
    const safeTotal = Math.max(0, Number(total) || 0);
    const safePoints = Math.max(0, Number(points) || 0);
    const ratio = safeTotal > 0 ? Math.min(1, safePoints / safeTotal) : 0;
    const percent = truncatePercent(ratio);

    const row = document.createElement('div');
    row.className = 'stats__bar';

    const header = document.createElement('div');
    header.className = 'stats__bar-header';
    const name = document.createElement('span');
    name.className = 'stats__bar-label';
    name.textContent = label;
    const value = document.createElement('span');
    value.className = 'stats__bar-value';
    value.textContent = i18n.t('stats.points.row', {
      points: StatsView.formatPoints(safePoints),
      percent: i18n.t('percent.value', { percent: percentLabel(ratio) }),
    });
    header.appendChild(name);
    header.appendChild(value);

    const track = document.createElement('div');
    track.className = 'stats__track';
    const fill = document.createElement('div');
    fill.className = 'stats__fill';
    fill.style.width = `${percent}%`;
    fill.setAttribute('role', 'progressbar');
    fill.setAttribute('aria-valuenow', String(percent));
    fill.setAttribute('aria-valuemin', '0');
    fill.setAttribute('aria-valuemax', '100');
    fill.setAttribute('aria-label', label);
    fill.setAttribute('aria-valuetext', value.textContent);
    track.appendChild(fill);

    row.appendChild(header);
    row.appendChild(track);
    return row;
  }

  /**
   * Renders one bar per origin that actually moved Sparks.
   *
   * Origins at zero are left out: a player who never used the Wandering Trader does not need a
   * row telling them so, and the breakdown reads as "where my Sparks come from".
   *
   * @param {HTMLElement} target - Bars container.
   * @param {unknown} raw - Stored per-origin map.
   * @param {readonly string[]} sources - Known origins, in display order.
   * @param {string} emptyKey - i18n key shown when nothing was recorded.
   * @returns {void}
   */
  renderSources(target, raw, sources, emptyKey) {
    const map = raw && typeof raw === 'object' ? raw : {};
    const total = sources.reduce((sum, id) => sum + (Number(map[id]) || 0), 0);
    target.textContent = '';
    if (total === 0) {
      target.textContent = i18n.t(emptyKey);
      return;
    }
    sources.forEach((id) => {
      const count = Number(map[id]) || 0;
      if (count <= 0) return;
      target.appendChild(this.buildBar(i18n.t(`stats.sparks.source.${id}`), count, total));
    });
  }

  /**
   * Renders the most drawn card (name, illustration thumbnail, draw count).
   *
   * @param {object} stats - Raw `user_state["stats"]` value.
   * @param {{entries: object[]}} view - Collection view from the manager.
   * @returns {void}
   */
  renderTop(stats, view) {
    this.topElement.textContent = '';
    const drawsByCard = stats?.drawsByCard ?? {};
    const pairs = Object.entries(drawsByCard).filter(([, count]) => Number(count) > 0);
    if (pairs.length === 0) {
      this.topElement.textContent = i18n.t('stats.top.empty');
      return;
    }
    pairs.sort((left, right) => right[1] - left[1]);
    const [key, count] = pairs[0];
    const entry = (view?.entries ?? []).find((candidate) => candidate.key === key);

    const wrapper = document.createElement('div');
    wrapper.className = 'stats__top-card';

    if (entry?.card) {
      applyCardGlow(wrapper, entry.card);
      const image = createCardVisual(entry.card, {
        className: 'stats__top-image',
        alt: entry.card.getName(cardLanguage.getLang()),
        // A full printing, like a collection tile: the top card is a panel of its own, not a
        // textless thumbnail.
        loading: 'lazy',
      });
      if (image instanceof HTMLImageElement) {
        image.addEventListener('error', () => {
          console.warn(`[StatsView] Top card illustration not found for "${key}": ${image.src}`);
          image.hidden = true;
        });
      }
      wrapper.appendChild(image);
    }

    const name = document.createElement('p');
    name.className = 'stats__top-name';
    name.textContent = entry?.card?.getName(cardLanguage.getLang()) ?? key;
    wrapper.appendChild(name);

    const draws = document.createElement('p');
    draws.className = 'stats__top-count';
    draws.textContent = i18n.t('collection.quantity', { count });
    wrapper.appendChild(draws);

    this.topElement.appendChild(wrapper);
    this.log(`Top card: "${key}" drawn ${count} time(s).`);
  }

  // __STATS_MINE_PICK__

  /**
   * Resolves the cards of the Mine Pick counters and history.
   *
   * A pick is stored as a collection key. The collection view only lists the extensions that are
   * released and shown, so a card of an extension the collection hides has no entry there, exactly
   * like a pick written before its extension was locked again. The key is then resolved from the
   * loaded extension files, the way the booster history does it, so the panel never loses a card
   * the opening history still displays.
   *
   * @param {object} state - State returned by `MinePickManager.getState()`.
   * @param {{entries: object[]}} view - Collection view from the manager.
   * @returns {Promise<Map<string, object>>} The resolved cards, keyed by collection key.
   */
  static async resolveMinePickCards(state, view) {
    const entries = new Map(
      (view?.entries ?? []).filter((entry) => entry?.key).map((entry) => [entry.key, entry])
    );
    const keys = new Set([
      ...(Array.isArray(state?.history) ? state.history : []).map((pick) => pick?.key),
      ...Object.keys(state?.picksByCard ?? {}),
    ]);
    const resolved = new Map();
    await Promise.all(
      Array.from(keys).map(async (key) => {
        if (typeof key !== 'string' || key === '') return;
        const catalogCard = entries.get(key)?.card;
        if (catalogCard) {
          resolved.set(key, catalogCard);
          return;
        }
        try {
          const card = await boosterManager.getCardByKey(key);
          if (card) resolved.set(key, card);
        } catch (error) {
          console.warn(`[StatsView] Mine Pick card "${key}" could not be resolved.`, error);
        }
      })
    );
    return resolved;
  }

  /**
   * Renders the dedicated Mine Pick counters.
   *
   * The feature has its own block on purpose: a picked card is not an opened booster, so it is
   * counted here (picks, distribution by rarity, best pick, last packs) and never in the opening
   * counters above.
   *
   * @param {object} state - State returned by `MinePickManager.getState()`.
   * @param {{entries: object[]}} view - Collection view from the manager (resolves the card keys).
   * @param {Map<string, object>} cardsByKey - Cards resolved by `resolveMinePickCards()`.
   * @returns {void}
   */
  renderMinePick(state, view, cardsByKey = new Map()) {
    if (this.minepickSummaryElement) {
      const summary = i18n.t('stats.minepick.summary', {
        total: state?.totalPicks ?? 0,
        remaining: state?.remaining ?? 0,
        picksPerDay: state?.picksPerDay ?? 0,
      });
      this.minepickSummaryElement.textContent = summary;
    }

    if (this.minepickRarityElement) {
      this.minepickRarityElement.textContent = '';
      const picks = state?.picksByRarity ?? {};
      const rarities = Array.from({ length: CARD_RARITY.MAX }, (_, index) => CARD_RARITY.MIN + index);
      const total = rarities.reduce((sum, rarity) => sum + (Number(picks[String(rarity)]) || 0), 0);
      if (total === 0) {
        this.minepickRarityElement.textContent = i18n.t('stats.minepick.rarity.empty');
      } else {
        rarities.forEach((rarity) => {
          const count = Number(picks[String(rarity)]) || 0;
          this.minepickRarityElement.appendChild(
            this.buildBar(getRarityLabel(rarity, (key) => i18n.t(key)), count, total)
          );
        });
      }
    }

    if (this.minepickRarestElement) {
      const rarest = this.resolveRarestPick(state, cardsByKey);
      this.minepickRarestElement.textContent = rarest
        ? i18n.t('stats.minepick.rarest', {
            name: rarest.card.getName(cardLanguage.getLang()),
            rarity: getRarityLabel(rarest.rarity, (key) => i18n.t(key)),
          })
        : i18n.t('stats.minepick.rarest.empty');
    }

    if (this.minepickHistoryElement) {
      this.minepickHistoryElement.textContent = '';
      const picks = Array.isArray(state?.history) ? state.history : [];
      if (picks.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'stats__line';
        empty.textContent = i18n.t('stats.minepick.history.empty');
        this.minepickHistoryElement.appendChild(empty);
      } else {
        picks.forEach((pick) => {
          this.minepickHistoryElement.appendChild(this.buildMinePickEntry(pick, view, cardsByKey));
        });
      }
    }

    this.log(`Mine Pick: ${state?.totalPicks ?? 0} pick(s), ${state?.remaining ?? 0} left today.`);
  }

  /**
   * Renders the Trades panel from the LOCAL counters of the exchange feature.
   *
   * Those counters are written by `TradeManager` inside the save (`user_state["trades"].stats`),
   * like every other statistic of the game: `buildStatsView` already shapes them, so the panel and
   * the trade screen can never diverge. Ender Eyes are server-side, the counters are not.
   *
   * @param {object} state - State returned by `TradeManager.getState()`.
   * @returns {void}
   */
  renderTrades(state) {
    const stats = tradeManager.buildStatsView(state.stats);
    const totals = stats.totals;
    this.tradeSummaryElement.textContent = i18n.t('stats.trade.summary', {
      completed: totals.completed,
      given: totals.cards_given,
      received: totals.cards_received,
      sparks: totals.sparks_spent,
      eyes: totals.ender_eyes_spent,
    });
    this.tradeClosedElement.textContent = i18n.t('stats.trade.closed', {
      cancelled: totals.cancelled,
      declined: totals.declined,
      expired: totals.expired,
    });

    this.tradeRarityElement.textContent = '';
    const byRarity = stats.by_rarity ?? {};
    const rows = Object.entries(byRarity)
      .filter(([, row]) => row && row.completed > 0)
      .sort(([a], [b]) => Number(b) - Number(a));
    if (rows.length === 0) {
      this.tradeRarityElement.textContent = i18n.t('stats.trade.empty');
      return;
    }
    rows.forEach(([rarity, row]) => {
      const label = getRarityLabel(Number(rarity), (key) => i18n.t(key));
      this.tradeRarityElement.appendChild(this.buildBar(label, row.completed, totals.completed));
    });
  }

  /**
   * Renders the Mine panel: the allowance, the blocks broken per KIND and the resources harvested.
   *
   * The per-kind counters are the dedicated statistics of the mine (`blocksMined` in
   * `user_state["mining"]`), which is why every declared block gets a bar - including the ones the
   * player never came across, whose bar is simply empty (a catalogue, not a scoreboard).
   *
   * @param {object} state - State returned by `MiningManager.getState()`.
   * @param {Array<{id: string, name: string}>} blocks - Block kinds, in declaration order.
   * @param {Array<{slug: string, type: string, nameKey: string}>} resources - Harvestable resources.
   * @returns {void}
   */
  renderMining(state, blocks, resources) {
    if (this.miningSummaryElement) {
      this.miningSummaryElement.textContent = i18n.t('stats.mining.summary', {
        total: state?.totalMined ?? 0,
        remaining: state?.remaining ?? 0,
        blocksPerDay: state?.blocksPerDay ?? 0,
      });
    }

    if (this.miningBlocksElement) {
      this.miningBlocksElement.textContent = '';
      const mined = state?.blocksMined ?? {};
      const total = Object.values(mined).reduce((sum, count) => sum + (Number(count) || 0), 0);
      if (total === 0) {
        this.miningBlocksElement.textContent = i18n.t('stats.mining.empty');
      } else {
        (blocks ?? []).forEach((block) => {
          const count = Number(mined[block.id]) || 0;
          this.miningBlocksElement.appendChild(this.buildBar(block.name, count, total));
        });
      }
    }

    if (this.miningResourcesElement) {
      const harvested = state?.resources ?? {};
      // Every resource the mine can give is listed, even at zero: the panel is a catalogue, like
      // the bars above it, and a resource that is missing from the line reads as a bug rather than
      // as an empty stock. A resource the configuration no longer declares is appended as well, so
      // a save never hides what the player actually holds.
      const declared = new Map((resources ?? []).map((resource) => [resource.slug, resource]));
      Object.keys(harvested).forEach((slug) => {
        if (!declared.has(slug)) declared.set(slug, { slug, type: slug, nameKey: null });
      });

      const lines = Array.from(declared.values()).map(
        (resource) =>
          `${this.resolveResourceLabel(resource)} : ${Number(harvested[resource.slug]) || 0}`
      );
      this.miningResourcesElement.textContent =
        lines.length > 0 ? lines.join(' · ') : i18n.t('stats.mining.empty');
    }
  }

  /**
   * Label of a resource: its translation, falling back to the raw type of the configuration.
   *
   * `settings/mining.json` decides what a block gives; a resource added there before its two
   * translations still reads as something (`Stone Dust`) instead of a raw key.
   *
   * @param {{nameKey?: string, type?: string}} resource - Resource descriptor.
   * @returns {string} The player-facing label.
   */
  resolveResourceLabel(resource) {
    const key = resource?.nameKey;
    if (!key) return resource?.type ?? '';
    const translated = i18n.t(key);
    return translated === key ? resource.type ?? translated : translated;
  }

  /**
   * Finds the rarest card ever picked.
   *
   * @param {object} state - State returned by `MinePickManager.getState()`.
   * @param {Map<string, object>} cardsByKey - Cards resolved by `resolveMinePickCards()`.
   * @returns {{key: string, rarity: number, card: object, count: number}|null} The best pick.
   */
  resolveRarestPick(state, cardsByKey) {
    let best = null;

    Object.entries(state?.picksByCard ?? {}).forEach(([key, count]) => {
      const card = cardsByKey.get(key) ?? null;
      const rarity = card?.rarity ?? 0;
      if (!card || rarity <= 0) return;
      if (!best || rarity > best.rarity) {
        best = { key, rarity, card, count };
      }
    });
    return best;
  }

  /**
   * Builds one entry of the Mine Pick history: the day, the extension, the kept card and its
   * illustration.
   *
   * A pick has no shareable code and only one card: the thumbnail is the entry point to the large
   * card detail, which already carries the name, the index, the rarity and the extension.
   *
   * @param {{day: string|null, setId: string, setName: string|null, key: string, rarity: number,
   *   godpack: boolean}} pick - History entry written by `MinePickManager`.
   * @param {{entries: object[]}} view - Collection view from the manager.
   * @param {Map<string, object>} cardsByKey - Cards resolved by `resolveMinePickCards()`.
   * @returns {HTMLElement} The list item.
   */
  buildMinePickEntry(pick, view, cardsByKey = new Map()) {
    const item = document.createElement('li');
    item.className = 'stats__history-entry';

    const head = document.createElement('div');
    head.className = 'stats__history-head';
    const meta = document.createElement('p');
    meta.className = 'stats__history-meta';
    const setName = document.createElement('span');
    setName.className = 'stats__history-set';
    setName.textContent = pick.setName ?? pick.setId;
    const date = document.createElement('time');
    date.className = 'stats__history-date';
    if (pick.pickedAt) date.setAttribute('datetime', pick.pickedAt);
    date.textContent = i18n.t('stats.history.date', {
      date: pick.day ?? StatsView.formatHistoryDate(pick.pickedAt),
    });
    meta.append(setName, date);
    head.appendChild(meta);
    if (pick.godpack) {
      const badge = document.createElement('span');
      badge.className = 'stats__history-badge';
      badge.textContent = i18n.t('stats.history.godpack');
      head.appendChild(badge);
    }
    item.appendChild(head);

    const entry = (view?.entries ?? []).find((candidate) => candidate.key === pick.key);
    // The resolved map also covers the extensions the collection view hides, so the thumbnail is
    // never missing while the opening history draws the very same card.
    const card = cardsByKey.get(pick.key) ?? entry?.card ?? null;
    const wrapper = document.createElement('div');
    wrapper.className = 'stats__minepick-pick';

    if (card) {
      const thumbnail = document.createElement('button');
      thumbnail.type = 'button';
      thumbnail.className = `stats__history-card stats__history-card--r${card.rarity}`;
      if (card.isFullArt) thumbnail.classList.add('stats__history-card--fullart');
      thumbnail.setAttribute('aria-label', card.getName(cardLanguage.getLang()));
      applyCardGlow(thumbnail, card);
      const image = createCardVisual(card, {
        className: 'stats__history-image',
        alt: '',
        ariaHidden: true,
        // The same printing as a booster of the Mine Pick board: the name and the description are
        // part of the card, whatever the size of the tile.
        loading: 'lazy',
        decoding: 'async',
      });
      thumbnail.appendChild(image);
      thumbnail.addEventListener('click', () => void cardDetailPopup.open(card, { effects: true }));
      wrapper.appendChild(thumbnail);
    }

    const name = document.createElement('p');
    name.className = 'stats__minepick-name';
    name.textContent = `${card?.getName(cardLanguage.getLang()) ?? pick.key} · ${getRarityLabel(
      card?.rarity ?? pick.rarity,
      (key) => i18n.t(key)
    )}`;
    wrapper.appendChild(name);
    item.appendChild(wrapper);

    return item;
  }

  // __STATS_HISTORY__

  /**
   * Renders the last openings: code, date and the 5 cards of each pack.
   *
   * @param {Array<object>} entries - Entries returned by `BoosterManager.getBoosterHistory()`.
   * @returns {void}
   */
  renderHistory(entries) {
    const list = Array.isArray(entries) ? entries : [];
    this.historyEntries = list;
    cardDetailPopup.close();
    this.historyElement.textContent = '';
    if (this.historyEmptyElement) this.historyEmptyElement.hidden = list.length > 0;

    list.forEach((entry, index) => {
      this.historyElement.appendChild(this.buildHistoryEntry(entry, index));
    });
    this.log(`${list.length} past opening(s) rendered.`);
  }

  /**
   * Builds one history entry (`<li>`): metadata, shareable code and the card thumbnails.
   *
   * @param {object} entry - History entry (see `BoosterManager.getBoosterHistory()`).
   * @param {number} index - Index of the entry in `historyEntries`.
   * @returns {HTMLElement} The `<li>` element.
   */
  buildHistoryEntry(entry, index) {
    const item = document.createElement('li');
    item.className = 'stats__history-entry';

    const head = document.createElement('div');
    head.className = 'stats__history-head';

    const meta = document.createElement('p');
    meta.className = 'stats__history-meta';
    const setName = document.createElement('span');
    setName.className = 'stats__history-set';
    setName.textContent = entry.set?.name ?? entry.setId;
    const date = document.createElement('time');
    date.className = 'stats__history-date';
    if (entry.openedAt) date.setAttribute('datetime', entry.openedAt);
    date.textContent = i18n.t('stats.history.date', { date: StatsView.formatHistoryDate(entry.openedAt) });
    meta.append(setName, date);
    head.appendChild(meta);

    if (entry.godpack) {
      const badge = document.createElement('span');
      badge.className = 'stats__history-badge';
      badge.textContent = i18n.t('stats.history.godpack');
      head.appendChild(badge);
    }
    item.appendChild(head);

    const code = document.createElement('button');
    code.type = 'button';
    code.className = 'stats__history-code';
    code.dataset.statsHistoryCode = String(index);
    code.title = i18n.t('stats.history.copy');
    code.textContent = entry.code ?? i18n.t('stats.history.noCode');
    code.disabled = !entry.code;
    item.appendChild(code);

    const cards = document.createElement('div');
    cards.className = 'stats__history-cards';
    (entry.cards ?? []).forEach((card, cardIndex) => {
      cards.appendChild(this.buildHistoryCard(card, index, cardIndex));
    });
    if (cards.childElementCount === 0) {
      const empty = document.createElement('p');
      empty.className = 'stats__history-cards-empty';
      empty.textContent = i18n.t('stats.history.cardsMissing');
      cards.appendChild(empty);
    }
    item.appendChild(cards);

    const actions = document.createElement('div');
    actions.className = 'stats__history-actions';
    actions.appendChild(
      createBoosterActionsMenu({
        align: 'end',
        canSave: (entry.cards ?? []).some(Boolean),
        canShare: Boolean(entry.code),
        canCopy: Boolean(entry.code),
        onSelect: (action) => {
          if (action === 'save') void this.saveHistoryOpening(index);
          else if (action === 'share') void this.shareHistoryOpening(index);
          else if (action === 'copy') void this.copyHistoryCode(index);
        },
      })
    );
    item.appendChild(actions);

    return item;
  }

  /**
   * Builds one card thumbnail of a history entry.
   *
   * @param {object|null} card - Resolved card, or null when it left the extension file.
   * @param {number} index - Index of the entry.
   * @param {number} cardIndex - Index of the card inside the pack.
   * @returns {HTMLElement} The thumbnail (a button when the card is known, a div otherwise).
   */
  buildHistoryCard(card, index, cardIndex) {
    if (!card) {
      const missing = document.createElement('span');
      missing.className = 'stats__history-card stats__history-card--missing';
      missing.textContent = '? ';
      return missing;
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = `stats__history-card stats__history-card--r${card.rarity}`;
    if (card.isFullArt) button.classList.add('stats__history-card--fullart');
    button.dataset.statsHistoryCard = String(index);
    button.dataset.cardIndex = String(cardIndex);
    applyCardGlow(button, card);
    const name = card.getName(cardLanguage.getLang());
    const rarityLabel = getRarityLabel(card.rarity, (key) => i18n.t(key));
    button.setAttribute('aria-label', `${name} (${rarityLabel})`);

    const image = createCardVisual(card, {
      className: 'stats__history-image',
      alt: '',
      ariaHidden: true,
      // A real printing, texts included: the history shows the cards of the pack, not icons.
      loading: 'lazy',
      decoding: 'async',
    });
    if (image instanceof HTMLImageElement) {
      image.addEventListener('error', () => {
        console.warn(`[StatsView] History illustration not found for "${card.uniqueKey}": ${image.src}`);
        image.hidden = true;
      });
    }
    button.appendChild(image);
    return button;
  }

  /**
   * Renders the openings pinned by the player, one row per slot.
   *
   * @param {Array<object>} entries - Entries returned by `BoosterManager.getSavedOpenings()`.
   * @returns {void}
   */
  renderSaved(entries) {
    const list = Array.isArray(entries) ? entries : [];
    this.savedEntries = list;
    if (!this.savedElement) return;
    this.savedElement.textContent = '';
    if (this.savedCountElement) {
      this.savedCountElement.textContent = i18n.t('stats.saved.count', {
        count: list.length,
        max: SAVED_OPENINGS_SIZE,
      });
    }
    if (this.savedEmptyElement) this.savedEmptyElement.hidden = list.length > 0;
    list.forEach((entry, index) => this.savedElement.appendChild(this.buildSavedRow(entry, index)));
    this.log(`${list.length} saved opening(s) rendered.`);
  }

  /**
   * Builds one saved-opening row: metadata, the five cards and the two actions.
   *
   * @param {object} entry - Resolved saved entry.
   * @param {number} index - Index of the entry in `savedEntries`.
   * @returns {HTMLElement} The `<li>` element.
   */
  buildSavedRow(entry, index) {
    const item = document.createElement('li');
    item.className = 'stats__history-entry stats__saved-entry';

    const head = document.createElement('div');
    head.className = 'stats__history-head';
    const meta = document.createElement('p');
    meta.className = 'stats__history-meta';
    const setName = document.createElement('span');
    setName.className = 'stats__history-set';
    setName.textContent = entry.set?.name ?? entry.setId;
    const date = document.createElement('time');
    date.className = 'stats__history-date';
    if (entry.openedAt) date.setAttribute('datetime', entry.openedAt);
    date.textContent = StatsView.formatHistoryDate(entry.openedAt);
    meta.append(setName, date);
    head.appendChild(meta);
    if (entry.godpack) {
      const badge = document.createElement('span');
      badge.className = 'stats__history-badge';
      badge.textContent = i18n.t('stats.history.godpack');
      head.appendChild(badge);
    }
    item.appendChild(head);

    const cards = document.createElement('div');
    cards.className = 'stats__history-cards';
    (entry.cards ?? []).forEach((card) => cards.appendChild(this.buildSavedThumb(card)));
    if (cards.childElementCount === 0) {
      const empty = document.createElement('p');
      empty.className = 'stats__history-cards-empty';
      empty.textContent = i18n.t('stats.history.cardsMissing');
      cards.appendChild(empty);
    }
    item.appendChild(cards);

    const actions = document.createElement('div');
    actions.className = 'stats__saved-actions';
    const replay = document.createElement('button');
    replay.type = 'button';
    replay.className = 'btn btn--primary btn--small';
    replay.dataset.statsSavedReplay = String(index);
    replay.textContent = i18n.t('stats.saved.replay');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn--ghost btn--small';
    remove.dataset.statsSavedDelete = String(index);
    remove.textContent = i18n.t('stats.saved.delete');
    actions.append(replay, remove);
    item.appendChild(actions);

    return item;
  }

  /**
   * Builds one thumbnail of a saved opening (never a button: it opens no dialog).
   *
   * @param {object|null} card - Resolved card, or null when it left the extension file.
   * @returns {HTMLElement} The thumbnail.
   */
  buildSavedThumb(card) {
    if (!card) {
      const missing = document.createElement('span');
      missing.className = 'stats__history-card stats__history-card--missing';
      missing.textContent = '?';
      return missing;
    }
    const thumb = document.createElement('span');
    thumb.className = `stats__history-card stats__history-card--r${card.rarity}`;
    if (card.isFullArt) thumb.classList.add('stats__history-card--fullart');
    applyCardGlow(thumb, card);
    const image = createCardVisual(card, {
      className: 'stats__history-image',
      alt: card.getName(cardLanguage.getLang()),
      // Same printing as the two histories above.
      loading: 'lazy',
      decoding: 'async',
    });
    if (image instanceof HTMLImageElement) {
      image.addEventListener('error', () => {
        console.warn(`[StatsView] Saved-opening illustration not found for "${card.uniqueKey}": ${image.src}`);
        image.hidden = true;
      });
    }
    thumb.appendChild(image);
    return thumb;
  }

  /**
   * Handles a click on the saved openings: replay the pack or free its slot.
   *
   * @param {MouseEvent} event - Click event.
   * @returns {void}
   */
  handleSavedClick(event) {
    const target = event?.target;
    if (!(target instanceof HTMLElement)) return;
    const replay = target.closest('[data-stats-saved-replay]');
    if (replay) {
      this.replaySaved(Number(replay.dataset.statsSavedReplay));
      return;
    }
    const remove = target.closest('[data-stats-saved-delete]');
    if (remove) void this.deleteSaved(Number(remove.dataset.statsSavedDelete));
  }

  /**
   * Asks the application to replay one saved opening in the opening view.
   *
   * The replay is visual only: the opening view rebuilds the same cards and shows the reveal, but
   * nothing is drawn, granted or counted.
   *
   * @param {number} index - Index of the entry in `savedEntries`.
   * @returns {void}
   */
  replaySaved(index) {
    const entry = this.savedEntries[index];
    if (!entry) return;
    const started = this.onReplay?.(entry);
    if (!started) {
      Toast.error('stats.saved.busy');
      return;
    }
    this.log(`Saved opening "${entry.id}" replayed.`);
  }

  /**
   * Frees the slot of one saved opening.
   *
   * @param {number} index - Index of the entry in `savedEntries`.
   * @returns {Promise<void>} Resolves once the list is reloaded.
   */
  async deleteSaved(index) {
    const entry = this.savedEntries[index];
    if (!entry) return;
    try {
      await boosterManager.deleteSavedOpening(entry.id);
      Toast.success('stats.saved.deleted');
      await this.reload();
    } catch (error) {
      console.error('[StatsView] The saved opening could not be removed.', error);
      this.setFeedback('stats.saved.deleteError', 'error');
    }
  }

  /**
   * Handles a click inside the history list: copy the code, or open a card detail.
   *
   * @param {MouseEvent} event - Click event.
   * @returns {void}
   */
  handleHistoryClick(event) {
    const target = event?.target;
    if (!(target instanceof HTMLElement)) return;

    const codeButton = target.closest('[data-stats-history-code]');
    if (codeButton) {
      void this.copyHistoryCode(Number(codeButton.dataset.statsHistoryCode));
      return;
    }

    const cardButton = target.closest('[data-stats-history-card]');
    if (cardButton) {
      this.openHistoryCardDetail(
        Number(cardButton.dataset.statsHistoryCard),
        Number(cardButton.dataset.cardIndex)
      );
    }
  }

  /**
   * Copies the shareable code of one past opening.
   *
   * @param {number} index - Index of the entry in `historyEntries`.
   * @returns {Promise<void>} Resolves once the copy attempt finished.
   */
  async copyHistoryCode(index) {
    const code = this.historyEntries[index]?.code;
    if (!code) return;
    try {
      await writeToClipboard(code);
      Toast.success('stats.history.copied');
      this.log(`History code copied (${code.length} characters).`);
    } catch (error) {
      console.error('[StatsView] The history code could not be copied.', error);
      Toast.error('stats.history.copyError');
    }
  }

  /**
   * Pins one past opening in the saved slots.
   *
   * The original opening date is kept, so the saved row still says when the pack was drawn. The
   * cards that left their extension file are dropped, exactly like the rest of the history.
   *
   * @param {number} index - Index of the entry in `historyEntries`.
   * @returns {Promise<void>} Resolves once the list is written (or the error shown).
   */
  async saveHistoryOpening(index) {
    const entry = this.historyEntries[index];
    const cards = (entry?.cards ?? []).filter(Boolean);
    if (!entry || cards.length === 0) return;
    try {
      await boosterManager.saveOpening({
        setId: entry.setId,
        cards,
        godpack: entry.godpack,
        openedAt: entry.openedAt,
      });
      Toast.success('opening.save.toast');
      this.log(`History opening "${entry.setId}" saved.`);
      await this.reload();
    } catch (error) {
      if (error?.code === 'SAVED_OPENINGS_FULL') {
        Toast.error('opening.save.full');
      } else {
        console.error('[StatsView] The history opening could not be saved.', error);
        Toast.error('opening.save.error');
      }
    }
  }

  /**
   * Opens the read-only share page of one past opening in a new tab.
   *
   * The tab is opened before the profile is awaited: a `window.open()` that only runs after an
   * `await` no longer belongs to the click and every browser blocks it.
   *
   * @param {number} index - Index of the entry in `historyEntries`.
   * @returns {Promise<void>} Resolves once the tab points at the share page (or the failure shown).
   */
  async shareHistoryOpening(index) {
    const entry = this.historyEntries[index];
    if (!entry?.code) return;

    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      Toast.error('opening.share.error');
      return;
    }
    tab.opener = null;

    let profile = null;
    try {
      profile = await profileManager.getProfile();
    } catch (error) {
      console.warn('[StatsView] The profile could not be read for the share page.', error);
    }

    try {
      const url = buildBoosterShareUrl(entry.code, {
        lang: cardLanguage.getLang(),
        profile,
      });
      tab.location.replace(url.href);
      this.log('Share page opened for a past opening.');
    } catch (error) {
      console.error('[StatsView] The share page could not be opened.', error);
      tab.close();
      Toast.error('opening.share.error');
    }
  }

  /**
   * Opens the large card detail of one card of a past opening.
   *
   * Same popup as the Mine Pick history (and the rest of the game), effects on: the two histories
   * of the page must not preview a card differently. The opening date is the only extra row, since
   * the popup already carries the name, the index, the rarity and the extension.
   *
   * @param {number} index - Index of the entry.
   * @param {number} cardIndex - Index of the card inside the pack.
   * @returns {void}
   */
  openHistoryCardDetail(index, cardIndex) {
    const entry = this.historyEntries[index];
    const card = entry?.cards?.[cardIndex];
    if (!card) return;
    void cardDetailPopup.open(card, {
      effects: true,
      rows: [[i18n.t('stats.history.openedAt'), StatsView.formatHistoryDate(entry.openedAt)]],
    });
    this.log(`History card detail opened for "${card.uniqueKey}".`);
  }

  /**
   * Formats a trusted opening timestamp for display.
   *
   * The stored value is UTC (`YYYY-MM-DDTHH:MM:SS.000Z`), so it is shown as UTC rather than
   * converted to the (untrusted) local clock of the reader.
   *
   * @param {string|null} value - Stored ISO timestamp.
   * @returns {string} `YYYY-MM-DD HH:MM`, or a placeholder when the value is missing.
   */
  static formatHistoryDate(value) {
    if (typeof value !== 'string' || value.length < 16) return i18n.t('common.unknown');
    return `${value.slice(0, 10)} ${value.slice(11, 16)}`;
  }

  /**
   * Builds one labeled native progress bar (`owned / total` + percent).
   *
   * @param {string} label - Bar label.
   * @param {number} owned - Numerator.
   * @param {number} total - Denominator.
   * @returns {HTMLElement} The bar row.
   */
  buildBar(label, owned, total) {
    const safeTotal = Math.max(0, total);
    const safeOwned = Math.min(Math.max(0, owned), Math.max(safeTotal, 0));
    const ratio = safeTotal > 0 ? safeOwned / safeTotal : 0;
    const percent = truncatePercent(ratio);
    const percentText = percentLabel(ratio);

    const row = document.createElement('div');
    row.className = 'stats__bar';

    const header = document.createElement('div');
    header.className = 'stats__bar-header';
    const name = document.createElement('span');
    name.className = 'stats__bar-label';
    name.textContent = label;
    const value = document.createElement('span');
    value.className = 'stats__bar-value';
    value.textContent =
      `${Math.max(0, owned)}/${safeTotal} (${i18n.t('percent.value', { percent: percentText })})`;
    header.appendChild(name);
    header.appendChild(value);

    const track = document.createElement('div');
    track.className = 'stats__track';
    const fill = document.createElement('div');
    fill.className = 'stats__fill';
    fill.style.width = `${percent}%`;
    fill.setAttribute('role', 'progressbar');
    fill.setAttribute('aria-valuenow', String(percent));
    fill.setAttribute('aria-valuemin', '0');
    fill.setAttribute('aria-valuemax', '100');
    fill.setAttribute('aria-label', label);
    fill.setAttribute('aria-valuetext', value.textContent);
    track.appendChild(fill);

    row.appendChild(header);
    row.appendChild(track);
    return row;
  }

  /**
   * Displays a translated feedback message.
   *
   * @param {string|null} key - i18n key, or null to hide the message.
   * @param {'info'|'error'} [tone='info'] - Visual tone.
   * @returns {void}
   */
  setFeedback(key, tone = 'info') {
    if (!this.feedbackElement) return;
    if (!key) {
      this.feedbackElement.hidden = true;
      this.feedbackElement.textContent = '';
      return;
    }
    this.feedbackElement.hidden = false;
    this.feedbackElement.textContent = i18n.t(key);
    this.feedbackElement.dataset.tone = tone;
    if (tone === 'error') {
      console.warn(`[StatsView] ${i18n.t(key)}`);
    }
  }

  /**
   * Re-renders everything when the language changes.
   *
   * @returns {void}
   */
  handleLanguageChanged() {
    this.log(`Language changed, re-rendering (${i18n.getLang()}).`);
    cardDetailPopup.close();
    if (this.isInitialized && !this.isLoading) {
      void this.reload();
    }
  }

  /**
   * Reloads the panels when a pack was just opened.
   *
   * @returns {void}
   */
  handleBoosterOpened() {
    if (!this.isInitialized) return;
    this.log('Booster opened: reloading the statistics.');
    void this.reload();
  }

  /**
   * Reloads the panels when the view becomes active.
   *
   * @returns {void}
   */
  handleViewActivated() {
    this.isActive = true;
    this.log('View activated.');
    if (this.isInitialized && !this.isLoading) {
      void this.reload();
    }
  }

  /**
   * Marks the view as inactive.
   *
   * @returns {void}
   */
  handleViewDeactivated() {
    this.isActive = false;
    // The page is left through its back button: a card detail left open must not come back with
    // the next visit (the section is merely hidden, so the dialog would still be displayed).
    cardDetailPopup.close();
    this.log('View deactivated.');
  }

  /**
   * Forgets the loaded rows: the listeners and the subscriptions are unwound by `destroy()`.
   *
   * @returns {void}
   */
  cleanup() {
    this.historyEntries = [];
    this.savedEntries = [];
  }
}

export default StatsView;
