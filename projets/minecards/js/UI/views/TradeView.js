/**
 * TradeView - The "Échanges" tab of the Social page.
 *
 * The view owns the DOM only: `TradeManager` speaks to the worker and to the local escrow,
 * `SocialManager` provides the followed players, `CollectionManager` the cards that can be offered.
 *
 * TRADE RULES
 *   A promo card is never offered, both cards always share one rarity, the extensions closed by
 *   `settings/cardsets.json` stay out of both lists (`trade` flag), and two different extensions
 *   can only be exchanged when BOTH declare `crosstrade: true` in that catalogue. The rules
 *   themselves live in `TradeManager` (`canExchangeSets`); this view only asks for the accepted
 *   cards.
 *
 * THREE DIALOGS
 *   - `new`: choose a followed player and one duplicate of rarity 1-5, see the cost (1 Ender Eye
 *     per rarity + rarity² Sparks) and send the request;
 *   - `proposal`: answer an incoming request with a card of the same rarity;
 *   - `confirm`: a single confirmation dialog for the irreversible actions (deny, cancel, accept),
 *     with the worker error shown inside the dialog rather than behind it.
 *
 * CLAIM ANIMATION
 *   When both sides agreed, each player "récupère" their card: the card given rises out of the
 *   stage, then the card received drops in from the top. The animation is a pure CSS timeline
 *   (`css/views/social.css`), started by one class, so it can be skipped by `prefers-reduced-motion`.
 */

import i18n from '../../utils/I18n.js';
import { EVENTS } from '../../utils/EventBus.js';
import Toast from '../components/Toast.js';
import View from './View.js';
import tradeIndicators from '../components/TradeIndicators.js';
import socialManager, {
  getSocialErrorMessageKey,
  safeSocialAssetPath,
} from '../../business/SocialManager.js';
import collectionManager from '../../business/CollectionManager.js';
import boosterManager from '../../business/BoosterManager.js';
import accountManager from '../../business/AccountManager.js';
import wishlistManager from '../../business/WishlistManager.js';
import sparksManager from '../../business/SparksManager.js';
import { buildDiscountedPrice, buildPrice } from '../components/PriceIcons.js';
import {
  askWishlistRemoval,
  WISHLIST_POPUP_ANSWERS,
} from '../components/WishlistRemovePopup.js';
import friendshipManager from '../../business/FriendshipManager.js';
import { buildFriendshipLevel } from '../components/FriendshipLevel.js';
import tradeManager, {
  TRADE_ERROR_CODES,
  TRADE_EXPIRY_HOURS,
  TRADE_MAX_ENDER_EYES,
  TRADE_MAX_RARITY,
  TRADE_MIN_RARITY,
  TRADE_STATUSES,
  TradeError,
  getTradeCost,
  getTradeErrorMessageKey,
  isPromoCard,
} from '../../business/TradeManager.js';
import fastTradeManager, { FAST_TRADE_GOALS } from '../../business/FastTradeManager.js';
import enderPearlManager from '../../business/EnderPearlManager.js';
import { API_ENV_TEST, getApiEnvironment } from '../../utils/ApiEnvironment.js';

/** How long a loaded trade list is considered fresh when the tab is shown again. */
const TRADE_VIEW_CACHE_MS = 15_000;

/** How long the claim animation runs before the dialog can be closed, in milliseconds. */
const CLAIM_ANIMATION_MS = 7800;

/** How long after one of our own actions the lists are fetched again, in milliseconds. */
const TRADE_AUTO_REFRESH_MS = 500;

/** Sorts offered by the card chooser, matching the `data-trade-cards-sort` values. */
const CARD_SORT_MODES = Object.freeze(['rarity', 'quantity', 'number']);

/**
 * Statuses of a trade that is still open: only those show the copy analysis of both cards.
 *
 * A closed trade (`completed`, `declined`, `cancelled`, `expired`) already moved the collection:
 * the card given left it and the card received may have entered it, so counting the current copies
 * would describe the collection now instead of what the trade changes.
 */
const ACTIVE_TRADE_STATUSES = Object.freeze([
  TRADE_STATUSES.PENDING,
  TRADE_STATUSES.PROPOSED,
  TRADE_STATUSES.ACCEPTED,
]);

/**
 * Normalizes a card search text: lowercased, without diacritics or repeated spaces.
 *
 * @param {unknown} value - Typed query.
 * @returns {string} The comparable text.
 */
