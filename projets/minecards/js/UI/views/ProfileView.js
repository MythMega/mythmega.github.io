/**
 * ProfileView - Player profile: identity, level, pinned trophies and favourite cards.
 *
 * Reference: `js/business/ProfileManager.js` (name, avatar icon, favourites, pins),
 * `js/business/TrophyManager.js` (level, experience, trophies) and
 * `js/UI/components/TrophyDetail.js` (the detail of a pinned trophy).
 *
 * The page shows the player's identity read-only — the pencil reveals the form, so a stray tap can
 * never change the name or the avatar — the level right under it, the pinned trophies and the
 * favourite cards. The whole trophy CATALOGUE is not here any more: it is a page of its own
 * (`js/UI/views/TrophiesView.js`), which pins the trophies this page highlights, opened by the
 * second small button under the subtitle since it left the bottom bar (the Mine took that slot).
 *
 * The avatar is picked from a closed list of icons (`js/business/ProfileIconManager.js`): the
 * default ones are always available, the others are granted by a trophy. A profile written by an
 * older version can still carry a photo URL: it stays displayed until an icon is chosen.
 *
 * The favourite cards are a grid of at most `profile.maxFavorites` columns, so they all fit on one
 * screen without scrolling and without their names — the illustration is the identifier, and the
 * detail modal (tap a card) still gives the name, the rarity and the copies.
 *
 * TO THE STATISTICS
 *   The statistics used to be a destination of the bottom bar of their own, then a block at the
 *   bottom of this page. They are now a page of their own (`js/UI/views/StatsView.js`, the `stats`
 *   view), which shows NOTHING but the statistics — no tab next to the title: the small button
 *   below the subtitle switches to it, and its back button comes back here. The navigation goes
 *   through `onNavigate`, because the router belongs to `app.js`: this view never touches it.
 */

import eventBus, { EVENTS } from '../../utils/EventBus.js';
import i18n from '../../utils/I18n.js';
import cardLanguage from '../../utils/CardLanguage.js';
import { truncatePercent } from '../../utils/Percent.js';
import profileManager, { getProfileErrorMessageKey } from '../../business/ProfileManager.js';
import trophyManager, { DEFAULT_TROPHY_ICON } from '../../business/TrophyManager.js';
import profileIconManager from '../../business/ProfileIconManager.js';
import titleManager, { TitleManager } from '../../business/TitleManager.js';
import collectionManager from '../../business/CollectionManager.js';
import { decodeBinderCode } from '../../utils/BinderCode.js';
import TrophyDetail, { TROPHY_UNPIN_ICON } from '../components/TrophyDetail.js';
import { applyCardGlow } from '../../utils/Shine.js';
import { attachCardTilt } from '../../utils/CardTilt.js';
import { getRarityAppearance } from '../../utils/CardGenerateManager.js';
import ProfileCard, {
  PROFILE_CARD_DEFAULT_LAYOUT,
  PROFILE_CARD_LAYOUT_ORDER,
  PROFILE_CARD_LAYOUTS,
  PROFILE_CARD_RARITIES,
} from '../components/ProfileCard.js';
import profileCardManager, {
  ProfileCardManager,
  PROFILE_CARD_DEFAULT_BORDER_COLOR,
  PROFILE_CARD_DEFAULT_TITLE_COLOR,
  PROFILE_CARD_ICON_ALIGNS,
  PROFILE_CARD_ICON_SHAPES,
  PROFILE_CARD_ICON_SIZES,
} from '../../business/ProfileCardManager.js';
import colorManager, { AUTO_COLOR_ID, colorCss, colorName } from '../../business/ColorManager.js';
import featureManager, {
  BORDER_COLOR_FEATURE_PREFIX,
  FEATURES,
  FEATURE_ERROR_CODES,
  PROFILE_SLOT_KINDS,
  TITLE_COLOR_FEATURE_PREFIX,
  USERNAME_COLOR_FEATURE_PREFIX,
} from '../../business/FeatureManager.js';
import sparksManager from '../../business/SparksManager.js';
import slotPurchaseModal from '../components/SlotPurchaseModal.js';
import wishlistManager, { WISHLIST_MAX } from '../../business/WishlistManager.js';
import renamePseudoDialog from '../components/RenamePseudoDialog.js';
import accountManager from '../../business/AccountManager.js';
import socialManager, {
  getPseudoRefusalReason,
  getSocialErrorMessageKey,
  isPseudoRefusal,
} from '../../business/SocialManager.js';
import { writeToClipboard } from '../../utils/Clipboard.js';

/**
 * i18n keys naming the purchasable features (`FeatureManager.FEATURES`).
 *
 * The catalogue is keyed by identifier, so the name of a feature is read from this table: a feature
 * added later needs one entry here and one key per dictionary, nothing else.
 */
const FEATURE_LABEL_KEYS = Object.freeze({
  [FEATURES.CARD_LAYOUT_FULL_ART]: 'profile.card.feature.cardLayoutFullArt',
  [FEATURES.PROFILE_ICON_LARGE]: 'profile.card.feature.profileIconLarge',
  [FEATURES.PROFILE_ICON_SMALL]: 'profile.card.feature.profileIconSmall',
  [FEATURES.PROFILE_ICON_ALIGN_LEFT]: 'profile.card.feature.profileIconAlignLeft',
  [FEATURES.PROFILE_ICON_ALIGN_RIGHT]: 'profile.card.feature.profileIconAlignRight',
  [FEATURES.PROFILE_ICON_TINY]: 'profile.card.feature.profileIconTiny',
  [FEATURES.PROFILE_ICON_VERY_SMALL]: 'profile.card.feature.profileIconVerySmall',
  [FEATURES.PROFILE_ICON_VERY_LARGE]: 'profile.card.feature.profileIconVeryLarge',
  [FEATURES.PROFILE_ICON_HUGE]: 'profile.card.feature.profileIconHuge',
  [FEATURES.PROFILE_ICON_ALIGN_TOP]: 'profile.card.feature.profileIconAlignTop',
  [FEATURES.PROFILE_ICON_ALIGN_BOTTOM]: 'profile.card.feature.profileIconAlignBottom',
  [FEATURES.PROFILE_ICON_ALIGN_TOP_LEFT]: 'profile.card.feature.profileIconAlignTopLeft',
  [FEATURES.PROFILE_ICON_ALIGN_TOP_RIGHT]: 'profile.card.feature.profileIconAlignTopRight',
  [FEATURES.PROFILE_ICON_ALIGN_BOTTOM_LEFT]: 'profile.card.feature.profileIconAlignBottomLeft',
  [FEATURES.PROFILE_ICON_ALIGN_BOTTOM_RIGHT]: 'profile.card.feature.profileIconAlignBottomRight',
});

/**
 * The three avatar settings of the card, in the order the panel lists them.
 *
 * `table` is the manager's own catalogue, listed in display order: it owns the geometry, the feature
 * that unlocks each option, and the order of the dialog. This table only adds what a dialog needs to
 * draw it: the field it writes, the labels, and the data attribute its click is read from. The
 * labels are literals so the linter checks that each key exists.
 */
const ICON_SECTIONS = Object.freeze({
  size: Object.freeze({
    titleKey: 'profile.card.icon.size',
    sectionKey: 'profile.card.icon.section.size',
    datasetKey: 'profileCardIconSize',
    field: 'iconSize',
    table: PROFILE_CARD_ICON_SIZES,
    labelKeys: Object.freeze({
      tiny: 'profile.card.icon.size.tiny',
      verySmall: 'profile.card.icon.size.verySmall',
      small: 'profile.card.icon.size.small',
      normal: 'profile.card.icon.size.normal',
      large: 'profile.card.icon.size.large',
      veryLarge: 'profile.card.icon.size.veryLarge',
      huge: 'profile.card.icon.size.huge',
    }),
  }),
  align: Object.freeze({
    titleKey: 'profile.card.icon.align',
    sectionKey: 'profile.card.icon.section.align',
    datasetKey: 'profileCardIconAlign',
    field: 'iconAlign',
    table: PROFILE_CARD_ICON_ALIGNS,
    labelKeys: Object.freeze({
      topLeft: 'profile.card.icon.align.topLeft',
      top: 'profile.card.icon.align.top',
      topRight: 'profile.card.icon.align.topRight',
      left: 'profile.card.icon.align.left',
      center: 'profile.card.icon.align.center',
      right: 'profile.card.icon.align.right',
      bottomLeft: 'profile.card.icon.align.bottomLeft',
      bottom: 'profile.card.icon.align.bottom',
      bottomRight: 'profile.card.icon.align.bottomRight',
    }),
  }),
  shape: Object.freeze({
    titleKey: 'profile.card.icon.shape',
    sectionKey: 'profile.card.icon.section.shape',
    datasetKey: 'profileCardIconShape',
    field: 'iconShape',
    table: PROFILE_CARD_ICON_SHAPES,
    labelKeys: Object.freeze({
      normal: 'profile.card.icon.shape.normal',
      round: 'profile.card.icon.shape.round',
      hexagon: 'profile.card.icon.shape.hexagon',
      heart: 'profile.card.icon.shape.heart',
    }),
  }),
});


/** The three colour pickers of the card, and the palette usage each one buys. */
export const PROFILE_COLOR_KINDS = Object.freeze(['title', 'username', 'border']);

/**
 * Counters of the icon preview.
 *
 * Deliberately fixed: the preview is a sample of a SIZE, not a second copy of the account. Showing
 * the real Sparks, dates and collection there would turn a try-before-you-buy into a screenshot of
 * the player's numbers.
 */
const ICON_PREVIEW_STATS = Object.freeze({
  boostersOpened: 12,
  distinctCards: 34,
  sparks: 250,
  blocksMined: 512,
  picksMade: 26,
  firstObtainedAt: '2026-01-01T00:00:00.000Z',
});
import { STATS_VIEW_NAME } from './StatsView.js';
import { TITLES_VIEW_NAME } from './TitlesView.js';
import { TROPHIES_VIEW_NAME } from './TrophiesView.js';
import Toast from '../components/Toast.js';
import { getRarityLabel } from '../../classes/Card.js';
import { createCardVisual } from '../../utils/CardSourceManager.js';
import View from './View.js';

/** View name, matching `data-view="profile"` in `index.html`. */
export const PROFILE_VIEW_NAME = 'profile';

/**
 * Marker a pseudo must contain to belong to a TEST account.
 *
 * The backend deletes every account whose username contains it
 * (`sql/schema/admin/clean_testuserbdd_accounts.sql` in minecard.backend), so a real player must
 * never type it. The comparison ignores case, exactly like the `LIKE '%TESTUSERBDD%'` of that
 * script: "testuserbdd_like1" is caught too.
 */
const TEST_ACCOUNT_MARKER = 'TESTUSERBDD';