function normalizeCardQuery(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Builds the searchable text of one card: its name in the active language, its id and its key.
 *
 * @param {{card?: object, cardId?: string, key?: string}} entry - Collection entry, or a bare key.
 * @returns {string} The normalized text.
 */
function cardHaystack(entry) {
  const name =
    typeof entry?.card?.getName === 'function' ? entry.card.getName(i18n.getLang()) : '';
  return normalizeCardQuery([name, entry?.cardId ?? '', entry?.key ?? ''].join(' '));
}

/**
 * Reads the printed number of a card ("SERIE-A1 / W001").
 *
 * @param {object} entry - Collection entry.
 * @returns {string} The printed index, or the card id when the catalogue has none.
 */
function cardNumber(entry) {
  const index = typeof entry?.card?.index === 'string' ? entry.card.index.trim() : '';
  return index || String(entry?.cardId ?? '');
}

export class TradeView extends View {
  /**
   * @param {HTMLElement} rootElement - The `[data-social-panel="trade"]` element.
   * @param {HTMLElement} [scopeElement=rootElement] - Element owning the dialogs (the Social
   *   section): the modals are siblings of the panels, not children of the trade one.
   */
  constructor(rootElement, scopeElement = rootElement) {
    super('TradeView');
    if (!rootElement || typeof rootElement.querySelector !== 'function') {
      throw new TypeError('TradeView requires the trade panel element.');
    }
    if (!scopeElement || typeof scopeElement.querySelector !== 'function') {
      throw new TypeError('TradeView requires a scope element for its dialogs.');
    }
    this.root = rootElement;
    const query = (selector) => this.root.querySelector(selector);
    const modalQuery = (selector) => scopeElement.querySelector(selector);

    this.eyesElement = query('[data-trade-eyes]');
    this.feedbackElement = query('[data-trade-feedback]');
    this.emptyElement = query('[data-trade-empty]');
    this.tradeMain = query('[data-trade-main]');
    this.historyPage = query('[data-trade-history-page]');
    this.historyButton = query('[data-trade-history-open]');
    this.historyBackButton = query('[data-trade-history-back]');
    this.historyRefreshButton = query('[data-trade-history-refresh]');
    this.historyEmpty = query('[data-trade-history-empty]');
    this.incomingGroup = query('[data-trade-incoming-group]');
    this.outgoingGroup = query('[data-trade-outgoing-group]');
    this.incomingList = query('[data-trade-incoming]');
    this.outgoingList = query('[data-trade-outgoing]');
    this.historyList = query('[data-trade-history]');
    this.newButton = query('[data-trade-new]');
    this.fastButton = query('[data-trade-fast]');
    this.refreshButton = query('[data-trade-refresh]');

    this.newModal = modalQuery('[data-trade-new-modal]');
    this.newForm = modalQuery('[data-trade-new-form]');
    this.partnerButton = modalQuery('[data-trade-partner-open]');
    this.partnerAvatar = modalQuery('[data-trade-partner-avatar]');
    this.partnerLabel = modalQuery('[data-trade-partner-label]');
    this.partnerCount = modalQuery('[data-trade-partner-count]');
    this.partnerStarsElement = modalQuery('[data-trade-partner-stars]');
    this.cardList = modalQuery('[data-trade-cards]');
    this.cardSearch = modalQuery('[data-trade-cards-search]');
    this.cardSetSelect = modalQuery('[data-trade-cards-set]');
    this.cardRaritySelect = modalQuery('[data-trade-cards-rarity]');
    this.cardSort = modalQuery('[data-trade-cards-sort]');
    this.cardEmpty = modalQuery('[data-trade-cards-empty]');
    this.missingButton = modalQuery('[data-trade-missing]');
    this.proposalMissingButton = modalQuery('[data-trade-proposal-missing]');
    this.newError = modalQuery('[data-trade-new-error]');
    this.newConfirm = modalQuery('[data-trade-new-confirm]');
    this.newCost = modalQuery('[data-trade-new-cost]');
    this.newCloseButtons = scopeElement.querySelectorAll('[data-trade-new-close]');

    this.fastModal = modalQuery('[data-trade-fast-modal]');
    this.fastGoals = modalQuery('[data-trade-fast-goals]');
    this.fastHint = modalQuery('[data-trade-fast-hint]');
    this.fastList = modalQuery('[data-trade-fast-list]');
    this.fastEmpty = modalQuery('[data-trade-fast-empty]');
    this.fastWhy = modalQuery('[data-trade-fast-why]');
    this.fastError = modalQuery('[data-trade-fast-error]');
    this.fastCloseButtons = scopeElement.querySelectorAll('[data-trade-fast-close]');
    this.wantedButton = modalQuery('[data-trade-wanted-open]');
    this.wantedName = modalQuery('[data-trade-wanted-name]');
    this.wantedOwned = modalQuery('[data-trade-wanted-owned]');
    this.wantedPreview = modalQuery('[data-trade-wanted-preview]');
    this.wantedHint = modalQuery('[data-trade-wanted-hint]');
    this.wantedModal = modalQuery('[data-trade-wanted-modal]');
    this.wantedSearch = modalQuery('[data-trade-wanted-search]');
    this.wantedRaritySelect = modalQuery('[data-trade-wanted-rarity]');
    this.wantedSetSelect = modalQuery('[data-trade-wanted-set]');
    this.wantedGrid = modalQuery('[data-trade-wanted-grid]');
    this.wantedEmpty = modalQuery('[data-trade-wanted-empty]');
    this.wantedClearButton = modalQuery('[data-trade-wanted-clear]');
    this.wantedCloseButtons = scopeElement.querySelectorAll('[data-trade-wanted-close]');
    this.partnerFold = modalQuery('[data-trade-partner-fold]');
    this.partnerSummary = modalQuery('[data-trade-partner-summary]');
    this.wantedFold = modalQuery('[data-trade-wanted-fold]');
    this.wantedSummary = modalQuery('[data-trade-wanted-summary]');
    this.filtersModal = modalQuery('[data-trade-filters-modal]');
    this.filtersButton = modalQuery('[data-trade-filters-open]');
    this.filtersSummary = modalQuery('[data-trade-filters-summary]');
    this.filtersValidate = modalQuery('[data-trade-filters-validate]');
    this.filtersCloseButtons = scopeElement.querySelectorAll('[data-trade-filters-close]');

    this.partnerModal = modalQuery('[data-trade-partner-modal]');
    this.partnerSearch = modalQuery('[data-trade-partner-search]');
    this.partnerList = modalQuery('[data-trade-partner-list]');
    this.partnerEmpty = modalQuery('[data-trade-partner-empty]');
    this.partnerCloseButtons = scopeElement.querySelectorAll('[data-trade-partner-close]');

    this.proposalModal = modalQuery('[data-trade-proposal-modal]');
    this.proposalForm = modalQuery('[data-trade-proposal-form]');
    this.proposalSearch = modalQuery('[data-trade-proposal-search]');
    this.proposalSetSelect = modalQuery('[data-trade-proposal-set]');
    this.proposalRaritySelect = modalQuery('[data-trade-proposal-rarity]');
    this.proposalCards = modalQuery('[data-trade-proposal-cards]');
    this.proposalEmpty = modalQuery('[data-trade-proposal-empty]');
    this.proposalError = modalQuery('[data-trade-proposal-error]');
    this.proposalConfirm = modalQuery('[data-trade-proposal-confirm]');
    this.proposalCost = modalQuery('[data-trade-proposal-cost]');
    this.proposalCloseButtons = scopeElement.querySelectorAll('[data-trade-proposal-close]');

    this.confirmModal = modalQuery('[data-trade-confirm-modal]');
    this.confirmTitle = modalQuery('[data-trade-confirm-title]');
    this.confirmBody = modalQuery('[data-trade-confirm-body]');
    this.confirmError = modalQuery('[data-trade-confirm-error]');
    this.confirmAction = modalQuery('[data-trade-confirm-action]');
    this.confirmCloseButtons = scopeElement.querySelectorAll('[data-trade-confirm-close]');

    this.claimModal = modalQuery('[data-trade-claim-modal]');
    this.claimTitle = modalQuery('[data-trade-claim-title]');
    this.claimText = modalQuery('[data-trade-claim-text]');
    this.claimStage = modalQuery('[data-trade-claim-stage]');
    this.claimOut = modalQuery('[data-trade-claim-out]');
    this.claimIn = modalQuery('[data-trade-claim-in]');
    this.claimClose = modalQuery('[data-trade-claim-close]');
    this.claimDismiss = modalQuery('[data-trade-claim-dismiss]');

    this.friendModal = modalQuery('[data-trade-friend-modal]');
    this.friendTitle = modalQuery('[data-trade-friend-title]');
    this.friendBody = modalQuery('[data-trade-friend-body]');
    this.friendError = modalQuery('[data-trade-friend-error]');
    this.friendAdd = modalQuery('[data-trade-friend-add]');
    this.friendCloseButtons = scopeElement.querySelectorAll('[data-trade-friend-close], [data-trade-friend-later]');

    this.view = tradeManager.buildEmptyView();
    this.collectionEntries = [];
    /**
     * @type {{tradableSets: Set<string>|null, crossTradableSets: Set<string>|null}|null} Rules
     *   read from `settings/cardsets.json`, cached for the page.
     */
    this.tradeRules = null;
    this.friends = [];
    /** Wishlist keys of the followed players, read in the same batch as their cards. */
    this.wishlists = new Map();
    /** Wishlist of the partner currently selected in the new-trade dialog. */
    this.partnerWishlist = new Set();
    /** @type {Array<{uuid: string, username: string, iconPath: string, trades: number}>} Followed
     *   players of the new-trade dialog, busiest partner first. */
    this.partners = [];
    /** UUID chosen in the partner picker (empty until the player picks one). */
    this.partnerUuid = '';
    /** Friendship XP per player, read with the dialog so the partner stars can be painted. */
    this.friendshipXp = new Map();
    /** Friendship thresholds, shared with the global trophy file. */
    this.friendshipTiers = [];
    /** Stars of the partner selected in the new-trade dialog, which discount the Sparks. */
    this.partnerStars = 0;
    /** Stars of the requester in the proposal dialog, which discount the Sparks as well. */
    this.proposalStars = 0;
    this.imageCache = new Map();
    this.selectedCardKey = '';
    /** Text typed in the card chooser, normalized on every filter. */
    this.cardQuery = '';
    /** Sort chosen in the chooser: `rarity`, `quantity` or `number`. */
    this.cardSortMode = 'rarity';
    /** Extension and rarity filters of the new-trade chooser (`all` when unfiltered). */
    this.cardSetFilter = 'all';
    this.cardRarityFilter = 'all';
    /** Search and extension filter of the proposal chooser (rarity is fixed by the trade). */
    this.proposalQuery = '';
    this.proposalSetFilter = 'all';
    /** Ender Pearls owned, read with the dialogs: they cover a missing Eye at launch. */
    this.pearlCount = 0;
    /** Collection snapshot of the open new-trade dialog, used to explain the greyed cards. */
    this.collectionView = null;
    /** Sparks balance read with the collection, null when it could not be read. */
    this.sparksBalance = null;
    /** Tiles of the chooser, grouped: wished, blocked wishes, others, untradable. */
    this.cardGroups = { wished: [], blocked: [], rest: [], untradable: [] };
    /** Heading that introduces the greyed block, or null when there is none. */
    this.cardHeading = null;
    /** Collection keys the partner owns, or null until their online save was read. */
    this.partnerCards = null;
    /** Partner UUID those keys belong to, so a late answer never paints another player. */
    this.missingFor = '';
    this.missingBusy = false;
    /** Collections already read in this dialog, per partner (`null` when the player has no save). */
    this.missingCache = new Map();
    /** In-flight reads, keyed by partner and rarity, so two clicks share one request. */
    this.missingPending = new Map();
    this.proposalTrade = null;
    this.proposalCardKey = '';
    this.pendingConfirm = null;
    this.pendingFriend = null;
    /** Goal of the fast-trade list, one of `FAST_TRADE_GOALS`. */
    this.fastGoal = FAST_TRADE_GOALS.COLLECTION;
    /** Suggestions currently painted, in display order. */
    this.fastCandidates = [];
    /** True while the suggestions are read. */
    this.fastBusy = false;
    /** Identifier of the last suggestion read: a late answer never paints over a newer one. */
    this.fastToken = 0;
    /** True while one suggestion is being sent. */
    this.fastLaunching = false;
    /** Card names already resolved, key -> name (`trade.wanted` note). */
    this.nameCache = new Map();
    /** Duplicates of the selected partner, read with their collection (wanted-card picker). */
    this.partnerDuplicates = [];
    /** Wanted card chosen in the new-trade dialog, or null for a classic request. */
    this.wantedCard = null;
    /** Collection key of the wanted card, empty for a classic request. */
    this.wantedCardKey = '';
    /** Text typed in the wanted-card picker. */
    this.wantedQuery = '';
    /** Copies of each key the partner owns, per UUID (`null` when their save is unreadable). */
    this.quantitiesCache = new Map();
    /** Copies of each key this account owns, read with the trade lists (wanted-card note). */
    this.quantities = new Map();
    /** True once `quantities` was read: an empty collection is a real answer, a failed read is not. */
    this.quantitiesLoaded = false;
    this.isBusy = false;
    this.isFriendBusy = false;
    this.loadedAt = 0;
    this.animationTimer = null;
    this.refreshTimer = null;

    this.assertMarkup();
  }

  /**
   * Verifies the markup contract.
   *
   * @returns {void}
   * @throws {Error} When a required element is missing.
   */
  assertMarkup() {
    this.requireMarkup([
      ['[data-trade-eyes]', this.eyesElement],
      ['[data-trade-main]', this.tradeMain],
      ['[data-trade-history-page]', this.historyPage],
      ['[data-trade-history-open]', this.historyButton],
      ['[data-trade-history-back]', this.historyBackButton],
      ['[data-trade-incoming]', this.incomingList],
      ['[data-trade-outgoing]', this.outgoingList],
      ['[data-trade-history]', this.historyList],
      ['[data-trade-new]', this.newButton],
      ['[data-trade-wanted-open]', this.wantedButton],
      ['[data-trade-wanted-modal]', this.wantedModal],
      ['[data-trade-wanted-grid]', this.wantedGrid],
      ['[data-trade-partner-fold]', this.partnerFold],
      ['[data-trade-partner-summary]', this.partnerSummary],
      ['[data-trade-wanted-fold]', this.wantedFold],
      ['[data-trade-wanted-summary]', this.wantedSummary],
      ['[data-trade-filters-open]', this.filtersButton],
      ['[data-trade-filters-modal]', this.filtersModal],
      ['[data-trade-filters-summary]', this.filtersSummary],
      ['[data-trade-filters-validate]', this.filtersValidate],
      ['[data-trade-fast]', this.fastButton],
      ['[data-trade-fast-modal]', this.fastModal],
      ['[data-trade-fast-goals]', this.fastGoals],
      ['[data-trade-fast-list]', this.fastList],
      ['[data-trade-fast-why]', this.fastWhy],
      ['[data-trade-refresh]', this.refreshButton],
      ['[data-trade-new-modal]', this.newModal],
      ['[data-trade-new-form]', this.newForm],
      ['[data-trade-partner-open]', this.partnerButton],
      ['[data-trade-partner-stars]', this.partnerStarsElement],
      ['[data-trade-partner-modal]', this.partnerModal],
      ['[data-trade-partner-search]', this.partnerSearch],
      ['[data-trade-partner-list]', this.partnerList],
      ['[data-trade-cards]', this.cardList],
      ['[data-trade-cards-search]', this.cardSearch],
      ['[data-trade-cards-sort]', this.cardSort],
      ['[data-trade-cards-empty]', this.cardEmpty],
      ['[data-trade-missing]', this.missingButton],
      ['[data-trade-new-confirm]', this.newConfirm],
      ['[data-trade-proposal-modal]', this.proposalModal],
      ['[data-trade-proposal-missing]', this.proposalMissingButton],
      ['[data-trade-proposal-cards]', this.proposalCards],
      ['[data-trade-proposal-confirm]', this.proposalConfirm],
      ['[data-trade-confirm-modal]', this.confirmModal],
      ['[data-trade-confirm-action]', this.confirmAction],
      ['[data-trade-claim-modal]', this.claimModal],
      ['[data-trade-claim-stage]', this.claimStage],
      ['[data-trade-friend-modal]', this.friendModal],
      ['[data-trade-friend-add]', this.friendAdd],
    ]);
  }

  /**
   * Binds the interactions.
   *
   * @returns {void}
   */
  init() {
    this.listen(this.newButton, 'click', () => void this.openNewTrade());
    this.listen(this.fastButton, 'click', () => void this.openFastTrade());
    this.listen(this.fastGoals, 'click', (event) => this.pickFastGoal(event));
    this.listen(this.fastGoals, 'keydown', (event) => this.handleFastGoalKeys(event));
    this.listen(this.fastList, 'click', (event) => void this.launchFastTrade(event));
    this.fastCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeFastTrade());
    });
    this.listen(this.fastModal, 'click', (event) => {
      if (event.target === this.fastModal) this.closeFastTrade();
    });
    this.listen(this.refreshButton, 'click', () => void this.reload({ announce: true }));
    this.listen(this.historyButton, 'click', () => this.openHistory());
    this.listen(this.historyBackButton, 'click', () => this.closeHistory());
    this.listen(this.historyRefreshButton, 'click', () => void this.reload({ announce: true }));
    this.listen(this.root, 'click', (event) => void this.handleActionClick(event));

    this.listen(this.newForm, 'submit', (event) => {
      event.preventDefault();
      void this.submitNewTrade();
    });
    this.listen(this.partnerButton, 'click', () => this.openPartnerPicker());
    this.listen(this.partnerSearch, 'input', () => this.renderPartners());
    this.listen(this.partnerList, 'click', (event) => void this.selectPartner(event));
    this.partnerCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closePartnerPicker());
    });
    this.listen(this.partnerModal, 'click', (event) => {
      if (event.target === this.partnerModal) this.closePartnerPicker();
    });
    this.listen(this.cardList, 'click', (event) => this.selectCard(event, 'new'));
    this.listen(this.wantedButton, 'click', () => this.openWantedPicker());
    this.listen(this.wantedSearch, 'input', () => {
      this.wantedQuery = this.wantedSearch.value;
      void this.renderWantedGrid();
    });
    this.listen(this.wantedRaritySelect, 'change', () => void this.renderWantedGrid());
    this.listen(this.wantedSetSelect, 'change', () => void this.renderWantedGrid());
    this.listen(this.wantedGrid, 'click', (event) => this.pickWantedCard(event));
    this.listen(this.wantedClearButton, 'click', () => this.clearWantedCard());
    this.wantedCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeWantedPicker());
    });
    this.listen(this.wantedModal, 'click', (event) => {
      if (event.target === this.wantedModal) this.closeWantedPicker();
    });
    this.listen(this.filtersButton, 'click', () => this.openCardFilters());
    this.listen(this.filtersValidate, 'click', () => this.closeCardFilters());
    this.filtersCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeCardFilters());
    });
    this.listen(this.filtersModal, 'click', (event) => {
      if (event.target === this.filtersModal) this.closeCardFilters();
    });
    this.listen(this.missingButton, 'click', () => void this.showMissingCards('new'));
    this.listen(this.cardSearch, 'input', () => {
      this.cardQuery = this.cardSearch.value;
      this.updateCardFiltersSummary();
    });
    this.listen(this.cardSetSelect, 'change', () => {
      this.cardSetFilter = this.cardSetSelect.value || 'all';
      this.updateCardFiltersSummary();
    });
    this.listen(this.cardRaritySelect, 'change', () => {
      this.cardRarityFilter = this.cardRaritySelect.value || 'all';
      this.updateCardFiltersSummary();
    });
    this.listen(this.cardSort, 'change', () => {
      this.cardSortMode = CARD_SORT_MODES.includes(this.cardSort.value)
        ? this.cardSort.value
        : 'rarity';
      this.updateCardFiltersSummary();
    });
    this.newCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeNewTrade());
    });
    this.listen(this.newModal, 'click', (event) => {
      if (event.target === this.newModal) this.closeNewTrade();
    });

    this.listen(this.proposalForm, 'submit', (event) => {
      event.preventDefault();
      void this.submitProposal();
    });
    this.listen(this.proposalCards, 'click', (event) => this.selectCard(event, 'proposal'));
    this.listen(this.proposalSearch, 'input', () => {
      this.proposalQuery = this.proposalSearch.value;
      this.applyProposalFilter();
    });
    this.listen(this.proposalSetSelect, 'change', () => {
      this.proposalSetFilter = this.proposalSetSelect.value || 'all';
      this.applyProposalFilter();
    });
    this.listen(this.proposalMissingButton, 'click', () => void this.showMissingCards('proposal'));
    this.proposalCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeProposal());
    });
    this.listen(this.proposalModal, 'click', (event) => {
      if (event.target === this.proposalModal) this.closeProposal();
    });

    this.confirmCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeConfirm());
    });
    this.listen(this.confirmAction, 'click', () => void this.runConfirm());
    this.listen(this.confirmModal, 'click', (event) => {
      if (event.target === this.confirmModal) this.closeConfirm();
    });

    this.listen(this.claimClose, 'click', () => this.closeClaim());
    this.listen(this.claimDismiss, 'click', () => this.closeClaim());
    this.listen(this.claimModal, 'click', (event) => {
      if (event.target === this.claimModal) this.closeClaim();
    });

    this.friendCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeFriendPrompt());
    });
    this.listen(this.friendAdd, 'click', () => void this.addFriend());
    this.listen(this.friendModal, 'click', (event) => {
      if (event.target === this.friendModal) this.closeFriendPrompt();
    });

    this.listen(document, 'keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!this.filtersModal.hidden) {
        this.closeCardFilters();
      } else if (!this.wantedModal.hidden) {
        this.closeWantedPicker();
      } else if (!this.partnerModal.hidden) {
        this.closePartnerPicker();
      } else if (!this.friendModal.hidden) {
        this.closeFriendPrompt();
      } else if (!this.claimModal.hidden) {
        this.closeClaim();
      } else if (!this.fastModal.hidden) {
        this.closeFastTrade();
      } else if (!this.historyPage.hidden) {
        this.closeHistory();
      } else if (!this.confirmModal.hidden) {
        this.closeConfirm();
      } else if (!this.proposalModal.hidden) {
        this.closeProposal();
      } else if (!this.newModal.hidden) {
        this.closeNewTrade();
      }
    });

    // The Ender Eye stock also moves OUTSIDE this tab: a pearl spent from the inventory dialog, which
    // opens over the trade screen, publishes the new balance. The cached snapshot kept the old one,
    // so a price the new balance covers stayed refused (the card greyed out, the dialog naming the
    // missing eyes) until the page was reloaded.
    this.subscribe(EVENTS.TRADES_UPDATED, (payload) => this.handleEyesUpdated(payload));
    this.subscribe(EVENTS.PEARLS_UPDATED, (payload) => this.handlePearlsUpdated(payload));

    this.log('Ready.');
  }

  /**
   * Takes a new Ender Eye balance without reloading the tab.
   *
   * @param {{balance?: number}} payload - Balance carried by `TRADES_UPDATED`.
   * @returns {void}
   */
  handleEyesUpdated(payload) {
    const balance = payload?.balance;
    if (!Number.isInteger(balance) || balance < 0) return;
    if (this.view.enderEyes === balance) return;
    this.view.enderEyes = balance;
    // The lists are built from `this.view`: a hidden tab repaints nothing, it reads the new balance
    // page by page when it is shown again.
    if (!this.isActive) return;
    this.eyesElement.textContent = `${balance} / ${TRADE_MAX_ENDER_EYES}`;
    // The chooser is the only place the balance greys a card out or writes a reason under a price.
    if (!this.newModal.hidden) {
      void this.renderNewTradeCards();
      this.updateNewCost();
    }
    if (!this.proposalModal.hidden) this.updateProposalCost();
  }

  /**
   * Takes a new Ender Pearl count without reloading the tab.
   *
   * @param {{count?: number}} payload - Count carried by `PEARLS_UPDATED`.
   * @returns {void}
   */
  handlePearlsUpdated(payload) {
    const count = payload?.count;
    if (!Number.isInteger(count) || count < 0) return;
    this.pearlCount = count;
    if (!this.isActive) return;
    if (!this.newModal.hidden) this.updateNewCost();
    if (!this.proposalModal.hidden) this.updateProposalCost();
  }

  /**
   * Shows the tab and loads the trades when the data is not fresh anymore.
   *
   * @returns {Promise<void>} Resolves once the tab is painted (or the cached one is shown).
   */
  async activate() {
    this.isActive = true;
    if (Date.now() - this.loadedAt < TRADE_VIEW_CACHE_MS) {
      this.render();
      return;
    }
    await this.reload();
  }

  /**
   * Hides the tab and closes every dialog.
   *
   * @returns {void}
   */
  deactivate() {
    this.isActive = false;
    if (this.refreshTimer !== null) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.closePartnerPicker();
    this.closeNewTrade();
    this.closeProposal();
    this.closeConfirm();
    this.closeClaim();
    this.closeFriendPrompt();
    this.closeFastTrade();
    this.closeHistory();
  }

  /**
   * Shows the history screen: the live lists make room for the closed trades.
   *
   * @returns {void}
   */
  openHistory() {
    this.historyPage.hidden = false;
    this.tradeMain.hidden = true;
    this.historyBackButton.focus();
  }

  /**
   * Goes back to the live requests.
   *
   * @returns {void}
   */
  closeHistory() {
    this.historyPage.hidden = true;
    this.tradeMain.hidden = false;
  }

  /**
   * Fetches the trades and paints the tab.
   *
   * @param {{announce?: boolean}} [options] - Display options.
   * @returns {Promise<void>} Resolves once the tab is painted.
   */
  async reload({ announce = false } = {}) {
    if (this.isBusy) return;
    this.isBusy = true;
    this.root.setAttribute('aria-busy', 'true');
    this.setFeedback(announce ? 'trade.refreshing' : null);
    try {
      // The wanted-card note counts this account's copies, read with the lists in one batch.
      const [view, quantities] = await Promise.all([
        tradeManager.refresh({ silent: !this.isActive }),
        collectionManager.getQuantities().catch(() => null),
      ]);
      if (quantities) this.quantities = quantities;
      // A failed read (`null`) leaves the previous snapshot in place and keeps the analysis hidden:
      // showing "NEW" on every received card because the collection is unreadable would lie.
      this.quantitiesLoaded = quantities !== null && quantities !== undefined;
      this.view = view;
      this.loadedAt = Date.now();
      this.render();
      this.pushNotifications(view.notifications);
      // `notReady` is already the empty-state sentence: repeating it above the list would say the
      // same thing twice.
      this.setFeedback(announce && view.ready ? 'trade.refreshed' : null);
    } catch (error) {
      console.error('[TradeView] The trades could not be loaded.', error);
      this.setFeedback(getTradeErrorMessageKey(error), 'error');
    } finally {
      this.isBusy = false;
      this.root.removeAttribute('aria-busy');
    }
  }

  /**
   * Displays the transitions observed by the refresh.
   *
   * @param {object[]} notifications - Items built by `TradeManager`.
   * @returns {void}
   */
  pushNotifications(notifications) {
    // Shared with the background refresh of `js/app.js`: the same rule drops a trade message while
    // the trade tab is on screen (see `TradeIndicators.pushNotifications`).
    tradeIndicators.pushNotifications(notifications);
  }

  /**
   * Fetches the lists again shortly after one of our own actions.
   *
   * The other player may answer in the same second (a counter-proposal, a denial, a claim), and
   * the worker write settles just after the response. Polling once half a second later keeps the
   * tab truthful without the player having to press "Actualiser", while the immediate reload of
   * the action still paints our own change at once.
   *
   * @returns {void}
   */
  scheduleRefresh() {
    if (this.refreshTimer !== null) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (this.isActive) void this.reload();
    }, TRADE_AUTO_REFRESH_MS);
  }

  /**
   * Paints the balance and the lists.
   *
   * @returns {void}
   */
  render() {
    // A missing balance is the initial stock (`TRADE_MAX_ENDER_EYES`), never a dash: the worker
    // opens the trade account full, see `TradeManager`.
    const eyes = this.view.enderEyes ?? TRADE_MAX_ENDER_EYES;
    // The button is NEVER disabled: a greyed-out button explains nothing. Clicking it opens
    // `openNewTrade()`, which names the missing piece in a dialog instead (see `showBlocked()`).
    this.newButton.disabled = false;
    this.eyesElement.textContent = `${eyes} / ${TRADE_MAX_ENDER_EYES}`;

    const active = [...this.view.incoming, ...this.view.outgoing];
    void this.renderGroup(this.incomingList, this.incomingGroup, this.view.incoming);
    void this.renderGroup(this.outgoingList, this.outgoingGroup, this.view.outgoing);
    // The history lives on its own screen: it is painted from the same snapshot, so opening it
    // never performs another read.
    void this.renderGroup(this.historyList, null, this.view.history);
    this.historyEmpty.textContent = i18n.t('trade.history.empty');
    this.historyEmpty.hidden = this.view.history.length > 0;
    this.emptyElement.hidden = active.length > 0;
    this.emptyElement.textContent = this.view.ready
      ? i18n.t('trade.empty')
      : i18n.t('trade.notReady');

  }

  /**
   * Paints one list of trades.
   *
   * @param {HTMLElement} list - Target `<ul>`.
   * @param {HTMLElement|null} group - Section wrapping the list, or null on the history screen.
   * @param {object[]} trades - Trades to paint.
   * @returns {Promise<void>} Resolves once every row is built.
   */
  async renderGroup(list, group, trades) {
    list.textContent = '';
    const rows = await Promise.all(trades.map((trade) => this.buildTradeRow(trade)));
    rows.forEach((row) => list.appendChild(row));
    if (group) group.hidden = rows.length === 0;
  }

  /**
   * Builds one trade row: the two cards, the status and the available actions.
   *
   * @param {object} trade - Trade view returned by the worker.
   * @returns {Promise<HTMLLIElement>} The row.
   */
  async buildTradeRow(trade) {
    const item = document.createElement('li');
    item.className = 'trade__item';
    item.dataset.status = trade.status;

    const isInitiator = trade.my_role === 'initiator';
    const other = isInitiator ? trade.responder : trade.initiator;
    const myCard = isInitiator ? trade.initiator.card : trade.responder.card;
    const otherCard = isInitiator ? trade.responder.card : trade.initiator.card;

    const header = document.createElement('div');
    header.className = 'trade__item-header';
    const name = document.createElement('strong');
    name.className = 'trade__item-name';
    name.textContent = `${i18n.t(isInitiator ? 'trade.with' : 'trade.from')} ${
      other?.username || i18n.t('profile.anonymous')
    }`;
    const badge = document.createElement('span');
    badge.className = 'trade__status';
    badge.dataset.status = trade.status;
    badge.textContent = i18n.t(`trade.status.${trade.status}`, { hours: TRADE_EXPIRY_HOURS });
    header.append(name, badge);

    const cards = document.createElement('div');
    cards.className = 'trade__item-cards';
    // A request that names a card shows it where it would appear once answered: the slot of the
    // card this account gives. It breathes (60 % to 80 % opacity) until the request is answered,
    // and the note below keeps its name and the copies held.
    const wantedPreview =
      !isInitiator &&
      !myCard &&
      trade.status === TRADE_STATUSES.PENDING &&
      typeof trade.wanted_card_key === 'string' &&
      trade.wanted_card_key !== '';
    // Both cards are analysed against the local collection: the copies left after giving one,
    // and whether the card received is already owned (its count) or would be a NEW card.
    const analysis = this.analyzeTradeCards(trade, {
      givenKey: wantedPreview ? trade.wanted_card_key : myCard?.key ?? '',
      receivedKey: otherCard?.key ?? '',
      wantedPreview,
    });
    const givenTile = wantedPreview
      ? await this.buildCardTile(
          {
            key: trade.wanted_card_key,
            card_id: trade.wanted_card_key,
            name: await this.cardNameOf(trade.wanted_card_key),
          },
          {
            label: i18n.t('trade.given'),
            compact: true,
            wanted: true,
            detail: analysis.givenDetail,
          }
        )
      : await this.buildCardTile(myCard, {
          label: i18n.t('trade.given'),
          compact: true,
          detail: analysis.givenDetail,
        });
    cards.append(
      givenTile,
      this.buildArrow(),
      await this.buildCardTile(otherCard, {
        label: i18n.t('trade.received'),
        compact: true,
        detail: analysis.receivedDetail,
        isNew: analysis.receivedIsNew,
      })
    );

    const meta = document.createElement('div');
    meta.className = 'trade__item-meta';
    const rarity = document.createElement('span');
    rarity.className = 'trade__rarity';
    rarity.dataset.rarity = String(trade.rarity);
    rarity.textContent = i18n.t(`rarity.${trade.rarity}`);
    // The worker only knows the full price: the discount comes from the friendship with the other
    // player, read here so the row shows what the balance really lost.
    const stars = await friendshipManager.getStars(other?.uuid ?? '');
    const cost = document.createElement('span');
    cost.className = 'trade__cost';
    cost.append(
      document.createTextNode(i18n.t('trade.costLabel')),
      this.buildCostPrice(trade.rarity, stars, {
        enderEyes: trade.ender_eyes_cost,
        sparks: trade.sparks_cost,
      })
    );
    const date = document.createElement('span');
    date.textContent = this.formatDate(trade.created_at);
    meta.append(rarity, cost, date);

    item.append(header, cards, meta);

    // The request names the card it wants (fast trade): the responder sees it before choosing.
    if (!isInitiator && trade.wanted_card_key && trade.status === TRADE_STATUSES.PENDING) {
      item.appendChild(await this.buildWantedNote(trade.wanted_card_key));
    }

    const actions = document.createElement('div');
    actions.className = 'trade__item-actions';
    this.buildActions(trade, actions);
    if (actions.childElementCount > 0) item.appendChild(actions);
    return item;
  }

  /**
   * Adds the buttons the current status allows.
   *
   * @param {object} trade - Trade view.
   * @param {HTMLElement} actions - Container.
   * @returns {void}
   */
  buildActions(trade, actions) {
    const isInitiator = trade.my_role === 'initiator';
    const button = (action, labelKey, tone = 'ghost') => {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = `btn btn--${tone}`;
      element.dataset.tradeAction = action;
      element.dataset.tradeId = trade.id;
      element.textContent = i18n.t(labelKey);
      actions.appendChild(element);
    };

    if (trade.status === TRADE_STATUSES.PENDING) {
      if (isInitiator) {
        button('cancel', 'trade.action.cancel', 'danger');
      } else if (trade.wanted_card_key) {
        // The fast trade leads: confirming the asked card accepts the exchange at once. It stays
        // offered only while this account really holds a second copy: another trade may have taken
        // the last one since the online save was uploaded, and the worker only sees that save.
        if (this.countOwned(trade.wanted_card_key) >= 2) {
          button('fast', 'trade.action.fast', 'primary');
        } else {
          const reason = document.createElement('span');
          reason.className = 'trade__waiting';
          reason.textContent = i18n.t('trade.fast.needTwo');
          actions.appendChild(reason);
        }
        button('propose', 'trade.action.change');
        button('deny', 'trade.action.deny', 'danger');
      } else {
        button('propose', 'trade.action.propose', 'primary');
        button('deny', 'trade.action.deny', 'danger');
      }
    } else if (trade.status === TRADE_STATUSES.PROPOSED) {
      if (isInitiator) {
        button('accept', 'trade.action.accept', 'primary');
        button('cancel', 'trade.action.cancel', 'danger');
      } else {
        button('propose', 'trade.action.replace');
        button('withdraw', 'trade.action.withdraw');
        button('deny', 'trade.action.deny', 'danger');
      }
    } else if (trade.status === TRADE_STATUSES.ACCEPTED) {
      const claimed = (isInitiator ? trade.initiator.claimed : trade.responder.claimed) === true;
      if (claimed) {
        const waiting = document.createElement('span');
        waiting.className = 'trade__waiting';
        waiting.textContent = i18n.t('trade.action.waiting');
        actions.appendChild(waiting);
      } else {
        button('claim', 'trade.action.claim', 'primary');
      }
    }
  }

  /**
   * Analyses both cards of one open trade against the collection of this account.
   *
   * The local save removes the card of a sent request or proposal as soon as it is locked, so the
   * copies read for an already engaged card are the copies LEFT after the trade. A card requested
   * by an incoming trade (`wantedPreview`) is still held: one copy will leave when the request is
   * confirmed. On the received side, a card already owned announces its copies and a card never
   * owned announces the "NEW" ribbon of an opening.
   *
   * Closed trades (history) stay untouched: their cards already moved the collection, so counting
   * now would describe the wrong moment. Nothing is shown either while the collection is unread.
   *
   * @param {object} trade - Trade shown in a row.
   * @param {{givenKey: string, receivedKey: string, wantedPreview: boolean}} cards - Keys of both
   *   cards and whether the given side is the still-unclaimed card an incoming request asks for.
   * @returns {{givenDetail: string, receivedDetail: string, receivedIsNew: boolean}} The lines
   *   and badge to paint on the two tiles.
   */
  analyzeTradeCards(trade, { givenKey = '', receivedKey = '', wantedPreview = false } = {}) {
    const analysis = { givenDetail: '', receivedDetail: '', receivedIsNew: false };
    if (!ACTIVE_TRADE_STATUSES.includes(trade?.status)) return analysis;
    if (!this.quantitiesLoaded) return analysis;
    if (typeof givenKey === 'string' && givenKey !== '') {
      const owned = this.storedCopies(givenKey);
      if (owned !== null) {
        if (wantedPreview) {
          // The requested card is not locked yet: it only leaves if this account confirms.
          if (owned >= 1) {
            analysis.givenDetail = i18n.t('trade.card.remaining', { count: owned - 1 });
          }
        } else {
          analysis.givenDetail = i18n.t('trade.card.remaining', { count: owned });
        }
      }
    }
    if (typeof receivedKey === 'string' && receivedKey !== '') {
      const owned = this.storedCopies(receivedKey);
      if (owned !== null) {
        if (owned === 0) {
          analysis.receivedIsNew = true;
        } else {
          analysis.receivedDetail = i18n.t('trade.card.alreadyOwned', { count: owned });
        }
      }
    }
    return analysis;
  }

  /**
   * Reads the copies of one card from the collection snapshot of the trade lists.
   *
   * @param {string} key - Collection key.
   * @returns {number|null} Copies held (0 for a card absent from the snapshot), or null while the
   *   collection was never read.
   */
  storedCopies(key) {
    if (!this.quantitiesLoaded) return null;
    const count = this.quantities.get(key);
    return Number.isFinite(count) ? Number(count) : 0;
  }

  /**
   * Builds one card tile.
   *
   * @param {object|null} payload - Card stored in the trade.
   * @param {{label?: string, compact?: boolean, quantity?: number, cost?: string,
   *   detail?: string, artOnly?: boolean, wanted?: boolean, isNew?: boolean}} [options] - Tile
   *   options. `detail` writes its own line under the name (the copies of a fast trade or the
   *   analysis of the exchanged cards), `wanted` marks the card a request asks for (its
   *   illustration breathes), `isNew` pins the "NEW" ribbon of an opening on the artwork and
   *   `artOnly` drops the caption and the name, which the claim animation does not want over the
   *   artwork.
   * @returns {Promise<HTMLElement>} The tile.
   */
  async buildCardTile(
    payload,
    {
      label = '',
      compact = false,
      quantity = 0,
      cost = null,
      detail = '',
      artOnly = false,
      wanted = false,
      isNew = false,
    } = {}
  ) {
    const tile = document.createElement('div');
    tile.className = compact ? 'trade__card trade__card--compact' : 'trade__card';
    if (artOnly) tile.classList.add('trade__card--art');
    if (wanted) tile.classList.add('is-wanted');

    if (!payload) {
      tile.classList.add('is-empty');
      const placeholder = document.createElement('span');
      placeholder.className = 'trade__card-label';
      placeholder.textContent = i18n.t('trade.noCard');
      tile.appendChild(placeholder);
      return tile;
    }

    // The artwork and its ribbon share one positioned box, so the "NEW" mark stays on the card
    // picture in the compact row of a trade and in the tiles of a chooser alike.
    const media = document.createElement('span');
    media.className = 'trade__card-media';
    const image = document.createElement('img');
    image.className = 'trade__card-image';
    image.alt = payload.name || '';
    image.loading = 'lazy';
    image.decoding = 'async';
    const source = await this.resolveCardImage(payload.key);
    if (source) {
      image.src = source;
      image.addEventListener('error', () => image.remove());
      media.appendChild(image);
    }
    if (isNew) {
      const badge = document.createElement('span');
      badge.className = 'trade__card-badge';
      badge.textContent = i18n.t('opening.card.new');
      media.appendChild(badge);
    }
    if (media.childElementCount > 0) tile.appendChild(media);
    if (artOnly) return tile;

    const body = document.createElement('span');
    body.className = 'trade__card-body';
    if (label) {
      const caption = document.createElement('span');
      caption.className = 'trade__card-label';
      caption.textContent = label;
      body.appendChild(caption);
    }
    const title = document.createElement('strong');
    title.className = 'trade__card-name';
    title.textContent = payload.name || payload.card_id || payload.key;
    body.appendChild(title);

    if (detail !== '' || quantity > 0 || cost) {
      const line = document.createElement('span');
      line.className = 'trade__card-detail';
      const text = detail !== '' ? detail : quantity > 0 ? i18n.t('trade.quantity', { count: quantity }) : '';
      if (text !== '') line.textContent = text;
      if (cost) {
        if (text !== '') line.append(' · ');
        line.appendChild(cost);
      }
      body.appendChild(line);
    }
    tile.appendChild(body);
    return tile;
  }

  /**
   * Builds the arrow between the two cards.
   *
   * @returns {HTMLElement} The arrow.
   */
  buildArrow() {
    const arrow = document.createElement('span');
    arrow.className = 'trade__arrow';
    arrow.textContent = '⇄';
    arrow.setAttribute('aria-hidden', 'true');
    return arrow;
  }

  /**
   * Resolves the illustration of a card from the local catalogue.
   *
   * The worker sends no path on purpose (the asset URLs are remote): the receiver draws the card
   * exactly like its own collection does.
   *
   * @param {string} key - Collection key.
   * @returns {Promise<string>} The resolved path, or an empty string.
   */
  async resolveCardImage(key) {
    if (typeof key !== 'string' || key === '') return '';
    if (this.imageCache.has(key)) return this.imageCache.get(key);
    let source = '';
    try {
      const card = await boosterManager.getCardByKey(key);
      if (card?.illustration) source = i18n.resolveImagePath(card.illustration);
    } catch (error) {
      console.warn(`[TradeView] The card "${key}" could not be resolved.`, error);
    }
    this.imageCache.set(key, source);
    return source;
  }

  /**
   * Handles a click on one of the row actions.
   *
   * @param {MouseEvent} event - Click event.
   * @returns {Promise<void>} Resolves once the dialog is open.
   */
  async handleActionClick(event) {
    const button = event.target instanceof Element
      ? event.target.closest('[data-trade-action]')
      : null;
    if (!button) return;
    const trade = [...this.view.incoming, ...this.view.outgoing].find(
      (candidate) => candidate.id === button.dataset.tradeId
    );
    if (!trade) return;

    const action = button.dataset.tradeAction;
    if (action === 'fast') {
      this.openConfirm({
        titleKey: 'trade.fast.confirm.title',
        bodyKey: 'trade.fast.confirm.body',
        bodyParams: { card: await this.cardNameOf(trade.wanted_card_key ?? '') },
        confirmKey: 'trade.fast.confirm.action',
        tone: 'primary',
        action: () => this.fastValidate(trade),
      });
      return;
    }
    if (action === 'propose') {
      await this.openProposal(trade);
      return;
    }
    if (action === 'deny') {
      this.openConfirm({
        titleKey: 'trade.confirm.deny.title',
        bodyKey: 'trade.confirm.deny.body',
        confirmKey: 'trade.action.deny',
        tone: 'danger',
        action: () => this.deny(trade),
      });
      return;
    }
    if (action === 'withdraw') {
      this.openConfirm({
        titleKey: 'trade.confirm.withdraw.title',
        bodyKey: 'trade.confirm.withdraw.body',
        confirmKey: 'trade.action.withdraw',
        tone: 'danger',
        action: () => this.withdraw(trade),
      });
      return;
    }
    if (action === 'cancel') {
      this.openConfirm({
        titleKey: 'trade.confirm.cancel.title',
        bodyKey: 'trade.confirm.cancel.body',
        // Not the label of the row button: the dialog already comes FROM "Annuler", so its own
        // button has to say what it does ("Annuler l'échange") while the dismiss button steps back.
        confirmKey: 'trade.confirm.cancel.confirm',
        tone: 'danger',
        action: () => this.cancel(trade),
      });
      return;
    }
    if (action === 'accept') {
      this.openConfirm({
        titleKey: 'trade.confirm.accept.title',
        bodyKey: 'trade.confirm.accept.body',
        confirmKey: 'trade.action.accept',
        tone: 'primary',
        action: () => this.accept(trade),
      });
      return;
    }
    if (action === 'claim') {
      await this.claim(trade);
    }
  }

  /**
   * Reads what prevents trading right now, if anything does.
   *
   * The worker refuses a request from an account whose trainer card was never published (it has
   * no auth code), so the form would open on something nothing can send. The balance and the lists
   * are not read here: they are explained inside the dialog once it is open, where the player sees
   * the friends and the cards they actually have.
   *
   * @returns {Promise<string|null>} Translation key of the blocker, or null when trading is open.
   */
  async getTradeBlocker() {
    if (this.view.ready) return null;
    try {
      // No exception: the account exists and is published, the lists were simply not loaded yet.
      await tradeManager.getCredentials();
      return null;
    } catch (error) {
      return getTradeErrorMessageKey(error);
    }
  }

  /**
   * Shows why an action is not possible, in the dialog this view already owns.
   *
   * The shared confirmation modal is reused as a plain message: its action button only closes it
   * (`runConfirm()` handles a null action), so no second piece of markup is needed.
   *
   * @param {string} titleKey - Translation key of the title.
   * @param {string} messageKey - Translation key of the explanation.
   * @returns {void}
   */
  showBlocked(titleKey, messageKey) {
    this.pendingConfirm = null;
    this.confirmTitle.textContent = i18n.t(titleKey);
    this.confirmBody.textContent = i18n.t(messageKey);
    this.confirmAction.textContent = i18n.t('social.detail.close');
    this.confirmAction.className = 'btn btn--primary';
    this.confirmError.hidden = true;
    this.confirmError.textContent = '';
    this.confirmAction.disabled = false;
    this.confirmModal.hidden = false;
    this.confirmAction.focus();
  }

  /**
   * Builds the price of one side of a trade, base price included when friendship lowers it.
   *
   * @param {number} rarity - Shared rarity of the trade.
   * @param {number} [stars=0] - Friendship stars with the other player.
   * @param {{enderEyes: number, sparks: number}|null} [fallback=null] - Price to show when the table
   *   refuses this rarity (a row of a trade the current configuration no longer prices).
   * @returns {HTMLElement} The price, the struck-through base leading when it was reduced.
   */
  buildCostPrice(rarity, stars = 0, fallback = null) {
    const final = getTradeCost(rarity, stars);
    if (!final.tradable) return buildPrice(fallback ?? final);
    const base = getTradeCost(rarity, 0);
    const reduced =
      base.tradable && (base.enderEyes !== final.enderEyes || base.sparks !== final.sparks);
    return reduced ? buildDiscountedPrice(base, final) : buildPrice(final);
  }

  /**
   * Tells whether the balance covers the Ender Eyes of one trade.
   *
   * @param {{enderEyes: number}} cost - Cost returned by `getTradeCost()`.
   * @returns {boolean} True when the balance is unknown or large enough.
   */
  hasEnoughEyes(cost) {
    if (this.view.enderEyes === null || this.view.enderEyes === undefined) return true;
    const pearls = Number.isInteger(this.pearlCount) ? this.pearlCount : 0;
    return this.view.enderEyes + pearls >= cost.enderEyes;
  }

  /**
   * Counts the Ender Pearls needed to cover the Ender Eyes missing from one price.
   *
   * @param {{enderEyes: number}} cost - Cost returned by `getTradeCost()`.
   * @returns {number} The pearls to consume (0 when the Eye stock covers the price).
   */
  pearlsNeeded(cost) {
    const eyes = Number.isFinite(this.view?.enderEyes) ? this.view.enderEyes : 0;
    return Math.max(0, (Number(cost?.enderEyes) || 0) - eyes);
  }

  /**
   * Builds the sentence that names the pearls a price will consume, or the missing pearls.
   *
   * @param {number} needed - Pearls required by the price.
   * @returns {string} The translated explanation.
   */
  buildPearlNotice(needed) {
    if (needed <= 0) return '';
    const owned = Number.isInteger(this.pearlCount) ? this.pearlCount : 0;
    return i18n.t(owned >= needed ? 'trade.pearls.needed' : 'trade.error.notEnoughPearls', {
      count: needed,
      owned,
    });
  }

  /**
   * Shows an explanation inside the new-trade dialog.
   *
   * @param {string} key - Translation key.
   * @param {object} [params] - Interpolation values.
   * @returns {void}
   */
  setNewError(key, params = undefined) {
    this.newError.hidden = false;
    this.newError.textContent = i18n.t(key, params);
  }

  /**
   * Opens the new-trade dialog with the friends and the tradable cards.
   *
   * @param {object} [options] - Open options.
   * @param {string} [options.partnerUuid=''] - Followed player to select at once (the friend dialog).
   *   Ignored when the player is not in the picker (no published card, no longer followed).
   * @returns {Promise<void>} Resolves once the dialog is filled.
   */
  async openNewTrade({ partnerUuid = '' } = {}) {
    if (this.isBusy) return;
    const blocker = await this.getTradeBlocker();
    if (blocker) {
      this.showBlocked('trade.blocked.title', blocker);
      return;
    }
    this.selectedCardKey = '';
    this.cardQuery = '';
    this.cardSearch.value = '';
    this.cardSetFilter = 'all';
    this.cardRarityFilter = 'all';
    if (this.cardSetSelect) this.cardSetSelect.value = '';
    if (this.cardRaritySelect) this.cardRaritySelect.value = '';
    this.cardSortMode = 'rarity';
    this.cardSort.value = 'rarity';
    this.newError.hidden = true;
    this.newError.textContent = '';
    this.newConfirm.disabled = false;
    this.cardList.textContent = '';
    this.newCost.textContent = '';
    this.partnerDuplicates = [];
    this.resetWantedCard();
    this.resetMissingCards();
    this.partnerFold.open = false;
    this.wantedFold.open = false;
    this.filtersModal.hidden = true;
    this.updateCardFiltersSummary();
    this.newModal.hidden = false;

    try {
      const [{ cards, wishlists }, collection, partnerCounts, sparks, friendship, pearls] =
        await Promise.all([
          socialManager.refreshFollowing(),
          collectionManager.getCollectionView(),
          tradeManager.getPartnerCounts(),
          sparksManager.getBalance().catch(() => null),
          friendshipManager.getOverview(),
          enderPearlManager.getCount().catch(() => 0),
        ]);
      this.collectionView = collection;
      this.sparksBalance = sparks;
      this.pearlCount = Number.isInteger(pearls) ? pearls : 0;
      this.friendshipTiers = friendship.tiers;
      this.friendshipXp = new Map(Object.entries(friendship.xp));
      this.wishlists = new Map(Object.entries(wishlists ?? {}));
      this.friends = cards.filter((card) => card && typeof card.uuid === 'string');
      this.partners = this.buildPartners(this.friends, partnerCounts);
      // The partner named by the caller is only preselected when the picker actually lists them:
      // a friend without a published card has no row, so the dialog keeps its placeholder instead
      // of showing a partner whose collection and wishes can never be read.
      this.partnerUuid = this.partners.some((partner) => partner.uuid === partnerUuid)
        ? partnerUuid
        : '';
      this.partnerWishlist = new Set(this.wishlists.get(this.partnerUuid) ?? []);
      this.partnerButton.disabled = this.partners.length === 0;
      this.resetMissingCards();
      this.updatePartnerDisplay();
      // Promo cards and the extensions closed in `settings/cardsets.json` are already out; rarity 6
      // stays in, its price table decides whether the friendship is high enough.
      this.tradeRules = await tradeManager.getRules();
      this.collectionEntries = await tradeManager.getTradableEntries(collection);
      this.populateCardFilters();

      if (this.friends.length === 0) {
        this.newError.hidden = false;
        this.newError.textContent = i18n.t('trade.error.noFriends');
      }

      await this.renderNewTradeCards();
      if (this.partnerUuid !== '') void this.loadPartnerCards();
      this.partnerButton.focus();
    } catch (error) {
      console.error('[TradeView] The new-trade dialog could not be filled.', error);
      this.newError.hidden = false;
      this.newError.textContent = i18n.t(getTradeErrorMessageKey(error));
    }
  }

  /**
   * Repaints the cards the new-trade dialog offers.
   *
   * Groups, top to bottom: the partner's wishes that can be offered (badge), the wishes that
   * cannot (no copy or only the last one), the other tradable cards, then every owned card the
   * rules or the balance refuse, greyed and disabled under their own heading. The search hides
   * tiles in place and the sort only re-orders each group, so a keystroke never rebuilds the grid.
   *
   * PROMO CARDS ARE NOT LISTED AT ALL. A promo can never be exchanged, whatever the friendship,
   * the extension or the copy count, so a greyed tile of one would only invite the player to try an
   * offer the game would always refuse.
   *
   * @returns {Promise<void>} Resolves once the list is filled.
   */
  async renderNewTradeCards() {
    // The card already chosen to give survives this repaint when the new list still offers it.
    const previousKey = this.selectedCardKey;
    this.cardList.textContent = '';
    this.cardGroups = { wished: [], blocked: [], rest: [], untradable: [] };
    this.cardHeading = null;
    this.selectedCardKey = '';
    // A chosen card keeps its price line until `restoreSelectedCard()` repaints it: the dialog never
    // blinks empty while the grid is rebuilt.
    if (previousKey === '') this.updateNewCost();

    const wished = this.partnerWishlist;
    // Every refusal is read once: the cards that fail a rule or the price leave the selectable
    // list, so an unaffordable card is greyed at the bottom instead of appearing twice.
    const refused = this.listRefusedEntries(this.collectionView);
    const refusedReasons = new Map(refused.map(({ entry, reasonKey }) => [entry.key, reasonKey]));
    const refusedKeys = new Set(refusedReasons.keys());
    const offerable = this.collectionEntries.filter(
      (entry) => !refusedKeys.has(entry.key) && this.matchesWantedCard(entry)
    );
    const tradableKeys = new Set(offerable.map((entry) => entry.key));
    const wishedEntries = offerable.filter((entry) => wished.has(entry.key));
    const otherEntries = offerable.filter((entry) => !wished.has(entry.key));

    for (const entry of wishedEntries) {
      this.cardGroups.wished.push({
        button: await this.buildSelectableCard(entry, {
          wished: true,
          stars: this.partnerStars,
          missing: this.isMissingForPartner(entry, 'new'),
        }),
        entry,
        haystack: cardHaystack(entry),
      });
    }
    for (const key of wished) {
      if (tradableKeys.has(key)) continue;
      const known = this.collectionView?.entries?.find((entry) => entry.key === key) ?? null;
      if (!this.matchesWantedCard(known)) continue;
      // `null` is a promo the partner wished for: it is hidden like every other promo.
      const blocked = await this.buildBlockedWishCard(key, refusedReasons.get(key) ?? null);
      if (blocked) {
        if (known) blocked.entry = known;
        this.cardGroups.blocked.push(blocked);
      }
    }
    for (const entry of otherEntries) {
      this.cardGroups.rest.push({
        button: await this.buildSelectableCard(entry, {
          stars: this.partnerStars,
          missing: this.isMissingForPartner(entry, 'new'),
        }),
        entry,
        haystack: cardHaystack(entry),
      });
    }

    // A wish that cannot be offered is already explained above: it must not appear twice.
    const untradable = refused.filter(
      ({ entry }) => !wished.has(entry.key) && this.matchesWantedCard(entry)
    );
    if (untradable.length > 0) this.cardHeading = this.buildUntradableHeading();
    for (const { entry, reasonKey } of untradable) {
      this.cardGroups.untradable.push({
        button: await this.buildUntradableCard(entry, reasonKey),
        entry,
        haystack: cardHaystack(entry),
      });
    }

    this.applyCardOrder();
    this.applyCardFilter();
    this.restoreSelectedCard(previousKey);
  }

  /**
   * Re-selects one tile of the new-trade chooser after a repaint.
   *
   * The wanted card narrows the list to its own rarity: the card already chosen to give stays
   * selected as long as the new list offers it, and the selection is dropped otherwise. The price
   * line is repainted here, once the answer is known, so it never shows an empty state in between.
   *
   * @param {string} key - Collection key that was selected, or an empty string.
   * @returns {void}
   */
  restoreSelectedCard(key) {
    const tile =
      key === ''
        ? null
        : ([...this.cardGroups.wished, ...this.cardGroups.rest].find(
            (candidate) => candidate.entry?.key === key
          ) ?? null);
    if (tile === null) {
      this.selectedCardKey = '';
      this.updateNewCost();
      return;
    }
    this.selectedCardKey = key;
    tile.button.classList.add('is-selected');
    tile.button.setAttribute('aria-pressed', 'true');
    this.updateNewCost();
  }

  /**
   * Builds one selectable card of a trade dialog.
   *
   * @param {object} entry - Owned collection entry.
   * @param {{wished?: boolean, stars?: number, missing?: boolean}} [options] - `wished` marks a
   *   card the other player asked for, `stars` is the friendship level whose discount applies to
   *   the Sparks, `missing` draws the aura of a card the partner does not own.
   * @returns {Promise<HTMLElement>} The button.
   */
  async buildSelectableCard(entry, { wished = false, stars = 0, missing = false } = {}) {
    const cost = getTradeCost(entry.rarity, stars);
    const tile = await this.buildCardTile(
      {
        key: entry.key,
        card_id: entry.cardId,
        name: entry.card?.getName?.(i18n.getLang()) || entry.cardId,
      },
      {
        quantity: entry.quantity,
        cost: this.buildCostPrice(entry.rarity, stars),
      }
    );
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'trade__card-button';
    button.dataset.tradeCard = entry.key;
    button.dataset.rarity = String(entry.rarity);
    button.dataset.set = entry.set ?? '';
    button.dataset.search = cardHaystack(entry);
    button.setAttribute('aria-pressed', 'false');
    if (missing) button.classList.add('is-missing');
    button.appendChild(tile);
    if (wished) {
      button.classList.add('is-wished');
      const badge = document.createElement('span');
      badge.className = 'trade__card-wish';
      badge.textContent = i18n.t('trade.wishlist.badge');
      button.appendChild(badge);
    }
    return button;
  }

  /**
   * Builds a greyed card of the partner's wishlist that this player cannot offer.
   *
   * @param {string} key - Collection key wished by the partner.
   * @param {string|null} [reasonKey=null] - Exact refusal, when the collection explains it.
   * @returns {Promise<{button: HTMLElement, entry: null, haystack: string}|null>} The disabled
   *   tile, or `null` when the wished card is a promo (never listed at all).
   */
  async buildBlockedWishCard(key, reasonKey = null) {
    let name = key;
    try {
      const card = await boosterManager.getCardByKey(key);
      if (isPromoCard(card)) return null;
      if (card) name = card.getName(i18n.getLang());
    } catch (error) {
      console.warn(`[TradeView] The wished card "${key}" could not be read.`, error);
    }

    const tile = await this.buildCardTile({ key, name }, {});
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'trade__card-button is-unavailable is-wished';
    button.dataset.tradeWishBlocked = key;
    button.disabled = true;
    const reason = i18n.t(reasonKey ?? 'trade.wishlist.notTradable');
    button.title = reason;
    button.appendChild(tile);
    const badge = document.createElement('span');
    badge.className = 'trade__card-wish';
    badge.textContent = reason;
    button.appendChild(badge);
    return { button, entry: null, haystack: normalizeCardQuery(`${name} ${key}`) };
  }

  /**
   * Lists the owned cards the current rules and balance refuse, with the reason of each refusal.
   *
   * Missing cards are not listed: the collection view holds every catalogue card, and a wall of
   * silhouettes would bury the cards the player actually owns.
   *
   * @param {object} collectionView - Result of `CollectionManager.getCollectionView()`.
   * @returns {Array<{entry: object, reasonKey: string}>} The refused owned entries.
   */
  buildUntradableEntries(collectionView) {
    const entries = Array.isArray(collectionView?.entries) ? collectionView.entries : [];
    return entries
      .filter((entry) => entry?.owned === true && Number(entry.quantity) > 0)
      .map((entry) => ({ entry, reasonKey: this.getUntradableReason(entry) }))
      .filter(({ reasonKey }) => reasonKey !== '');
  }

  /**
   * Lists the owned cards that cannot be offered, PROMOS EXCLUDED.
   *
   * A promo can never leave a collection (it only enters one through a code or a gift), so the
   * chooser does not show it at all: a greyed tile would only invite the player to try an offer the
   * game refuses whatever the friendship, the extension or the copy count. This is the single door
   * of the greyed block, and `tools/tests/trade_list_rules.test.mjs` guards it.
   *
   * @param {object} collectionView - Result of `CollectionManager.getCollectionView()`.
   * @returns {Array<{entry: object, reasonKey: string}>} The refused entries, promos left out.
   */
  listRefusedEntries(collectionView) {
    return this.buildUntradableEntries(collectionView).filter(
      ({ entry }) => entry.promo !== true && !isPromoCard(entry)
    );
  }

  /**
   * Explains why one owned card cannot be offered.
   *
   * The order of the checks is the order a player reads: the card itself (promo, closed extension,
   * rarity), then the copy count, then the price of the exchange.
   *
   * @param {object} entry - Owned collection entry.
   * @returns {string} Translation key of the reason, or an empty string when the card is tradable.
   */
  getUntradableReason(entry, stars = this.partnerStars) {
    if (entry.promo === true) return 'trade.cards.reason.promo';
    if (!tradeManager.isSetTradable(entry.set, this.tradeRules)) return 'trade.cards.reason.set';
    if (
      !Number.isInteger(entry.rarity) ||
      entry.rarity < TRADE_MIN_RARITY ||
      entry.rarity > TRADE_MAX_RARITY
    ) {
      return 'trade.cards.reason.rarity';
    }
    if (!Number.isInteger(entry.quantity) || entry.quantity < 2) return 'trade.cards.reason.single';
    const cost = getTradeCost(entry.rarity, stars);
    // Rarity 6 has no Ender Eye price below four stars: the table itself says so.
    if (!cost.tradable) return 'trade.cards.reason.friendship';
    // A missing Eye is no longer a refusal: Ender Pearls complete the price at launch (see
    // `pearlsNeeded()`), so the card stays selectable and the cost line names the pearls to use.
    if (Number.isFinite(this.sparksBalance) && this.sparksBalance < cost.sparks) {
      return 'trade.cards.reason.sparks';
    }
    return '';
  }

  /**
   * Builds one greyed card of the untradable block.
   *
   * @param {object} entry - Owned collection entry.
   * @param {string} reasonKey - Translation key of the refusal.
   * @param {number} [stars=this.partnerStars] - Friendship level whose price applies.
   * @returns {Promise<HTMLElement>} The disabled button.
   */
  async buildUntradableCard(entry, reasonKey, stars = this.partnerStars) {
    const cost = getTradeCost(entry.rarity, stars);
    const tile = await this.buildCardTile(
      {
        key: entry.key,
        card_id: entry.cardId,
        name: entry.card?.getName?.(i18n.getLang()) || entry.cardId,
      },
      {
        quantity: entry.quantity,
        // An untradable card carries no price: the badge already says why it cannot be offered.
        cost: cost.tradable ? this.buildCostPrice(entry.rarity, stars) : null,
      }
    );
    const reason = i18n.t(reasonKey);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'trade__card-button is-unavailable is-untradable';
    button.dataset.tradeUntradable = entry.key;
    button.dataset.rarity = String(entry.rarity);
    button.dataset.set = entry.set ?? '';
    button.dataset.search = cardHaystack(entry);
    button.disabled = true;
    button.title = reason;
    button.appendChild(tile);
    const badge = document.createElement('span');
    badge.className = 'trade__card-wish';
    badge.textContent = reason;
    button.appendChild(badge);
    return button;
  }

  /**
   * Builds the heading that introduces the greyed block.
   *
   * @returns {HTMLElement} The heading inserted in the grid.
   */
  buildUntradableHeading() {
    const heading = document.createElement('p');
    heading.className = 'trade__cards-heading';
    heading.textContent = i18n.t('trade.cards.untradable');
    return heading;
  }

  /**
   * Orders two tiles of the chooser for the sort chosen in the dialog.
   *
   * The partner's wishes always keep their own group (they are drawn first): this comparator only
   * orders the tiles INSIDE one group.
   *
   * @param {{entry: object|null, haystack: string}} left - First tile.
   * @param {{entry: object|null, haystack: string}} right - Second tile.
   * @param {string} mode - `rarity`, `quantity` or `number`.
   * @returns {number} Negative when `left` comes first.
   */
  compareCardTiles(left, right, mode) {
    const first = left.entry;
    const second = right.entry;
    if (!first || !second) return left.haystack.localeCompare(right.haystack);
    const byNumber = () =>
      cardNumber(first).localeCompare(cardNumber(second), i18n.getLang(), {
        numeric: true,
        sensitivity: 'base',
      });
    if (mode === 'quantity') {
      return second.quantity - first.quantity || second.rarity - first.rarity || byNumber();
    }
    if (mode === 'number') return byNumber() || second.rarity - first.rarity;
    return second.rarity - first.rarity || byNumber();
  }

  /**
   * Sorts one group of tiles.
   *
   * @param {Array<{entry: object|null, haystack: string}>} tiles - Group to sort.
   * @returns {Array<{entry: object|null, haystack: string}>} A sorted copy.
   */
  sortCardTiles(tiles) {
    return [...tiles].sort((left, right) => this.compareCardTiles(left, right, this.cardSortMode));
  }

  /**
   * Re-appends the tiles in display order: tradable wishes, blocked wishes, other tradable cards,
   * then the greyed block under its heading.
   *
   * @returns {void}
   */
  applyCardOrder() {
    const nodes = [
      ...this.sortCardTiles(this.cardGroups.wished),
      ...this.sortCardTiles(this.cardGroups.blocked),
      ...this.sortCardTiles(this.cardGroups.rest),
    ].map((tile) => tile.button);
    if (this.cardHeading) nodes.push(this.cardHeading);
    nodes.push(...this.sortCardTiles(this.cardGroups.untradable).map((tile) => tile.button));
    nodes.forEach((node) => this.cardList.appendChild(node));
  }

  /**
   * Hides the tiles that do not match the search field and updates the empty state.
   *
   * @returns {void}
   */
  applyCardFilter() {
    const query = normalizeCardQuery(this.cardQuery);
    const setFilter = this.cardSetFilter;
    const rarityFilter = this.cardRarityFilter;
    let visible = 0;
    let visibleUntradable = 0;
    Object.entries(this.cardGroups).forEach(([group, tiles]) => {
      tiles.forEach((tile) => {
        const entry = tile.entry;
        const setOk =
          setFilter === 'all' || (entry?.set ?? tile.button?.dataset?.set ?? '') === setFilter;
        const rarityOk =
          rarityFilter === 'all' ||
          String(entry?.rarity ?? tile.button?.dataset?.rarity ?? '') === rarityFilter;
        const match = (query === '' || tile.haystack.includes(query)) && setOk && rarityOk;
        tile.button.hidden = !match;
        if (!match) return;
        visible += 1;
        if (group === 'untradable') visibleUntradable += 1;
      });
    });
    if (this.cardHeading) this.cardHeading.hidden = visibleUntradable === 0;
    const unfiltered = query === '' && setFilter === 'all' && rarityFilter === 'all';
    this.updateCardEmptyState(visible, unfiltered);
  }

  /**
   * Opens the criteria dialog of the new-trade chooser.
   *
   * @returns {void}
   */
  openCardFilters() {
    if (!this.filtersModal) return;
    this.filtersModal.hidden = false;
    this.cardSearch.focus();
  }

  /**
   * Closes the criteria dialog and applies the chosen criteria to the card list.
   *
   * The list is only repainted here, when the dialog closes or its validation button is pressed,
   * so typing in the search field never rebuilds the grid behind the dialog.
   *
   * @param {{apply?: boolean}} [options] - `apply` false when the parent dialog closes.
   * @returns {void}
   */
  closeCardFilters({ apply = true } = {}) {
    if (!this.filtersModal || this.filtersModal.hidden) return;
    this.filtersModal.hidden = true;
    if (!apply) return;
    this.cardQuery = this.cardSearch.value;
    this.cardSetFilter = this.cardSetSelect.value || 'all';
    this.cardRarityFilter = this.cardRaritySelect.value || 'all';
    this.cardSortMode = CARD_SORT_MODES.includes(this.cardSort.value)
      ? this.cardSort.value
      : 'rarity';
    this.applyCardOrder();
    this.applyCardFilter();
    this.updateCardFiltersSummary();
  }

  /**
   * Updates the active state of the criteria button and the summary shown under the card heading.
   *
   * @returns {void}
   */
  updateCardFiltersSummary() {
    const parts = [];
    const query = this.cardQuery.trim();
    if (query !== '') parts.push(query);
    if (this.cardSetFilter !== 'all') {
      parts.push(this.resolveSetLabel(this.cardSetFilter));
    }
    if (this.cardRarityFilter !== 'all') {
      parts.push(i18n.t(`rarity.${this.cardRarityFilter}`));
    }
    if (this.cardSortMode !== 'rarity') {
      parts.push(i18n.t(`trade.cards.sort.${this.cardSortMode}`));
    }
    if (this.filtersSummary) {
      this.filtersSummary.textContent = parts.join(' · ');
      this.filtersSummary.hidden = parts.length === 0;
    }
    if (this.filtersButton) {
      this.filtersButton.classList.toggle('is-active', parts.length > 0);
    }
  }

  /**
   * Fills the extension and rarity filters of the new-trade chooser.
   *
   * @returns {void}
   */
  populateCardFilters() {
    const entries = Array.isArray(this.collectionEntries) ? this.collectionEntries : [];
    const sets = [...new Set(entries.map((entry) => entry.set).filter(Boolean))].sort();
    const rarities = [...new Set(entries.map((entry) => entry.rarity))]
      .filter((rarity) => Number.isInteger(rarity))
      .sort((left, right) => right - left);
    if (this.cardSetSelect) {
      this.fillWantedFilter(
        this.cardSetSelect,
        i18n.t('trade.wanted.picker.allSets'),
        sets.map((set) => ({ value: set, label: this.resolveSetLabel(set) }))
      );
      this.cardSetSelect.value = sets.includes(this.cardSetFilter) ? this.cardSetFilter : '';
      this.cardSetFilter = this.cardSetSelect.value || 'all';
    }
    if (this.cardRaritySelect) {
      this.fillWantedFilter(
        this.cardRaritySelect,
        i18n.t('trade.wanted.picker.allRarities'),
        rarities.map((rarity) => ({ value: String(rarity), label: i18n.t(`rarity.${rarity}`) }))
      );
      this.cardRaritySelect.value = rarities.map(String).includes(this.cardRarityFilter)
        ? this.cardRarityFilter
        : '';
      this.cardRarityFilter = this.cardRaritySelect.value || 'all';
    }
    this.updateCardFiltersSummary();
  }

  /**
   * Resolves the display name of an extension id.
   *
   * @param {string} setId - Extension id.
   * @param {object|null} [sets=this.collectionView?.sets] - Known extension metadata.
   * @returns {string} The name, or the id when unknown.
   */
  resolveSetLabel(setId, sets = this.collectionView?.sets) {
    return sets?.[setId]?.name ?? setId;
  }

  /**
   * Fills the search and extension filters of the proposal chooser.
   *
   * The rarity filter is shown DISABLED: a proposal always exchanges the rarity of the request.
   *
   * @returns {void}
   */
  populateProposalFilters() {
    const entries = Array.isArray(this.collectionEntries) ? this.collectionEntries : [];
    const sets = [...new Set(entries.map((entry) => entry.set).filter(Boolean))].sort();
    if (this.proposalSetSelect) {
      this.fillWantedFilter(
        this.proposalSetSelect,
        i18n.t('trade.wanted.picker.allSets'),
        sets.map((set) => ({ value: set, label: this.resolveSetLabel(set) }))
      );
      this.proposalSetSelect.value = sets.includes(this.proposalSetFilter)
        ? this.proposalSetFilter
        : 'all';
      this.proposalSetFilter = this.proposalSetSelect.value || 'all';
    }
    if (this.proposalRaritySelect) {
      this.proposalRaritySelect.textContent = '';
      const option = document.createElement('option');
      const rarity = this.proposalTrade?.rarity;
      option.value = Number.isInteger(rarity) ? String(rarity) : '';
      option.textContent = Number.isInteger(rarity) ? i18n.t(`rarity.${rarity}`) : '';
      this.proposalRaritySelect.appendChild(option);
      this.proposalRaritySelect.value = option.value;
      this.proposalRaritySelect.disabled = true;
    }
  }

  /**
   * Hides the proposal tiles that do not match its search and extension filter.
   *
   * @returns {void}
   */
  applyProposalFilter() {
    const query = normalizeCardQuery(this.proposalQuery);
    const setFilter = this.proposalSetFilter;
    const tiles = [...this.proposalCards.querySelectorAll('[data-trade-card], [data-trade-untradable]')];
    let visible = 0;
    tiles.forEach((button) => {
      const setOk = setFilter === 'all' || (button.dataset.set ?? '') === setFilter;
      const text = button.dataset.search ||
        normalizeCardQuery(
          `${button.dataset.tradeCard ?? ''} ${button.dataset.tradeUntradable ?? ''} ${button.title ?? ''} ${button.textContent ?? ''}`
        );
      const match = setOk && (query === '' || text.includes(query));
      button.hidden = !match;
      if (match) visible += 1;
    });
    if (this.proposalEmpty) {
      this.proposalEmpty.hidden = visible > 0 || tiles.length === 0 && this.collectionEntries?.length === 0;
      this.proposalEmpty.textContent =
        visible > 0 || this.collectionEntries?.length === 0
          ? ''
          : i18n.t('trade.cards.noMatch');
    }
  }

  /**
   * Shows or clears the message of an empty chooser.
   *
   * @param {number} visible - Number of tiles currently displayed.
   * @param {boolean} unfiltered - True when the search field is empty.
   * @returns {void}
   */
  updateCardEmptyState(visible, unfiltered) {
    if (!this.cardEmpty) return;
    this.cardEmpty.hidden = visible > 0;
    // With a wanted card chosen the list is narrowed to its rarity: saying "no duplicate" would be
    // wrong when the collection holds duplicates of other rarities.
    this.cardEmpty.textContent =
      visible > 0
        ? ''
        : i18n.t(
            !unfiltered
              ? 'trade.cards.noMatch'
              : this.wantedCard
                ? 'trade.cards.noneOfRarity'
                : 'trade.error.noDuplicates'
          );
  }

  /**
   * Selects one card in a dialog.
   *
   * @param {MouseEvent} event - Click event.
   * @param {'new'|'proposal'} dialog - Dialog being filled.
   * @returns {void}
   */
  selectCard(event, dialog) {
    const button = event.target instanceof Element
      ? event.target.closest('[data-trade-card]')
      : null;
    if (!button) return;
    const key = button.dataset.tradeCard;
    const host = dialog === 'new' ? this.cardList : this.proposalCards;
    host.querySelectorAll('[data-trade-card]').forEach((candidate) => {
      const selected = candidate.dataset.tradeCard === key;
      candidate.classList.toggle('is-selected', selected);
      candidate.setAttribute('aria-pressed', String(selected));
    });
    if (dialog === 'new') {
      this.selectedCardKey = key;
      this.updateNewCost();
    } else {
      this.proposalCardKey = key;
      this.updateProposalCost();
    }
  }

  /**
   * Paints the wanted-card button of the new-trade dialog.
   *
   * The friend must be chosen first: the picker lists their duplicates, and every name comes from
   * that read. The chosen card keeps its name and the copies the partner holds, so the request
   * never asks for a card nobody could send back.
   *
   * @returns {void}
   */
  renderWantedDisplay() {
    const hasPartner = this.partnerUuid !== '';
    this.wantedButton.disabled = !hasPartner;
    this.wantedPreview.textContent = '';
    this.wantedPreview.hidden = this.wantedCard === null;
    const card = this.wantedCard;
    this.wantedName.textContent = card
      ? card.name
      : i18n.t(hasPartner ? 'trade.wanted.choose' : 'trade.wanted.choosePartner');
    this.wantedName.classList.toggle('is-placeholder', card === null);
    if (this.wantedSummary) {
      this.wantedSummary.textContent = card
        ? card.name
        : i18n.t(hasPartner ? 'trade.wanted.none' : 'trade.wanted.choosePartner');
      this.wantedSummary.classList.toggle('is-placeholder', card === null);
    }
    this.wantedOwned.textContent = card
      ? i18n.t('trade.fast.copies.theirs', { count: card.quantity })
      : '';
    if (card) this.paintWantedPreview(card.key);
    if (!hasPartner) {
      this.wantedHint.textContent = '';
      return;
    }
    if (this.partnerDuplicates.length > 0) {
      this.wantedHint.textContent = '';
    } else {
      this.wantedHint.textContent = i18n.t(
        this.quantitiesCache.has(this.partnerUuid)
          ? 'trade.wanted.noneAvailableAll'
          : 'trade.wanted.noSave'
      );
    }
  }

  /**
   * Paints the thumbnail of the chosen wanted card.
   *
   * @param {string} key - Collection key of the wanted card.
   * @returns {void}
   */
  paintWantedPreview(key) {
    void this.resolveCardImage(key).then((source) => {
      // A quick change of mind: a late answer never paints another card than the current one.
      if (!source || this.wantedCard?.key !== key) return;
      const image = document.createElement('img');
      image.className = 'trade__wanted-preview-image';
      image.src = source;
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      this.wantedPreview.textContent = '';
      this.wantedPreview.appendChild(image);
      this.wantedPreview.hidden = false;
    });
  }

  /**
   * Forgets the wanted card: the request becomes a classic one.
   *
   * @returns {void}
   */
  resetWantedCard() {
    this.wantedCard = null;
    this.wantedCardKey = '';
    this.wantedQuery = '';
    if (this.wantedSearch) this.wantedSearch.value = '';
    if (this.wantedGrid) this.wantedGrid.textContent = '';
    if (this.wantedPreview) {
      this.wantedPreview.textContent = '';
      this.wantedPreview.hidden = true;
    }
    this.renderWantedDisplay();
  }

  /**
   * Opens the wanted-card picker on the partner's duplicates.
   *
   * @returns {void}
   */
  openWantedPicker() {
    if (this.partnerUuid === '') return;
    this.wantedQuery = '';
    this.wantedSearch.value = '';
    this.fillWantedFilters();
    void this.renderWantedGrid();
    this.wantedModal.hidden = false;
    this.wantedSearch.focus();
  }

  /**
   * Closes the wanted-card picker, leaving the new-trade dialog underneath.
   *
   * @returns {void}
   */
  closeWantedPicker() {
    this.wantedModal.hidden = true;
  }

  /**
   * Fills the rarity and extension filters with what the partner holds twice.
   *
   * @returns {void}
   */
  fillWantedFilters() {
    const rarities = [...new Set(this.partnerDuplicates.map((card) => card.rarity))].sort(
      (left, right) => left - right
    );
    const sets = [...new Set(this.partnerDuplicates.map((card) => card.set).filter(Boolean))].sort();
    this.fillWantedFilter(
      this.wantedRaritySelect,
      i18n.t('trade.wanted.picker.allRarities'),
      rarities.map((rarity) => ({ value: String(rarity), label: i18n.t(`rarity.${rarity}`) }))
    );
    this.fillWantedFilter(
      this.wantedSetSelect,
      i18n.t('trade.wanted.picker.allSets'),
      sets.map((set) => ({ value: set, label: set }))
    );
  }

  /**
   * Replaces the options of one wanted-picker filter.
   *
   * @param {HTMLSelectElement} select - Filter to fill.
   * @param {string} placeholder - Label of the "all" option.
   * @param {Array<{value: string, label: string}>} options - Choices.
   * @returns {void}
   */
  fillWantedFilter(select, placeholder, options) {
    select.textContent = '';
    const all = document.createElement('option');
    all.value = '';
    all.textContent = placeholder;
    select.appendChild(all);
    for (const option of options) {
      const element = document.createElement('option');
      element.value = option.value;
      element.textContent = option.label;
      select.appendChild(element);
    }
    select.value = '';
  }

  /**
   * Paints the wanted cards matching the search, the filters, and the card chosen to give.
   *
   * A trade always exchanges one rarity, so the card already chosen to give narrows this list to
   * its rarity and to the extensions it may meet (`canExchangeSets`: the same one, or both open
   * to cross-extension exchanges).
   *
   * @returns {Promise<void>} Resolves once the grid is filled.
   */
  async renderWantedGrid() {
    const query = normalizeCardQuery(this.wantedQuery);
    const rarity = Number(this.wantedRaritySelect.value) || 0;
    const set = this.wantedSetSelect.value;
    const offer = this.collectionEntries.find((entry) => entry.key === this.selectedCardKey) ?? null;
    const cards = this.partnerDuplicates.filter((card) => {
      if (query !== '' && !normalizeCardQuery(`${card.name} ${card.key}`).includes(query)) return false;
      if (rarity !== 0 && card.rarity !== rarity) return false;
      if (set !== '' && card.set !== set) return false;
      if (offer && card.rarity !== offer.rarity) return false;
      if (offer && !tradeManager.canExchangeSets(card.set, offer.set, this.tradeRules)) {
        return false;
      }
      // Asking back the very card that is being given would make an empty exchange.
      if (offer && card.key === offer.key) return false;
      return true;
    });

    this.wantedGrid.textContent = '';
    const tiles = await Promise.all(cards.map((card) => this.buildWantedTile(card)));
    tiles.forEach((tile) => this.wantedGrid.appendChild(tile));
    this.wantedEmpty.hidden = cards.length > 0;
    this.wantedEmpty.textContent =
      cards.length > 0
        ? ''
        : i18n.t(
            this.partnerDuplicates.length === 0
              ? 'trade.wanted.noneAvailableAll'
              : 'trade.cards.noMatch'
          );
  }

  /**
   * Builds one wanted card of the picker.
   *
   * @param {object} card - Duplicate of the partner.
   * @returns {Promise<HTMLElement>} The button.
   */
  async buildWantedTile(card) {
    const tile = await this.buildCardTile(
      { key: card.key, card_id: card.key, name: card.name },
      { detail: i18n.t('trade.fast.copies.theirs', { count: card.quantity }) }
    );
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'trade__card-button';
    button.dataset.tradeWantedKey = card.key;
    button.dataset.rarity = String(card.rarity);
    button.dataset.set = card.set;
    const selected = card.key === this.wantedCardKey;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
    button.appendChild(tile);
    return button;
  }

  /**
   * Picks one wanted card in the picker.
   *
   * @param {MouseEvent} event - Click event.
   * @returns {void}
   */
  pickWantedCard(event) {
    const button =
      event.target instanceof Element ? event.target.closest('[data-trade-wanted-key]') : null;
    if (!button) return;
    const card = this.partnerDuplicates.find(
      (candidate) => candidate.key === button.dataset.tradeWantedKey
    );
    if (!card) return;
    this.chooseWantedCard(card);
    this.closeWantedPicker();
  }

  /**
   * Sets (or clears) the wanted card and repaints the offered cards.
   *
   * The picker only lists the compatible cards, so the card already chosen to give stays selected:
   * the repaint keeps it (`restoreSelectedCard`) and drops it only when it no longer matches.
   *
   * @param {object|null} card - Chosen duplicate of the partner, or null.
   * @returns {void}
   */
  chooseWantedCard(card) {
    this.wantedCard = card ? { ...card } : null;
    this.wantedCardKey = card?.key ?? '';
    if (this.wantedFold) this.wantedFold.open = false;
    this.renderWantedDisplay();
    void this.renderNewTradeCards();
  }

  /**
   * Clears the wanted card from the picker.
   *
   * @returns {void}
   */
  clearWantedCard() {
    this.chooseWantedCard(null);
    this.closeWantedPicker();
  }

  /**
   * Counts the copies of one card this account holds.
   *
   * The store read wins, because another trade may have taken a copy since the last save; the
   * collection of the view is the fallback, for a list painted before the read came back.
   *
   * @param {string} key - Collection key.
   * @returns {number} Copies held.
   */
  countOwned(key) {
    const fromStore = this.quantities.get(key);
    if (Number.isFinite(fromStore)) return Number(fromStore);
    const entry = this.collectionEntries.find((candidate) => candidate.key === key);
    return Number(entry?.quantity ?? 0);
  }

  /**
   * Tells whether one offered card can complete the wanted card under the trade rules.
   *
   * @param {object|null} entry - Collection entry offered.
   * @returns {boolean} True when the entry may stay in the chooser.
   */
  matchesWantedCard(entry) {
    if (!this.wantedCard || !entry) return true;
    if (entry.key === this.wantedCard.key) return false;
    if (entry.rarity !== this.wantedCard.rarity) return false;
    return tradeManager.canExchangeSets(entry.set, this.wantedCard.set, this.tradeRules);
  }

  /**
   * Lists the duplicates of one partner, using this account's catalogue for the names.
   *
   * @param {Record<string, number>|null} quantities - Copies per key, from their online save.
   * @returns {Array<{key: string, name: string, rarity: number, set: string}>} The duplicates.
   */
  buildPartnerDuplicates(quantities) {
    if (!quantities) return [];
    const entries = Array.isArray(this.collectionView?.entries) ? this.collectionView.entries : [];
    const byKey = new Map(entries.map((entry) => [entry.key, entry]));
    const duplicates = [];
    for (const [key, rawCount] of Object.entries(quantities)) {
      const count = Number(rawCount);
      if (!Number.isInteger(count) || count < 2) continue;
      const entry = byKey.get(key);
      if (!entry || isPromoCard(entry)) continue;
      if (
        !Number.isInteger(entry.rarity) ||
        entry.rarity < TRADE_MIN_RARITY ||
        entry.rarity > TRADE_MAX_RARITY
      ) {
        continue;
      }
      if (!tradeManager.isSetTradable(entry.set)) continue;
      duplicates.push({
        key,
        name: entry.card?.getName?.(i18n.getLang()) || entry.cardId || key,
        rarity: entry.rarity,
        set: entry.set ?? '',
        quantity: count,
      });
    }
    return duplicates.sort((left, right) => left.name.localeCompare(right.name));
  }

  /**
   * Updates the cost line and the confirm state of the new-trade dialog.
   *
   * @returns {void}
   */
  updateNewCost() {
    // The confirm button is never disabled: `submitNewTrade()` names what is missing instead.
    this.newConfirm.disabled = false;
    const entry = this.collectionEntries.find((candidate) => candidate.key === this.selectedCardKey);
    if (!entry) {
      this.newCost.textContent = '';
      this.renderWantedDisplay();
      return;
    }
    const cost = getTradeCost(entry.rarity, this.partnerStars);
    const needed = this.pearlsNeeded(cost);
    const owned = Number.isInteger(this.pearlCount) ? this.pearlCount : 0;
    const enough = this.hasEnoughEyes(cost);
    this.newCost.textContent = '';
    this.newCost.append(
      document.createTextNode(`${i18n.t('trade.costRarity', { rarity: i18n.t(`rarity.${entry.rarity}`) })} `),
      this.buildCostPrice(entry.rarity, this.partnerStars)
    );
    this.newCost.dataset.tone = enough ? 'info' : 'error';
    if (needed > 0) {
      const notice = this.buildPearlNotice(needed);
      if (notice !== '') this.newCost.append(` · ${notice}`);
    } else if (!enough) {
      this.newCost.append(` · ${i18n.t('trade.error.notEnoughEnderEyes')}`);
    }
    this.renderWantedDisplay();
  }

  /**
   * Sends the request (player A).
   *
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async submitNewTrade() {
    if (this.isBusy) return;
    const entry = this.collectionEntries.find((candidate) => candidate.key === this.selectedCardKey);
    const responderUuid = this.partnerUuid;
    if (!entry) {
      this.setNewError('trade.error.pickCard');
      return;
    }
    if (!responderUuid) {
      this.setNewError('trade.error.noFriends');
      return;
    }
    const needed = this.pearlsNeeded(getTradeCost(entry.rarity, this.partnerStars));
    const ownedPearls = Number.isInteger(this.pearlCount) ? this.pearlCount : 0;
    if (needed > ownedPearls) {
      this.setNewError('trade.error.notEnoughPearls', { count: needed, owned: ownedPearls });
      return;
    }

    this.isBusy = true;
    this.newConfirm.disabled = true;
    this.newError.hidden = true;
    try {
      await tradeManager.createTrade({
        responderUuid,
        entry,
        // Empty when the player keeps the classic request: only a named card can be confirmed at
        // once by the partner.
        wantedCardKey: this.wantedCardKey,
        // The wanted card follows the same extension rules as the card offered.
        wantedSet: this.wantedCard?.set ?? '',
      });
      this.closeNewTrade();
      Toast.success('trade.created');
      await this.reload();
      this.scheduleRefresh();
    } catch (error) {
      console.warn('[TradeView] The trade could not be created.', error);
      // 409: another tab or device already opened a request. The dialog is about a state that no
      // longer exists, so it closes and the list is repainted with the real request.
      if (error?.status === 409 || error?.status === 404) {
        this.closeNewTrade();
        Toast.error(getTradeErrorMessageKey(error));
        await this.reload();
      } else {
        this.newError.hidden = false;
        this.newError.textContent = i18n.t(getTradeErrorMessageKey(error));
      }
    } finally {
      this.isBusy = false;
      this.updateNewCost();
    }
  }

  /**
   * Closes the new-trade dialog.
   *
   * @returns {void}
   */
  closeNewTrade() {
    this.newModal.hidden = true;
    this.closePartnerPicker();
    this.closeCardFilters({ apply: false });
    if (this.partnerFold) this.partnerFold.open = false;
    if (this.wantedFold) this.wantedFold.open = false;
    this.selectedCardKey = '';
    this.cardQuery = '';
    this.cardSearch.value = '';
    this.cardSetFilter = 'all';
    this.cardRarityFilter = 'all';
    if (this.cardSetSelect) this.cardSetSelect.value = '';
    if (this.cardRaritySelect) this.cardRaritySelect.value = '';
    this.partnerUuid = '';
    this.partnerStars = 0;
    this.partnerWishlist = new Set();
    this.partnerDuplicates = [];
    this.resetWantedCard();
    this.closeWantedPicker();
    this.resetMissingCards();
    // The cached collections belong to ONE opening of the dialog: closing it drops them.
    this.missingCache.clear();
    this.missingPending.clear();
    this.quantitiesCache.clear();
    this.updatePartnerDisplay();
    this.newError.hidden = true;
    this.newError.textContent = '';
  }

  /**
   * Opens the fast-trade list: exchanges that help both players.
   *
   * @returns {Promise<void>} Resolves once the suggestions are painted.
   */
  async openFastTrade() {
    if (this.isBusy) return;
    const blocker = await this.getTradeBlocker();
    if (blocker) {
      this.showBlocked('trade.blocked.title', blocker);
      return;
    }
    this.fastError.hidden = true;
    this.fastError.textContent = '';
    this.fastModal.hidden = false;
    this.paintFastGoals();
    this.pearlCount = await enderPearlManager.getCount().catch(() => 0);
    await this.loadFastTrades();
  }

  /**
   * Paints the two goals and their explanation.
   *
   * @returns {void}
   */
  paintFastGoals() {
    this.fastGoals.querySelectorAll('[data-trade-fast-goal]').forEach((button) => {
      const active = button.dataset.tradeFastGoal === this.fastGoal;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    this.fastHint.textContent = i18n.t(`trade.fast.hint.${this.fastGoal}`);
  }

  /**
   * Switches the goal of the list: the analysis is reused, only the order changes.
   *
   * @param {MouseEvent} event - Click on one goal button.
   * @returns {void}
   */
  pickFastGoal(event) {
    const button = event.target instanceof Element
      ? event.target.closest('[data-trade-fast-goal]')
      : null;
    if (!button) return;
    this.selectFastGoal(button.dataset.tradeFastGoal);
  }

  /**
   * Moves between the two goals with the arrow keys, like a tab list.
   *
   * @param {KeyboardEvent} event - Key pressed inside the tab list.
   * @returns {void}
   */
  handleFastGoalKeys(event) {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (step === 0) return;
    const buttons = [...this.fastGoals.querySelectorAll('[data-trade-fast-goal]')];
    if (buttons.length === 0) return;
    event.preventDefault();
    const current = buttons.findIndex((button) => button === document.activeElement);
    const next = buttons[(Math.max(0, current) + step + buttons.length) % buttons.length];
    this.selectFastGoal(next.dataset.tradeFastGoal);
    next.focus();
  }

  /**
   * Switches the goal of the list: the analysis is reused, only the cards and the order change.
   *
   * @param {string} goal - One of `FAST_TRADE_GOALS`.
   * @returns {void}
   */
  selectFastGoal(goal) {
    if (!Object.values(FAST_TRADE_GOALS).includes(goal) || goal === this.fastGoal) return;
    this.fastGoal = goal;
    this.paintFastGoals();
    void this.loadFastTrades();
  }

  /**
   * Reads the suggestions and paints the list.
   *
   * @param {{force?: boolean}} [options] - `force` ignores the manager cache.
   * @returns {Promise<void>} Resolves once the list is painted.
   */
  async loadFastTrades({ force = false } = {}) {
    // Two reads can overlap (a tab switch during the analysis): only the newest one paints.
    const token = ++this.fastToken;
    this.fastBusy = true;
    this.fastError.hidden = true;
    this.fastEmpty.hidden = true;
    this.fastList.textContent = '';
    const loading = document.createElement('li');
    loading.className = 'trade__fast-loading';
    loading.textContent = i18n.t('trade.fast.loading');
    this.fastList.appendChild(loading);
    try {
      const { rows, report } = await fastTradeManager.getSuggestions({
        goal: this.fastGoal,
        force,
      });
      if (token !== this.fastToken) return;
      await this.renderFastTrades(rows, report);
    } catch (error) {
      if (token !== this.fastToken) return;
      console.error('[TradeView] The fast trades could not be read.', error);
      this.fastList.textContent = '';
      this.fastCandidates = [];
      this.fastError.hidden = false;
      this.fastError.textContent = i18n.t(getTradeErrorMessageKey(error));
    } finally {
      if (token === this.fastToken) this.fastBusy = false;
    }
  }

  /**
   * Paints one row per suggestion.
   *
   * @param {object[]} rows - Suggestion returned by `fastTradeManager`.
   * @param {{entries: object[], noFriend: boolean}} [report] - Why the partners bring nothing.
   * @returns {Promise<void>} Resolves once the list is filled.
   */
  async renderFastTrades(rows, report = null) {
    this.fastCandidates = rows;
    this.fastList.textContent = '';
    this.fastEmpty.hidden = rows.length > 0;
    this.renderFastWhy(rows.length === 0 ? report : null);
    if (rows.length === 0) {
      this.fastEmpty.textContent = i18n.t('trade.fast.empty');
      return;
    }
    const items = await Promise.all(rows.map((row) => this.buildFastRow(row)));
    // A newer read started while the illustrations were loading: its rows own the list.
    if (this.fastCandidates !== rows) return;
    items.forEach((item) => this.fastList.appendChild(item));
  }

  /**
   * Explains an empty suggestion list, in the test environment only.
   *
   * A test account can follow a player without an online save, or follow a player whose collection
   * is the same as its own: the list is then empty for a reason the player cannot guess. The
   * production dialog stays silent, as the game never shows its internals to a player.
   *
   * @param {{entries: object[], noFriend: boolean}|null} report - Report of the last analysis.
   * @returns {void}
   */
  renderFastWhy(report) {
    this.fastWhy.textContent = '';
    const entries = Array.isArray(report?.entries) ? report.entries : [];
    const testEnv = getApiEnvironment() === API_ENV_TEST;
    this.fastWhy.hidden = !testEnv || (entries.length === 0 && report?.noFriend !== true);
    if (this.fastWhy.hidden) return;
    const title = document.createElement('li');
    title.className = 'trade__fast-why-title';
    title.textContent = i18n.t('trade.fast.diag.title');
    this.fastWhy.appendChild(title);
    if (report?.noFriend) {
      const line = document.createElement('li');
      line.textContent = i18n.t('trade.fast.diag.noFriend');
      this.fastWhy.appendChild(line);
    }
    for (const entry of entries) {
      const line = document.createElement('li');
      line.textContent = i18n.t(`trade.fast.diag.${entry.reason}`, { name: entry.name });
      this.fastWhy.appendChild(line);
    }
  }

  /**
   * Analyses both cards of one fast-trade suggestion against this account's collection.
   *
   * Unlike a sent trade, the duplicate offered is still in the collection: nothing is locked
   * before the launch, so one copy is removed from the stock read to announce what stays after
   * the trade. On the received side, the copies the partner holds stay visible next to this
   * account's own count, or the "NEW" ribbon when the card is missing from the collection.
   *
   * @param {object} row - Suggestion returned by `fastTradeManager`.
   * @returns {{givenDetail: string, receivedDetail: string, receivedIsNew: boolean}} The lines
   *   and badge to paint on the two card tiles.
   */
  analyzeFastTradeCards(row) {
    const result = { givenDetail: '', receivedDetail: '', receivedIsNew: false };
    const giveKey = typeof row?.give?.key === 'string' ? row.give.key : '';
    const giveOwned = Number.isFinite(row?.give?.quantity)
      ? Number(row.give.quantity)
      : this.storedCopies(giveKey);
    if (giveOwned !== null && giveOwned >= 1) {
      result.givenDetail = i18n.t('trade.card.remaining', { count: Math.max(0, giveOwned - 1) });
    }
    const receiveKey = typeof row?.receive?.key === 'string' ? row.receive.key : '';
    const receiveOwned = this.storedCopies(receiveKey);
    const theirCopies = i18n.t('trade.fast.copies.theirs', {
      count: Number.isFinite(row?.receive?.quantity) ? Number(row.receive.quantity) : 0,
    });
    if (receiveKey !== '' && receiveOwned !== null) {
      if (receiveOwned === 0) {
        result.receivedDetail = theirCopies;
        result.receivedIsNew = true;
      } else {
        result.receivedDetail = `${theirCopies} · ${i18n.t('trade.card.alreadyOwned', {
          count: receiveOwned,
        })}`;
      }
    } else {
      result.receivedDetail = theirCopies;
    }
    return result;
  }

  /**
   * Builds one suggestion: the partner, both cards, the price and the launch button.
   *
   * @param {object} row - Suggestion returned by `fastTradeManager`.
   * @returns {Promise<HTMLLIElement>} The row.
   */
  async buildFastRow(row) {
    const item = document.createElement('li');
    item.className = 'trade__fast-item';
    item.dataset.rarity = String(row.rarity);

    const head = document.createElement('div');
    head.className = 'trade__fast-head';
    const avatar = document.createElement('span');
    avatar.className = 'trade__fast-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    if (row.iconPath) {
      const image = document.createElement('img');
      image.src = row.iconPath;
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      avatar.appendChild(image);
    }
    const identity = document.createElement('div');
    identity.className = 'trade__fast-identity';
    const name = document.createElement('strong');
    name.className = 'trade__fast-name';
    name.textContent = row.partnerName;
    const meta = document.createElement('span');
    meta.className = 'trade__fast-meta';
    meta.textContent = i18n.t('trade.fast.partner', { stars: row.stars, trades: row.trades });
    identity.append(name, meta);
    head.append(avatar, identity);

    // Both cards carry the same copy analysis as the trade lists, inside their own card box:
    // the copies left after giving one, and the copies already owned (or the "NEW" ribbon).
    const analysis = this.analyzeFastTradeCards(row);
    const cards = document.createElement('div');
    cards.className = 'trade__fast-cards';
    cards.append(
      await this.buildCardTile(
        { key: row.give.key, card_id: row.give.cardId, name: row.give.name },
        {
          label: i18n.t('trade.given'),
          compact: true,
          detail: analysis.givenDetail,
        }
      ),
      this.buildArrow(),
      // The card this account asks for: it breathes in the list (see `trade__card.is-wanted`).
      await this.buildCardTile(
        { key: row.receive.key, card_id: row.receive.cardId, name: row.receive.name },
        {
          label: i18n.t('trade.received'),
          compact: true,
          wanted: true,
          detail: analysis.receivedDetail,
          isNew: analysis.receivedIsNew,
        }
      )
    );

    const badges = document.createElement('p');
    badges.className = 'trade__fast-badges';
    // Only one side gains a card (or none): the row says it, the list never hides it.
    if (row.tier === 1) {
      const badge = document.createElement('span');
      badge.className = 'trade__fast-badge trade__fast-badge--warn';
      badge.textContent = i18n.t(row.myNew ? 'trade.fast.new.mine' : 'trade.fast.new.theirs');
      badges.appendChild(badge);
    } else if (row.tier === 0) {
      const badge = document.createElement('span');
      badge.className = 'trade__fast-badge trade__fast-badge--warn';
      badge.textContent = i18n.t('trade.fast.new.none');
      badges.appendChild(badge);
    }
    if (row.theirWish) {
      const badge = document.createElement('span');
      badge.className = 'trade__fast-badge';
      badge.textContent = i18n.t('trade.fast.theirWish');
      badges.appendChild(badge);
    }
    if (row.myWish) {
      const badge = document.createElement('span');
      badge.className = 'trade__fast-badge';
      badge.textContent = i18n.t('trade.fast.myWish');
      badges.appendChild(badge);
    }

    const footer = document.createElement('div');
    footer.className = 'trade__fast-footer';
    const cost = document.createElement('span');
    cost.className = 'trade__fast-cost';
    cost.append(
      document.createTextNode(
        `${i18n.t('trade.costRarity', { rarity: i18n.t(`rarity.${row.rarity}`) })} `
      ),
      this.buildCostPrice(row.rarity, row.stars)
    );
    const xp = document.createElement('span');
    xp.className = 'trade__fast-xp';
    xp.textContent = i18n.t('trade.fast.xp', { xp: row.xp });
    footer.append(cost, xp);

    const launch = document.createElement('button');
    launch.type = 'button';
    launch.className = 'btn btn--primary';
    launch.dataset.tradeFastLaunch = row.id;
    launch.textContent = i18n.t('trade.fast.launch');
    // The balance is read from the trade tab, not from the analysis: a balance spent elsewhere must
    // grey the button at once instead of after the cache expires.
    if (!this.hasEnoughEyes(getTradeCost(row.rarity, row.stars))) {
      launch.disabled = true;
      launch.title = i18n.t('trade.fast.unaffordable');
    }
    footer.appendChild(launch);

    item.append(head, cards);
    if (badges.childElementCount > 0) item.appendChild(badges);
    item.appendChild(footer);
    return item;
  }

  /**
   * Sends one suggestion as a trade request (player A).
   *
   * The request names the card this account wants back, so the partner can confirm it at once.
   *
   * @param {MouseEvent} event - Click on a launch button.
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async launchFastTrade(event) {
    const button = event.target instanceof Element
      ? event.target.closest('[data-trade-fast-launch]')
      : null;
    if (!button || this.fastLaunching) return;
    const row = this.fastCandidates.find(
      (candidate) => candidate.id === button.dataset.tradeFastLaunch
    );
    if (!row) return;

    this.fastLaunching = true;
    button.disabled = true;
    this.fastError.hidden = true;
    try {
      await tradeManager.createTrade({
        responderUuid: row.partnerUuid,
        entry: row.give.entry,
        wantedCardKey: row.receive.key,
        wantedSet: row.receive.set ?? '',
      });
      // The duplicate that just left the collection must not be offered again.
      fastTradeManager.invalidate();
      this.closeFastTrade();
      Toast.success('trade.created');
      await this.reload();
      this.scheduleRefresh();
    } catch (error) {
      console.warn('[TradeView] The fast trade could not be created.', error);
      if (error?.status === 409 || error?.status === 404) {
        fastTradeManager.invalidate();
        this.closeFastTrade();
        Toast.error(getTradeErrorMessageKey(error));
        await this.reload();
      } else {
        this.fastError.hidden = false;
        this.fastError.textContent = i18n.t(getTradeErrorMessageKey(error));
      }
    } finally {
      this.fastLaunching = false;
      // The dialog may be closed (a successful launch): the button no longer exists.
      if (button.isConnected) button.disabled = false;
    }
  }

  /**
   * Closes the fast-trade dialog.
   *
   * @returns {void}
   */
  closeFastTrade() {
    // A read still running must not paint into the closed dialog.
    this.fastToken += 1;
    this.fastBusy = false;
    this.fastModal.hidden = true;
    this.fastList.textContent = '';
    this.fastCandidates = [];
    this.fastError.hidden = true;
    this.fastError.textContent = '';
    this.fastEmpty.hidden = true;
    this.renderFastWhy(null);
  }

  /**
   * Confirms the card an incoming request asked for (player B).
   *
   * The worker checks that this account's newest online save holds the card twice and accepts the
   * trade at once; this method only verifies the local collection first, so a card that is no
   * longer a duplicate is refused with an explanation instead of a request.
   *
   * @param {object} trade - Incoming trade naming a wanted card.
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async fastValidate(trade) {
    const key = trade.wanted_card_key ?? '';
    const collection = await collectionManager.getCollectionView();
    const entries = Array.isArray(collection?.entries) ? collection.entries : [];
    const entry = entries.find((candidate) => candidate.key === key);
    if (!entry || !Number.isInteger(entry.quantity) || entry.quantity < 2) {
      throw new TradeError(
        TRADE_ERROR_CODES.NOT_DUPLICATE,
        `"${key}" is not a duplicate anymore.`
      );
    }
    await tradeManager.proposeTrade({
      tradeId: trade.id,
      entry,
      otherSet: trade.initiator?.card?.set ?? '',
      partnerUuid: trade.initiator?.uuid ?? '',
      fast: true,
    });
    fastTradeManager.invalidate();
    Toast.success('trade.fast.done');
  }

  /**
   * Builds the note that shows the card an incoming request asks for.
   *
   * The illustration is the one of the local catalogue, like every other card of the page, and it
   * breathes between 60 % and 80 % opacity so the asked card stands out without hiding the rest.
   *
   * @param {string} key - Collection key of the wanted card.
   * @returns {Promise<HTMLElement>} The note.
   */
  async buildWantedNote(key) {
    const note = document.createElement('p');
    note.className = 'trade__wanted';
    const body = document.createElement('span');
    body.className = 'trade__wanted-body';
    const text = document.createElement('span');
    text.textContent = i18n.t('trade.fast.wanted', { card: await this.cardNameOf(key) });
    const count = this.countOwned(key);
    const owned = document.createElement('span');
    owned.className = 'trade__wanted-owned';
    owned.dataset.enough = count >= 2 ? 'yes' : 'no';
    owned.textContent = i18n.t('trade.fast.wantedOwned', { count });
    body.append(text, owned);
    note.appendChild(body);
    return note;
  }

  /**
   * Reads the display name of one card, cached for the page.
   *
   * @param {string} key - Collection key.
   * @returns {Promise<string>} The name, or the key itself when the catalogue has no entry.
   */
  async cardNameOf(key) {
    if (typeof key !== 'string' || key === '') return '';
    if (this.nameCache.has(key)) return this.nameCache.get(key);
    let name = key;
    try {
      const card = await boosterManager.getCardByKey(key);
      if (card && typeof card.getName === 'function') name = card.getName(i18n.getLang()) || key;
    } catch (error) {
      console.warn(`[TradeView] The card "${key}" could not be read.`, error);
    }
    this.nameCache.set(key, name);
    return name;
  }

  /**
   * Builds the followed players the new-trade dialog offers, busiest partner first.
   *
   * The count comes from the local trade statistics (`stats.byPartner`): the players this account
   * already completed exchanges with go to the top, then the rest by name. A player never traded
   * with stays at zero and no counter is invented for them.
   *
   * @param {object[]} cards - Public cards of the followed players.
   * @param {Record<string, number>} counts - Completed trades per player UUID.
   * @returns {Array<{uuid: string, username: string, iconPath: string, trades: number}>} The rows.
   */
  buildPartners(cards, counts) {
    const lang = i18n.getLang();
    return cards
      .filter((card) => card && typeof card.uuid === 'string' && card.uuid !== '')
      .map((card) => ({
        uuid: card.uuid,
        username: card.username || i18n.t('profile.anonymous'),
        iconPath: safeSocialAssetPath(card.profile_picture_id),
        trades:
          Number.isInteger(counts?.[card.uuid]) && counts[card.uuid] > 0 ? counts[card.uuid] : 0,
      }))
      .sort(
        (a, b) =>
          b.trades - a.trades || a.username.localeCompare(b.username, lang, { sensitivity: 'base' })
      );
  }

  /**
   * Opens the partner picker on the full list.
   *
   * @returns {void}
   */
  openPartnerPicker() {
    if (this.partners.length === 0) return;
    this.partnerSearch.value = '';
    this.renderPartners();
    this.partnerModal.hidden = false;
    this.partnerSearch.focus();
  }

  /**
   * Closes the partner picker, leaving the new-trade dialog open underneath.
   *
   * @returns {void}
   */
  closePartnerPicker() {
    this.partnerModal.hidden = true;
  }

  /**
   * Repaints the rows matching the search field.
   *
   * The list is already sorted by completed trades, so filtering keeps that order.
   *
   * @returns {void}
   */
  renderPartners() {
    const query = this.partnerSearch.value.trim().toLocaleLowerCase();
    const matches = this.partners.filter((partner) =>
      partner.username.toLocaleLowerCase().includes(query)
    );
    this.partnerList.textContent = '';
    matches.forEach((partner) => this.partnerList.appendChild(this.buildPartnerRow(partner)));
    this.partnerEmpty.hidden = matches.length > 0;
  }

  /**
   * Builds one row of the partner picker: avatar, pseudo and completed trades.
   *
   * @param {{uuid: string, username: string, iconPath: string, trades: number}} partner - Player.
   * @returns {HTMLElement} The list item.
   */
  buildPartnerRow(partner) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'trade__partner-row';
    button.dataset.tradePartnerUuid = partner.uuid;
    const selected = partner.uuid === this.partnerUuid;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));

    const avatar = document.createElement('span');
    avatar.className = 'trade__partner-avatar';
    this.fillPartnerAvatar(avatar, partner);

    const name = document.createElement('span');
    name.className = 'trade__partner-name';
    name.textContent = partner.username;

    const identity = document.createElement('span');
    identity.className = 'trade__partner-identity';
    identity.append(name, buildFriendshipLevel(this.friendProgress(partner.uuid)));

    const count = document.createElement('span');
    count.className = 'trade__partner-count';
    count.textContent = i18n.t('trade.partner.trades', { count: partner.trades });

    button.append(avatar, identity, count);
    item.appendChild(button);
    return item;
  }

  /**
   * Draws the recognizable icon of a followed player, with the initial as fallback.
   *
   * @param {HTMLElement} host - Element that receives the picture.
   * @param {{username: string, iconPath: string}} partner - Player, or an empty placeholder.
   * @returns {void}
   */
  fillPartnerAvatar(host, partner) {
    host.textContent = '';
    if (partner.iconPath !== '') {
      const image = document.createElement('img');
      image.className = 'trade__partner-avatar-image';
      image.src = i18n.resolveImagePath(partner.iconPath);
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', () => image.remove());
      host.appendChild(image);
      return;
    }
    const fallback = document.createElement('span');
    fallback.className = 'trade__partner-avatar-initial';
    fallback.textContent = partner.username.slice(0, 1).toUpperCase();
    host.appendChild(fallback);
  }

  /**
   * Picks one player from the picker.
   *
   * @param {MouseEvent} event - Click event.
   * @returns {void}
   */
  async selectPartner(event) {
    const row =
      event.target instanceof Element ? event.target.closest('[data-trade-partner-uuid]') : null;
    if (!row) return;
    this.partnerUuid = row.dataset.tradePartnerUuid || '';
    this.partnerWishlist = new Set(this.wishlists.get(this.partnerUuid) ?? []);
    this.partnerDuplicates = [];
    // The wanted card belongs to the previous partner's collection: a new friend clears it.
    this.resetWantedCard();
    this.resetMissingCards();
    this.updatePartnerDisplay();
    this.closePartnerPicker();
    if (this.partnerFold) this.partnerFold.open = false;
    // The cards come back re-ordered, the partner's wishes first: choosing a partner is what makes
    // their wishlist relevant, so the list follows the choice.
    await this.renderNewTradeCards();
    // Choosing the partner is the moment their missing cards become useful: the read starts now,
    // silently, and a partner picked again later reuses the cached answer (see `missingCache`).
    void this.loadPartnerCards();
  }

  /**
   * Shows the chosen player in the new-trade dialog (or its placeholder).
   *
   * @returns {void}
   */
  updatePartnerDisplay() {
    const partner = this.partners.find((candidate) => candidate.uuid === this.partnerUuid) ?? null;
    this.partnerAvatar.hidden = partner === null;
    this.fillPartnerAvatar(this.partnerAvatar, partner ?? { username: '', iconPath: '' });
    this.partnerLabel.textContent = partner
      ? partner.username
      : i18n.t('trade.partner.choose');
    this.partnerLabel.classList.toggle('is-placeholder', partner === null);
    if (this.partnerSummary) {
      this.partnerSummary.textContent = partner
        ? partner.username
        : i18n.t('trade.partner.choose');
      this.partnerSummary.classList.toggle('is-placeholder', partner === null);
    }
    this.partnerCount.textContent = partner
      ? i18n.t('trade.partner.trades', { count: partner.trades })
      : '';
    this.missingButton.disabled = partner === null;
    const progress = partner === null ? null : this.friendProgress(partner.uuid);
    this.partnerStars = progress?.stars ?? 0;
    if (this.partnerStarsElement) {
      this.partnerStarsElement.textContent = '';
      this.partnerStarsElement.hidden = partner === null;
      if (progress) this.partnerStarsElement.appendChild(buildFriendshipLevel(progress));
    }
  }

  /**
   * Reads the star level of one player from the loaded thresholds.
   *
   * @param {string} uuid - Player UUID.
   * @returns {object} The object `buildFriendshipLevel()` expects.
   */
  friendProgress(uuid) {
    const xp = this.friendshipXp.get(uuid) ?? 0;
    return friendshipManager.describeXp(xp, this.friendshipTiers);
  }

  /**
   * Opens the proposal dialog for an incoming request (player B).
   *
   * @param {object} trade - Incoming trade.
   * @returns {Promise<void>} Resolves once the dialog is filled.
   */
  async openProposal(trade) {
    if (this.isBusy) return;
    this.proposalTrade = trade;
    this.proposalCardKey = '';
    this.proposalQuery = '';
    this.proposalSetFilter = 'all';
    if (this.proposalSearch) this.proposalSearch.value = '';
    if (this.proposalSetSelect) this.proposalSetSelect.value = 'all';
    this.proposalError.hidden = true;
    this.proposalError.textContent = '';
    this.proposalConfirm.disabled = false;
    this.proposalCost.textContent = '';
    this.proposalCards.textContent = '';
    if (this.proposalEmpty) {
      this.proposalEmpty.hidden = true;
      this.proposalEmpty.textContent = '';
    }
    this.resetMissingCards();
    this.proposalModal.hidden = false;

    try {
      const [collection, friendship, pearls] = await Promise.all([
        collectionManager.getCollectionView(),
        friendshipManager.getOverview(),
        enderPearlManager.getCount().catch(() => 0),
      ]);
      this.pearlCount = Number.isInteger(pearls) ? pearls : 0;
      this.friendshipTiers = friendship.tiers;
      this.friendshipXp = new Map(Object.entries(friendship.xp));
      this.proposalStars = this.friendProgress(trade.initiator?.uuid ?? '').stars;
      const excluded = trade.initiator?.card?.key ?? '';
      /** @type {HTMLElement[]} Selectable tiles, drawn before the greyed ones. */
      const tradableTiles = [];
      /** @type {HTMLElement[]} Refused tiles, always at the bottom of the list. */
      const refusedTiles = [];
      // Same rarity is mandatory; the extension of the offered card must be the other card's own
      // extension, or an extension both sides open to cross-extension exchanges (`crosstrade`).
      this.tradeRules = await tradeManager.getRules();
      const wishedByInitiator = new Set(
        await this.getWishlistOf(trade.initiator?.uuid ?? '')
      );
      this.collectionEntries = (
        await tradeManager.getTradableEntries(collection, {
          rarity: trade.rarity,
          set: trade.initiator?.card?.set ?? '',
        })
      )
        .filter((entry) => entry.key !== excluded)
        // The cards the requester wished for first, then the rest: the proposal is about giving
        // them something they want, so their wishlist leads the list.
        .sort(
          (left, right) =>
            Number(wishedByInitiator.has(right.key)) - Number(wishedByInitiator.has(left.key))
        );
      this.populateProposalFilters();
      if (this.collectionEntries.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'trade__empty-cards';
        const initiatorSet = trade.initiator?.card?.set ?? '';
        // When the incoming card's extension does not open cross-extension exchanges, the list
        // was limited to its own extension: say so instead of announcing no duplicate at all.
        const sameExtensionOnly =
          initiatorSet !== '' &&
          !tradeManager.isSetCrossTradable(initiatorSet, this.tradeRules);
        empty.textContent = i18n.t(
          sameExtensionOnly
            ? 'trade.error.noMatchingSameExtension'
            : 'trade.error.noMatchingDuplicate',
          { rarity: trade.rarity, set: initiatorSet }
        );
        this.proposalCards.appendChild(empty);
      } else {
        for (const entry of this.collectionEntries) {
          // The same split as the new-trade dialog: a rare card the responder cannot pay for (rarity
          // 6 below four stars, missing Eyes or Sparks) is greyed with its reason instead of being
          // offered at a price the dialog would then refuse.
          const reasonKey = this.getUntradableReason(entry, this.proposalStars);
          if (reasonKey) {
            refusedTiles.push(await this.buildUntradableCard(entry, reasonKey, this.proposalStars));
          } else {
            tradableTiles.push(
              await this.buildSelectableCard(entry, {
                wished: wishedByInitiator.has(entry.key),
                stars: this.proposalStars,
                missing: this.isMissingForPartner(entry, 'proposal'),
              })
            );
          }
        }
        [...tradableTiles, ...refusedTiles].forEach((tile) => this.proposalCards.appendChild(tile));
        this.applyProposalFilter();
      }
      this.updateProposalCost();
    } catch (error) {
      console.error('[TradeView] The proposal dialog could not be filled.', error);
      this.proposalError.hidden = false;
      this.proposalError.textContent = i18n.t(getTradeErrorMessageKey(error));
    }
  }

  /**
   * Updates the cost line and the confirm state of the proposal dialog.
   *
   * @returns {void}
   */
  updateProposalCost() {
    // Same contract as the new-trade dialog: the confirm stays clickable, the error says what
    // is missing (`submitProposal()`).
    this.proposalConfirm.disabled = false;
    const entry = this.collectionEntries.find(
      (candidate) => candidate.key === this.proposalCardKey
    );
    if (!entry || !this.proposalTrade) {
      this.proposalCost.textContent = '';
      return;
    }
    const cost = getTradeCost(entry.rarity, this.proposalStars);
    if (!cost.tradable) {
      this.proposalCost.textContent = i18n.t('trade.cards.reason.friendship');
      this.proposalConfirm.disabled = true;
      return;
    }
    const needed = this.pearlsNeeded(cost);
    const enough = this.hasEnoughEyes(cost);
    this.proposalCost.textContent = '';
    this.proposalCost.append(
      document.createTextNode(`${i18n.t('trade.costRarity', { rarity: i18n.t(`rarity.${entry.rarity}`) })} `),
      this.buildCostPrice(entry.rarity, this.proposalStars)
    );
    this.proposalCost.dataset.tone = enough ? 'info' : 'error';
    if (needed > 0) {
      const notice = this.buildPearlNotice(needed);
      if (notice !== '') this.proposalCost.append(` · ${notice}`);
    } else if (!enough) {
      this.proposalCost.append(` · ${i18n.t('trade.error.notEnoughEnderEyes')}`);
    }
    this.proposalConfirm.disabled = false;
  }

  /**
   * Sends the proposal.
   *
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async submitProposal() {
    if (this.isBusy || !this.proposalTrade) return;
    const entry = this.collectionEntries.find(
      (candidate) => candidate.key === this.proposalCardKey
    );
    if (!entry) {
      this.proposalError.hidden = false;
      this.proposalError.textContent = i18n.t('trade.error.pickCard');
      return;
    }
    const needed = this.pearlsNeeded(getTradeCost(entry.rarity, this.proposalStars));
    const ownedPearls = Number.isInteger(this.pearlCount) ? this.pearlCount : 0;
    if (needed > ownedPearls) {
      this.proposalError.hidden = false;
      this.proposalError.textContent = i18n.t('trade.error.notEnoughPearls', {
        count: needed,
        owned: ownedPearls,
      });
      return;
    }

    this.isBusy = true;
    this.proposalConfirm.disabled = true;
    this.proposalError.hidden = true;
    try {
      await tradeManager.proposeTrade({
        tradeId: this.proposalTrade.id,
        entry,
        otherSet: this.proposalTrade?.initiator?.card?.set ?? '',
        partnerUuid: this.proposalTrade?.initiator?.uuid ?? '',
      });
      this.closeProposal();
      Toast.success('trade.proposed');
      await this.reload();
      this.scheduleRefresh();
    } catch (error) {
      console.warn('[TradeView] The proposal could not be sent.', error);
      // The request was denied, cancelled or accepted meanwhile: the dialog targets a dead state.
      if (error?.status === 409 || error?.status === 404) {
        this.closeProposal();
        Toast.error(getTradeErrorMessageKey(error));
        await this.reload();
      } else {
        this.proposalError.hidden = false;
        this.proposalError.textContent = i18n.t(getTradeErrorMessageKey(error));
      }
    } finally {
      this.isBusy = false;
      this.updateProposalCost();
    }
  }

  /**
   * Closes the proposal dialog.
   *
   * @returns {void}
   */
  closeProposal() {
    this.proposalModal.hidden = true;
    this.proposalTrade = null;
    this.proposalCardKey = '';
    this.proposalQuery = '';
    this.proposalSetFilter = 'all';
    if (this.proposalSearch) this.proposalSearch.value = '';
    if (this.proposalSetSelect) this.proposalSetSelect.value = 'all';
    this.proposalStars = 0;
    this.proposalError.hidden = true;
    this.proposalError.textContent = '';
    this.resetMissingCards();
  }

  /**
   * Reads which cards of this account the partner is missing, from their online save.
   *
   * The aura paints the cards of the OPEN dialog: every tradable card in the new-trade dialog, and
   * only the exchange rarity in a proposal (the list already contains that rarity alone). A
   * player who never uploaded a save has no readable collection, so the button explains it instead
   * of drawing an aura over the whole list.
   *
   * @param {'new'|'proposal'} dialog - Dialog whose partner should be read.
   * @returns {Promise<void>} Resolves once the aura is painted (or the reason shown).
   */
  async showMissingCards(dialog) {
    if (this.missingBusy) return;
    const partnerUuid = this.missingPartnerUuid(dialog);
    if (partnerUuid === '') {
      Toast.info('trade.missing.choosePartner');
      return;
    }
    const button = dialog === 'new' ? this.missingButton : this.proposalMissingButton;
    this.missingBusy = true;
    button.disabled = true;
    button.textContent = i18n.t('trade.missing.loading');
    const rarity = dialog === 'proposal' ? this.proposalTrade?.rarity ?? null : null;
    const stillCurrent = () => this.missingPartnerUuid(dialog) === partnerUuid;
    try {
      const result = await this.readPartnerCards(partnerUuid, { rarity });
      if (!stillCurrent()) return;
      if (!result.exists) {
        this.partnerCards = null;
        this.missingFor = '';
        this.paintMissingCards(dialog);
        Toast.error('trade.missing.noSave');
        return;
      }
      this.partnerCards = new Set(result.cards);
      this.missingFor = partnerUuid;
      this.paintMissingCards(dialog);
      const count = this.countMissingCards(dialog);
      if (count === 0) Toast.info('trade.missing.none');
      else Toast.success('trade.missing.found', { params: { count } });
    } catch (error) {
      console.warn('[TradeView] The partner collection could not be read.', error);
      if (stillCurrent()) {
        Toast.error(
          error?.status === 422 ? 'trade.missing.invalidSave' : getTradeErrorMessageKey(error)
        );
      }
    } finally {
      this.missingBusy = false;
      if (stillCurrent()) {
        button.disabled = false;
        button.textContent = i18n.t('trade.missing.show');
      }
    }
  }

  /**
   * Reads the UUID of the partner of one dialog.
   *
   * @param {'new'|'proposal'} dialog - Dialog to read.
   * @returns {string} The UUID, or an empty string when nobody is chosen.
   */
  missingPartnerUuid(dialog) {
    return dialog === 'new'
      ? this.partnerUuid
      : this.proposalTrade?.initiator?.uuid ?? '';
  }

  /**
   * Reads the cards of one partner, once per partner and dialog opening.
   *
   * The automatic read of `selectPartner()` and the explicit button share this cache, so a partner
   * picked again does not ask the worker twice. The rarity filter of a proposal is its own read:
   * the filtered answer must never replace the full collection of the new-trade dialog.
   *
   * @param {string} partnerUuid - Player to read.
   * @param {{rarity?: number|null}} [options] - `rarity` narrows the answer to one rarity.
   * @returns {Promise<{exists: boolean, cards: string[]}>} The partner collection.
   */
  async readPartnerCards(partnerUuid, { rarity = null } = {}) {
    if (rarity === null && this.missingCache.has(partnerUuid)) {
      const cached = this.missingCache.get(partnerUuid);
      const quantities = this.quantitiesCache.get(partnerUuid) ?? null;
      return cached === null
        ? { exists: false, cards: [], quantities: null }
        : { exists: true, cards: [...cached], quantities };
    }

    const key = `${partnerUuid}:${rarity ?? 'all'}`;
    let pending = this.missingPending.get(key);
    if (!pending) {
      pending = tradeManager
        .getPartnerCards(partnerUuid, { rarity })
        .then((result) => {
          // A late answer arriving after the dialog closed must not repopulate the cache: the
          // collections only live as long as one opening (see `closeNewTrade()`).
          if (rarity === null && !this.newModal.hidden) {
            this.missingCache.set(partnerUuid, result.exists ? new Set(result.cards) : null);
            this.quantitiesCache.set(partnerUuid, result.quantities ?? null);
          }
          return result;
        })
        .finally(() => {
          if (this.missingPending.get(key) === pending) this.missingPending.delete(key);
        });
      this.missingPending.set(key, pending);
    }
    return pending;
  }

  /**
   * Reads the selected partner in the background and paints the aura, without any toast.
   *
   * Failures stay silent: selecting a player must not turn into an error message. The button of
   * the dialog still performs the read with feedback when the player clicks it.
   *
   * @returns {Promise<void>} Resolves once the auras are painted (or the read failed).
   */
  async loadPartnerCards() {
    const uuid = this.partnerUuid;
    if (uuid === '' || this.newModal.hidden) return;
    this.partnerDuplicates = [];
    this.renderWantedDisplay();
    try {
      const result = await this.readPartnerCards(uuid);
      if (this.partnerUuid !== uuid || this.newModal.hidden) return;
      this.partnerCards = result.exists ? new Set(result.cards) : null;
      this.missingFor = result.exists ? uuid : '';
      this.partnerDuplicates = this.buildPartnerDuplicates(result.quantities);
      // The wanted card of a previous friend is gone with their collection: it may not exist twice
      // in this one, and the request would name a card the new partner cannot send.
      if (this.wantedCard && !this.partnerDuplicates.some((card) => card.key === this.wantedCard.key)) {
        this.resetWantedCard();
      } else {
        this.renderWantedDisplay();
      }
      this.paintMissingCards('new');
    } catch (error) {
      console.warn('[TradeView] The partner collection could not be read in the background.', error);
    }
  }

  /**
   * Tells whether one card should carry the missing aura in a dialog.
   *
   * @param {object} entry - Collection entry being drawn.
   * @param {'new'|'proposal'} dialog - Dialog being drawn.
   * @returns {boolean} True when the partner has no copy of that exact card.
   */
  isMissingForPartner(entry, dialog) {
    if (this.partnerCards === null || this.missingFor === '') return false;
    if (this.missingPartnerUuid(dialog) !== this.missingFor) return false;
    if (
      dialog === 'proposal' &&
      Number.isInteger(this.proposalTrade?.rarity) &&
      entry.rarity !== this.proposalTrade.rarity
    ) {
      return false;
    }
    return !this.partnerCards.has(entry.key);
  }

  /**
   * Adds or removes the missing aura on the cards already painted in one dialog.
   *
   * @param {'new'|'proposal'} dialog - Dialog to repaint.
   * @returns {void}
   */
  paintMissingCards(dialog) {
    const host = dialog === 'new' ? this.cardList : this.proposalCards;
    host.querySelectorAll('[data-trade-card]').forEach((button) => {
      button.classList.toggle(
        'is-missing',
        this.partnerCards !== null && !this.partnerCards.has(button.dataset.tradeCard)
      );
    });
  }

  /**
   * Counts the cards of one dialog that the partner does not own.
   *
   * @param {'new'|'proposal'} dialog - Dialog to count.
   * @returns {number} The number of auras currently drawn.
   */
  countMissingCards(dialog) {
    const host = dialog === 'new' ? this.cardList : this.proposalCards;
    if (this.partnerCards === null) return 0;
    return [...host.querySelectorAll('[data-trade-card]')].filter(
      (button) => !this.partnerCards.has(button.dataset.tradeCard)
    ).length;
  }

  /**
   * Forgets the partner collection and restores both missing-cards buttons.
   *
   * @returns {void}
   */
  resetMissingCards() {
    this.partnerCards = null;
    this.missingFor = '';
    [this.cardList, this.proposalCards].forEach((host) => {
      host?.querySelectorAll('.is-missing').forEach((tile) => tile.classList.remove('is-missing'));
    });
    if (this.missingButton) {
      this.missingButton.textContent = i18n.t('trade.missing.show');
      this.missingButton.disabled = this.partnerUuid === '';
    }
    if (this.proposalMissingButton) {
      this.proposalMissingButton.textContent = i18n.t('trade.missing.show');
      this.proposalMissingButton.disabled = this.proposalTrade === null;
    }
  }

  /**
   * Opens the shared confirmation dialog.
   *
   * @param {{titleKey: string, bodyKey: string, confirmKey: string, tone: 'danger'|'primary',
   *   action: () => Promise<unknown>}} options - Dialog content and action.
   * @returns {void}
   */
  openConfirm({ titleKey, bodyKey, confirmKey, tone, action, bodyParams = undefined }) {
    this.pendingConfirm = action;
    this.confirmTitle.textContent = i18n.t(titleKey);
    this.confirmBody.textContent = i18n.t(bodyKey, bodyParams);
    this.confirmAction.textContent = i18n.t(confirmKey);
    this.confirmAction.className = `btn btn--${tone}`;
    this.confirmError.hidden = true;
    this.confirmError.textContent = '';
    this.confirmAction.disabled = false;
    this.confirmModal.hidden = false;
    this.confirmAction.focus();
  }

  /**
   * Runs the pending confirmation action.
   *
   * @returns {Promise<void>} Resolves once the action finished.
   */
  async runConfirm() {
    if (this.isBusy) return;
    // A dialog opened only to explain something (`showBlocked()`): its button closes it.
    if (!this.pendingConfirm) {
      this.closeConfirm();
      return;
    }
    const action = this.pendingConfirm;
    this.isBusy = true;
    this.confirmAction.disabled = true;
    this.confirmError.hidden = true;
    try {
      await action();
      this.closeConfirm();
      await this.reload();
      this.scheduleRefresh();
    } catch (error) {
      console.warn('[TradeView] The trade action failed.', error);
      // 409/404: the trade moved on the other side (denied, withdrawn, expired, completed). The
      // dialog is about a state that no longer exists, so it closes and the lists are repainted
      // instead of letting the player retry the same impossible action.
      if (error?.status === 409 || error?.status === 404) {
        this.closeConfirm();
        Toast.error(getTradeErrorMessageKey(error));
        await this.reload();
      } else {
        this.confirmError.hidden = false;
        this.confirmError.textContent = i18n.t(getTradeErrorMessageKey(error));
      }
    } finally {
      this.isBusy = false;
      this.confirmAction.disabled = false;
    }
  }

  /**
   * Closes the confirmation dialog.
   *
   * @returns {void}
   */
  closeConfirm() {
    this.confirmModal.hidden = true;
    this.pendingConfirm = null;
    this.confirmError.hidden = true;
    this.confirmError.textContent = '';
  }

  /**
   * Denies a request. Kept as a method so the confirm dialog owns the busy state.
   *
   * @param {object} trade - Incoming trade.
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async deny(trade) {
    await tradeManager.denyTrade(trade.id);
    Toast.info('trade.denied');
  }

  /**
   * Withdraws the counter-proposal of a responder, back to the initiator's request.
   *
   * @param {object} trade - Trade with an open proposal.
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async withdraw(trade) {
    await tradeManager.cancelTrade(trade.id);
    Toast.info('trade.withdrawn');
  }

  /**
   * Cancels a request.
   *
   * @param {object} trade - Outgoing trade.
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async cancel(trade) {
    await tradeManager.cancelTrade(trade.id);
    Toast.info('trade.cancelled');
  }

  /**
   * Accepts a proposal.
   *
   * @param {object} trade - Outgoing trade.
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async accept(trade) {
    await tradeManager.acceptTrade(trade.id);
    Toast.success('trade.accepted');
  }

  /**
   * Claims the received card and plays the exchange animation.
   *
   * @param {object} trade - Accepted trade.
   * @returns {Promise<void>} Resolves once the card is claimed.
   */
  async claim(trade) {
    if (this.isBusy) return;
    this.isBusy = true;
    try {
      const received = await tradeManager.claimTrade(trade);
      // A received card may be wishlisted: the dialog is shown BEFORE the animation, so the answer
      // is stored while the trade is still the current screen. The option decides for the player
      // when it is on (`wishlistAutoRemoveTrade`, OFF by default).
      await this.handleReceivedWishlist(received);
      await this.reload();
      this.scheduleRefresh();
      // A finished exchange is when the partner is worth offering as a friend. The prompt is
      // prepared here and displayed once the claim animation is closed.
      this.pendingFriend = received ? await this.findFriendCandidate(trade) : null;
      if (received) {
        await this.playClaimAnimation(trade, received);
      } else {
        Toast.info('trade.claimed');
        this.openFriendPrompt();
      }
    } catch (error) {
      console.warn('[TradeView] The card could not be claimed.', error);
      Toast.error(getTradeErrorMessageKey(error));
      // A closed trade (expired while the list was stale, already claimed on the other side) must
      // disappear from the lists rather than stay claimable on screen.
      if (error?.status === 409 || error?.status === 404) await this.reload();
    } finally {
      this.isBusy = false;
    }
  }

  /**
   * Plays the exchange animation: the card given leaves upwards, the card received drops in.
   *
   * @param {object} trade - Trade claimed.
   * @param {object} received - Card payload received.
   * @returns {Promise<void>} Resolves once the dialog is displayed.
   */
  async playClaimAnimation(trade, received) {
    const isInitiator = trade.my_role === 'initiator';
    const given = isInitiator ? trade.initiator.card : trade.responder.card;

    this.claimTitle.textContent = i18n.t('trade.claim.title');
    this.claimText.textContent = i18n.t('trade.claim.body', {
      card: received.name || received.card_id,
    });
    this.claimStage.classList.remove('is-animating');
    this.claimOut.textContent = '';
    this.claimIn.textContent = '';
    // Artwork only: the animation is about the two cards, and a caption over an 8rem card would
    // hide half of it.
    this.claimOut.appendChild(await this.buildCardTile(given, { artOnly: true }));
    this.claimIn.appendChild(await this.buildCardTile(received, { artOnly: true }));
    this.claimClose.disabled = true;
    if (this.claimDismiss) this.claimDismiss.disabled = true;
    this.claimModal.hidden = false;

    // Two frames so the browser paints the initial state before the timeline starts.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => this.claimStage.classList.add('is-animating'));
    });

    if (this.animationTimer !== null) clearTimeout(this.animationTimer);
    this.animationTimer = setTimeout(() => {
      this.claimClose.disabled = false;
      if (this.claimDismiss) this.claimDismiss.disabled = false;
      this.animationTimer = null;
    }, CLAIM_ANIMATION_MS);
  }

  /**
   * Reads the wishlist of one player from the Follow List cache.
   *
   * The cache is filled by `refreshFollowing()` in the same batch as the cards, so this never
   * costs a request of its own.
   *
   * @param {string} uuid - Player UUID.
   * @returns {Promise<string[]>} The wishlisted keys (empty for an unknown player).
   */
  async getWishlistOf(uuid) {
    if (typeof uuid !== 'string' || uuid === '') return [];
    try {
      const { wishlists } = await socialManager.refreshFollowing();
      this.wishlists = new Map(Object.entries(wishlists ?? {}));
    } catch (error) {
      console.warn('[TradeView] The wishlists could not be refreshed.', error);
    }
    return this.wishlists.get(uuid) ?? [];
  }

  /**
   * Asks the player what to do with a wishlisted card just received in a trade.
   *
   * @param {object|null} received - Card payload received, or null when nothing was claimed.
   * @returns {Promise<void>} Resolves once the wishlist reflects the answer.
   */
  async handleReceivedWishlist(received) {
    if (!received || typeof received.key !== 'string' || received.key === '') return;
    let state = 'absent';
    try {
      state = await wishlistManager.handleTradeReceived(received.key);
    } catch (error) {
      console.warn('[TradeView] The wishlist of the received card could not be read.', error);
      return;
    }
    if (state !== 'ask') return;

    const answer = await askWishlistRemoval({
      cardName: received.name || received.card_id || received.key,
    });
    if (answer === WISHLIST_POPUP_ANSWERS.NO) return;

    try {
      await wishlistManager.remove(received.key);
      if (answer === WISHLIST_POPUP_ANSWERS.ALWAYS) {
        await accountManager.updateSettings({ wishlistAutoRemoveTrade: true });
      }
      Toast.success('trade.wishlist.removed');
    } catch (error) {
      console.error('[TradeView] The received card could not leave the wishlist.', error);
      Toast.error('trade.wishlist.error');
    }
  }

  /**
   * Reads the partner of a trade and tells whether they still have to be followed.
   *
   * @param {object} trade - Trade that was just claimed.
   * @returns {Promise<{uuid: string, name: string}|null>} The partner, or null when the trade has
   *   no usable uuid or the player already follows them.
   */
  async findFriendCandidate(trade) {
    const isInitiator = trade.my_role === 'initiator';
    const other = isInitiator ? trade.responder : trade.initiator;
    if (!other || typeof other.uuid !== 'string' || other.uuid === '') return null;
    try {
      const following = await socialManager.getFollowing();
      if (following.includes(other.uuid)) return null;
    } catch (error) {
      console.warn('[TradeView] The follow list could not be read.', error);
      return null;
    }
    return {
      uuid: other.uuid,
      name: other.username || i18n.t('profile.anonymous'),
    };
  }

  /**
   * Offers to follow the partner of the exchange that just completed.
   *
   * @returns {void}
   */
  openFriendPrompt() {
    if (!this.pendingFriend) return;
    this.friendTitle.textContent = i18n.t('trade.friend.title', { name: this.pendingFriend.name });
    this.friendBody.textContent = i18n.t('trade.friend.body', { name: this.pendingFriend.name });
    this.friendError.hidden = true;
    this.friendError.textContent = '';
    this.friendAdd.disabled = false;
    this.friendModal.hidden = false;
    this.friendAdd.focus();
  }

  /**
   * Dismisses the friend proposal.
   *
   * @returns {void}
   */
  closeFriendPrompt() {
    this.friendModal.hidden = true;
    this.friendError.hidden = true;
    this.friendError.textContent = '';
    this.pendingFriend = null;
  }

  /**
   * Follows the partner of the exchange.
   *
   * @returns {Promise<void>} Resolves once the worker answered.
   */
  async addFriend() {
    if (!this.pendingFriend || this.isFriendBusy) return;
    this.isFriendBusy = true;
    this.friendAdd.disabled = true;
    this.friendError.hidden = true;
    const { uuid, name } = this.pendingFriend;
    try {
      await socialManager.addFollow(uuid);
      this.closeFriendPrompt();
      Toast.success('trade.friend.added', { params: { name } });
    } catch (error) {
      console.warn('[TradeView] The partner could not be followed.', error);
      this.friendError.hidden = false;
      this.friendError.textContent = i18n.t(getSocialErrorMessageKey(error));
    } finally {
      this.isFriendBusy = false;
      this.friendAdd.disabled = false;
    }
  }

  /**
   * Closes the claim dialog, then offers the partner as a friend.
   *
   * @returns {void}
   */
  closeClaim() {
    if (this.animationTimer !== null) {
      clearTimeout(this.animationTimer);
      this.animationTimer = null;
    }
    this.claimModal.hidden = true;
    this.claimStage.classList.remove('is-animating');
    this.claimClose.disabled = false;
    if (this.claimDismiss) this.claimDismiss.disabled = false;
    if (this.isActive) this.openFriendPrompt();
  }

  /**
   * Releases the timer and closes the dialogs this screen holds; the listeners and the
   * subscriptions are unwound by `View.destroy()`.
   *
   * @returns {void}
   */
  cleanup() {
    if (this.refreshTimer !== null) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    // No dialog may be opened on a torn-down view: `closeClaim()` chains the friend prompt.
    this.isActive = false;
    this.closeClaim();
    this.closeFriendPrompt();
  }

  /**
   * Formats a worker timestamp (`YYYY-MM-DD HH:MM:SS`, UTC).
   *
   * @param {unknown} value - Raw timestamp.
   * @returns {string} A localized date, or an empty string.
   */
  formatDate(value) {
    if (typeof value !== 'string' || value === '') return '';
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? `${value.replace(' ', 'T')}Z`
      : value;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(i18n.getLang(), {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }

  /**
   * Displays a feedback line above the lists.
   *
   * @param {string|null} key - Translation key, or null to clear.
   * @param {'info'|'warning'|'error'} [tone='info'] - Visual tone.
   * @returns {void}
   */
  setFeedback(key, tone = 'info') {
    if (!this.feedbackElement) return;
    if (!key) {
      this.feedbackElement.hidden = true;
      this.feedbackElement.textContent = '';
      this.feedbackElement.removeAttribute('data-tone');
      return;
    }
    this.feedbackElement.hidden = false;
    this.feedbackElement.textContent = i18n.t(key);
    this.feedbackElement.dataset.tone = tone;
  }

}

export default TradeView;