export class ProfileView extends View {
  /**
   * @param {HTMLElement} rootElement - The profile `<section>`.
   * @param {object} [options] - View options.
   * @param {(viewName: string) => void} [options.onNavigate] - Called by the statistics button to
   *   switch view (the router belongs to `app.js`, which passes its `show()`).
   */
  constructor(rootElement, { onNavigate = null } = {}) {
    super('ProfileView');
    if (!rootElement || typeof rootElement.querySelector !== 'function') {
      throw new TypeError('ProfileView requires the profile section element.');
    }

    this.root = rootElement;
    this.feedbackElement = this.root.querySelector('[data-profile-feedback]');
    this.avatarImage = this.root.querySelector('[data-profile-avatar]');
    this.avatarFallback = this.root.querySelector('[data-profile-avatar-fallback]');
    this.displayNameElement = this.root.querySelector('[data-profile-display-name]');
    this.titleLineElement = this.root.querySelector('[data-profile-title-line]');
    // Identity editors: ONE pencil per field, and one dialog behind each pencil. The pseudo is
    // edited in place, the title opens its own page, the avatar opens the picker (whose "+" opens
    // the shop of the paid icons).
    this.nameEditButton = this.root.querySelector('[data-profile-edit-name]');
    this.titleEditButton = this.root.querySelector('[data-profile-edit-title]');
    this.iconEditButton = this.root.querySelector('[data-profile-edit-icon]');
    this.nameModal = this.root.querySelector('[data-profile-name-modal]');
    this.nameForm = this.root.querySelector('[data-profile-name-form]');
    this.nameInput = this.root.querySelector('[data-profile-name]');
    this.nameSaveButton = this.root.querySelector('[data-profile-name-save]');
    this.nameFeedback = this.root.querySelector('[data-profile-name-feedback]');
    // Warning shown when the typed pseudo carries the test-account marker: it holds its own
    // confirmation button, so a rename that a cleanup would delete needs a second click.
    this.nameTestWarning = this.root.querySelector('[data-profile-name-test-warning]');
    this.nameTestConfirm = this.root.querySelector('[data-profile-name-test-confirm]');
    this.nameCloseButtons = this.root.querySelectorAll('[data-profile-name-close]');
    this.iconModal = this.root.querySelector('[data-profile-icon-modal]');
    this.iconGrid = this.root.querySelector('[data-profile-icon-grid]');
    this.iconFeedback = this.root.querySelector('[data-profile-icon-feedback]');
    this.iconCloseButtons = this.root.querySelectorAll('[data-profile-icon-close]');
    this.iconShopModal = this.root.querySelector('[data-profile-icon-shop-modal]');
    this.iconShopGrid = this.root.querySelector('[data-profile-icon-shop]');
    this.iconShopFeedback = this.root.querySelector('[data-profile-icon-shop-feedback]');
    this.iconShopCloseButtons = this.root.querySelectorAll('[data-profile-icon-shop-close]');
    this.copyButton = this.root.querySelector('[data-profile-copy]');
    this.levelElement = this.root.querySelector('[data-profile-level]');
    this.xpFill = this.root.querySelector('[data-profile-xp-fill]');
    this.xpTextElement = this.root.querySelector('[data-profile-xp-text]');
    this.featuredElement = this.root.querySelector('[data-profile-featured]');
    this.featuredEmptyElement = this.root.querySelector('[data-profile-featured-empty]');
    this.featuredHelpElement = this.root.querySelector('[data-profile-featured-help]');
    this.favoritesElement = this.root.querySelector('[data-profile-favorites]');
    this.favoritesCountElement = this.root.querySelector('[data-profile-favorites-count]');
    this.favoritesEmptyElement = this.root.querySelector('[data-profile-favorites-empty]');
    this.wishlistElement = this.root.querySelector('[data-profile-wishlist]');
    this.wishlistCountElement = this.root.querySelector('[data-profile-wishlist-count]');
    this.wishlistEmptyElement = this.root.querySelector('[data-profile-wishlist-empty]');
    this.featuredCountElement = this.root.querySelector('[data-profile-featured-count]');
    // Online profile: the friend dialog opened on the local card, with its own publication button.
    this.onlineButton = this.root.querySelector('[data-profile-online]');
    this.onlineModal = this.root.querySelector('[data-profile-online-modal]');
    this.onlineTitle = this.root.querySelector('[data-profile-online-title]');
    this.onlineCardHost = this.root.querySelector('[data-profile-online-card]');
    this.onlineMetaElement = this.root.querySelector('[data-profile-online-meta]');
    this.onlineStatsElement = this.root.querySelector('[data-profile-online-stats]');
    this.onlineFavoritesElement = this.root.querySelector('[data-profile-online-favorites]');
    this.onlineBinderElement = this.root.querySelector('[data-profile-online-binder]');
    this.onlineWishlistElement = this.root.querySelector('[data-profile-online-wishlist]');
    this.binderModal = this.root.querySelector('[data-profile-binder-modal]');
    this.binderTitle = this.root.querySelector('[data-profile-binder-title]');
    this.binderPage = this.root.querySelector('[data-profile-binder-page]');
    this.binderSlots = this.root.querySelector('[data-profile-binder-slots]');
    this.binderCloseButtons = this.root.querySelectorAll('[data-profile-binder-close]');
    /** @type {object|null} Decoded binder pinned on the online profile (opened by its button). */
    this.onlineBinderPayload = null;
    this.onlineFeedback = this.root.querySelector('[data-profile-online-feedback]');
    this.onlinePublishButton = this.root.querySelector('[data-profile-online-publish]');
    this.onlineCloseButtons = this.root.querySelectorAll('[data-profile-online-close]');
    /** @type {ProfileCard|null} Card of the online profile dialog (a second instance). */
    this.onlineCard = null;
    /** @type {boolean} True while the online profile is being published (guards double clicks). */
    this.isPublishingOnline = false;
    this.cardBackgroundsElement = this.root.querySelector('[data-profile-card-backgrounds]');
    this.cardBackgroundsHelpElement = this.root.querySelector('[data-profile-card-backgrounds-help]');
    this.cardStage = this.root.querySelector('[data-profile-card-stage]');
    this.cardHost = this.root.querySelector('[data-profile-card-host]');
    this.cardRarityElement = this.root.querySelector('[data-profile-card-rarity]');
    this.cardFeedbackElement = this.root.querySelector('[data-profile-card-feedback]');
    this.cardLayoutsElement = this.root.querySelector('[data-profile-card-layouts]');
    this.cardFullArtButton = this.root.querySelector('[data-profile-card-layout="fullart"]');
    this.cardLockElement = this.root.querySelector('[data-profile-card-layout-lock]');
    this.cardPriceElement = this.root.querySelector('[data-profile-card-layout-price]');
    this.cardPriceValueElement = this.root.querySelector('[data-profile-card-layout-price-value]');
    this.cardRaritiesElement = this.root.querySelector('[data-profile-card-rarities]');
    // The three colour choosers: one button each, showing the colour currently worn. The palette
    // itself lives in the picker dialog below, not under the card any more.
    this.titleColorButton = this.root.querySelector('[data-profile-title-color-open]');
    this.titleColorSwatch = this.root.querySelector('[data-profile-title-color-swatch]');
    this.titleColorValue = this.root.querySelector('[data-profile-title-color-value]');
    this.titleColorHelp = this.root.querySelector('[data-profile-title-color-help]');
    this.usernameColorButton = this.root.querySelector('[data-profile-username-color-open]');
    this.usernameColorSwatch = this.root.querySelector('[data-profile-username-color-swatch]');
    this.usernameColorValue = this.root.querySelector('[data-profile-username-color-value]');
    this.usernameColorHelp = this.root.querySelector('[data-profile-username-color-help]');
    this.borderColorButton = this.root.querySelector('[data-profile-border-color-open]');
    this.borderColorSwatch = this.root.querySelector('[data-profile-border-color-swatch]');
    this.borderColorValue = this.root.querySelector('[data-profile-border-color-value]');
    // Avatar of the card: one chooser per section (size, position, shape) under the card, each one
    // naming the setting it wears, and ONE dialog of options behind all three. The modal is NOT the
    // avatar picker above: that one chooses the picture, this one the way the card wears it.
    this.iconSettingsButtons = new Map(
      [...this.root.querySelectorAll('[data-profile-card-icon-open]')].map((button) => [
        button.dataset.profileCardIconOpen,
        button,
      ])
    );
    this.iconHelpElement = this.root.querySelector('[data-profile-icon-help]');
    this.iconSettingsModal = this.root.querySelector('[data-profile-card-icon-settings]');
    this.iconSettingsTitle = this.root.querySelector('[data-profile-card-icon-settings-title]');
    this.iconSettingsOwned = this.root.querySelector('[data-profile-card-icon-owned]');
    this.iconSettingsShop = this.root.querySelector('[data-profile-card-icon-shop]');
    this.iconSettingsShopHeading = this.root.querySelector('[data-profile-card-icon-shop-heading]');
    this.iconSettingsEmpty = this.root.querySelector('[data-profile-card-icon-empty]');
    // Colour picker dialog, shared by the three choosers.
    this.colorModal = this.root.querySelector('[data-profile-color-modal]');
    this.colorModalTitle = this.root.querySelector('[data-profile-color-title]');
    this.colorModalOwned = this.root.querySelector('[data-profile-color-owned]');
    this.colorModalShop = this.root.querySelector('[data-profile-color-shop]');
    this.colorModalEmpty = this.root.querySelector('[data-profile-color-empty]');
    this.colorModalCloseButtons = this.root.querySelectorAll('[data-profile-color-close]');
    this.cardBuyModal = this.root.querySelector('[data-profile-card-buy-modal]');
    this.cardBuyFeatureElement = this.root.querySelector('[data-profile-card-buy-feature]');
    this.cardBuyPriceElement = this.root.querySelector('[data-profile-card-buy-price]');
    this.cardBuyBalanceElement = this.root.querySelector('[data-profile-card-buy-balance]');
    this.cardBuyMessageElement = this.root.querySelector('[data-profile-card-buy-message]');
    // The sample of the purchase dialog, drawn on the layout the player wears. It is filled by
    // `renderBuyPreviews()` and only exists for a size or an anchor purchase.
    this.buyPreviewsElement = this.root.querySelector('[data-profile-card-buy-previews]');
    this.buyPreviewHost = this.root.querySelector('[data-profile-card-buy-preview]');
    this.buyPreviewLabel = this.root.querySelector('[data-profile-card-buy-preview-label]');
    /** @type {ProfileCard|null} Sample of the purchase dialog (created once, then reused). */
    this.buyPreviewCard = null;
    this.cardBuyConfirmButton = this.root.querySelector('[data-profile-card-buy-confirm]');
    this.cardBuyCloseButtons = this.root.querySelectorAll('[data-profile-card-buy-close]');
    this.cardDownloadButton = this.root.querySelector('[data-profile-card-download]');
    this.cardPublishButton = this.root.querySelector('[data-profile-card-publish]');
    this.cardExpandButton = this.root.querySelector('[data-profile-card-expand]');
    this.cardModal = this.root.querySelector('[data-profile-card-modal]');
    this.cardModalBody = this.root.querySelector('[data-profile-card-modal-body]');
    this.cardModalDownloadButton = this.root.querySelector('[data-profile-card-modal-download]');
    this.cardModalCloseButtons = this.root.querySelectorAll('[data-profile-card-modal-close]');
    this.modal = this.root.querySelector('[data-profile-modal]');
    this.modalTitle = this.root.querySelector('[data-profile-modal-title]');
    this.modalBody = this.root.querySelector('[data-profile-modal-body]');
    this.modalClose = this.root.querySelector('[data-profile-modal-close]');
    this.statsButton = this.root.querySelector('[data-profile-stats]');
    this.trophiesButton = this.root.querySelector('[data-profile-trophies]');
    this.titlesButton = this.root.querySelector('[data-profile-titles]');

    /** @type {boolean} True when `settings.devMode` lets the picker show the locked avatars. */
    this.devMode = false;

    this.assertMarkup();

    /** @type {((viewName: string) => void)|null} */
    this.onNavigate = typeof onNavigate === 'function' ? onNavigate : null;

    /** @type {object|null} Last profile read from `ProfileManager`. */
    this.profile = null;
    /** @type {object|null} Last trophy state returned by `TrophyManager`. */
    this.trophyState = null;
    /** @type {Map<string, object>} Collection entries keyed by card key. */
    this.entriesByKey = new Map();
    /** @type {object|null} Last value returned by `CollectionManager.getCollectionView()`. */
    this.collection = null;
    /** @type {string[]} Wishlisted collection keys, in display order (`WishlistManager`). */
    this.wishlist = [];
    /** @type {ProfileCard|null} The card of the profile (built on first render). */
    this.profileCard = null;
    /**
     * @type {string} Layout of the card, kept by the view so a reload (an opening, a language
     * change) does not reset the switch the player chose.
     */
    this.cardLayout = PROFILE_CARD_DEFAULT_LAYOUT;
    /** @type {'size'|'align'|'shape'} Avatar section the settings dialog currently shows. */
    this.pendingIconSection = 'size';
    /** @type {{layout: string, rarity: number|null, titleColor: string}} Display preferences stored
     *   by the account. */
    this.cardPreferences = {
      layout: PROFILE_CARD_DEFAULT_LAYOUT,
      rarity: null,
      titleColor: PROFILE_CARD_DEFAULT_TITLE_COLOR,
      background: null,
      borderColor: PROFILE_CARD_DEFAULT_BORDER_COLOR,
      iconSize: 'normal',
      iconAlign: 'center',
      iconShape: 'normal',
    };
    /** @type {object|null} Last card model built by `ProfileCardManager` (drives the rarity picker). */
    this.lastCardModel = null;
    /** @type {boolean} True when the Full Art layout has been bought (`FeatureManager`). */
    this.fullArtOwned = false;
    /** @type {number} Price of the Full Art layout, in Sparks. */
    this.fullArtPrice = 0;
    /** @type {Record<string, number>} Price of each title colour, in Sparks. */
    this.titleColorPrices = {};
    /** @type {number} Price announced for a colour that declares none, in Sparks. */
    this.titleColorDefaultPrice = 0;
    /** @type {Set<string>} Ids of the title colours the account bought. */
    this.ownedTitleColors = new Set();
    /** @type {Array<object>} Palette read from `settings/colors.json`. */
    this.colorCatalog = [];
    /** @type {Record<string, number>} Price of each pseudo colour, in Sparks. */
    this.usernameColorPrices = {};
    /** @type {Set<string>} Ids of the pseudo colours the account bought. */
    this.ownedUsernameColors = new Set();
    /** @type {Record<string, number>} Price of each frame colour, in Sparks. */
    this.borderColorPrices = {};
    /** @type {Set<string>} Ids of the frame colours the account bought. */
    this.ownedBorderColors = new Set();
    /** @type {Record<string, {priceSparks: number}>} Purchasable features (icon size and anchor). */
    this.featureCatalog = {};
    /** @type {Record<string, {boughtAt: string}>} Purchases of the account, read on every reload. */
    this.purchases = {};
    /** @type {string|null} Which colour picker is open (`title`, `username` or `border`). */
    this.pendingColorKind = null;
    /** @type {string} Pseudo colour selected in the form (saved with the identity). */
    this.selectedUsernameColor = AUTO_COLOR_ID;
    /** @type {string} Identifier the buy modal is about (a feature or a colour). */
    this.pendingFeatureId = null;
    /** @type {'feature'|'titleColor'|'usernameColor'|'icon'} Which catalogue the pending purchase
     *   belongs to. */
    this.pendingPurchaseType = 'feature';
    /** @type {HTMLElement|null} Element the card stage lives in outside the enlargement modal. */
    this.cardStageHome = null;
    /** @type {Map<string, object>} Extension descriptors keyed by id (for the set names). */
    this.sets = new Map();
    /** @type {{default: object[], unlockable: object[]}|null} Avatar catalogue of the last render. */
    this.icons = null;
    /** @type {string} Icon selected in the form (stored on save). */
    this.selectedIcon = '';
    /**
     * @type {boolean} True when the displayed avatar is the `photo` URL of an older save, which is
     * not part of the icon picker (no tile is checked until the player chooses one).
     */
    this.hasLegacyAvatar = false;
    /** @type {boolean} True while a save is running (guards double submissions). */
    this.isSaving = false;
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
      ['[data-profile-edit-name]', this.nameEditButton],
      ['[data-profile-edit-title]', this.titleEditButton],
      ['[data-profile-edit-icon]', this.iconEditButton],
      ['[data-profile-name-modal]', this.nameModal],
      ['[data-profile-name-form]', this.nameForm],
      ['[data-profile-name]', this.nameInput],
      ['[data-profile-name-feedback]', this.nameFeedback],
      ['[data-profile-name-test-warning]', this.nameTestWarning],
      ['[data-profile-name-test-confirm]', this.nameTestConfirm],
      ['[data-profile-icon-modal]', this.iconModal],
      ['[data-profile-icon-grid]', this.iconGrid],
      ['[data-profile-icon-feedback]', this.iconFeedback],
      ['[data-profile-icon-shop-modal]', this.iconShopModal],
      ['[data-profile-icon-shop]', this.iconShopGrid],
      ['[data-profile-icon-shop-feedback]', this.iconShopFeedback],
      ['[data-profile-copy]', this.copyButton],
      ['[data-profile-level]', this.levelElement],
      ['[data-profile-xp-fill]', this.xpFill],
      ['[data-profile-featured]', this.featuredElement],
      ['[data-profile-featured-help]', this.featuredHelpElement],
      ['[data-profile-favorites]', this.favoritesElement],
      ['[data-profile-wishlist]', this.wishlistElement],
      ['[data-profile-online]', this.onlineButton],
      ['[data-profile-online-modal]', this.onlineModal],
      ['[data-profile-online-card]', this.onlineCardHost],
      ['[data-profile-online-stats]', this.onlineStatsElement],
      ['[data-profile-online-publish]', this.onlinePublishButton],
      ['[data-profile-card-backgrounds]', this.cardBackgroundsElement],
      ['[data-profile-card-backgrounds-help]', this.cardBackgroundsHelpElement],
      ['[data-profile-card-stage]', this.cardStage],
      ['[data-profile-card-host]', this.cardHost],
      ['[data-profile-card-rarity]', this.cardRarityElement],
      ['[data-profile-card-feedback]', this.cardFeedbackElement],
      ['[data-profile-card-layouts]', this.cardLayoutsElement],
      ['[data-profile-card-layout="fullart"]', this.cardFullArtButton],
      ['[data-profile-card-layout-lock]', this.cardLockElement],
      ['[data-profile-card-layout-price]', this.cardPriceElement],
      ['[data-profile-card-rarities]', this.cardRaritiesElement],
      ['[data-profile-title-color-open]', this.titleColorButton],
      ['[data-profile-username-color-open]', this.usernameColorButton],
      ['[data-profile-border-color-open]', this.borderColorButton],
      ['[data-profile-card-icon-settings]', this.iconSettingsModal],
      ['[data-profile-card-icon-owned]', this.iconSettingsOwned],
      ['[data-profile-card-icon-shop]', this.iconSettingsShop],
      ['[data-profile-color-modal]', this.colorModal],
      ['[data-profile-color-owned]', this.colorModalOwned],
      ['[data-profile-color-shop]', this.colorModalShop],
      ['[data-profile-card-buy-modal]', this.cardBuyModal],
      ['[data-profile-card-buy-feature]', this.cardBuyFeatureElement],
      ['[data-profile-card-buy-previews]', this.buyPreviewsElement],
      ['[data-profile-card-buy-preview]', this.buyPreviewHost],
      ['[data-profile-card-buy-confirm]', this.cardBuyConfirmButton],
      ['[data-profile-card-download]', this.cardDownloadButton],
      ['[data-profile-card-publish]', this.cardPublishButton],
      ['[data-profile-card-expand]', this.cardExpandButton],
      ['[data-profile-card-modal]', this.cardModal],
      ['[data-profile-card-modal-body]', this.cardModalBody],
      ['[data-profile-modal]', this.modal],
      ['[data-profile-modal-title]', this.modalTitle],
      ['[data-profile-modal-body]', this.modalBody],
      ['[data-profile-stats]', this.statsButton],
      ['[data-profile-trophies]', this.trophiesButton],
      ['[data-profile-titles]', this.titlesButton],
    ]);
  }

  /**
   * Binds the interactions and loads the first render.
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
   * Attaches the DOM listeners (form, icon picker, pins and detail modal).
   *
   * @returns {void}
   */
  bindEvents() {
    // The statistics, the trophy catalogue and the titles all live on their own page: these buttons
    // only ask the application to show them (the catalogue left the bottom bar for this row).
    this.listen(this.statsButton, 'click', () => this.onNavigate?.(STATS_VIEW_NAME));
    this.listen(this.trophiesButton, 'click', () => this.onNavigate?.(TROPHIES_VIEW_NAME));
    this.listen(this.titlesButton, 'click', () => this.onNavigate?.(TITLES_VIEW_NAME));
    this.listen(this.onlineButton, 'click', () => void this.openOnlineProfile());
    this.listen(this.onlinePublishButton, 'click', () => void this.publishOnlineProfile());
    this.onlineCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeOnlineProfile());
    });
    this.listen(this.onlineModal, 'click', (event) => {
      if (event?.target === this.onlineModal) this.closeOnlineProfile();
    });
    this.listen(this.onlineBinderElement, 'click', (event) => {
      const open = event.target instanceof Element
        ? event.target.closest('[data-profile-binder-open]')
        : null;
      if (open) this.openProfileBinder();
    });
    this.binderCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeProfileBinder());
    });
    this.listen(this.binderModal, 'click', (event) => {
      if (event?.target === this.binderModal) this.closeProfileBinder();
    });
    this.listen(this.nameEditButton, 'click', () => this.openNameEditor());
    this.listen(this.titleEditButton, 'click', () => this.onNavigate?.(TITLES_VIEW_NAME));
    this.listen(this.iconEditButton, 'click', () => this.openIconPicker());
    this.listen(this.copyButton, 'click', () => void this.handleCopyCode());

    this.nameCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeNameEditor());
    });
    this.listen(this.nameModal, 'click', (event) => {
      if (event?.target === this.nameModal) this.closeNameEditor();
    });
    this.listen(this.nameForm, 'submit', (event) => {
      event.preventDefault();
      void this.handleNameSubmit();
    });
    // Editing the pseudo again withdraws the marker warning: what was acknowledged is no longer
    // what the player is about to save.
    this.listen(this.nameInput, 'input', () => this.setNameTestWarning(false));
    this.listen(this.nameTestConfirm, 'click', () => void this.handleNameSubmit({ testAccountConfirmed: true }));

    this.iconCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeIconPicker());
    });
    this.listen(this.iconModal, 'click', (event) => {
      if (event?.target === this.iconModal) this.closeIconPicker();
    });
    this.iconShopCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeIconShop());
    });
    this.listen(this.iconShopModal, 'click', (event) => {
      if (event?.target === this.iconShopModal) this.closeIconShop();
    });

    // One delegated listener per grid: both are rebuilt whenever the catalogue changes.
    this.listen(this.iconGrid, 'click', (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[data-profile-icon-shop-open]')) {
        this.openIconShop();
        return;
      }
      const button = event.target.closest('[data-profile-icon]');
      if (button && !button.disabled) void this.selectIcon(button.dataset.profileIcon);
    });
    this.listen(this.iconShopGrid, 'click', (event) => {
      const button = event.target instanceof Element
        ? event.target.closest('[data-profile-icon]')
        : null;
      if (button && !button.disabled) this.handleIconShopClick(button.dataset.profileIcon);
    });

    // A dead avatar (an old remote photo URL) must not leave a broken image icon: the initial takes over.
    this.listen(this.avatarImage, 'error', () => {
      console.warn(`[ProfileView] The avatar could not be loaded: ${this.avatarImage.src}`);
      this.avatarImage.hidden = true;
      this.avatarFallback.hidden = false;
    });

    // One delegated listener per strip: the tiles are rebuilt on every render.
    this.listen(this.featuredElement, 'click', (event) => {
      if (!(event.target instanceof Element)) return;
      const buy = event.target.closest('[data-profile-slot-buy]');
      if (buy) {
        void this.openSlotPurchase(buy.dataset.profileSlotBuy);
        return;
      }
      const pick = event.target.closest('[data-profile-slot-pick]');
      if (pick) {
        void this.openSlotPicker(pick.dataset.profileSlotPick);
        return;
      }
      const unpin = event.target.closest('[data-trophy-unpin]');
      if (unpin) {
        void this.toggleFeatured(unpin.dataset.trophyUnpin);
        return;
      }
      const open = event.target.closest('[data-trophy-open]');
      if (open) void this.openTrophyDetail(open.dataset.trophyOpen);
    });

    this.listen(this.favoritesElement, 'click', (event) => {
      if (!(event.target instanceof Element)) return;
      const buy = event.target.closest('[data-profile-slot-buy]');
      if (buy) {
        void this.openSlotPurchase(buy.dataset.profileSlotBuy);
        return;
      }
      const pick = event.target.closest('[data-profile-slot-pick]');
      if (pick) {
        void this.openSlotPicker(pick.dataset.profileSlotPick);
        return;
      }
      const open = event.target.closest('[data-favorite-open]');
      if (open) void this.openCardDetail(open.dataset.favoriteOpen);
    });

    this.listen(this.wishlistElement, 'click', (event) => {
      if (!(event.target instanceof Element)) return;
      const remove = event.target.closest('[data-wishlist-remove]');
      if (remove) {
        void this.removeWishlist(remove.dataset.wishlistRemove);
        return;
      }
      const pick = event.target.closest('[data-profile-slot-pick]');
      if (pick) {
        void this.openSlotPicker(pick.dataset.profileSlotPick);
        return;
      }
      const open = event.target.closest('[data-wishlist-open]');
      if (open) void this.openCardDetail(open.dataset.wishlistOpen, { removeFavorite: false });
    });

    this.listen(this.modal, 'click', (event) => {
      // A click on the backdrop (never on the dialog itself) closes the modal.
      if (event?.target === this.modal) this.closeDetail();
    });
    this.listen(this.modalClose, 'click', () => this.closeDetail());
    this.listen(document, 'keydown', (event) => {
      if (event?.key !== 'Escape') return;
      // The binder page sits on top of the online profile: it closes first.
      if (this.binderModal && !this.binderModal.hidden) {
        this.closeProfileBinder();
        return;
      }
      if (this.onlineModal && !this.onlineModal.hidden) {
        this.closeOnlineProfile();
        return;
      }
      // The enlargement of the card is on top of everything: Escape closes it first.
      if (this.cardBuyModal && !this.cardBuyModal.hidden) {
        this.closeBuyModal();
        return;
      }
      if (this.cardModal && !this.cardModal.hidden) {
        this.closeCardModal();
        return;
      }
      if (this.iconShopModal && !this.iconShopModal.hidden) {
        this.closeIconShop();
        return;
      }
      if (this.iconModal && !this.iconModal.hidden) {
        this.closeIconPicker();
        return;
      }
      if (this.nameModal && !this.nameModal.hidden) {
        this.closeNameEditor();
        return;
      }
      if (this.iconSettingsModal && !this.iconSettingsModal.hidden) {
        this.closeIconSettings();
        return;
      }
      if (this.colorModal && !this.colorModal.hidden) {
        this.closeColorPicker();
        return;
      }
      if (this.modal && !this.modal.hidden) this.closeDetail();
    });

    // Profile card: the layout switch, the rarity picker, the PNG export and the enlargement.
    this.listen(this.cardLayoutsElement, 'click', (event) => {
      const button = event.target instanceof Element
        ? event.target.closest('[data-profile-card-layout]')
        : null;
      if (button) this.handleCardLayoutClick(button.dataset.profileCardLayout);
    });
    this.listen(this.cardRaritiesElement, 'click', (event) => {
      const button = event.target instanceof Element
        ? event.target.closest('[data-profile-card-rarity-option]')
        : null;
      if (button && !button.disabled) this.setCardRarity(Number(button.dataset.profileCardRarityOption));
    });
    // The three colour choosers open the shared picker; the palette itself is rebuilt on every
    // open, so a colour bought meanwhile is already in the right strip.
    this.listen(this.titleColorButton, 'click', () => this.openColorPicker('title'));
    this.listen(this.usernameColorButton, 'click', () => this.openColorPicker('username'));
    this.listen(this.borderColorButton, 'click', () => this.openColorPicker('border'));
    this.listen(this.colorModal, 'click', (event) => {
      if (event?.target === this.colorModal) {
        this.closeColorPicker();
        return;
      }
      const button = event.target instanceof Element
        ? event.target.closest('[data-profile-color-pick]')
        : null;
      if (button) {
        this.handleColorPickerClick(button.dataset.profileColorPick, button.dataset.profileColorKind);
      }
    });
    this.colorModalCloseButtons.forEach((button) => {
      this.listen(button, 'click', () => this.closeColorPicker());
    });
    this.iconSettingsButtons.forEach((button, kind) => {
      this.listen(button, 'click', () => this.openIconSettings(kind));
    });
    // One listener for the whole dialog: its chips are rebuilt on every open, so binding them one by
    // one would leak a listener per render.
    this.listen(this.iconSettingsModal, 'click', (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target === this.iconSettingsModal
        || event.target.closest('[data-profile-card-icon-settings-close]')) {
        this.closeIconSettings();
        return;
      }
      const button = event.target.closest(
        '[data-profile-card-icon-size], [data-profile-card-icon-align], [data-profile-card-icon-shape]'
      );
      if (!button) return;
      const section = ICON_SECTIONS[this.pendingIconSection];
      const value = button.dataset[section.datasetKey];
      if (value) this.handleIconOptionClick(this.pendingIconSection, value);
    });
    this.listen(this.cardBackgroundsElement, 'click', (event) => {
      const button = event.target instanceof Element
        ? event.target.closest('[data-profile-card-background]')
        : null;
      if (button) this.setCardBackground(button.dataset.profileCardBackground);
    });

    // Buying a feature: the confirmation modal, reachable from a locked switch button only.
    this.listen(this.cardBuyConfirmButton, 'click', () => void this.confirmFeaturePurchase());
    this.cardBuyCloseButtons.forEach((button) => this.listen(button, 'click', () => this.closeBuyModal()));
    this.listen(this.cardBuyModal, 'click', (event) => {
      if (event?.target === this.cardBuyModal) this.closeBuyModal();
    });
    this.listen(this.cardDownloadButton, 'click', () => void this.downloadProfileCard());
    this.listen(this.cardPublishButton, 'click', () => void this.publishProfileCard());
    this.listen(this.cardModalDownloadButton, 'click', () => void this.downloadProfileCard());
    this.listen(this.cardExpandButton, 'click', () => this.openCardModal());
    this.cardModalCloseButtons.forEach((button) => this.listen(button, 'click', () => this.closeCardModal()));
    this.listen(this.cardModal, 'click', (event) => {
      if (event?.target === this.cardModal) this.closeCardModal();
    });
    // A rotation or a window resize changes the width of the purchase sample: its stage is refitted
    // instead of staying at the scale of the width it was first drawn at.
    this.listen(window, 'resize', () => {
      // One frame later: the observer would otherwise read the width of the layout that is on its
      // way out.
      window.requestAnimationFrame(() => {
        this.buyPreviewCard?.applyStage();
        // The online profile is a second card: an orientation change must refit it too, or it
        // keeps the scale of the width it was opened at.
        this.onlineCard?.applyStage();
      });
    });

    // The modal is rebuilt on every open, so its action buttons are handled by delegation.
    this.listen(this.modalBody, 'click', (event) => {
      if (!(event.target instanceof Element)) return;
      const remove = event.target.closest('[data-favorite-remove]');
      if (remove) {
        void this.removeFavorite(remove.dataset.favoriteRemove);
        return;
      }
      const choice = event.target.closest('[data-profile-slot-choice]');
      if (choice) {
        void this.applySlotChoice(
          choice.dataset.profileSlotChoice,
          choice.dataset.profileSlotValue,
          choice.dataset.profileSlotTarget || 'favorites'
        );
      }
    });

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
      if (payload.view === PROFILE_VIEW_NAME) {
        this.handleViewActivated();
      } else if (payload.previousView === PROFILE_VIEW_NAME) {
        this.handleViewDeactivated();
      }
    });
    this.subscribe(EVENTS.LANG_CHANGED, () => this.handleLanguageChanged());
    this.subscribe(EVENTS.CARD_LANG_CHANGED, () => this.handleLanguageChanged());
    this.subscribe(EVENTS.TROPHY_UNLOCKED, () => this.handleTrophyUnlocked());
    this.subscribe(EVENTS.TITLE_UNLOCKED, () => this.handleTitleUnlocked());
    this.subscribe(EVENTS.EXPERIENCE_UPDATED, (payload) => {
      if (payload?.level) this.renderLevel(payload.level);
    });
    // A profile change (a new title, another avatar, a pin) redraws the card: it is a picture of
    // the account, so it must never show what the page next to it no longer says.
    this.subscribe(EVENTS.PROFILE_UPDATED, (payload) => {
      if (payload?.profile) this.profile = payload.profile;
      void this.renderProfileCard();
    });
    this.subscribe(EVENTS.FAVORITES_UPDATED, (payload) => {
      if (!Array.isArray(payload?.favorites)) return;
      this.profile = { ...this.profile, favorites: payload.favorites };
      void this.renderFavorites(this.profile);
      // The card borrows its illustration from one of the favourites.
      void this.renderProfileCard();
    });
    // A feature bought from another tab (or another screen, later) unlocks its switch here too.
    this.subscribe(EVENTS.FEATURE_UNLOCKED, () => {
      if (this.isInitialized && !this.isLoading) void this.reload();
    });
    this.subscribe(EVENTS.BOOSTER_OPENED, () => {
      // An opening adds cards: the level, the counters and the trophies all move.
      if (this.isInitialized && !this.isLoading) void this.reload();
    });
    this.log('Event subscriptions registered.');
  }

  /**
   * Reads the profile, the trophies, the avatars and the collection, then renders every panel.
   *
   * @returns {Promise<void>} Resolves once the page is rendered (or the error shown).
   */
  async reload() {
    if (this.isLoading) return;
    this.isLoading = true;
    this.setFeedback(null);
    this.log('Loading the profile…');
    try {
      // The evaluation stays SILENT here: opening the page must never announce trophies. Only the
      // openings (`TrophyManager` subscribes to `BOOSTER_OPENED`) and the automatic boot evaluation
      // own the announcements, so a save that unlocks a dozen trophies shows one toast, not twelve.
      const [profile, trophyState, collection, preferences, catalog, purchases, titleColors,
        usernameColors, borderColors, colorCatalog, settings, wishlistCards] = await Promise.all([
        profileManager.getProfile(),
        trophyManager.evaluate({ notify: false }),
        collectionManager.getCollectionView(),
        profileCardManager.getPreferences(),
        featureManager.getCatalog(),
        featureManager.getPurchases(),
        featureManager.getTitleColors(),
        featureManager.getUsernameColors(),
        featureManager.getBorderColors(),
        colorManager.listColors(),
        accountManager.getSettings(),
        wishlistManager.getCards().catch(() => []),
      ]);
      this.profile = profile;
      // The developer mode is what makes the picker show the avatars nobody can use yet: without
      // it, a tile that is neither available nor for sale is simply not offered.
      this.devMode = settings.devMode === true;
      this.trophyState = trophyState;
      this.collection = collection;
      this.cardPreferences = preferences;
      this.featureCatalog = catalog ?? {};
      this.purchases = purchases ?? {};
      this.fullArtPrice = catalog[FEATURES.CARD_LAYOUT_FULL_ART]?.priceSparks ?? 0;
      this.fullArtOwned = Object.prototype.hasOwnProperty.call(
        purchases,
        FEATURES.CARD_LAYOUT_FULL_ART
      );
      this.colorCatalog = Array.isArray(colorCatalog) ? colorCatalog : [];
      this.titleColorPrices = { ...(titleColors.items ?? {}) };
      this.titleColorDefaultPrice = 0;
      this.ownedTitleColors = new Set(
        Object.keys(purchases)
          .filter((id) => id.startsWith(TITLE_COLOR_FEATURE_PREFIX))
          .map((id) => id.slice(TITLE_COLOR_FEATURE_PREFIX.length))
      );
      this.usernameColorPrices = { ...(usernameColors.items ?? {}) };
      this.borderColorPrices = { ...(borderColors.items ?? {}) };
      this.ownedUsernameColors = new Set(
        Object.keys(purchases)
          .filter((id) => id.startsWith(USERNAME_COLOR_FEATURE_PREFIX))
          .map((id) => id.slice(USERNAME_COLOR_FEATURE_PREFIX.length))
      );
      this.ownedBorderColors = new Set(
        Object.keys(purchases)
          .filter((id) => id.startsWith(BORDER_COLOR_FEATURE_PREFIX))
          .map((id) => id.slice(BORDER_COLOR_FEATURE_PREFIX.length))
      );
      this.selectedUsernameColor = typeof profile.usernameColor === 'string'
        ? profile.usernameColor
        : AUTO_COLOR_ID;
      this.wishlist = Array.isArray(wishlistCards) ? wishlistCards : [];
      this.entriesByKey = new Map((collection.entries ?? []).map((entry) => [entry.key, entry]));
      this.sets = new Map(Object.entries(collection.sets ?? {}));
      this.icons = await profileIconManager.listIcons({
        trophyState,
        level: trophyState.level?.level ?? 1,
        purchases,
      });

      this.selectedIcon = profile.icon;
      this.renderIdentity(profile);
      await this.renderTitleLine(profile);
      this.renderIconPicker();
      this.renderLevel(trophyState.level);
      await this.renderFeatured(trophyState, profile);
      await this.renderFavorites(profile);
      this.renderWishlist();
      await this.renderProfileCard();
    } catch (error) {
      console.error('[ProfileView] The profile could not be loaded.', error);
      this.setFeedback('profile.error.load', 'error');
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * Opens the pseudo editor: a dialog with one text box, its save button and a cancel.
   *
   * The value is seeded with the stored name rather than with what is displayed: the default
   * "Joueur anonyme" is a placeholder, not a name the save would keep.
   *
   * @returns {void}
   */
  openNameEditor() {
    if (!this.nameModal) return;
    // No warning reset here: `closeNameEditor()` always hid it, and the dialog is only opened
    // again from a closed state.
    this.setNameFeedback(null);
    this.nameInput.value = typeof this.profile?.name === 'string' ? this.profile.name : '';
    this.nameModal.hidden = false;
    this.nameModal.classList.remove('is-opening');
    void this.nameModal.offsetWidth;
    this.nameModal.classList.add('is-opening');
    this.nameInput.focus();
    this.nameInput.select();
    this.log('Name editor opened.');
  }

  /**
   * Closes the pseudo editor, throwing away what was typed.
   *
   * @returns {void}
   */
  closeNameEditor() {
    if (!this.nameModal || this.nameModal.hidden) return;
    this.nameModal.hidden = true;
    this.nameModal.classList.remove('is-opening');
    this.setNameFeedback(null);
    this.setNameTestWarning(false);
  }

  /**
   * Tells whether a pseudo carries the marker of the test accounts.
   *
   * @param {string} name - Value typed in the dialog.
   * @returns {boolean} True when a cleanup would delete that account.
   */
  static isTestAccountName(name) {
    return String(name).toUpperCase().includes(TEST_ACCOUNT_MARKER);
  }

  /**
   * Shows or hides the warning of the pseudo dialog.
   *
   * The warning is informational until the player confirms: the save only runs from its own
   * button, so typing the marker can never silently create a disposable account.
   *
   * @param {boolean} visible - Whether to display it.
   * @returns {void}
   */
  setNameTestWarning(visible) {
    if (!this.nameTestWarning) return;
    this.nameTestWarning.hidden = !visible;
    if (!visible) return;
    this.setNameFeedback(null);
    this.nameTestConfirm?.focus();
  }

  /**
   * Writes a message in one of the identity dialogs.
   *
   * The page-level feedback line sits behind the dialogs, so a refusal has to be shown inside the
   * dialog that asked. A null key hides the line again.
   *
   * @param {HTMLElement|null} element - Feedback paragraph of the dialog.
   * @param {string|null} key - i18n key, or null to hide.
   * @param {'info'|'error'} [tone='info'] - Visual tone.
   * @returns {void}
   */
  static setDialogFeedback(element, key, tone = 'info') {
    if (!element) return;
    if (!key) {
      element.hidden = true;
      element.textContent = '';
      return;
    }
    element.hidden = false;
    element.textContent = i18n.t(key);
    element.dataset.tone = tone;
    if (tone === 'error') console.warn(`[ProfileView] ${element.textContent}`);
  }

  /**
   * Shows (or hides) the message of the pseudo dialog.
   *
   * @param {string|null} key - i18n key, or null.
   * @param {'info'|'error'} [tone='info'] - Visual tone.
   * @returns {void}
   */
  setNameFeedback(key, tone = 'info') {
    ProfileView.setDialogFeedback(this.nameFeedback, key, tone);
  }

  /**
   * Shows (or hides) the message of the avatar picker.
   *
   * @param {string|null} key - i18n key, or null.
   * @param {'info'|'error'} [tone='info'] - Visual tone.
   * @returns {void}
   */
  setIconFeedback(key, tone = 'info') {
    ProfileView.setDialogFeedback(this.iconFeedback, key, tone);
  }

  /**
   * Shows (or hides) the message of the avatar shop.
   *
   * @param {string|null} key - i18n key, or null.
   * @param {'info'|'error'} [tone='info'] - Visual tone.
   * @returns {void}
   */
  setIconShopFeedback(key, tone = 'info') {
    ProfileView.setDialogFeedback(this.iconShopFeedback, key, tone);
  }

  /**
   * Copies the player code (the UUID of the account) to the clipboard.
   *
   * The same value the settings page prints: it is what a gift or a support request asks for, and
   * the player should not have to leave the profile to read it. The identifier is never displayed
   * here - copying it is enough.
   *
   * @returns {Promise<void>} Resolves once the copy attempt finished.
   */
  async handleCopyCode() {
    let code = null;
    try {
      code = await accountManager.getUuid();
    } catch (error) {
      console.error('[ProfileView] The player code could not be read.', error);
    }

    if (!code) {
      Toast.error('profile.copy.error');
      return;
    }

    try {
      await writeToClipboard(code);
      Toast.success('profile.copy.copied');
    } catch (error) {
      console.error('[ProfileView] The player code could not be copied.', error);
      Toast.error('profile.copy.error');
    }
  }

  /**
   * Renders the avatar, the display name and the name input.
   *
   * The avatar shows the selected icon, or the photo URL of a profile written by an older version,
   * or the initial of the display name when neither is set.
   *
   * @param {object} profile - Stored profile.
   * @returns {void}
   */
  renderIdentity(profile) {
    if (!profile) return;
    const name = typeof profile.name === 'string' ? profile.name : '';
    this.selectedIcon = typeof profile.icon === 'string' ? profile.icon : '';
    // A profile written by an older version stores its avatar in `photo` (a URL). Such an avatar is
    // still DISPLAYED, but it is none of the icons of the picker: no tile may claim the selection.
    this.hasLegacyAvatar = this.selectedIcon === ''
      && typeof profile.photo === 'string'
      && profile.photo !== '';
    // Only write the field when the value really changes: the preview is re-rendered when the
    // player picks another avatar, and re-assigning the same text would move the caret to the end
    // of a pseudo being typed.
    if (this.nameInput.value !== name) this.nameInput.value = name;

    const avatarPath = this.selectedIcon !== ''
      ? this.selectedIcon
      : (typeof profile.photo === 'string' ? profile.photo : '');
    const hasAvatar = avatarPath !== '';
    this.avatarImage.hidden = !hasAvatar;
    if (hasAvatar && this.avatarImage.getAttribute('src') !== avatarPath) {
      this.avatarImage.src = avatarPath;
    }
    this.avatarImage.alt = i18n.t('profile.avatar.alt');
    this.avatarFallback.hidden = hasAvatar;

    const display = name !== '' ? name : i18n.t('profile.anonymous');
    this.avatarFallback.textContent = display.slice(0, 1).toUpperCase();
    this.selectedUsernameColor = ProfileView.resolveOwnedColor(
      profile.usernameColor,
      this.ownedUsernameColors,
      this.colorCatalog
    );
    if (this.displayNameElement) {
      this.displayNameElement.textContent = display;
      const entry = this.selectedUsernameColor === AUTO_COLOR_ID
        ? null
        : this.colorCatalog.find((candidate) => candidate.id === this.selectedUsernameColor) ?? null;
      ProfileView.applyTextColour(this.displayNameElement, entry);
    }
  }

  /**
   * Resolves a stored colour against what the account can actually wear.
   *
   * `auto` is always allowed; any other id must be both declared by `settings/colors.json` and
   * bought (`FeatureManager`). A hand-edited save therefore cannot paint the pseudo with a colour
   * that was never paid for.
   *
   * @param {unknown} preference - Stored colour id.
   * @param {Set<string>} owned - Ids the account bought.
   * @param {Array<{id: string}>} catalog - Palette read from `settings/colors.json`.
   * @returns {string} `auto` or the id of an owned colour.
   */
  /**
   * Paints one element with a colour of the catalogue, gradient included.
   *
   * The pseudo of the profile lives outside the card, so it cannot read the card's custom
   * properties: it gets its own pair, consumed by a rule of `css/views/profile.css`.
   *
   * @param {HTMLElement|null} element - Element showing the pseudo.
   * @param {object|null} entry - Catalogue entry, or null for the default colour.
   * @returns {void}
   */
  static applyTextColour(element, entry) {
    if (!element) return;
    if (!entry) {
      element.style.removeProperty('--profile-name-color');
      element.style.removeProperty('--profile-name-gradient');
      return;
    }
    if (entry.gradient) {
      // A gradient is painted by a background clipped to the glyphs, so the solid colour has to
      // step aside (`transparent`) or it would cover the gradient.
      element.style.setProperty('--profile-name-color', 'transparent');
      element.style.setProperty('--profile-name-gradient', colorCss(entry));
      return;
    }
    element.style.setProperty('--profile-name-color', colorCss(entry));
    element.style.removeProperty('--profile-name-gradient');
  }

  /**
   * Resolves a stored colour against what the account can actually wear.
   *
   * `auto` is always allowed; any other id must be both declared by `settings/colors.json` and
   * bought (`FeatureManager`). A hand-edited save therefore cannot paint the pseudo with a colour
   * that was never paid for.
   *
   * @param {unknown} preference - Stored colour id.
   * @param {Set<string>} owned - Ids the account bought.
   * @param {Array<{id: string}>} catalog - Palette read from `settings/colors.json`.
   * @returns {string} `auto` or the id of an owned colour.
   */
  static resolveOwnedColor(preference, owned, catalog) {
    const text = typeof preference === 'string' ? preference : '';
    if (text === AUTO_COLOR_ID) return AUTO_COLOR_ID;
    const declared = Array.isArray(catalog) && catalog.some((entry) => entry.id === text);
    return declared && owned instanceof Set && owned.has(text) ? text : AUTO_COLOR_ID;
  }

  /**
   * Renders the pseudo-colour picker of the identity form.
   *
   * It shares the palette of `settings/colors.json` with the title line, but not the purchases:
   * a colour bought for one line is not bought for the other. A locked swatch stays clickable and
   * opens the same confirmation modal as the title colours.
   *
   * @returns {void}
   */
  /**
   * Renders the three colour choosers of the card: title line, pseudo and frame.
   *
   * Each chooser is a single button showing the colour the card actually wears, which is what keeps
   * the panel short: the palette itself is printed by `openColorPicker` in a dialog, where the
   * bought colours and the ones still to buy are listed apart.
   *
   * @param {object} model - Card model built by `ProfileCardManager` (may be stale by one render).
   * @returns {void}
   */
  renderColorChoosers(model) {
    const titleId = typeof model?.titleColor === 'string'
      ? model.titleColor
      : this.cardPreferences.titleColor;
    const usernameId = ProfileView.resolveOwnedColor(
      this.profile?.usernameColor,
      this.ownedUsernameColors,
      this.colorCatalog
    );
    const borderId = typeof model?.borderColor === 'string'
      ? model.borderColor
      : this.cardPreferences.borderColor;

    this.renderChooser(this.titleColorButton, this.titleColorSwatch, this.titleColorValue, titleId, {
      autoKey: 'profile.card.titleColor.auto',
      helpKey: 'profile.card.titleColor.help',
      helpElement: this.titleColorHelp,
    });
    this.renderChooser(
      this.usernameColorButton,
      this.usernameColorSwatch,
      this.usernameColorValue,
      usernameId,
      {
        autoKey: 'profile.usernameColor.auto',
        helpKey: 'profile.usernameColor.help',
        helpElement: this.usernameColorHelp,
      }
    );
    this.renderChooser(
      this.borderColorButton,
      this.borderColorSwatch,
      this.borderColorValue,
      borderId,
      {
        autoKey: 'profile.card.borderColor.auto',
      }
    );
    this.applyTitleLineColour(model);
  }

  /**
   * Paints the player title with the colour bought for the title of the card.
   *
   * The page sells two colours: one for the pseudo, one for the title. The line under the pseudo
   * shows the very title the card shows, so it wears the title colour, not the pseudo one.
   *
   * @param {object} [model] - Card model, which carries the freshest preference.
   * @returns {void}
   */
  applyTitleLineColour(model) {
    if (!this.titleLineElement) return;
    const id = model?.titleColor ?? this.lastCardModel?.titleColor ?? this.cardPreferences.titleColor;
    const entry = id === AUTO_COLOR_ID
      ? null
      : this.colorCatalog.find((color) => color.id === id) ?? null;
    ProfileView.applyTextColour(this.titleLineElement, entry);
  }

  /**
   * Paints one chooser button with the colour it wears.
   *
   * @param {HTMLElement|null} button - Button of the chooser.
   * @param {HTMLElement|null} swatch - Element showing the colour.
   * @param {HTMLElement|null} label - Element receiving the name.
   * @param {string} id - Colour id worn (`auto` for the default).
   * @param {{autoKey: string, helpKey?: string, helpElement?: HTMLElement|null}} options - Labels.
   * @returns {void}
   */
  renderChooser(button, swatch, label, id, { autoKey, helpKey, helpElement }) {
    if (!button || !swatch || !label) return;
    const entry = id === AUTO_COLOR_ID ? null : this.colorCatalog.find((color) => color.id === id) ?? null;
    const auto = entry === null;
    swatch.style.setProperty('--swatch-color', auto ? 'var(--color-title)' : colorCss(entry));
    label.textContent = auto ? i18n.t(autoKey) : colorName(entry, cardLanguage.getLang());
    button.setAttribute('aria-label', i18n.t('profile.color.open', { color: label.textContent }));
    // The frame chooser carries no help line any more: its button already says which colour is
    // worn, and the picker explains the rest.
    if (helpElement && helpKey) helpElement.textContent = i18n.t(helpKey);
  }

  /**
   * Opens the colour picker of one line of the card.
   *
   * @param {'title'|'username'|'border'} kind - Which purchase the picker is about.
   * @returns {void}
   */
  openColorPicker(kind) {
    if (!this.colorModal) return;
    this.pendingColorKind = PROFILE_COLOR_KINDS.includes(kind) ? kind : 'title';
    if (this.colorModalTitle) {
      this.colorModalTitle.textContent = i18n.t(ProfileView.colorTitleKey(this.pendingColorKind));
    }
    this.renderColorPicker();
    this.colorModal.hidden = false;
    this.colorModal.classList.remove('is-opening');
    void this.colorModal.offsetWidth;
    this.colorModal.classList.add('is-opening');
    this.log(`Colour picker opened (${this.pendingColorKind}).`);
  }

  /**
   * Fills the two strips of the colour picker: the owned colours, then the ones still to buy.
   *
   * @returns {void}
   */
  renderColorPicker() {
    if (!this.colorModalOwned || !this.colorModalShop) return;
    const kind = this.pendingColorKind ?? 'title';
    const owned = kind === 'title'
      ? this.ownedTitleColors
      : kind === 'username'
        ? this.ownedUsernameColors
        : this.ownedBorderColors;
    const prices = kind === 'title'
      ? this.titleColorPrices
      : kind === 'username'
        ? this.usernameColorPrices
        : this.borderColorPrices;
    const selected = kind === 'title'
      ? (this.lastCardModel?.titleColor ?? this.cardPreferences.titleColor)
      : kind === 'username'
        ? ProfileView.resolveOwnedColor(this.profile?.usernameColor, owned, this.colorCatalog)
        : (this.lastCardModel?.borderColor ?? this.cardPreferences.borderColor);
    const lockedKey = kind === 'title'
      ? 'profile.card.titleColor.locked'
      : kind === 'username'
        ? 'profile.usernameColor.locked'
        : 'profile.card.borderColor.locked';

    this.colorModalOwned.textContent = '';
    this.colorModalShop.textContent = '';

    const auto = document.createElement('button');
    auto.type = 'button';
    auto.className = 'profile-card-panel__color';
    auto.dataset.profileColorPick = AUTO_COLOR_ID;
    auto.dataset.profileColorKind = kind;
    auto.dataset.owned = 'true';
    auto.dataset.selected = String(selected === AUTO_COLOR_ID);
    auto.setAttribute('aria-pressed', String(selected === AUTO_COLOR_ID));
    auto.style.setProperty('--swatch-color', 'var(--color-title)');
    auto.title = i18n.t(ProfileView.colorAutoKey(kind));
    auto.setAttribute('aria-label', auto.title);
    auto.appendChild(ProfileView.buildSwatchDot());
    auto.appendChild(ProfileView.buildColorLabel(i18n.t(ProfileView.colorAutoKey(kind))));
    this.colorModalOwned.appendChild(auto);

    this.colorCatalog.forEach((entry) => {
      const isOwned = owned.has(entry.id);
      const isSelected = entry.id === selected;
      const price = prices[entry.id] ?? 0;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'profile-card-panel__color';
      button.dataset.profileColorPick = entry.id;
      button.dataset.profileColorKind = kind;
      button.dataset.owned = String(isOwned);
      button.dataset.selected = String(isSelected);
      button.setAttribute('aria-pressed', String(isSelected));
      button.style.setProperty('--swatch-color', colorCss(entry));
      const name = colorName(entry, cardLanguage.getLang());
      const label = isOwned ? name : i18n.t(lockedKey, { color: name, price });
      button.title = label;
      button.setAttribute('aria-label', label);
      button.appendChild(ProfileView.buildSwatchDot());
      button.appendChild(ProfileView.buildColorLabel(name));
      if (!isOwned) button.appendChild(ProfileView.buildPriceTag(price));
      (isOwned ? this.colorModalOwned : this.colorModalShop).appendChild(button);
    });

    if (this.colorModalEmpty) this.colorModalEmpty.hidden = this.colorModalShop.children.length > 0;
  }

  /**
   * Builds the dot showing one colour.
   *
   * @returns {HTMLSpanElement} The dot.
   */
  static buildSwatchDot() {
    const dot = document.createElement('span');
    dot.className = 'profile-card-panel__color-dot';
    dot.setAttribute('aria-hidden', 'true');
    return dot;
  }

  /**
   * Builds the name of one colour in a picker entry.
   *
   * @param {string} text - Translated name.
   * @returns {HTMLSpanElement} The label.
   */
  static buildColorLabel(text) {
    const label = document.createElement('span');
    label.className = 'profile-card-panel__color-name';
    label.textContent = text;
    return label;
  }

  /**
   * Builds the price tag of a colour or an option that is not owned yet.
   *
   * @param {number} price - Price in Sparks.
   * @returns {HTMLSpanElement} The tag.
   */
  static buildPriceTag(price) {
    const element = document.createElement('span');
    element.className = 'profile-card-panel__color-price';
    const coin = document.createElement('img');
    coin.className = 'profile-card-panel__price-icon';
    coin.src = 'assets/img/sparks.png';
    coin.alt = '';
    coin.setAttribute('aria-hidden', 'true');
    const value = document.createElement('span');
    value.textContent = String(price);
    element.append(coin, value);
    return element;
  }

  /**
   * i18n key of the title of one colour picker.
   *
   * @param {string} kind - `title`, `username` or `border`.
   * @returns {string} The key.
   */
  static colorTitleKey(kind) {
    if (kind === 'username') return 'profile.usernameColor.title';
    if (kind === 'border') return 'profile.card.borderColor.title';
    return 'profile.card.titleColor.title';
  }

  /**
   * i18n key of the `auto` entry of one colour picker.
   *
   * @param {string} kind - `title`, `username` or `border`.
   * @returns {string} The key.
   */
  static colorAutoKey(kind) {
    if (kind === 'username') return 'profile.usernameColor.auto';
    if (kind === 'border') return 'profile.card.borderColor.auto';
    return 'profile.card.titleColor.auto';
  }

  /**
   * Runs the click of one entry of the colour picker.
   *
   * The behaviour is the one the old grid had: an owned colour is worn at once, a locked one opens
   * the purchase confirmation, and the picker stays behind it.
   *
   * @param {string} id - Colour id, or `auto`.
   * @param {string} kind - `title`, `username` or `border`.
   * @returns {void}
   */
  handleColorPickerClick(id, kind) {
    if (typeof id !== 'string' || id === '') return;
    const owned = kind === 'title'
      ? this.ownedTitleColors
      : kind === 'username'
        ? this.ownedUsernameColors
        : this.ownedBorderColors;
    const isOwned = id === AUTO_COLOR_ID || owned.has(id);
    if (kind === 'username') {
      this.handleUsernameColorClick(id);
    } else if (kind === 'border') {
      this.handleBorderColorClick(id);
    } else {
      this.handleCardTitleColorClick(id);
    }
    // A worn colour settles the choice. A locked one leaves the picker open behind the purchase
    // confirmation, so the player comes back to the list instead of to the panel.
    if (isOwned) this.closeColorPicker();
  }

  /**
   * Closes the colour picker.
   *
   * @returns {void}
   */
  closeColorPicker() {
    if (!this.colorModal || this.colorModal.hidden) return;
    this.colorModal.hidden = true;
    this.colorModal.classList.remove('is-opening');
    this.pendingColorKind = null;
  }

  /**
   * Selects a pseudo colour in the form (a live preview, saved with the identity).
   *
   * An owned (or `auto`) colour is applied right away; a locked one opens the purchase instead,
   * exactly like the title colours of the profile card.
   *
   * @param {string} id - Colour id, or `auto`.
   * @returns {void}
   */
  handleUsernameColorClick(id) {
    if (typeof id !== 'string' || id === '') return;
    if (id === AUTO_COLOR_ID || this.ownedUsernameColors.has(id)) {
      this.selectedUsernameColor = id;
      // The pseudo being typed is carried over: picking a colour must never undo a name that is
      // not saved yet (the same rule as the avatar picker).
      const preview = {
        ...this.profile,
        name: this.nameInput?.value ?? this.profile?.name ?? '',
        usernameColor: id,
      };
      this.renderIdentity(preview);
      this.renderColorChoosers(this.lastCardModel);
      // The picker lives with the card controls now, away from the identity form's Save button:
      // wearing an owned colour is saved immediately, exactly like the title colour above it.
      void this.persistUsernameColor(id);
      return;
    }
    const entry = this.colorCatalog.find((candidate) => candidate.id === id);
    if (!entry) return;
    void this.openBuyModal(id, {
      type: 'usernameColor',
      label: colorName(entry, cardLanguage.getLang()),
      price: this.usernameColorPrices[id] ?? 0,
    });
  }

  /**
   * Wears one pseudo colour and stores it on the profile.
   *
   * Only `auto` and an OWNED colour are accepted. The identity itself (name and avatar) is carried
   * over untouched: this is a colour choice, not a save of the edit form.
   *
   * @param {string} id - Colour id, or `auto`.
   * @returns {Promise<void>} Resolves once the choice is stored (or the failure reported).
   */
  async persistUsernameColor(id) {
    if (!this.profile) return;
    const accepted = id === AUTO_COLOR_ID || this.ownedUsernameColors.has(id);
    if (!accepted) return;
    try {
      const next = await profileManager.setIdentity({
        name: this.profile.name ?? '',
        icon: this.profile.icon ?? '',
        usernameColor: id,
      });
      this.profile = next;
      void this.renderProfileCard();
      this.log(`Pseudo colour set to "${id}" and saved.`);
    } catch (error) {
      console.error('[ProfileView] The pseudo colour could not be saved.', error);
      this.setCardFeedback('profile.error.color', 'error');
    }
  }

  /**
   * Renders the player TITLE, the line under the pseudo.
   *
   * The profile only stores the ID of the title (`ProfileManager`): the catalogue is what turns it
   * into the sentence of the active language, and a title that left the catalogue simply leaves the
   * line empty (a worn title is never a broken string).
   *
   * @param {object} profile - Stored profile.
   * @returns {Promise<void>} Resolves once the line is rendered.
   */
  async renderTitleLine(profile) {
    if (!this.titleLineElement) return;
    const id = typeof profile?.title === 'string' ? profile.title.trim() : '';
    let text = '';
    if (id !== '') {
      try {
        const title = await titleManager.getTitle(id);
        if (title) text = TitleManager.titleText(title, cardLanguage.getLang());
      } catch (error) {
        console.warn(`[ProfileView] The title "${id}" could not be read.`, error);
      }
    }
    this.titleLineElement.textContent = text;
    this.titleLineElement.hidden = text === '';
    this.titleLineElement.dataset.titleId = text === '' ? '' : id;
    this.applyTitleLineColour();
  }

  /**
   * Renders the avatar picker: the "no icon" choice, the icons the account owns, then a dashed
   * "+" that opens the shop of the paid ones.
   *
   * In the developer mode the trophy-gated icons are shown too, disabled, with the trophy that
   * grants each one: the picker is then also the list of what there is to earn. A paid icon lives
   * in the shop, never here: the plus is the one door to it.
   *
   * @returns {void}
   */
  renderIconPicker() {
    if (!this.iconGrid || !this.icons) return;
    this.iconGrid.textContent = '';
    this.iconGrid.appendChild(this.buildIconOption({
      name: i18n.t('profile.icons.none'),
      file: '',
      unlocked: true,
      source: 'none',
    }));

    const all = [...this.icons.default, ...this.icons.unlockable];
    const offered = all.filter(
      (icon) => icon.unlocked === true || (this.devMode && icon.purchasable !== true)
    );
    offered.forEach((icon) => {
      this.iconGrid.appendChild(this.buildIconOption(icon));
    });
    if (all.some((icon) => icon.purchasable === true)) {
      this.iconGrid.appendChild(this.buildIconAddTile());
    }
    this.log(`${offered.length} avatar(s) offered in the picker.`);
    this.renderIconShop();
  }

  /**
   * Renders the shop of the paid avatars, the ones the level already allows but nobody bought.
   *
   * @returns {void}
   */
  renderIconShop() {
    if (!this.iconShopGrid || !this.icons) return;
    this.iconShopGrid.textContent = '';
    const purchasable = [...this.icons.default, ...this.icons.unlockable]
      .filter((icon) => icon.purchasable === true);
    purchasable.forEach((icon) => {
      this.iconShopGrid.appendChild(this.buildIconOption(icon));
    });
    this.iconShopGrid.hidden = purchasable.length === 0;
    this.setIconShopFeedback(purchasable.length === 0 ? 'profile.icons.shopEmpty' : null, 'info');
  }

  /**
   * Builds the dashed "+" tile of the picker, the same affordance as an extra slot of binder.
   *
   * @returns {HTMLLIElement} The tile.
   */
  buildIconAddTile() {
    const item = document.createElement('li');
    item.className = 'profile__icon-option';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'profile__icon-choice profile__icon-choice--add';
    button.dataset.profileIconShopOpen = '';
    button.setAttribute('aria-label', i18n.t('profile.icons.add'));
    button.title = i18n.t('profile.icons.add');
    const mark = document.createElement('span');
    mark.className = 'profile__icon-add-mark';
    mark.textContent = '+';
    mark.setAttribute('aria-hidden', 'true');
    button.appendChild(mark);
    item.appendChild(button);
    return item;
  }

  /**
   * Opens the avatar picker.
   *
   * @returns {void}
   */
  openIconPicker() {
    if (!this.iconModal) return;
    this.setIconFeedback(null);
    this.renderIconPicker();
    this.iconModal.hidden = false;
    this.iconModal.classList.remove('is-opening');
    void this.iconModal.offsetWidth;
    this.iconModal.classList.add('is-opening');
    this.log('Avatar picker opened.');
  }

  /**
   * Closes the avatar picker and the shop it may have opened.
   *
   * @returns {void}
   */
  closeIconPicker() {
    if (!this.iconModal || this.iconModal.hidden) return;
    this.closeIconShop();
    this.iconModal.hidden = true;
    this.iconModal.classList.remove('is-opening');
    this.setIconFeedback(null);
  }

  /**
   * Opens the shop of the paid avatars, stacked over the picker.
   *
   * @returns {void}
   */
  openIconShop() {
    if (!this.iconShopModal) return;
    this.renderIconShop();
    this.iconShopModal.hidden = false;
    this.iconShopModal.classList.remove('is-opening');
    void this.iconShopModal.offsetWidth;
    this.iconShopModal.classList.add('is-opening');
    this.log('Avatar shop opened.');
  }

  /**
   * Closes the avatar shop, leaving the picker behind it.
   *
   * @returns {void}
   */
  closeIconShop() {
    if (!this.iconShopModal || this.iconShopModal.hidden) return;
    this.iconShopModal.hidden = true;
    this.iconShopModal.classList.remove('is-opening');
  }

  /**
   * Re-reads the avatar catalogue after a purchase and redraws the picker.
   *
   * The bought icon must stop showing its price (and become selectable) without a page reload.
   *
   * @returns {Promise<void>} Resolves once the picker is redrawn.
   */
  async refreshIcons() {
    try {
      const purchases = await featureManager.getPurchases();
      this.icons = await profileIconManager.listIcons({
        trophyState: this.trophyState,
        level: this.trophyState?.level?.level ?? 1,
        purchases,
      });
      this.renderIconPicker();
    } catch (error) {
      console.error('[ProfileView] The avatar catalogue could not be refreshed.', error);
    }
  }

  /**
   * Builds one picker entry (`role="radio"` button wrapping the icon image).
   *
   * @param {object} icon - Icon descriptor (`{ name, file, unlocked, source, grantingTrophy }`).
   * @returns {HTMLLIElement} The entry.
   */
  buildIconOption(icon) {
    const item = document.createElement('li');
    item.className = 'profile__icon-option';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'profile__icon-choice';
    button.dataset.profileIcon = icon.file;
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(this.isIconChecked(icon.file)));
    // A paid icon the player can afford to unlock stays CLICKABLE: it opens the purchase instead of
    // selecting itself. An icon gated by a level (or by a trophy) stays disabled.
    button.disabled = !icon.unlocked && !icon.purchasable;
    button.dataset.locked = String(!icon.unlocked);
    button.dataset.purchasable = String(Boolean(icon.purchasable));

    let accessibleLabel = icon.file === '' ? i18n.t('profile.icons.none') : icon.name;
    if (!icon.unlocked) {
      if (icon.lockedReason === 'price') {
        accessibleLabel = i18n.t('profile.icons.lockedByPrice', {
          name: icon.name,
          price: icon.price,
        });
      } else if (icon.lockedReason === 'level') {
        accessibleLabel = icon.price > 0
          ? i18n.t('profile.icons.lockedByLevelPrice', {
              level: icon.requiredLevel,
              price: icon.price,
            })
          : i18n.t('profile.icons.lockedByLevel', { level: icon.requiredLevel });
      } else {
        // A trophy-gated icon names the trophy that grants it: the picker doubles as a to-do list.
        const trophy = ProfileView.findGrantingTrophy(this.trophyState, icon.grantingTrophy);
        accessibleLabel = i18n.t('profile.icons.lockedBy', {
          trophy: trophy ? TrophyDetail.trophyTitle(trophy) : i18n.t('trophy.unknown'),
        });
        if (trophy) button.dataset.lockedBy = trophy.id;
      }
    }
    button.setAttribute('aria-label', accessibleLabel);
    button.title = accessibleLabel;

    if (icon.file === '') {
      const fallback = document.createElement('span');
      fallback.className = 'profile__icon-none';
      // The "no avatar" tile: the empty set reads as "nothing" without borrowing a dash.
      fallback.textContent = '∅';
      fallback.setAttribute('aria-hidden', 'true');
      button.appendChild(fallback);
    } else {
      const image = document.createElement('img');
      image.className = 'profile__icon-image';
      image.src = i18n.resolveImagePath(icon.file);
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.setAttribute('aria-hidden', 'true');
      image.addEventListener('error', () => {
        console.warn(`[ProfileView] Avatar icon not found: ${image.src}`);
        image.hidden = true;
      });
      button.appendChild(image);
    }

    if (icon.price > 0 && !icon.owned) {
      const price = document.createElement('span');
      price.className = 'profile__icon-price';
      const coin = document.createElement('img');
      coin.className = 'profile-card-panel__price-icon';
      coin.src = 'assets/img/sparks.png';
      coin.alt = '';
      coin.setAttribute('aria-hidden', 'true');
      const value = document.createElement('span');
      value.textContent = String(icon.price);
      price.append(coin, value);
      button.appendChild(price);
    }

    item.appendChild(button);
    return item;
  }

  /**
   * Handles a click on one tile of the avatar shop.
   *
   * Only a paid icon the level already allows opens the purchase: the shop never offers a tile a
   * trophy has to grant first.
   *
   * @param {string} file - Icon path.
   * @returns {void}
   */
  handleIconShopClick(file) {
    const icon = [...(this.icons?.default ?? []), ...(this.icons?.unlockable ?? [])]
      .find((candidate) => candidate.file === file);
    if (!icon || icon.purchasable !== true) return;
    void this.openBuyModal(file, {
      type: 'icon',
      label: icon.name,
      price: icon.price,
    });
  }

  /**
   * Tells whether one picker tile reads as the selected choice.
   *
   * @param {string} file - Icon path of the tile (`''` for the "no icon" choice).
   * @returns {boolean} True when the tile is the current selection.
   */
  isIconChecked(file) {
    if (file !== this.selectedIcon) return false;
    // The avatar of an older save (a `photo` URL) is not one of the declared icons: until the player
    // picks a tile, no tile is checked, not even "Aucune".
    return !(file === '' && this.hasLegacyAvatar === true);
  }

  /**
   * Resolves the trophy granting one unlockable icon.
   *
   * The catalogue pairs a trophy with its icons by extension + name, never by a built identifier.
   *
   * @param {object|null} trophyState - Value returned by `TrophyManager.evaluate()`.
   * @param {{setId: string, name: string}|null} grantingTrophy - Granting trophy descriptor.
   * @returns {object|null} The trophy, or null when it is not part of the catalogue any more.
   */
  static findGrantingTrophy(trophyState, grantingTrophy) {
    if (!grantingTrophy) return null;
    return (trophyState?.trophies ?? []).find(
      (candidate) => candidate.setId === grantingTrophy.setId && candidate.name === grantingTrophy.name
    ) ?? null;
  }

  /**
   * Selects one icon in the form (a live preview, saved with the form).
   *
   * @param {string} file - Icon path (`''` clears the avatar).
   * @returns {void}
   */
  async selectIcon(file) {
    if (this.isSaving) return;
    this.selectedIcon = typeof file === 'string' ? file : '';
    // Clicking a tile settles the choice: the legacy avatar of an older save is no longer "current",
    // so the picker shows the clicked tile as the selection ("Aucune" included, which then saves
    // an avatar-less profile).
    this.hasLegacyAvatar = false;
    this.syncIconTiles();
    // The preview mirrors what the save will store: the picked icon replaces the legacy URL (`photo`)
    // of an older save, so choosing "no icon" clears the displayed avatar right away.
    this.renderIdentity({
      ...this.profile,
      name: this.profile?.name ?? '',
      icon: this.selectedIcon,
      photo: '',
    });
    this.log(`Avatar icon selected: ${this.selectedIcon === '' ? 'none' : this.selectedIcon}.`);

    this.isSaving = true;
    this.setIconFeedback(null);
    try {
      const next = await profileManager.setIdentity({ icon: this.selectedIcon });
      this.profile = next;
      this.renderIdentity(next);
      this.renderIconPicker();
      this.closeIconPicker();
      this.setFeedback('profile.saved', 'info');
      Toast.success('profile.saved');
      // The level depends on whether a custom name is set: an icon change must not leave it stale.
      if (this.trophyState) void this.reload();
    } catch (error) {
      console.error('[ProfileView] The avatar could not be saved.', error);
      const key = getProfileErrorMessageKey(error);
      this.setIconFeedback(key, 'error');
      Toast.error(key);
    } finally {
      this.isSaving = false;
    }
  }

  /**
   * Marks the selected avatar on every grid that shows the catalogue.
   *
   * @returns {void}
   */
  syncIconTiles() {
    [this.iconGrid, this.iconShopGrid].forEach((grid) => {
      grid?.querySelectorAll('[data-profile-icon]').forEach((button) => {
        button.setAttribute('aria-checked', String(this.isIconChecked(button.dataset.profileIcon)));
      });
    });
  }

  /**
   * Renders the level, its bar and the XP line.
   *
   * @param {object} level - Value returned by `TrophyManager.resolveLevel()`.
   * @returns {void}
   */
  renderLevel(level) {
    const percent = truncatePercent(level.progress ?? 0);
    this.levelElement.textContent = String(level.level);
    this.xpFill.style.width = `${percent}%`;
    this.xpFill.setAttribute('role', 'progressbar');
    this.xpFill.setAttribute('aria-valuemin', '0');
    this.xpFill.setAttribute('aria-valuemax', '100');
    this.xpFill.setAttribute('aria-valuenow', String(percent));
    this.xpFill.setAttribute('aria-label', i18n.t('profile.level.label', { level: level.level }));

    if (this.xpTextElement) {
      const current = Math.max(0, level.experience - level.levelStart);
      this.xpTextElement.textContent = i18n.t('profile.level.progress', {
        current,
        required: level.required,
        next: level.level + 1,
        experience: level.experience,
      });
    }
  }

  /**
   * Renders the pinned trophies as a single row of clickable tiles.
   *
   * @param {object} trophyState - Value returned by `TrophyManager.evaluate()`.
   * @param {object} profile - Stored profile.
   * @returns {void}
   */
  async renderFeatured(trophyState, profile) {
    const byId = new Map(trophyState.trophies.map((trophy) => [trophy.id, trophy]));
    const pinned = (profile.featured ?? [])
      .map((id) => byId.get(id))
      .filter((trophy) => Boolean(trophy));
    const slotState = await featureManager.getSlotState(PROFILE_SLOT_KINDS.FEATURED);
    // Same grid as the favourites: every slot on one row, as small as the row needs.
    this.featuredElement.style.setProperty('--featured-columns', String(Math.max(slotState.max, 1)));
    // Every slot is always drawn: the owned ones are either a trophy or an empty slot the player
    // can fill, the others carry their price and can be bought one after the other.
    const slots = Math.max(slotState.owned, pinned.length);

    this.featuredElement.textContent = '';
    for (let index = 0; index < slots; index += 1) {
      const trophy = pinned[index];
      this.featuredElement.appendChild(trophy
        ? this.buildTrophyTile(trophy, index)
        : this.buildEmptySlotTile(PROFILE_SLOT_KINDS.FEATURED, index + 1, index));
    }
    this.renderLockedSlots(this.featuredElement, slotState, slots, PROFILE_SLOT_KINDS.FEATURED);

    if (this.featuredCountElement) {
      this.featuredCountElement.textContent = i18n.t('profile.featured.count', {
        count: pinned.length,
        max: slotState.owned,
      });
    }
    if (this.featuredHelpElement) {
      this.featuredHelpElement.textContent = i18n.t('profile.featured.help', {
        max: slotState.owned,
      });
    }
    if (this.featuredEmptyElement) {
      // Slots are always visible now: the empty state would only repeat them.
      this.featuredEmptyElement.hidden = true;
    }
  }

  /**
   * Appends the slots the account does not own yet.
   *
   * Only the NEXT slot is purchasable (the prices are a ladder); the following ones are drawn as
   * locked slots with their price, so the player sees what the list can become.
   *
   * @param {HTMLElement} container - Strip receiving the tiles.
   * @param {{owned: number, max: number, next: object|null, prices: Record<number, number>}} slotState
   *   Value returned by `FeatureManager.getSlotState()`.
   * @param {number} start - First slot to draw (the owned count).
   * @param {string} kind - `PROFILE_SLOT_KINDS` member.
   * @returns {void}
   */
  renderLockedSlots(container, slotState, start, kind) {
    for (let slot = start + 1; slot <= slotState.max; slot += 1) {
      const price = slotState.prices[slot];
      if (!Number.isInteger(price) || price < 0) continue;
      const purchasable = slotState.next?.slot === slot;
      container.appendChild(this.buildLockedSlotTile(kind, slot, price, purchasable, slot - 1));
    }
  }

  /**
   * Builds an EMPTY owned slot: clicking it opens the picker of trophies or cards.
   *
   * @param {string} kind - `PROFILE_SLOT_KINDS` member.
   * @param {number} slot - Slot number (1-based).
   * @param {number} index - Position in the strip.
   * @returns {HTMLLIElement} The tile.
   */
  buildEmptySlotTile(kind, slot, index) {
    const label = i18n.t(
      kind === PROFILE_SLOT_KINDS.FAVORITES
        ? 'profile.slots.pick.favorites'
        : 'profile.slots.pick.featured'
    );
    const item = document.createElement('li');
    item.className = 'profile__tile profile__tile--slot';
    item.style.setProperty('--tile-index', String(index));

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'profile__tile-open profile__tile-slot-empty';
    button.dataset.profileSlotPick = kind;
    button.setAttribute('aria-label', label);
    button.title = label;

    const plus = document.createElement('span');
    plus.className = 'profile__tile-slot-plus';
    plus.textContent = '+';
    plus.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.className = 'profile__tile-slot-label';
    text.textContent = i18n.t('profile.slots.label', { slot });

    button.append(plus, text);
    item.appendChild(button);
    return item;
  }

  /**
   * Builds a slot that is not owned yet, with its price.
   *
   * @param {string} kind - `PROFILE_SLOT_KINDS` member.
   * @param {number} slot - Slot number (1-based).
   * @param {number} price - Price in Sparks.
   * @param {boolean} purchasable - True for the next slot of the ladder only.
   * @param {number} index - Position in the strip.
   * @returns {HTMLLIElement} The tile.
   */
  buildLockedSlotTile(kind, slot, price, purchasable, index) {
    const label = purchasable
      ? i18n.t(
          kind === PROFILE_SLOT_KINDS.FAVORITES
            ? 'profile.slots.buy.favoritesAria'
            : 'profile.slots.buy.featuredAria',
          { slot, price }
        )
      : i18n.t('profile.slots.locked', { slot });

    const item = document.createElement('li');
    item.className = 'profile__tile profile__tile--slot profile__tile--slot-locked';
    item.style.setProperty('--tile-index', String(index));

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'profile__tile-open profile__tile-slot-locked';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.disabled = !purchasable;
    if (purchasable) button.dataset.profileSlotBuy = kind;

    const name = document.createElement('span');
    name.className = 'profile__tile-slot-label';
    name.textContent = i18n.t('profile.slots.label', { slot });

    const lock = document.createElement('span');
    lock.className = 'profile__tile-slot-lock';
    lock.textContent = '🔒';
    lock.setAttribute('aria-hidden', 'true');

    const priceElement = document.createElement('span');
    priceElement.className = 'profile__tile-buy-price';
    const coin = document.createElement('img');
    coin.className = 'profile-card-panel__price-icon';
    coin.src = 'assets/img/sparks.png';
    coin.alt = '';
    coin.setAttribute('aria-hidden', 'true');
    const value = document.createElement('span');
    value.textContent = String(price);
    priceElement.append(coin, value);

    button.append(lock, name, priceElement);
    item.appendChild(button);
    return item;
  }

  /**
   * Opens the shared purchase dialog for the next slot of one list.
   *
   * @param {string} kind - `PROFILE_SLOT_KINDS` member.
   * @returns {Promise<void>} Resolves once the dialog is displayed.
   */
  async openSlotPurchase(kind) {
    try {
      await slotPurchaseModal.open({
        kind,
        onPurchased: () => {
          if (this.isInitialized && !this.isLoading) void this.reload();
        },
      });
    } catch (error) {
      console.error('[ProfileView] The slot purchase could not be opened.', error);
      Toast.error('profile.card.buy.error');
    }
  }

  /**
   * Opens the picker filling one empty owned slot.
   *
   * `featured` offers the unlocked trophies that are not pinned yet, `favorites` the owned cards
   * that are not favourites. The choice is applied through the same `ProfileManager` calls the
   * catalogue pages use, so the limits are still enforced in one place.
   *
   * @param {string} kind - `PROFILE_SLOT_KINDS` member.
   * @returns {void}
   */
  openSlotPicker(kind) {
    if (!this.profile || !this.modal || !this.modalBody || !this.modalTitle) return;
    // Cards (favourites and wishlist) get the searchable picker; trophies keep the plain list.
    if (kind === PROFILE_SLOT_KINDS.FAVORITES || kind === 'wishlist') {
      this.openCardPicker(kind === 'wishlist' ? 'wishlist' : 'favorites');
      return;
    }
    const normalized = kind === PROFILE_SLOT_KINDS.FAVORITES
      ? PROFILE_SLOT_KINDS.FAVORITES
      : PROFILE_SLOT_KINDS.FEATURED;
    const isFavorites = normalized === PROFILE_SLOT_KINDS.FAVORITES;
    this.modalTitle.textContent = i18n.t(
      isFavorites ? 'profile.slots.pick.favoritesTitle' : 'profile.slots.pick.featuredTitle'
    );
    this.modalBody.textContent = '';

    const list = document.createElement('ul');
    list.className = 'profile-picker';

    if (isFavorites) {
      const favorites = new Set(this.profile.favorites ?? []);
      const entries = Array.from(this.entriesByKey.values())
        .filter((entry) => entry?.owned && entry.card && !favorites.has(entry.key))
        .sort((a, b) => a.card.getName(cardLanguage.getLang()).localeCompare(b.card.getName(cardLanguage.getLang())));
      entries.forEach((entry) => {
        const name = entry.card.getName(cardLanguage.getLang());
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'profile-picker__choice';
        button.dataset.profileSlotChoice = 'card';
        button.dataset.profileSlotValue = entry.key;
        button.setAttribute('aria-label', name);
        button.title = name;

        const image = createCardVisual(entry.card, {
          className: 'profile-picker__image',
          alt: '',
          ariaHidden: true,
          loading: 'lazy',
          decoding: 'async',
        });

        const label = document.createElement('span');
        label.className = 'profile-picker__label';
        label.textContent = name;

        button.append(image, label);
        item.appendChild(button);
        list.appendChild(item);
      });
    } else {
      const pinned = new Set(this.profile.featured ?? []);
      const trophies = (this.trophyState?.trophies ?? [])
        .filter((trophy) => trophy.unlocked && !pinned.has(trophy.id));
      trophies.forEach((trophy) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'profile-picker__choice profile-picker__choice--trophy';
        button.dataset.profileSlotChoice = 'trophy';
        button.dataset.profileSlotValue = trophy.id;
        const name = TrophyDetail.trophyTitle(trophy);
        button.setAttribute('aria-label', name);
        button.title = name;

        const medal = TrophyDetail.buildMedal(trophy);
        if (medal) button.appendChild(medal);

        const label = document.createElement('span');
        label.className = 'profile-picker__label';
        label.textContent = name;
        button.appendChild(label);
        item.appendChild(button);
        list.appendChild(item);
      });
    }

    if (list.children.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'profile-picker__empty';
      empty.textContent = i18n.t(
        isFavorites ? 'profile.slots.pick.noCard' : 'profile.slots.pick.noTrophy'
      );
      this.modalBody.appendChild(empty);
    } else {
      this.modalBody.appendChild(list);
    }
    this.openModal(`slot-picker:${normalized}`);
  }

  /**
   * Opens the searchable picker of a card list (favourites or wishlist).
   *
   * The favourites only offer OWNED cards that are not favourites yet. The wishlist offers every
   * other card of the catalogue, with the three one-click filters the operator asked for: not owned
   * (the default), owned, or all. Both lists share the same search field.
   *
   * @param {'favorites'|'wishlist'} target - List the chosen card is added to.
   * @returns {void}
   */
  openCardPicker(target) {
    if (!this.profile || !this.modal || !this.modalBody || !this.modalTitle) return;
    const isWishlist = target === 'wishlist';
    this.modalTitle.textContent = i18n.t(
      isWishlist ? 'profile.wishlist.add' : 'profile.slots.pick.favoritesTitle'
    );
    this.modalBody.textContent = '';

    const excluded = isWishlist
      ? new Set(this.wishlist ?? [])
      : new Set(this.profile.favorites ?? []);

    const toolbar = document.createElement('div');
    toolbar.className = 'profile-picker-toolbar';

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'field__input profile-picker__search';
    search.placeholder = i18n.t('profile.picker.search');
    search.setAttribute('aria-label', i18n.t('profile.picker.search'));
    search.autocomplete = 'off';
    search.spellcheck = false;
    toolbar.appendChild(search);

    /** @type {{value: string}} Active filter of the wishlist picker. */
    const filters = { value: isWishlist ? 'missing' : 'owned' };
    /** @type {HTMLButtonElement[]} Filter buttons, kept to repaint their active state. */
    const filterButtons = [];
    if (isWishlist) {
      const row = document.createElement('div');
      row.className = 'profile-picker__filters';
      [
        ['all', 'profile.wishlist.filter.all'],
        ['missing', 'profile.wishlist.filter.missing'],
        ['owned', 'profile.wishlist.filter.owned'],
      ].forEach(([value, key]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'profile-picker__filter';
        button.dataset.profilePickerFilter = value;
        button.textContent = i18n.t(key);
        row.appendChild(button);
        filterButtons.push(button);
      });
      toolbar.appendChild(row);
    }

    const list = document.createElement('ul');
    list.className = 'profile-picker';
    const empty = document.createElement('p');
    empty.className = 'profile-picker__empty';
    empty.textContent = i18n.t('profile.picker.empty');
    empty.hidden = true;

    // Rebuilt in place on every keystroke and every filter click: the catalogue is read once from
    // `entriesByKey`, the two predicates only decide what stays visible.
    const draw = () => {
      filterButtons.forEach((button) => {
        const active = button.dataset.profilePickerFilter === filters.value;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', String(active));
      });
      const query = search.value.trim().toLowerCase();
      const entries = Array.from(this.entriesByKey.values())
        .filter((entry) => entry?.card && !excluded.has(entry.key))
        // A promo card is never tradable, so it can never be a meaningful wish either: the picker
        // does not offer it at all (the favourites keep them, they are displayable).
        .filter((entry) => !(isWishlist && entry.promo === true))
        .filter((entry) => {
          if (!isWishlist) return entry.owned === true;
          if (filters.value === 'owned') return entry.owned === true;
          if (filters.value === 'missing') return entry.owned !== true;
          return true;
        })
        .filter((entry) => query === ''
          || entry.card.getName(cardLanguage.getLang()).toLowerCase().includes(query))
        .sort((a, b) => a.card.getName(cardLanguage.getLang())
          .localeCompare(b.card.getName(cardLanguage.getLang())));

      list.textContent = '';
      entries.forEach((entry) => {
        const name = entry.card.getName(cardLanguage.getLang());
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'profile-picker__choice';
        button.dataset.profileSlotChoice = 'card';
        button.dataset.profileSlotValue = entry.key;
        button.dataset.profileSlotTarget = isWishlist ? 'wishlist' : 'favorites';
        if (isWishlist && entry.owned !== true) button.classList.add('is-unowned');
        button.setAttribute('aria-label', name);
        button.title = name;

        button.appendChild(createCardVisual(entry.card, {
          className: 'profile-picker__image',
          alt: '',
          ariaHidden: true,
          loading: 'lazy',
          decoding: 'async',
        }));

        const label = document.createElement('span');
        label.className = 'profile-picker__label';
        label.textContent = name;

        button.appendChild(label);
        item.appendChild(button);
        list.appendChild(item);
      });
      empty.hidden = entries.length > 0;
    };

    search.addEventListener('input', draw);
    filterButtons.forEach((button) => {
      button.addEventListener('click', () => {
        filters.value = button.dataset.profilePickerFilter;
        draw();
      });
    });

    this.modalBody.append(toolbar, list, empty);
    draw();
    this.openModal(`card-picker:${target}`);
  }

  /**
   * Fills an empty slot with the chosen trophy or card.
   *
   * @param {string} kind - `trophy` or `card`.
   * @param {string} value - Trophy id or collection key.
   * @param {'favorites'|'wishlist'} [target='favorites'] - Card list the choice belongs to.
   * @returns {Promise<void>} Resolves once the choice is stored (or the failure reported).
   */
  async applySlotChoice(kind, value, target = 'favorites') {
    if (!this.profile || typeof value !== 'string' || value === '') return;
    try {
      if (kind === 'trophy') {
        const featured = new Set(this.profile.featured ?? []);
        if (featured.has(value)) return;
        const result = await profileManager.toggleFeatured(value);
        this.profile = { ...this.profile, featured: result.featured };
        await this.renderFeatured(this.trophyState, this.profile);
        Toast.success('profile.featured.pinned');
      } else if (kind === 'card' && target === 'wishlist') {
        const wishes = new Set(this.wishlist ?? []);
        if (wishes.has(value)) return;
        await wishlistManager.add(value);
        this.wishlist = await wishlistManager.getCards();
        this.renderWishlist();
        Toast.success('profile.wishlist.added');
      } else if (kind === 'card') {
        const favorites = new Set(this.profile.favorites ?? []);
        if (favorites.has(value)) return;
        const { favorites: next } = await profileManager.toggleFavorite(value);
        this.profile = { ...this.profile, favorites: next };
        await this.renderFavorites(this.profile);
        void this.renderProfileCard();
        Toast.success('profile.favorites.added');
      } else {
        return;
      }
      this.closeDetail();
    } catch (error) {
      console.error('[ProfileView] The slot could not be filled.', error);
      Toast.error(getProfileErrorMessageKey(error));
    }
  }

  /**
   * Builds one pinned-trophy tile: a button that opens its detail, plus the unpin icon on top-right.
   *
   * @param {object} trophy - Trophy state.
   * @param {number} index - Position in the row (drives the staggered entry animation).
   * @returns {HTMLLIElement} The tile.
   */
  buildTrophyTile(trophy, index) {
    const item = document.createElement('li');
    item.className = 'profile__tile profile__tile--trophy';
    item.dataset.rarity = trophy.rarity;
    item.dataset.unlocked = String(trophy.unlocked);
    item.style.setProperty('--tile-index', String(index));

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'profile__tile-open';
    open.dataset.trophyOpen = trophy.id;
    open.setAttribute('aria-label', TrophyDetail.trophyTitle(trophy));

    const medal = TrophyDetail.buildMedal(trophy);
    if (medal) open.appendChild(medal);
    open.appendChild(TrophyDetail.buildRarityBadge(trophy));

    const title = document.createElement('span');
    title.className = 'profile__tile-title';
    title.textContent = TrophyDetail.trophyTitle(trophy);
    open.appendChild(title);

    item.appendChild(open);
    item.appendChild(TrophyDetail.buildIconButton({
      className: 'profile__tile-action',
      datasetKey: 'trophyUnpin',
      value: trophy.id,
      icon: TROPHY_UNPIN_ICON,
      label: i18n.t('profile.featured.unpin'),
    }));

    return item;
  }

  /**
   * Renders the favourite cards as a grid that never needs scrolling.
   *
   * A favourite whose card cannot be resolved any more (extension rebalanced, orphan row) is still
   * listed with its raw key: hiding it would leave a pin the player could never get rid of.
   *
   * @param {object} profile - Stored profile.
   * @returns {Promise<void>} Resolves once the grid is rendered.
   */
  async renderFavorites(profile) {
    if (!profile) return;
    const [limits, slotState] = await Promise.all([
      profileManager.getLimits(),
      featureManager.getSlotState(PROFILE_SLOT_KINDS.FAVORITES),
    ]);
    const favorites = Array.isArray(profile.favorites) ? profile.favorites : [];

    // The grid has exactly one column per slot the list can ever have: every card and every empty
    // or locked slot stays on one row, with no horizontal scrolling.
    this.favoritesElement.style.setProperty(
      '--favorite-columns',
      String(Math.max(slotState.max, limits.maxFavorites, 1))
    );

    if (this.favoritesCountElement) {
      this.favoritesCountElement.textContent = i18n.t('profile.favorites.count', {
        count: favorites.length,
        max: limits.maxFavorites,
      });
    }
    if (this.favoritesEmptyElement) {
      this.favoritesEmptyElement.hidden = favorites.length > 0;
      this.favoritesEmptyElement.textContent = i18n.t('profile.favorites.empty', { max: limits.maxFavorites });
    }

    this.favoritesElement.textContent = '';
    const slots = Math.max(slotState.owned, favorites.length);
    for (let index = 0; index < slots; index += 1) {
      const key = favorites[index];
      if (key) {
        this.favoritesElement.appendChild(this.buildCardTile(key, this.entriesByKey.get(key), index));
      } else {
        this.favoritesElement.appendChild(
          this.buildEmptySlotTile(PROFILE_SLOT_KINDS.FAVORITES, index + 1, index)
        );
      }
    }
    this.renderLockedSlots(this.favoritesElement, slotState, slots, PROFILE_SLOT_KINDS.FAVORITES);
    if (this.favoritesEmptyElement) this.favoritesEmptyElement.hidden = true;
  }

  /**
   * Renders the wishlist: the cards the player hopes to receive, in the order they were added.
   *
   * The list is shown as the same grid as the favourites, one step wider: ten cards on one row on
   * a wide screen, two rows of five on a phone. A wish the catalogue no longer holds keeps its raw
   * key instead of disappearing.
   *
   * @returns {void}
   */
  renderWishlist() {
    if (!this.wishlistElement) return;
    const keys = Array.isArray(this.wishlist) ? this.wishlist : [];
    if (this.wishlistCountElement) {
      this.wishlistCountElement.textContent = i18n.t('profile.wishlist.count', {
        count: keys.length,
        max: WISHLIST_MAX,
      });
    }
    if (this.wishlistEmptyElement) {
      this.wishlistEmptyElement.hidden = keys.length > 0;
      this.wishlistEmptyElement.textContent = i18n.t('profile.wishlist.empty', { max: WISHLIST_MAX });
    }

    this.wishlistElement.textContent = '';
    keys.forEach((key, index) => {
      const entry = this.entriesByKey.get(key);
      this.wishlistElement.appendChild(this.buildCardTile(key, entry, index, {
        action: 'wishlistOpen',
        removeAction: 'wishlistRemove',
        // A wish the player does not own yet is shown in black and white, like a missing card of
        // the collection: the colour is what says "you have it".
        monochrome: entry?.owned !== true,
      }));
    });
    if (keys.length < WISHLIST_MAX) {
      this.wishlistElement.appendChild(this.buildWishlistAddTile(keys.length));
    }
  }

  /**
   * Builds the "add a wish" tile that closes the wishlist strip.
   *
   * @param {number} index - Position in the grid (drives the staggered entry animation).
   * @returns {HTMLLIElement} The tile.
   */
  buildWishlistAddTile(index) {
    const label = i18n.t('profile.wishlist.add');
    const item = document.createElement('li');
    item.className = 'profile__tile profile__tile--slot';
    item.style.setProperty('--tile-index', String(index));

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'profile__tile-open profile__tile-slot-empty';
    button.dataset.profileSlotPick = 'wishlist';
    button.setAttribute('aria-label', label);
    button.title = label;

    const plus = document.createElement('span');
    plus.className = 'profile__tile-slot-plus';
    plus.textContent = '+';
    plus.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.className = 'profile__tile-slot-label';
    text.textContent = i18n.t('profile.wishlist.addShort');

    button.append(plus, text);
    item.appendChild(button);
    return item;
  }

  /**
   * Builds one favourite tile: a button showing the illustration only, which opens the card detail.
   *
   * The name is deliberately NOT displayed (the panel must fit on one screen); it stays the
   * accessible name of the button and is spelled out in the detail modal.
   *
   * @param {string} key - Collection key.
   * @param {object|undefined} entry - Collection entry, when the card still exists.
   * @param {number} index - Position in the grid (drives the staggered entry animation).
   * @param {{action?: string, removeAction?: string, monochrome?: boolean}} [options] - `data-*`
   *   flag the tile carries: `favoriteOpen` (the default) or `wishlistOpen`; `removeAction` adds
   *   the floating unpin button under that `data-*` flag (the wishlist uses `wishlistRemove`);
   *   `monochrome` paints the illustration in black and white (an unowned wish).
   * @returns {HTMLLIElement} The tile.
   */
  buildCardTile(key, entry, index, { action = 'favoriteOpen', removeAction = '', monochrome = false } = {}) {
    const card = entry?.card ?? null;
    const name = card ? card.getName(cardLanguage.getLang()) : key;

    const item = document.createElement('li');
    item.className = 'profile__tile profile__tile--card';
    if (monochrome) item.classList.add('profile__tile--unowned');
    item.style.setProperty('--tile-index', String(index));
    if (card) {
      item.dataset.rarity = String(card.rarity);
      applyCardGlow(item, card);
    }

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'profile__tile-open';
    open.dataset[action] = key;
    open.setAttribute('aria-label', name);
    open.title = name;

    if (card) {
      const image = createCardVisual(card, {
        className: 'profile__tile-image',
        alt: '',
        ariaHidden: true,
        // A real printing, like a collection tile: the favourite strip shows the whole card, not
        // a textless thumbnail.
        loading: 'lazy',
        decoding: 'async',
      });
      if (image instanceof HTMLImageElement) {
        image.addEventListener('error', () => {
          console.warn(`[ProfileView] Favourite illustration not found for "${key}": ${image.src}`);
          image.hidden = true;
        });
      }
      open.appendChild(image);
    }

    item.appendChild(open);
    if (removeAction !== '') {
      item.appendChild(TrophyDetail.buildIconButton({
        className: 'profile__tile-action',
        datasetKey: removeAction,
        value: key,
        icon: TROPHY_UNPIN_ICON,
        label: i18n.t('profile.wishlist.remove'),
      }));
    }
    return item;
  }

  /**
   * Renders the player CARD: the account itself, drawn as a trading card.
   *
   * Everything the card shows is read from the account on every render (`ProfileCardManager`), so
   * the panel can never drift from the identity, the pins and the collection around it. The card is
   * built once (`ensureProfileCard`) and only UPDATED afterwards: keeping the same component is
   * what lets the player's layout choice survive a reload of the page (an opening, a new language),
   * and what keeps the shadow tree out of the DOM churn of every other panel.
   *
   * @returns {Promise<void>} Resolves once the card is displayed.
   */
  async renderProfileCard() {
    if (!this.profile || !this.cardStage) return;
    try {
      const model = await profileCardManager.build({
        profile: this.profile,
        trophyState: this.trophyState,
        collection: this.collection,
        entriesByKey: this.entriesByKey,
        preferences: this.cardPreferences,
      });
      this.lastCardModel = model;
      this.cardLayout = this.resolveCardLayout(model.layout);
      this.ensureProfileCard();
      this.profileCard.setLayout(this.cardLayout);
      await this.profileCard.render(model);
      this.renderCardRarity(model);
      this.renderCardRarities(model);
      this.renderColorChoosers(model);
      this.renderIconOptions(model);
      this.renderCardBackgrounds(model);
      this.renderCardLayoutPrice();
    } catch (error) {
      console.error('[ProfileView] The profile card could not be built.', error);
      this.setCardFeedback('profile.card.error.load', 'error');
    }
  }

  /**
   * Creates the card component on first use.
   *
   * The component owns a shadow root: creating it lazily keeps the page light for a player who
   * never opens the profile, and creating it only ONCE is what makes the enlargement a move of the
   * same element rather than a second card.
   *
   * @returns {void}
   */
  ensureProfileCard() {
    if (this.profileCard || !this.cardStage || !this.cardHost) return;
    this.cardStageHome = this.cardStage.parentElement ?? null;
    // The STAGE is moved, never rebuilt, when the card is enlarged: one controller follows the card
    // into the modal instead of a second one being attached there. The tilt is attached to the
    // inner host (the exact card footprint), not to the stage, so the wide strip and its shadow do
    // not rotate with the card.
    attachCardTilt(this.cardHost);
    this.profileCard = new ProfileCard(this.cardHost, {
      onLayoutChange: (layout) => this.syncCardLayoutButtons(layout),
    });
    this.profileCard.setLayout(this.cardLayout);
    this.syncCardLayoutButtons(this.cardLayout);
    this.log('Profile card component created.');
  }

  /**
   * Renders the line under the card: the rarity reached, then the next one as a goal.
   *
   * The thresholds live in `settings/config.json` (section `profileCard`), so the line is also what
   * tells the player how far the card still has to grow.
   *
   * @param {object} model - Card model built by `ProfileCardManager`.
   * @returns {void}
   */
  renderCardRarity(model) {
    if (!this.cardRarityElement) return;
    const translate = (key) => i18n.t(key);
    const label = getRarityLabel(model.rarity, translate);
    this.cardRarityElement.textContent = [
      i18n.t('profile.card.rarity', { rarity: label }),
      i18n.t('profile.card.trophies', { count: model.trophyCount }),
    ].join(' · ');

    const next = ProfileCardManager.findNextRarity(
      model.thresholds,
      model.rarity,
      model.trophyCount,
      model.showRarityBeforeUnlock
    );
    const goal = document.createElement('span');
    goal.className = 'profile-card-panel__goal';
    goal.textContent = next
      ? i18n.t('profile.card.next', {
          count: next.count,
          rarity: getRarityLabel(next.rarity, translate),
        })
      : i18n.t('profile.card.max');
    this.cardRarityElement.appendChild(document.createElement('br'));
    this.cardRarityElement.appendChild(goal);
    this.cardRarityElement.dataset.rarity = String(model.rarity);
  }

  /**
   * Resolves the layout the card may actually wear.
   *
   * Full Art is a FEATURE (`FeatureManager`): a stored preference that has not been paid for (a save
   * written by another version, or a purchase removed from the configuration) falls back to the
   * free layout instead of granting a paid one.
   *
   * @param {string} layout - Stored layout.
   * @returns {string} The layout to display.
   */
  resolveCardLayout(layout) {
    if (layout === PROFILE_CARD_LAYOUTS.FULL_ART && !this.fullArtOwned) {
      return PROFILE_CARD_DEFAULT_LAYOUT;
    }
    return PROFILE_CARD_LAYOUT_ORDER.includes(layout) ? layout : PROFILE_CARD_DEFAULT_LAYOUT;
  }

  /**
   * Reacts to a click on the layout switch.
   *
   * A locked layout does NOT switch and does not buy: it opens the confirmation, and the switch only
   * moves on a LATER click, once the feature is owned.
   *
   * @param {string} layout - Layout of the clicked button.
   * @returns {void}
   */
  handleCardLayoutClick(layout) {
    if (layout === PROFILE_CARD_LAYOUTS.FULL_ART && !this.fullArtOwned) {
      void this.openBuyModal(FEATURES.CARD_LAYOUT_FULL_ART);
      return;
    }
    this.setCardLayout(layout);
  }

  /**
   * Applies one layout to the card ("Normale" or "Full Art") and remembers it.
   *
   * @param {string} layout - Layout name, one of `PROFILE_CARD_LAYOUT_ORDER`.
   * @returns {void}
   */
  setCardLayout(layout) {
    const next = this.resolveCardLayout(layout);
    this.cardLayout = next;
    this.cardPreferences = { ...this.cardPreferences, layout: next };
    this.profileCard?.setLayout(next);
    this.syncCardLayoutButtons(next);
    void profileCardManager.savePreferences({ layout: next }).catch((error) => {
      console.error('[ProfileView] The card layout could not be saved.', error);
      this.setCardFeedback('profile.card.error.load', 'error');
    });
  }

  /**
   * Reads the label of a purchasable feature.
   *
   * @param {string} id - Feature identifier.
   * @returns {string} The translated name (the identifier itself when it has no entry yet).
   */
  static featureLabel(id) {
    const key = FEATURE_LABEL_KEYS[id];
    return key ? i18n.t(key) : id;
  }

  /**
   * Marks the Full Art button as a price tag while the feature is not owned.
   *
   * @returns {void}
   */
  renderCardLayoutPrice() {
    if (!this.cardFullArtButton) return;
    const locked = !this.fullArtOwned;
    this.cardFullArtButton.dataset.locked = String(locked);
    this.cardLockElement.hidden = !locked;
    this.cardPriceElement.hidden = !locked;
    this.cardPriceValueElement.textContent = String(this.fullArtPrice);
    this.cardFullArtButton.setAttribute(
      'aria-label',
      locked
        ? i18n.t('profile.card.layout.locked', { price: this.fullArtPrice })
        : i18n.t('profile.card.layout.fullart')
    );
  }

  /**
   * Builds the rarity picker of the card.
   *
   * One option per VISIBLE card rarity: the unlocked ones are selectable and show their symbol and
   * name, the locked ones are disabled and show the trophy medal with the count the account has
   * against the count the threshold asks for, in the colour of a refusal. A locked rarity marked
   * `showRarityBeforeUnlock: false` is absent until it is unlocked. The picker is therefore also
   * the list of the rarities the card can still grow into.
   *
   * @param {object} model - Card model built by `ProfileCardManager`.
   * @returns {void}
   */
  renderCardRarities(model) {
    if (!this.cardRaritiesElement) return;
    const translate = (key) => i18n.t(key);
    this.cardRaritiesElement.textContent = '';

    (model?.rarities ?? []).forEach((entry) => {
      const rarity = PROFILE_CARD_RARITIES[entry.rarity] ?? PROFILE_CARD_RARITIES[1];
      const label = getRarityLabel(entry.rarity, translate);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'profile-card-panel__rarity';
      button.dataset.profileCardRarityOption = String(entry.rarity);
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(entry.worn));
      button.disabled = !entry.unlocked;
      button.setAttribute(
        'aria-label',
        entry.unlocked
          ? label
          : i18n.t('profile.card.rarity.lockedLabel', {
              rarity: label,
              count: entry.count,
              required: entry.required,
            })
      );
      button.title = button.getAttribute('aria-label');

      const symbol = document.createElement('span');
      symbol.className = 'profile-card-panel__rarity-symbol';
      // The symbol is the one the custom card builder gives that rarity (shipped: 👑 for the
      // legendary one), so the choice shows the very symbol the card will wear. The constant of
      // `ProfileCard` is only the fallback of a configuration that cannot be read.
      symbol.textContent = getRarityAppearance(entry.rarity).symbol || rarity.symbol;
      symbol.setAttribute('aria-hidden', 'true');
      button.appendChild(symbol);

      const name = document.createElement('span');
      name.className = 'profile-card-panel__rarity-name';
      name.textContent = label;
      button.appendChild(name);

      if (!entry.unlocked) {
        const count = document.createElement('span');
        count.className = 'profile-card-panel__rarity-count';
        const medal = document.createElement('img');
        medal.className = 'profile-card-panel__rarity-medal';
        medal.src = DEFAULT_TROPHY_ICON;
        medal.alt = '';
        medal.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = `${entry.count} / ${entry.required}`;
        count.append(medal, text);
        button.appendChild(count);
      }

      this.cardRaritiesElement.appendChild(button);
    });
  }

  /**
   * Fills the three avatar sections of the panel: each chooser names the setting it wears.
   *
   * The panel shows what is worn and the dialog behind each button carries the options.
   *
   * @param {object} model - Card model built by `ProfileCardManager`.
   * @returns {void}
   */
  renderIconOptions(model) {
    Object.entries(ICON_SECTIONS).forEach(([kind, section]) => {
      const button = this.iconSettingsButtons.get(kind);
      const value = button?.querySelector('[data-profile-card-icon-value]');
      if (!button || !value) return;
      const label = i18n.t(section.labelKeys[this.iconWornValue(section, model)]);
      value.textContent = label;
      button.setAttribute('aria-label', i18n.t('profile.card.icon.open', {
        section: i18n.t(section.sectionKey),
        value: label,
      }));
    });
    if (this.iconHelpElement) this.iconHelpElement.textContent = i18n.t('profile.card.icon.help');
    // A purchase happens behind the open dialog: the setting it unlocked has to move to the first
    // strip without the player closing and reopening it.
    if (!this.iconSettingsModal?.hidden) this.renderIconSettings();
  }

  /**
   * Opens the settings of one avatar section.
   *
   * @param {'size'|'align'|'shape'} kind - Section the panel button asked for.
   * @returns {void}
   */
  openIconSettings(kind) {
    if (!this.iconSettingsModal) return;
    this.pendingIconSection = Object.prototype.hasOwnProperty.call(ICON_SECTIONS, kind)
      ? kind
      : 'size';
    this.renderIconSettings();
    this.iconSettingsModal.hidden = false;
    this.iconSettingsModal.classList.remove('is-opening');
    void this.iconSettingsModal.offsetWidth;
    this.iconSettingsModal.classList.add('is-opening');
    this.log(`Avatar settings opened (${this.pendingIconSection}).`);
  }

  /**
   * Closes the avatar settings.
   *
   * @returns {void}
   */
  closeIconSettings() {
    if (!this.iconSettingsModal || this.iconSettingsModal.hidden) return;
    this.iconSettingsModal.hidden = true;
    this.iconSettingsModal.classList.remove('is-opening');
  }

  /**
   * Fills the two strips of the open dialog: the owned settings, then the ones still to buy.
   *
   * The same two strips as the colour picker, so a choice is offered the same way everywhere: an
   * owned option wears the selection, a locked one carries its price and opens the confirmation.
   *
   * @returns {void}
   */
  renderIconSettings() {
    const kind = this.pendingIconSection;
    const section = ICON_SECTIONS[kind];
    if (!section || !this.iconSettingsOwned || !this.iconSettingsShop) return;
    if (this.iconSettingsTitle) this.iconSettingsTitle.textContent = i18n.t(section.titleKey);
    this.iconSettingsOwned.textContent = '';
    this.iconSettingsShop.textContent = '';
    if (kind === 'align') {
      // The nine anchors read as a 3 x 3 pad, in reading order, with the owned / locked state
      // carried by each chip (locked ones keep their price and open the purchase).
      const pad = document.createElement('div');
      pad.className = 'profile-card-panel__align-pad';
      pad.setAttribute('role', 'group');
      pad.setAttribute('aria-label', i18n.t(section.sectionKey));
      const order = [
        'topLeft', 'top', 'topRight',
        'left', 'center', 'right',
        'bottomLeft', 'bottom', 'bottomRight',
      ];
      order.forEach((id) => {
        const entry = section.table[id];
        if (!entry) return;
        const owned = entry.featureId === null
          || Object.prototype.hasOwnProperty.call(this.purchases, entry.featureId);
        const chip = this.buildIconChip(section, id, owned);
        chip.classList.add('profile-card-panel__chip--align');
        pad.appendChild(chip);
      });
      this.iconSettingsOwned.appendChild(pad);
      if (this.iconSettingsShopHeading) this.iconSettingsShopHeading.hidden = true;
      if (this.iconSettingsEmpty) this.iconSettingsEmpty.hidden = true;
      return;
    }
    Object.keys(section.table).forEach((id) => {
      const featureId = section.table[id].featureId;
      const owned = featureId === null
        || Object.prototype.hasOwnProperty.call(this.purchases, featureId);
      (owned ? this.iconSettingsOwned : this.iconSettingsShop)
        .appendChild(this.buildIconChip(section, id, owned));
    });
    const shopping = this.iconSettingsShop.childElementCount > 0;
    if (this.iconSettingsShopHeading) this.iconSettingsShopHeading.hidden = !shopping;
    if (this.iconSettingsEmpty) this.iconSettingsEmpty.hidden = shopping;
  }

  /**
   * Builds one chip of the avatar dialog.
   *
   * @param {object} section - Entry of `ICON_SECTIONS`.
   * @param {string} id - Option id (`small`, `topRight`, `heart`...).
   * @param {boolean} owned - True when the option can be worn right now.
   * @returns {HTMLButtonElement} The chip, not yet bound (the dialog reads every click).
   */
  buildIconChip(section, id, owned) {
    const featureId = section.table[id].featureId;
    const selected = this.iconWornValue(section);
    const label = i18n.t(section.labelKeys[id]);
    const price = featureId === null ? 0 : this.featurePrice(featureId);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'profile-card-panel__chip';
    button.dataset[section.datasetKey] = id;
    button.dataset.owned = String(owned);
    button.dataset.selected = String(id === selected);
    button.setAttribute('aria-pressed', String(id === selected));
    button.title = owned ? label : i18n.t('profile.card.icon.locked', { option: label, price });
    button.setAttribute('aria-label', button.title);
    const text = document.createElement('span');
    text.textContent = label;
    button.appendChild(text);
    if (!owned) button.appendChild(ProfileView.buildPriceTag(price));
    return button;
  }

  /**
   * Reads the option one avatar section wears.
   *
   * The card on screen wins: it already resolved the purchases, so a saved setting the player no
   * longer owns reads as the one the card fell back to. The saved preference is the answer before
   * the first card is drawn.
   *
   * @param {object} section - Entry of `ICON_SECTIONS`.
   * @param {object|null} [model] - Card model to read (the last one by default).
   * @returns {string} Option id (`small`, `topRight`, `heart`...).
   */
  iconWornValue(section, model = this.lastCardModel) {
    const worn = model?.[section.field];
    return typeof worn === 'string' && worn !== '' ? worn : this.cardPreferences[section.field];
  }

  /**
   * Reads the price of one purchasable feature from the catalogue loaded with the page.
   *
   * @param {string} id - Feature identifier.
   * @returns {number} The price in Sparks (0 when the catalogue does not declare it).
   */
  featurePrice(id) {
    const price = this.featureCatalog?.[id]?.priceSparks;
    return Number.isInteger(price) && price >= 0 ? price : 0;
  }

  /**
   * Wears one avatar setting, or offers to buy it.
   *
   * @param {'size'|'align'|'shape'} kind - Section the dialog shows.
   * @param {string} value - Option id (`small`, `left`, `round`...).
   * @returns {void}
   */
  handleIconOptionClick(kind, value) {
    const section = ICON_SECTIONS[kind];
    const option = section?.table[value];
    if (!option) return;
    const owned = option.featureId === null
      || Object.prototype.hasOwnProperty.call(this.purchases, option.featureId);
    if (!owned) {
      const labelKey = FEATURE_LABEL_KEYS[option.featureId];
      void this.openBuyModal(option.featureId, {
        type: 'feature',
        label: labelKey ? i18n.t(labelKey) : option.featureId,
        price: this.featurePrice(option.featureId),
      });
      return;
    }
    const field = section.field;
    this.cardPreferences = { ...this.cardPreferences, [field]: value };
    void profileCardManager.savePreferences({ [field]: value }).catch((error) => {
      console.error('[ProfileView] The card option could not be saved.', error);
      this.setCardFeedback('profile.card.error.load', 'error');
    });
    void this.renderProfileCard();
    // A worn setting settles the choice, exactly like an owned colour: the dialog closes.
    this.closeIconSettings();
  }

  /**
   * Handles a click on the frame colour picker of the card.
   *
   * @param {string} id - Colour id, or `auto`.
   * @returns {void}
   */
  handleBorderColorClick(id) {
    if (typeof id !== 'string' || id === '') return;
    if (id === PROFILE_CARD_DEFAULT_BORDER_COLOR || this.ownedBorderColors.has(id)) {
      this.setCardBorderColor(id);
      return;
    }
    const entry = this.colorCatalog.find((candidate) => candidate.id === id);
    if (!entry) return;
    void this.openBuyModal(id, {
      type: 'borderColor',
      label: colorName(entry, cardLanguage.getLang()),
      price: this.borderColorPrices[id] ?? 0,
    });
  }

  /**
   * Wears one frame colour and remembers it.
   *
   * @param {string} id - Colour id, or `auto`.
   * @returns {void}
   */
  setCardBorderColor(id) {
    const accepted = id === PROFILE_CARD_DEFAULT_BORDER_COLOR || this.ownedBorderColors.has(id);
    if (!accepted) return;
    this.cardPreferences = { ...this.cardPreferences, borderColor: id };
    void profileCardManager.savePreferences({ borderColor: id }).catch((error) => {
      console.error('[ProfileView] The frame colour could not be saved.', error);
      this.setCardFeedback('profile.card.error.load', 'error');
    });
    void this.renderProfileCard();
  }

  /**
   * Builds the background picker of the card from the FAVOURITE cards.
   *
   * The first favourite is the default: the card borrows its artwork until the player picks another
   * one. A favourite whose card left the catalogue is skipped (its key stays in the profile, the
   * picker simply cannot draw it), and a selection that is no longer a favourite falls back to the
   * first one through `ProfileCardManager`.
   *
   * @param {object} model - Card model built by `ProfileCardManager`.
   * @returns {void}
   */
  renderCardBackgrounds(model) {
    if (!this.cardBackgroundsElement) return;
    const favorites = Array.isArray(this.profile?.favorites) ? this.profile.favorites : [];
    const selected = typeof model?.backgroundKey === 'string' ? model.backgroundKey : null;
    let offered = 0;

    this.cardBackgroundsElement.textContent = '';
    favorites.forEach((key) => {
      const entry = this.entriesByKey.get(key);
      const card = entry?.card;
      if (!card) return;
      // The same fallback order as `ProfileCardManager`: `Background`, then `Underlay`, then the
      // card illustration. A card with no `Background` is therefore still offered, with the very
      // backdrop the profile card will actually use.
      const artwork = ProfileCardManager.cardBackdrop(card);
      if (artwork === '') return;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'profile-card-panel__background';
      button.dataset.profileCardBackground = key;
      button.dataset.selected = String(key === selected);
      button.setAttribute('aria-pressed', String(key === selected));
      const name = card.getName(cardLanguage.getLang());
      button.setAttribute('aria-label', i18n.t('profile.card.background.pick', { card: name }));
      button.title = name;

      const image = document.createElement('img');
      image.className = 'profile-card-panel__background-image';
      image.src = i18n.resolveImagePath(artwork);
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.setAttribute('aria-hidden', 'true');
      image.addEventListener('error', () => {
        console.warn(`[ProfileView] Background artwork not found for "${key}": ${image.src}`);
        image.hidden = true;
      });
      button.appendChild(image);

      const label = document.createElement('span');
      label.className = 'profile-card-panel__background-name';
      label.textContent = name;
      button.appendChild(label);

      this.cardBackgroundsElement.appendChild(button);
      offered += 1;
    });

    if (this.cardBackgroundsHelpElement) {
      this.cardBackgroundsHelpElement.textContent = offered > 0
        ? i18n.t('profile.card.background.help')
        : i18n.t('profile.card.background.empty');
    }
  }

  /**
   * Wears one favourite card as the background of the profile card.
   *
   * Only a favourite is accepted: the picker only offers those, and a removed favourite must never
   * stay on the card through a hand-written preference.
   *
   * @param {string} key - Collection key of a favourite card.
   * @returns {void}
   */
  setCardBackground(key) {
    if (typeof key !== 'string' || key === '') return;
    if (!(this.profile?.favorites ?? []).includes(key)) return;
    this.cardPreferences = { ...this.cardPreferences, background: key };
    void profileCardManager.savePreferences({ background: key }).catch((error) => {
      console.error('[ProfileView] The card background could not be saved.', error);
      this.setCardFeedback('profile.card.error.load', 'error');
    });
    void this.renderProfileCard();
  }

  /**
   * Handles a click on a title colour.
   *
   * An owned colour (and `auto`) is worn immediately; a locked one opens the purchase confirmation,
   * exactly like the Full Art switch. Nothing is bought without a second click in the modal.
   *
   * @param {string} id - Colour id, or `auto`.
   * @returns {void}
   */
  handleCardTitleColorClick(id) {
    if (typeof id !== 'string' || id === '') return;
    if (id === PROFILE_CARD_DEFAULT_TITLE_COLOR || this.ownedTitleColors.has(id)) {
      this.setCardTitleColor(id);
      return;
    }
    const entry = this.colorCatalog.find((candidate) => candidate.id === id);
    if (!entry) return;
    void this.openBuyModal(id, {
      type: 'titleColor',
      label: colorName(entry, cardLanguage.getLang()),
      price: this.titleColorPrices[id] ?? this.titleColorDefaultPrice,
    });
  }

  /**
   * Wears one title colour and remembers it.
   *
   * Only `auto` and an OWNED colour are accepted (the picker already blocks the others): a
   * hand-written preference can never dress the card in a colour the player did not pay for.
   *
   * @param {string} id - Colour id, or `auto`.
   * @returns {void}
   */
  setCardTitleColor(id) {
    const accepted = id === PROFILE_CARD_DEFAULT_TITLE_COLOR || this.ownedTitleColors.has(id);
    if (!accepted) return;
    this.cardPreferences = { ...this.cardPreferences, titleColor: id };
    void profileCardManager.savePreferences({ titleColor: id }).catch((error) => {
      console.error('[ProfileView] The title colour could not be saved.', error);
      this.setCardFeedback('profile.card.error.load', 'error');
    });
    void this.renderProfileCard();
  }

  /**
   * Wears one of the unlocked rarities.
   *
   * Only an UNLOCKED rarity is accepted (the picker already disables the others): the card can never
   * show a rarity the account did not earn, whatever a hand-written save says.
   *
   * @param {number} rarity - Rarity to wear.
   * @returns {void}
   */
  setCardRarity(rarity) {
    const entry = (this.lastCardModel?.rarities ?? []).find(
      (candidate) => candidate.rarity === rarity
    );
    if (!entry || !entry.unlocked) return;
    this.cardPreferences = { ...this.cardPreferences, rarity };
    void profileCardManager.savePreferences({ rarity }).catch((error) => {
      console.error('[ProfileView] The card rarity could not be saved.', error);
      this.setCardFeedback('profile.card.error.load', 'error');
    });
    void this.renderProfileCard();
  }

  /**
   * Opens the purchase confirmation of one feature.
   *
   * The balance is read NOW rather than from the last render: it is what decides between the
   * confirmation and the "not enough Sparks" refusal, and a booster may have been opened since.
   *
   * @param {string} id - Feature identifier.
   * @returns {Promise<void>} Resolves once the modal is displayed.
   */
  async openBuyModal(id, { type = 'feature', label = null, price = null } = {}) {
    if (!this.cardBuyModal) return;
    this.pendingFeatureId = id;
    this.pendingPurchaseType = type === 'titleColor' || type === 'usernameColor'
      || type === 'borderColor' || type === 'icon'
      ? type
      : 'feature';
    const featureLabel = label ?? ProfileView.featureLabel(id);
    const knownPrice = Number.isInteger(price) ? price : null;
    let priceValue = knownPrice ?? 0;
    let balance = 0;
    try {
      [priceValue, balance] = await Promise.all([
        knownPrice !== null
          ? Promise.resolve(knownPrice)
          : featureManager.getPrice(id),
        sparksManager.getBalance(),
      ]);
    } catch (error) {
      console.error('[ProfileView] The price of the feature could not be read.', error);
      Toast.error('profile.card.buy.error');
      this.pendingFeatureId = null;
      return;
    }

    const enough = balance >= priceValue;
    this.cardBuyFeatureElement.textContent = featureLabel;
    this.cardBuyPriceElement.textContent = i18n.t('profile.card.buy.price', { price: priceValue });
    this.cardBuyBalanceElement.textContent = i18n.t('profile.card.buy.balance', { balance });
    this.cardBuyMessageElement.textContent = enough
      ? i18n.t('profile.card.buy.ask', { feature: featureLabel, price: priceValue })
      : i18n.t('profile.card.buy.insufficient', { balance, price: priceValue });
    this.cardBuyMessageElement.dataset.tone = enough ? 'info' : 'error';
    this.cardBuyConfirmButton.disabled = !enough;

    this.cardBuyModal.hidden = false;
    this.cardBuyModal.classList.remove('is-opening');
    void this.cardBuyModal.offsetWidth;
    this.cardBuyModal.classList.add('is-opening');
    // Drawn once the dialog is visible: a card fitted to a hidden host has no width to fit.
    void this.renderBuyPreviews(id, this.pendingPurchaseType);
    this.log(`Purchase of "${id}" offered (${priceValue} Sparks, balance ${balance}).`);
  }

  /**
   * Closes the purchase confirmation.
   *
   * @returns {void}
   */
  closeBuyModal() {
    if (!this.cardBuyModal || this.cardBuyModal.hidden) return;
    this.cardBuyModal.hidden = true;
    this.cardBuyModal.classList.remove('is-opening');
    if (this.buyPreviewsElement) this.buyPreviewsElement.hidden = true;
    this.pendingFeatureId = null;
    this.pendingPurchaseType = 'feature';
  }

  /**
   * Shows, in the purchase dialog, what the option would look like on the worn layout.
   *
   * Every purchasable thing of the card gets one: a size or an anchor (the avatar moved or
   * scaled), the Full Art layout, a title, pseudo or frame colour worn by the sample, and a paid
   * avatar worn as its underlay. Nothing is stored: the sample shows a colour the player does not
   * own yet, exactly like the avatar nobody can wear until the confirmation.
   *
   * ONE sample, on the layout the player already wears: showing the two layouts side by side made
   * each of them too narrow to read, and neither fits a dialog that also carries the price and the
   * confirmation. A full-art sample is drawn only when Full Art itself is what is bought.
   *
   * The sample is a SEPARATE `ProfileCard` (the player's card is never rebuilt or moved), wears the
   * pending value even though it is not owned yet, and shows a placeholder pseudo with fixed
   * counters: it is a demonstration, not the account.
   *
   * @param {string} id - Feature being bought.
   * @param {string} type - Kind of purchase (`feature`, `titleColor`, ...).
   * @returns {Promise<void>} Resolves once the sample is drawn.
   */
  async renderBuyPreviews(id, type) {
    const element = this.buyPreviewsElement;
    if (!element) return;
    // The id here is a FEATURE id (`profileIconTiny`) for a size, an anchor or the Full Art layout,
    // and an OPTION id for a colour or an avatar: each table is keyed accordingly.
    const sizeEntry = type === 'feature'
      ? Object.entries(PROFILE_CARD_ICON_SIZES).find(([, option]) => option.featureId === id)
      : undefined;
    const alignEntry = type === 'feature'
      ? Object.entries(PROFILE_CARD_ICON_ALIGNS).find(([, option]) => option.featureId === id)
      : undefined;
    const isLayout = type === 'feature' && id === FEATURES.CARD_LAYOUT_FULL_ART;
    const colorEntry = type === 'titleColor' || type === 'usernameColor' || type === 'borderColor'
      ? this.colorCatalog.find((candidate) => candidate.id === id) ?? null
      : null;
    const iconEntry = type === 'icon'
      ? [...(this.icons?.default ?? []), ...(this.icons?.unlockable ?? [])]
        .find((candidate) => candidate.file === id) ?? null
      : null;
    if (!sizeEntry && !alignEntry && !isLayout && !colorEntry && !iconEntry) {
      element.hidden = true;
      return;
    }
    element.hidden = false;
    const base = this.lastCardModel;
    if (!base) return;

    const iconSize = sizeEntry ? sizeEntry[0] : base.iconSize;
    const iconAlign = alignEntry ? alignEntry[0] : base.iconAlign;
    const sizeOption = PROFILE_CARD_ICON_SIZES[iconSize] ?? PROFILE_CARD_ICON_SIZES.normal;
    const alignOption = PROFILE_CARD_ICON_ALIGNS[iconAlign] ?? PROFILE_CARD_ICON_ALIGNS.center;

    const host = this.buyPreviewHost;
    if (!host) return;
    let layout = Object.values(PROFILE_CARD_LAYOUTS).includes(base.layout)
      ? base.layout
      : PROFILE_CARD_DEFAULT_LAYOUT;
    if (isLayout) layout = PROFILE_CARD_LAYOUTS.FULL_ART;
    if (this.buyPreviewLabel) {
      let previewLabel = layout === PROFILE_CARD_LAYOUTS.FULL_ART
        ? i18n.t('profile.card.layout.fullart')
        : i18n.t('profile.card.layout.normal');
      if (colorEntry) previewLabel = colorName(colorEntry, cardLanguage.getLang());
      else if (iconEntry) previewLabel = iconEntry.name;
      // The avatar settings name themselves too: a preview of "the bottom left corner" must not be
      // captioned with the layout it was borrowed from.
      else if (sizeEntry) previewLabel = i18n.t(ICON_SECTIONS.size.labelKeys[sizeEntry[0]]);
      else if (alignEntry) previewLabel = i18n.t(ICON_SECTIONS.align.labelKeys[alignEntry[0]]);
      this.buyPreviewLabel.textContent = previewLabel;
    }
    if (!this.buyPreviewCard) this.buyPreviewCard = new ProfileCard(host);
    const model = {
      ...base,
      name: i18n.t('profile.card.buy.preview.name'),
      layout,
      iconSize,
      iconScale: sizeOption.scale,
      iconAlign,
      iconPositionX: alignOption.positionX,
      iconPositionY: alignOption.positionY ?? null,
      boostersOpened: ICON_PREVIEW_STATS.boostersOpened,
      distinctCards: ICON_PREVIEW_STATS.distinctCards,
      sparks: ICON_PREVIEW_STATS.sparks,
      blocksMined: ICON_PREVIEW_STATS.blocksMined,
      picksMade: ICON_PREVIEW_STATS.picksMade,
      firstObtainedAt: ICON_PREVIEW_STATS.firstObtainedAt,
    };
    // The colour being bought dresses the sample, never the stored preferences: the purchase is
    // still a question, and cancelling must leave the card exactly as it was.
    if (colorEntry) {
      if (type === 'titleColor') {
        model.titleColor = id;
        model.titleColorValue = colorEntry.css;
        model.titleColorGradient = colorEntry.gradient === true;
      } else if (type === 'usernameColor') {
        model.nameColor = id;
        model.nameColorValue = colorEntry.css;
        model.nameColorGradient = colorEntry.gradient === true;
      } else {
        model.borderColor = id;
        model.borderColorValue = colorEntry.css;
        model.borderColorLine = colorEntry.colors?.[0] ?? null;
      }
    }
    if (iconEntry) model.underlay = iconEntry.file;
    this.buyPreviewCard.setLayout(layout);
    await this.buyPreviewCard.render(model);
    // The sample is created once and reused, so its stage would keep the scale of the width it had
    // the first time (a phone, then a desktop): the fit is recomputed here, now that the dialog has
    // its final width, and again on every window resize (`bindEvents`).
    this.buyPreviewCard.applyStage();
  }

  /**
   * Buys the feature the modal is about.
   *
   * Neither the layout nor the title colour moves here: the player asked to OWN them, not to wear
   * them, so they only change on the next click. A refusal (not enough Sparks in the meantime) is
   * shown in the modal rather than thrown away.
   *
   * @returns {Promise<void>} Resolves once the purchase finished (or the refusal was reported).
   */
  async confirmFeaturePurchase() {
    const id = this.pendingFeatureId;
    if (!id) return;
    const purchaseType = this.pendingPurchaseType;
    const isTitleColor = purchaseType === 'titleColor';
    const isUsernameColor = purchaseType === 'usernameColor';
    const isBorderColor = purchaseType === 'borderColor';
    const isIcon = purchaseType === 'icon';
    this.cardBuyConfirmButton.disabled = true;
    try {
      const result = isTitleColor
        ? await featureManager.purchaseTitleColor(id)
        : isUsernameColor
          ? await featureManager.purchaseUsernameColor(id)
          : isBorderColor
            ? await featureManager.purchaseBorderColor(id)
            : isIcon
              ? await featureManager.purchaseProfileIcon(id)
              : await featureManager.purchase(id);
      let label;
      const entry = this.colorCatalog.find((candidate) => candidate.id === id);
      if (isTitleColor) {
        this.ownedTitleColors.add(id);
        label = entry ? colorName(entry, cardLanguage.getLang()) : id;
      } else if (isUsernameColor) {
        this.ownedUsernameColors.add(id);
        label = entry ? colorName(entry, cardLanguage.getLang()) : id;
      } else if (isBorderColor) {
        this.ownedBorderColors.add(id);
        label = entry ? colorName(entry, cardLanguage.getLang()) : id;
      } else if (isIcon) {
        label = this.icons?.default?.find((candidate) => candidate.file === id)?.name ?? id;
      } else {
        this.fullArtOwned = this.fullArtOwned || id === FEATURES.CARD_LAYOUT_FULL_ART;
        label = ProfileView.featureLabel(id);
      }
      this.setCardFeedback('profile.card.buy.bought', 'info', { feature: label });
      if (!result.alreadyOwned) Toast.success('profile.card.buy.bought', { params: { feature: label } });
      this.closeBuyModal();
      // The lock and the price go away; the switch (and the worn colour) stay where they are.
      this.renderCardLayoutPrice();
      this.renderColorChoosers(this.lastCardModel);
      this.renderIconOptions(this.lastCardModel);
      if (!this.colorModal?.hidden) this.renderColorPicker();
      if (!this.iconSettingsModal?.hidden) this.renderIconSettings();
      if (isIcon) {
        await this.refreshIcons();
        // The bought icon is now in the picker: both dialogs of the avatar close on success, so
        // the player comes back to the profile with the choice already available.
        this.closeIconShop();
        this.closeIconPicker();
      }
    } catch (error) {
      console.error('[ProfileView] The feature could not be bought.', error);
      if (error?.code === FEATURE_ERROR_CODES.INSUFFICIENT_SPARKS) {
        const price = await (isTitleColor
          ? featureManager.getTitleColorPrice(id)
          : isUsernameColor
            ? featureManager.getUsernameColorPrice(id)
            : isBorderColor
              ? featureManager.getBorderColorPrice(id)
              : isIcon
                ? featureManager.getProfileIconPrice(id)
                : featureManager.getPrice(id)
        ).catch(() => 0);
        const balance = await sparksManager.getBalance().catch(() => 0);
        this.cardBuyMessageElement.textContent = i18n.t('profile.card.buy.insufficient', {
          balance,
          price,
        });
        this.cardBuyMessageElement.dataset.tone = 'error';
        this.cardBuyConfirmButton.disabled = true;
        return;
      }
      this.setCardFeedback('profile.card.buy.error', 'error');
      Toast.error('profile.card.buy.error');
      this.closeBuyModal();
    } finally {
      if (this.cardBuyModal?.hidden) this.cardBuyConfirmButton.disabled = false;
    }
  }

  /**
   * Marks the layout button of the active layout.
   *
   * @param {string} layout - Active layout.
   * @returns {void}
   */
  syncCardLayoutButtons(layout) {
    if (!this.cardLayoutsElement) return;
    this.cardLayoutsElement.querySelectorAll('[data-profile-card-layout]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.profileCardLayout === layout));
    });
  }

  /**
   * Displays a translated message under the card.
   *
   * @param {string|null} key - i18n key, or null to hide the message.
   * @param {'info'|'error'} [tone='info'] - Visual tone.
   * @param {object|null} [params=null] - Interpolation values.
   * @returns {void}
   */
  setCardFeedback(key, tone = 'info', params = null) {
    if (!this.cardFeedbackElement) return;
    if (!key) {
      this.cardFeedbackElement.hidden = true;
      this.cardFeedbackElement.textContent = '';
      return;
    }
    this.cardFeedbackElement.hidden = false;
    this.cardFeedbackElement.textContent = i18n.t(key, params ?? undefined);
    this.cardFeedbackElement.dataset.tone = tone;
    if (tone === 'error') console.warn(`[ProfileView] ${this.cardFeedbackElement.textContent}`);
  }

  /**
   * Exports the card as a PNG and hands it to the browser.
   *
   * Both download buttons (the panel and the enlarged card) are disabled while the image is built:
   * rasterizing the card twice at once would only waste memory.
   *
   * @returns {Promise<void>} Resolves once the file was written (or the failure reported).
   */
  async downloadProfileCard() {
    if (!this.profileCard) return;
    const buttons = [this.cardDownloadButton, this.cardModalDownloadButton].filter((button) => button);
    buttons.forEach((button) => {
      button.disabled = true;
    });
    this.setCardFeedback('profile.card.exporting');
    try {
      const file = await this.profileCard.download();
      eventBus.emit(EVENTS.PROFILE_CARD_EXPORTED, { file });
      this.setCardFeedback('profile.card.downloaded', 'info', { file });
    } catch (error) {
      console.error('[ProfileView] The profile card could not be exported.', error);
      this.setCardFeedback('profile.card.error.export', 'error');
      Toast.error('profile.card.error.export');
    } finally {
      buttons.forEach((button) => {
        button.disabled = false;
      });
    }
  }

  /**
   * Publishes or updates the local trainer card in the social database.
   *
   * The button lives under the card because the card is what is published. `SocialManager` reads
   * the worker first, creates the secret code on a first publication and sends the mapped model;
   * this method only owns the busy state and the feedback line.
   *
   * @returns {Promise<void>} Resolves once the worker answered (or the failure is displayed).
   */
  async publishProfileCard() {
    if (!this.cardPublishButton || this.isPublishingCard) return;
    this.isPublishingCard = true;
    this.cardPublishButton.disabled = true;
    this.setCardFeedback('social.publish.loading');
    try {
      const result = await socialManager.publishOwnCard();
      this.setCardFeedback('social.publish.success', 'info');
      this.log(`Trainer card published (${result.action}).`);
    } catch (error) {
      console.error('[ProfileView] The trainer card could not be published.', error);
      if (isPseudoRefusal(error)) {
        // The pseudo has to change before the card can go out. The dialog lives outside the
        // views, so the very same one is opened from the Social page, and it re-sends the card
        // once the new pseudo is stored.
        this.setCardFeedback(null);
        void renamePseudoDialog.open({
          reason: getPseudoRefusalReason(error),
          onConfirm: async () => {
            await socialManager.publishOwnCard();
            this.setCardFeedback('social.publish.success', 'info');
            Toast.success('social.publish.success');
          },
          onCancel: () => this.setCardFeedback('social.publish.cancelled', 'warning'),
        });
      } else {
        const key = getSocialErrorMessageKey(error);
        this.setCardFeedback(key, 'error');
        Toast.error(key);
      }
    } finally {
      this.isPublishingCard = false;
      this.cardPublishButton.disabled = false;
    }
  }

  /**
   * Opens the online profile: the friend dialog, on the player's own local data.
   *
   * Nothing is read from the worker here. The card is the model already built for the page, and
   * the counters are the ones that card carries, so the dialog can never show a stale online copy
   * of an account that has changed since its last publication.
   *
   * @returns {Promise<void>} Resolves once the dialog is displayed.
   */
  async openOnlineProfile() {
    if (!this.profile || !this.onlineModal) return;
    this.onlineTitle.textContent = this.profile.name || i18n.t('profile.anonymous');
    this.setOnlineFeedback(null);
    if (!this.lastCardModel) await this.renderProfileCard();
    this.renderOnlineStats();
    await this.renderOnlineHighlights();
    this.onlineModal.hidden = false;
    this.onlineModal.classList.remove('is-opening');
    void this.onlineModal.offsetWidth;
    this.onlineModal.classList.add('is-opening');
    await this.renderOnlineCard();
    // One tick later, once the dialog has its final scrollbar: the stage is refitted to the width
    // the card really has, instead of the one measured while the dialog was still filling up.
    window.setTimeout(() => this.onlineCard?.applyStage(), 0);
  }

  /**
   * Fills the level, the rarity and the counters of the online profile.
   *
   * @returns {void}
   */
  renderOnlineStats() {
    const model = this.lastCardModel;
    if (!model) return;
    if (this.onlineMetaElement) {
      this.onlineMetaElement.textContent = i18n.t('profile.online.meta', {
        level: model.level,
        rarity: getRarityLabel(model.rarity, (key) => i18n.t(key)),
      });
    }
    if (!this.onlineStatsElement) return;
    const format = (value) => new Intl.NumberFormat(i18n.getLang())
      .format(Math.max(0, Math.trunc(Number(value) || 0)));
    this.onlineStatsElement.textContent = '';
    [
      ['social.stat.cards', model.distinctCards],
      ['social.stat.boosters', model.boostersOpened],
      ['social.stat.points', model.accountValue],
    ].forEach(([key, value]) => {
      const stat = document.createElement('li');
      stat.className = 'social__stat';
      const amount = document.createElement('strong');
      amount.className = 'social__stat-value';
      amount.textContent = format(value);
      const label = document.createElement('span');
      label.className = 'social__stat-label';
      label.textContent = i18n.t(key);
      stat.append(amount, label);
      this.onlineStatsElement.appendChild(stat);
    });
  }

  /**
   * Draws the recap a followed player sees: pinned trophies, favourite cards, the binder pinned on
   * the card and the wishlist.
   *
   * Everything is read locally, from the very collections the panels above already use, so the
   * dialog can never show a copy that drifted from the account.
   *
   * @returns {Promise<void>} Resolves once the recap is drawn.
   */
  async renderOnlineHighlights() {
    if (!this.onlineFavoritesElement) return;
    this.onlineFavoritesElement.textContent = '';

    const pinned = (this.profile?.featured ?? [])
      .map((id) => this.trophyState?.trophies?.find((trophy) => trophy.id === id) ?? null)
      .filter(Boolean);
    if (pinned.length > 0) {
      this.onlineFavoritesElement.appendChild(
        this.buildOnlineSection('profile.online.featured', pinned.map((trophy) => ({
          kind: 'trophy',
          trophy,
        })))
      );
    }

    const favorites = (this.profile?.favorites ?? [])
      .map((key) => ({ key, card: this.entriesByKey.get(key)?.card ?? null }))
      .filter(({ card }) => Boolean(card));
    if (favorites.length > 0) {
      this.onlineFavoritesElement.appendChild(
        this.buildOnlineSection('social.detail.favorites.cards', favorites.map(({ key, card }) => ({
          kind: 'card',
          key,
          card,
        })))
      );
    }
    this.onlineFavoritesElement.hidden = this.onlineFavoritesElement.children.length === 0;

    if (this.onlineBinderElement) {
      this.onlineBinderElement.textContent = '';
      this.onlineBinderElement.hidden = true;
      this.onlineBinderPayload = null;
      const binderId = this.profile?.binder;
      if (typeof binderId === 'string' && binderId !== '') {
        try {
          // The same share code the publication sends, decoded locally: the page of the dialog is
          // then drawn exactly like the binder of a followed player.
          const code = await socialManager.buildBinderCode(binderId);
          if (code !== '') {
            this.onlineBinderPayload = await decodeBinderCode(code);
            const name = typeof this.onlineBinderPayload.name === 'string'
              && this.onlineBinderPayload.name.trim() !== ''
              ? this.onlineBinderPayload.name.trim()
              : i18n.t('social.binder.untitled');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn btn--ghost social__binder-button';
            button.dataset.profileBinderOpen = '';
            button.textContent = i18n.t('social.binder.button', { name });
            button.setAttribute('aria-label', i18n.t('social.binder.openAria', { name }));
            this.onlineBinderElement.appendChild(button);
            this.onlineBinderElement.hidden = false;
          }
        } catch (error) {
          console.warn('[ProfileView] The pinned binder could not be read.', error);
        }
      }
    }

    if (this.onlineWishlistElement) {
      this.onlineWishlistElement.textContent = '';
      const wishes = (this.wishlist ?? [])
        .map((key) => ({ key, card: this.entriesByKey.get(key)?.card ?? null }))
        .filter(({ card }) => Boolean(card));
      if (wishes.length > 0) {
        this.onlineWishlistElement.appendChild(
          this.buildOnlineSection('profile.wishlist.title', wishes.map(({ key, card }) => ({
            kind: 'card',
            key,
            card,
          })))
        );
      }
      this.onlineWishlistElement.hidden = this.onlineWishlistElement.children.length === 0;
    }
  }

  /**
   * Builds one recap block of the online profile: its title and one row of small tiles.
   *
   * @param {string} labelKey - Translation key of the section title.
   * @param {Array<{kind: 'card'|'trophy', key?: string, card?: object, trophy?: object}>} items
   *   Tiles to draw.
   * @returns {HTMLElement} The section.
   */
  buildOnlineSection(labelKey, items) {
    const section = document.createElement('section');
    section.className = 'social__favorites';
    const title = document.createElement('h3');
    title.className = 'social__favorites-title';
    title.textContent = i18n.t(labelKey);
    const list = document.createElement('ul');
    list.className = 'social__favorites-list';
    items.forEach((item) => {
      const cell = document.createElement('li');
      cell.className = 'social__favorite';
      if (item.kind === 'trophy') {
        const name = TrophyDetail.trophyTitle(item.trophy);
        cell.classList.add('social__favorite--trophy');
        cell.title = name;
        cell.appendChild(TrophyDetail.buildMedal(item.trophy, 'social__favorite-medal'));
      } else {
        const name = item.card.getName(cardLanguage.getLang());
        cell.title = name;
        cell.dataset.rarity = String(item.card.rarity);
        cell.appendChild(createCardVisual(item.card, {
          className: 'social__favorite-image',
          alt: name,
          loading: 'lazy',
          decoding: 'async',
        }));
      }
      list.appendChild(cell);
    });
    section.append(title, list);
    return section;
  }

  /**
   * Draws the trainer card of the online profile in its own `ProfileCard` instance.
   *
   * @returns {Promise<void>} Resolves once the card is painted.
   */
  async renderOnlineCard() {
    if (!this.onlineCardHost || !this.lastCardModel) return;
    try {
      if (!this.onlineCard) this.onlineCard = new ProfileCard(this.onlineCardHost);
      this.onlineCard.setLayout(this.cardLayout);
      await this.onlineCard.render(this.lastCardModel);
      this.onlineCard.applyStage();
    } catch (error) {
      console.error('[ProfileView] The online profile card could not be drawn.', error);
    }
  }

  /**
   * Publishes the trainer card from the online profile dialog.
   *
   * @returns {Promise<void>} Resolves once the worker answered (or the failure is displayed).
   */
  async publishOnlineProfile() {
    if (!this.onlinePublishButton || this.isPublishingOnline) return;
    this.isPublishingOnline = true;
    this.onlinePublishButton.disabled = true;
    this.setOnlineFeedback('social.publish.loading');
    try {
      await socialManager.publishOwnCard();
      this.setOnlineFeedback('social.publish.success', 'info');
      this.setCardFeedback('social.publish.success', 'info');
      Toast.success('social.publish.success');
    } catch (error) {
      console.error('[ProfileView] The online profile could not be published.', error);
      if (isPseudoRefusal(error)) {
        this.setOnlineFeedback(null);
        void renamePseudoDialog.open({
          reason: getPseudoRefusalReason(error),
          onConfirm: async () => {
            await socialManager.publishOwnCard();
            this.setOnlineFeedback('social.publish.success', 'info');
            Toast.success('social.publish.success');
          },
          onCancel: () => this.setOnlineFeedback('social.publish.cancelled', 'warning'),
        });
      } else {
        const key = getSocialErrorMessageKey(error);
        this.setOnlineFeedback(key, 'error');
        Toast.error(key);
      }
    } finally {
      this.isPublishingOnline = false;
      this.onlinePublishButton.disabled = false;
    }
  }

  /**
   * Closes the online profile dialog.
   *
   * @returns {void}
   */
  closeOnlineProfile() {
    if (!this.onlineModal || this.onlineModal.hidden) return;
    this.closeProfileBinder();
    this.onlineModal.hidden = true;
    this.onlineModal.classList.remove('is-opening');
    this.setOnlineFeedback(null);
  }

  /**
   * Opens the binder pinned on the online profile, in the same read-only page a followed player's
   * binder uses (name, cover backdrop and one tile per slot).
   *
   * @returns {void}
   */
  openProfileBinder() {
    const payload = this.onlineBinderPayload;
    if (!payload || !this.binderModal) return;
    const cards = Array.isArray(payload.cards) ? payload.cards : [];
    const slots = Array.isArray(payload.slots) ? payload.slots : [];
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    this.binderTitle.textContent = name !== '' ? name : i18n.t('social.binder.untitled');

    // The backdrop is the `Background` of the representative card, exactly like the read-only page
    // of a shared binder.
    const cover = cards[payload.cover ?? -1];
    if (typeof cover?.b === 'string' && cover.b !== '') {
      this.binderPage.style.setProperty('--binder-backdrop', `url("${cover.b}")`);
    } else {
      this.binderPage.style.removeProperty('--binder-backdrop');
    }

    this.binderSlots.textContent = '';
    slots.forEach((index) => {
      const master = index === null || index === undefined ? null : cards[index] ?? null;
      const item = document.createElement('li');
      item.className = 'social__binder-slot';
      if (!master) {
        item.classList.add('is-empty');
      } else {
        const image = document.createElement('img');
        image.className = 'social__binder-card';
        image.src = i18n.resolveImagePath(String(master.l ?? ''));
        image.alt = this.binderCardName(master);
        image.loading = 'lazy';
        image.decoding = 'async';
        item.dataset.rarity = String(master.r ?? 1);
        item.appendChild(image);
      }
      this.binderSlots.appendChild(item);
    });

    this.binderModal.hidden = false;
    this.binderModal.classList.remove('is-opening');
    void this.binderModal.offsetWidth;
    this.binderModal.classList.add('is-opening');
    this.binderCloseButtons[0]?.focus();
    this.log('Binder of the online profile displayed.');
  }

  /**
   * Closes the binder page of the online profile.
   *
   * @returns {void}
   */
  closeProfileBinder() {
    if (!this.binderModal || this.binderModal.hidden) return;
    this.binderModal.hidden = true;
    this.binderModal.classList.remove('is-opening');
    this.binderCloseButtons[0]?.blur();
  }

  /**
   * Picks the display name of a card of a decoded binder.
   *
   * @param {object} master - Compact card of the share code.
   * @returns {string} The name in the active language, falling back to the card id.
   */
  binderCardName(master) {
    const names = master?.n && typeof master.n === 'object' ? master.n : {};
    const lang = i18n.getLang();
    return names[lang] || names.fr || names.en || Object.values(names)[0] || String(master?.i ?? '');
  }

  /**
   * Shows (or hides) the message of the online profile dialog.
   *
   * @param {string|null} key - i18n key, or null.
   * @param {'info'|'error'} [tone='info'] - Visual tone.
   * @returns {void}
   */
  setOnlineFeedback(key, tone = 'info') {
    ProfileView.setDialogFeedback(this.onlineFeedback, key, tone);
  }

  /**
   * Enlarges the card by moving its stage into the modal.
   *
   * Moving the host (never rebuilding it) keeps the shadow tree, the selected layout and the
   * already-decoded illustrations: the enlarged card is literally the same card, drawn bigger.
   *
   * @returns {void}
   */
  openCardModal() {
    if (!this.cardModal || !this.cardModalBody || !this.cardStage) return;
    this.cardModalBody.appendChild(this.cardStage);
    this.cardModal.hidden = false;
    this.profileCard?.applyStage();
    this.log('Profile card enlarged.');
  }

  /**
   * Puts the card back into its panel.
   *
   * @returns {void}
   */
  closeCardModal() {
    if (!this.cardModal || this.cardModal.hidden) return;
    this.cardModal.hidden = true;
    // `prepend` restores the exact place the stage has in the panel (its first child).
    if (this.cardStageHome && this.cardStage) this.cardStageHome.prepend(this.cardStage);
    this.profileCard?.applyStage();
  }

  /**
   * Opens the detail modal for one pinned trophy.
   *
   * @param {string} id - Trophy id.
   * @returns {Promise<void>} Resolves once the modal is displayed.
   */
  async openTrophyDetail(id) {
    const trophy = this.trophyState?.trophies?.find((candidate) => candidate.id === id);
    if (!trophy || !this.modal || !this.modalBody || !this.modalTitle) {
      console.warn(`[ProfileView] Unknown trophy "${id}".`);
      return;
    }

    this.modalTitle.textContent = TrophyDetail.trophyTitle(trophy);
    this.modalBody.textContent = '';

    // Avatars and player titles are read from their own catalogues, and a failure of one must not
    // hide the trophy itself: each read falls back to an empty list.
    const [icons, titles] = await Promise.all([
      profileIconManager.getIconsForTrophy(trophy).catch((error) => {
        console.warn(`[ProfileView] The avatars unlocked by "${id}" could not be read.`, error);
        return [];
      }),
      titleManager.getTitlesForTrophy(trophy).catch((error) => {
        console.warn(`[ProfileView] The titles unlocked by "${id}" could not be read.`, error);
        return [];
      }),
    ]);

    this.modalBody.appendChild(TrophyDetail.buildDetailBody(trophy, {
      experiencePerTrophy: this.trophyState.experiencePerTrophy,
      icons,
      titles,
    }));
    this.openModal(trophy.id);
  }

  /**
   * Opens the detail modal for one favourite card.
   *
   * @param {string} key - Collection key.
   * @param {{removeFavorite?: boolean}} [options] - False for a card opened from the wishlist: it is
   *   not a favourite, so the removal button would be a lie.
   * @returns {Promise<void>} Resolves once the modal is displayed.
   */
  async openCardDetail(key, { removeFavorite = true } = {}) {
    const entry = this.entriesByKey.get(key);
    if (!this.modal || !this.modalBody || !this.modalTitle) return;

    const card = entry?.card ?? null;
    const name = card ? card.getName(cardLanguage.getLang()) : key;
    this.modalTitle.textContent = name;
    this.modalBody.textContent = '';

    if (card) {
      const image = createCardVisual(card, {
        className: 'profile-modal__card',
        alt: name,
        animatedLayers: true,
        loading: 'eager',
        decoding: 'async',
      });
      if (image instanceof HTMLImageElement) {
        image.addEventListener('error', () => {
          console.warn(`[ProfileView] Detail illustration not found for "${key}": ${image.src}`);
          image.hidden = true;
        });
      }
      applyCardGlow(image, card);
      attachCardTilt(image);
      this.modalBody.appendChild(image);
    }

    const list = document.createElement('dl');
    list.className = 'card-modal__details';
    const rows = [];
    if (card) {
      rows.push([i18n.t('opening.card.rarity'), getRarityLabel(card.rarity, (translationKey) => i18n.t(translationKey))]);
      rows.push([i18n.t('opening.card.set'), this.resolveSetName(entry.set ?? card.set ?? null)]);
    }
    if (entry?.owned) {
      rows.push([i18n.t('collection.copies'), `x${entry.quantity}`]);
      if (entry.firstObtainedAt) {
        rows.push([i18n.t('collection.firstObtained'), TrophyDetail.formatDate(entry.firstObtainedAt)]);
      }
    } else if (!entry) {
      // A favourite whose card left the catalogue: say so instead of showing an empty modal.
      rows.push([i18n.t('collection.filter.status'), i18n.t('profile.favorites.unknown')]);
    }
    rows.forEach(([term, value]) => list.appendChild(TrophyDetail.buildDetailRow(term, value)));
    this.modalBody.appendChild(list);

    if (removeFavorite) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn profile-modal__remove';
      remove.dataset.favoriteRemove = key;
      remove.textContent = i18n.t('profile.favorites.remove');
      this.modalBody.appendChild(remove);
    }

    this.openModal(`card:${key}`);
  }

  /**
   * Displays the detail modal and restarts its entry animation.
   *
   * @param {string} source - Identifier of the shown item (trophy id or `card:<key>`).
   * @returns {void}
   */
  openModal(source) {
    this.modal.hidden = false;
    this.modal.classList.remove('is-opening');
    // Restarting the animation is what makes a second open feel alive too.
    void this.modal.offsetWidth;
    this.modal.classList.add('is-opening');
    this.log(`Detail opened for "${source}".`);
  }

  /**
   * Closes the detail modal.
   *
   * @returns {void}
   */
  closeDetail() {
    if (!this.modal || this.modal.hidden) return;
    this.modal.hidden = true;
    this.modal.classList.remove('is-opening');
  }

  /**
   * Resolves the display name of an extension.
   *
   * @param {string|null} setId - Extension id.
   * @returns {string} The translated or stored name, or an em dash.
   */
  resolveSetName(setId) {
    if (!setId) return i18n.t('common.unknown');
    return this.sets?.get(setId)?.name ?? setId;
  }

  /**
   * Saves the pseudo typed in the name dialog.
   *
   * Only the name is sent: the avatar and the pseudo colour belong to their own pencils, and a
   * rename must never rewrite them.
   *
   * @returns {Promise<void>} Resolves once the save finished (or the refusal was reported).
   */
  async handleNameSubmit({ testAccountConfirmed = false } = {}) {
    if (this.isSaving) return;

    // A pseudo carrying TESTUSERBDD marks a disposable account: ask before saving it.
    if (!testAccountConfirmed && ProfileView.isTestAccountName(this.nameInput.value)) {
      this.setNameTestWarning(true);
      this.log('Pseudo carries the test-account marker: confirmation required.');
      return;
    }
    this.setNameTestWarning(false);

    this.isSaving = true;
    if (this.nameSaveButton) this.nameSaveButton.disabled = true;
    this.setNameFeedback(null);
    try {
      const next = await profileManager.setIdentity({ name: this.nameInput.value });
      this.profile = next;
      this.renderIdentity(next);
      this.closeNameEditor();
      this.setFeedback('profile.saved', 'info');
      Toast.success('profile.saved');
      this.log('Profile name saved.');
      // The level depends on whether a custom name is set (see the levelling experience).
      if (this.trophyState) {
        void this.reload();
      }
    } catch (error) {
      console.error('[ProfileView] The profile name could not be saved.', error);
      const key = getProfileErrorMessageKey(error);
      this.setNameFeedback(key, 'error');
      Toast.error(key);
    } finally {
      this.isSaving = false;
      if (this.nameSaveButton) this.nameSaveButton.disabled = false;
    }
  }

  /**
   * Unpins one trophy (pinning happens on the Trophées page).
   *
   * @param {string} id - Trophy id.
   * @returns {Promise<void>} Resolves once the pin state is stored (or the refusal reported).
   */
  async toggleFeatured(id) {
    try {
      const { featured, added } = await profileManager.toggleFeatured(id);
      this.profile = { ...this.profile, featured };
      this.renderFeatured(this.trophyState, this.profile);
      Toast.success(added ? 'profile.featured.pinned' : 'profile.featured.unpinned');
    } catch (error) {
      console.error('[ProfileView] The trophy could not be unpinned.', error);
      Toast.error(getProfileErrorMessageKey(error));
    }
  }

  /**
   * Removes one card from the favourites.
   *
   * @param {string} key - Collection key.
   * @returns {Promise<void>} Resolves once the removal is stored (or the failure reported).
   */
  async removeFavorite(key) {
    try {
      const { favorites } = await profileManager.toggleFavorite(key);
      this.profile = { ...this.profile, favorites };
      await this.renderFavorites(this.profile);
      this.closeDetail();
      Toast.success('profile.favorites.removed');
    } catch (error) {
      console.error('[ProfileView] The favourite could not be removed.', error);
      Toast.error(getProfileErrorMessageKey(error));
    }
  }

  /**
   * Removes one card from the wishlist (the floating unpin button of its tile).
   *
   * @param {string} key - Collection key.
   * @returns {Promise<void>} Resolves once the removal is stored (or the failure reported).
   */
  async removeWishlist(key) {
    try {
      await wishlistManager.remove(key);
      this.wishlist = await wishlistManager.getCards();
      this.renderWishlist();
      Toast.success('profile.wishlist.removed');
    } catch (error) {
      console.error('[ProfileView] The wish could not be removed.', error);
      Toast.error('profile.error.load');
    }
  }

  /**
   * Refreshes the page when a title was unlocked or selected.
   *
   * The titles page is a view of its own: coming back from it re-renders this page anyway
   * (`handleViewActivated`), but a title may also be unlocked by an opening while the profile is on
   * screen, and the line under the pseudo must follow the announcement.
   *
   * @returns {void}
   */
  handleTitleUnlocked() {
    if (this.isInitialized && !this.isLoading) {
      void this.reload();
    }
  }

  /**
   * Refreshes the page when a trophy is unlocked (the announcement is made by `app.js`).
   *
   * @returns {void}
   */
  handleTrophyUnlocked() {
    if (this.isInitialized && !this.isLoading) {
      void this.reload();
    }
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
      console.warn(`[ProfileView] ${i18n.t(key)}`);
    }
  }

  /**
   * Re-renders every translated label after a language change.
   *
   * @returns {void}
   */
  handleLanguageChanged() {
    this.log(`Language changed, re-rendering (${i18n.getLang()}).`);
    if (this.isInitialized && !this.isLoading) {
      void this.reload();
    }
  }

  /**
   * Reloads the page when the view becomes active (a pack may have been opened meanwhile).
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
    this.log('View deactivated.');
  }

  /**
   * Releases the components and the data this screen holds; the listeners and the subscriptions
   * are unwound by `View.destroy()`.
   *
   * @returns {void}
   */
  cleanup() {
    this.profileCard?.destroy();
    this.profileCard = null;
    Object.values(this.buyPreviewCards).forEach((card) => card?.destroy());
    this.buyPreviewCards = { classic: null, fullart: null };
    this.profile = null;
    this.trophyState = null;
    this.collection = null;
    this.entriesByKey = new Map();
    this.sets = new Map();
    this.icons = null;
  }
}

export default ProfileView;
