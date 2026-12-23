/**
 * sw.js - Service worker of MineCards.
 *
 * Reference: `manifest.json` (what turns the page into an installable app, portrait orientation
 * included) and `index.html`, which registers this file.
 *
 * WHAT IT DOES
 * The game is a static single page (HTML + ES modules + CSS + JSON data); once a player has opened
 * it, nothing it needs lives on the server any more. This worker is what makes that true without a
 * network: it keeps the app shell in a cache of its own and fills a second cache with every other
 * resource as it is used, so a second visit - or an installed app - works fully offline.
 *
 * STRATEGIES, one per kind of request
 *   install             `PRECACHE_URLS` (HTML, CSS, every ES module, settings, card catalogues,
 *                       icons, the shared card back, the flip sounds, the 3D model) is fetched once
 *                       and stored, together with the pinned Three.js modules of
 *                       `PRECACHE_CDN_URLS`. This is what makes the FIRST offline start possible,
 *                       instead of only the second one.
 *   navigate            network first, then the cached copy of that exact page, then `index.html`.
 *                       The HTML is never served stale on purpose: a player who reloads must get
 *                       the current version as soon as they are online. The request is sent with
 *                       `cache: 'no-cache'` for that reason: the browser is made to revalidate its
 *                       own copy (GitHub Pages sends `max-age=600`), so a release shows up on the
 *                       first reload instead of ten minutes later.
 *   image               cache first: the illustrations (`cards/`, 374 MB) and the booster artworks
 *                       are heavy and never change under the same path, so the stored copy answers
 *                       at once and the fresh one replaces it in the background. Pictures are the
 *                       ONLY family served from a cache while the player is online, which is also
 *                       what keeps the caches small: everything else costs one request.
 *   same-origin asset   network first: a stylesheet, a module, a sound or a JSON catalogue is
 *                       always fetched, and the cache answers only when the network cannot. The
 *                       files are not fingerprinted, so anything served from a cache can be one
 *                       version late - which is exactly what must never happen to the code.
 *   CDN (unpkg)         cache first: Three.js is pinned to an exact version, so its URL can never
 *                       serve anything else. Caching it offline is what keeps the 3D booster working
 *                       with no network - without it the opening falls back to the 2D image.
 *   everything else     passthrough. Two families of requests MUST NOT be answered from a cache:
 *                       the time providers of `DateSyncManager` and the Google Sheets exports of
 *                       `GiftManager` (both cross-origin, both only useful when fresh).
 *
 * Never cached, beyond the above: any non-GET, any request carrying a `Range` header (a 206 cannot
 * be stored), any request whose `cache` mode forbids reusing a stored copy (`no-store`, `reload`,
 * `no-cache`) - the settings refresh, the gift refresh and the redeem-code refresh ask for exactly
 * that, and answering them from the cache would make the game ignore the very content the player
 * asked it to reload. The private files of the project (the admin tool, `useritem_codes.csv`, the
 * internal documentation) and the worker script itself are excluded too.
 *
 * UPDATING
 * Bump `VERSION` whenever the shell changes: `install` stores the new files under new cache names and
 * `activate` drops every previous one. Without a bump the previous copies would survive, because no
 * request refreshes the cache for a file the visit never asked for.
 */

/* Bump on every change of the precache list or of a strategy. */
const VERSION = 'v340';

/* Prefix of the caches this worker owns. `activate` only ever deletes the caches that carry it, so
   the other projects of the same host (the sibling tools under `external/`) keep theirs. */
const CACHE_PREFIX = 'minecards-';
const SHELL_CACHE = `${CACHE_PREFIX}shell-${VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}runtime-${VERSION}`;
const CDN_CACHE = `${CACHE_PREFIX}cdn-${VERSION}`;
const OWNED_CACHES = new Set([SHELL_CACHE, RUNTIME_CACHE, CDN_CACHE]);

/* The page served to an offline navigation whose own URL is not cached. */
const SHELL_INDEX = './index.html';

/* Third-party origins allowed to be cached. `index.html` and `overlay.html` both map the bare
   specifiers `three` / `three/addons/` to this host through an import map. */
const CDN_ORIGINS = new Set(['https://unpkg.com']);

/* Same-origin paths that never enter a cache: the worker script itself (browsers do not route a
   registration or an update check through the worker, but a page is free to fetch that URL and a
   stored copy could then be handed to a later update), the private tooling of the project, the
   CSV code registry that `.gitignore` keeps out of the repository, and the Digital Asset Links
   file that binds the Android wrapper to this origin - a verifier must always read the live copy,
   never one this worker happened to store. */
const BYPASS_PATTERNS = [/\/sw\.js$/, /^\/admin\//, /\/\.docs\//, /\/\.freebuff\//, /\/\.clinerules\//, /\/\.well-known\//, /\.csv$/];

/**
 * Files fetched at install time: the whole shell, and nothing heavy. The illustrations (`cards/`,
 * 374 MB), the boosters and the mining sounds are deliberately NOT here - they are large,
 * optional per screen and cached on first use by the runtime strategy.
 *
 * Every path is relative to this file, which is what keeps the game working both at the domain root
 * (local development) and under `/projets/minecards/` (production).
 *
 * A module added later and forgotten here is not a bug: it is fetched normally on the visit that
 * needs it and stored by the runtime strategy. Adding it to this list only moves the offline
 * capability from the second visit to the first.
 */
const PRECACHE_URLS = [
  /* Pages: the game itself, the standalone streaming overlay and the read-only page a shared
     binder opens. */
  SHELL_INDEX,
  './overlay.html',
  './collection.html',
  './booster.html',
  './blockyrecap.html',
  /* The manifest, so an offline install still gets its name and icons. */
  './manifest.json',
  /* Icons: what the operating system shows on the home screen and in the task switcher. */
  './assets/icons/favicon-32.png',
  './assets/icons/favicon-48.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
  /* Stylesheets, in the load order of `index.html`: theme tokens, base, components, views, then the
     animation modes last (they override an opening and `accessibility.css` closes the group). */
  /* Fonts first, like in `index.html`: the pixel face of a player title is declared before the
     stylesheets that use it (a title with no font would simply fall back to monospace). */
  './css/fonts.css',
  './assets/fonts/press-start-2p-latin.woff2',
  './assets/fonts/press-start-2p-latin-ext.woff2',
  './css/themes.css',
  './css/base.css',
  './css/views/onboarding.css',
  './css/views/opening.css',
  './css/views/collection.css',
  './css/views/binders.css',
  './css/views/booster-share.css',
  './css/views/stats.css',
  './css/views/minepick.css',
  './css/views/mineblock.css',
  './css/views/craft.css',
  './css/views/profile.css',
  './css/views/titles.css',
  './css/components/trophy.css',
  './css/views/settings.css',
  './css/views/redeem.css',
  './css/views/gifts.css',
  './css/views/info.css',
  './css/views/legal.css',
  './css/views/social.css',
  './css/views/wishlist.css',
  './css/views/yearly-recap.css',
  './css/components/booster-3d.css',
  './css/components/booster-actions.css',
  './css/components/profile-card.css',
  './css/components/generated-card.css',
  './css/components/card-reveal.css',
  './css/components/card-shine.css',
  './css/components/modal.css',
  './css/components/price.css',
  './css/components/changelog-popup.css',
  './css/components/toast.css',
  './css/components/auto-claim.css',
  './css/components/daily-reward.css',
  './css/components/level-reward.css',
  './css/components/card-roulette.css',
  './css/components/error-popup.css',
  './css/components/image-loader.css',
  './css/components/notifications.css',
  './css/components/install-prompt.css',
  './css/components/info-hint.css',
  './css/components/app-menu.css',
  './css/animations/defaults.css',
  './css/animations/opening.css',
  './css/animations/epic.css',
  './css/animations/explosive.css',
  './css/animations/none.css',
  './css/animations/mining.css',
  './css/animations/minepick.css',
  './css/animations/accessibility.css',
  /* ES modules: the entry point and every module it imports, because a missing one is a blank page
     offline - the browser stops execution instead of degrading. */
  './js/app.js',
  './js/yearly-recap.js',
  './js/yearly-recap-image.js',
  './js/yearly-recap-minecards.js',
  './js/yearly-recap-intro.js',
  './js/binder-share.js',
  './js/booster-share.js',
  './js/overlay.js',
  './js/UI/SpaRouter.js',
  './js/UI/components/AutoClaimPopup.js',
  './js/UI/components/AppMenu.js',
  './js/UI/components/PriceIcons.js',
  './js/UI/components/Booster3DRenderer.js',
  './js/UI/components/BoosterActionsMenu.js',
  './js/UI/components/CardComponent.js',
  './js/UI/components/CardEffectsToggle.js',
  './js/UI/components/CardDetailPopup.js',
  './js/UI/components/CardPrint.js',
  './js/UI/components/CardRoulettePopup.js',
  './js/UI/components/CurrencyExpiryPopup.js',
  './js/UI/components/ErrorPopup.js',
  './js/utils/Diagnostics.js',
  './js/utils/ErrorReport.js',
  './js/utils/ErrorReporter.js',
  './js/utils/ErrorLog.js',
  './js/utils/NotificationHistory.js',
  './js/utils/LocalResourceWatch.js',
  './js/utils/ConsoleGate.js',
  './js/utils/ImagePreloader.js',
  './js/UI/components/DailyRewardPopup.js',
  './js/UI/components/LevelRewardPopup.js',
  './js/UI/components/GameNotifier.js',
  './js/UI/components/InfoHint.js',
  './js/UI/components/InstallPrompt.js',
  './js/UI/components/ChangelogPopup.js',
  './js/UI/components/ChangelogAnnouncement.js',
  './js/UI/components/HeaderView.js',
  './js/UI/components/Modal.js',
  './js/UI/components/TraderPurchaseModal.js',
  './js/UI/components/NotificationCenter.js',
  './js/UI/components/FriendCollectionDialog.js',
  './js/UI/components/CrewGallery.js',
  './js/UI/components/FriendBinderDialog.js',
  './js/UI/components/LikeHistoryDialog.js',
  './js/UI/components/ProfileCard.js',
  './js/UI/components/RenamePseudoDialog.js',
  './js/UI/components/FriendshipLevel.js',
  './js/UI/components/SetAnnouncementPopup.js',
  './js/UI/components/SocialTrophyPopup.js',
  './js/UI/components/SocialWishlistPopup.js',
  './js/UI/components/SlotPurchaseModal.js',
  './js/UI/components/ConfirmPopup.js',
  './js/UI/components/Toast.js',
  './js/UI/components/TrophyDetail.js',
  './js/UI/components/ViewHelp.js',
  './js/UI/components/WishlistRemovePopup.js',
  './js/UI/components/TradeIndicators.js',
  './js/UI/views/TradeView.js',
  './js/UI/views/CollectionView.js',
  './js/UI/views/CraftView.js',
  './js/UI/views/GiftsView.js',
  './js/UI/views/InfoView.js',
  './js/UI/views/MineBlockView.js',
  './js/UI/views/MinePickView.js',
  './js/UI/views/OnboardingView.js',
  './js/UI/views/OpeningView.js',
  './js/UI/views/ProfileView.js',
  './js/UI/views/ProgressionView.js',
  './js/UI/views/ShopView.js',
  './js/UI/views/RedeemView.js',
  './js/UI/views/SettingsView.js',
  './js/UI/views/SocialView.js',
  './js/UI/views/StatsView.js',
  './js/UI/views/TitlesView.js',
  './js/UI/views/TrophiesView.js',
  './js/UI/views/View.js',
  './js/business/AccountManager.js',
  './js/business/AccountValueManager.js',
  './js/business/AutoClaimManager.js',
  './js/business/AutosaveManager.js',
  './js/business/BinderManager.js',
  './js/business/BoosterManager.js',
  './js/business/ChangelogManager.js',
  './js/business/CollectionManager.js',
  './js/business/ColorManager.js',
  './js/business/DailyRewardManager.js',
  './js/business/LevelRewardManager.js',
  './js/business/DateSyncManager.js',
  './js/business/EnderPearlManager.js',
  './js/business/GachaEngine.js',
  './js/business/FeatureManager.js',
  './js/business/GiftManager.js',
  './js/business/FriendPickManager.js',
  './js/business/FriendshipManager.js',
  './js/business/LikesManager.js',
  './js/business/MinePickManager.js',
  './js/business/SetAnnouncementManager.js',
  './js/business/MiningManager.js',
  './js/business/CraftManager.js',
  './js/business/GoldenPickaxeManager.js',
  './js/business/TraderManager.js',
  './js/business/IllagerShopManager.js',
  './js/business/IllagerQuestManager.js',
  './js/business/IllagerQuestState.js',
  './js/business/IllagerQuestTypes.js',
  './js/business/ProfileIconManager.js',
  './js/business/ProfileCardManager.js',
  './js/business/ProfileManager.js',
  './js/business/PseudoRules.js',
  './js/business/PromoManager.js',
  './js/business/PromoSet.js',
  './js/business/RandomCardReward.js',
  './js/business/RedeemManager.js',
  './js/business/ReportManager.js',
  './js/business/ReservedNamesManager.js',
  './js/business/SetSchedule.js',
  './js/business/SocialManager.js',
  './js/business/TradeManager.js',
  './js/business/YearlyRecapManager.js',
  './js/business/WishlistManager.js',
  './js/business/SaveSyncManager.js',
  './js/business/SaveSyncState.js',
  './js/business/SaveSyncBoot.js',
  './js/business/SparksManager.js',
  './js/business/TitleManager.js',
  './js/business/TrophyManager.js',
  './js/business/UserItemCode.js',
  './js/classes/Card.js',
  './js/classes/SaveFile.js',
  './js/models/StorageRepository.js',
  './js/utils/AnimationManager.js',
  './js/utils/BinderCode.js',
  './js/utils/FriendLabel.js',
  './js/utils/BootErrors.js',
  './js/utils/BoosterCode.js',
  './js/utils/BoosterShare.js',
  './js/utils/BoosterRenderManager.js',
  './js/utils/CardGenerateManager.js',
  './js/utils/CardRenderManager.js',
  './js/utils/CardSourceManager.js',
  './js/utils/CardTilt.js',
  './js/utils/CardBackdrop.js',
  './js/utils/Clipboard.js',
  './js/utils/CompactNumber.js',
  './js/utils/Percent.js',
  './js/utils/Compression.js',
  './js/utils/ConfigLoader.js',
  './js/utils/config/defaults.js',
  './js/utils/config/normalize.js',
  './js/utils/ApiEnvironment.js',
  './js/utils/DeepLink.js',
  './js/utils/DeveloperAccess.js',
  './js/utils/EventBus.js',
  './js/utils/FocusMode.js',
  './js/utils/FoilManager.js',
  './js/utils/GlowManager.js',
  './js/utils/I18n.js',
  './js/utils/CardLanguage.js',
  './js/utils/ScrollHint.js',
  './js/utils/Shine.js',
  './js/utils/SoundManager.js',
  './js/utils/ThemeManager.js',
  './js/utils/ChangelogDate.js',
  './js/utils/SeededRandom.js',
  './js/utils/ThemeIcons.js',
  './js/utils/UiSounds.js',
  /* Configuration and data: the settings screen, the two languages and the card catalogues. Without
     them the game boots but has nothing to open. */
  './settings/config.json',
  './settings/cardrender.json',
  './assets/img/social.svg',
  './developpers.json',
  './settings/cardsets.json',
  './settings/themes.json',
  './settings/changelog.json',
  './settings/dailyquest.json',
  './settings/colors.json',
  './settings/i18n/fr.json',
  './settings/i18n/en.json',
  './settings/codes.json',
  './settings/daily_connect_rewards.json',
  './settings/level_up_reward.json',
  './settings/defaultRarity.json',
  './settings/mining.json',
  './settings/crafts.json',
  './settings/default_profile_icons.json',
  './settings/default_titles.json',
  './settings/boosters_trophy.json',
  './settings/global_trophy.json',
  './settings/overlay.json',
  './settings/sounds.json',
  './data/boosters/A1.json',
  './data/boosters/A2.json',
  './data/icon.json',
  './data/profile_icons/A1.json',
  './data/titles/A1.json',
  './data/shop/pinned_offers.json',
  /* Promo cards: one file per series, and a series without promos simply has none. Only the files
     that ship are listed (a missing entry costs a warning, never the installation); a promo file
     added later is fetched and stored by the runtime strategy on the visit that needs it. */
  './data/promo_cards/A1.json',
  './data/trophies/A1.json',
  './data/trophies/A2.json',
  './data/trophies/yearly.json',
  /* The medals of the Blocky Recap trophies: the icon of the 2026 entry (`yearly.json`) and the
     rarity medals of the family under `Global/recap`. They are tiny and clicked from the trophy
     page, so they belong to the shell like the catalogue that names them. */
  './assets/img/trophy/recap/2026.webp',
  './assets/img/trophy/Global/recap/bronze.webp',
  './assets/img/trophy/Global/recap/silver.webp',
  './assets/img/trophy/Global/recap/gold.webp',
  './assets/img/trophy/Global/recap/diamond.webp',
  './assets/img/trophy/Global/recap/emerald.webp',
  /* The 374 MB of illustrations under `cards/` and the booster artworks (11 MB) are left to the
     runtime strategy: they are far too big to fetch up front, and the screen that uses one of them
     has to be visited before it can be needed offline anyway. What is stored here is what the core
     loop cannot do without, where a missing file is not a missing decoration: the shared card back
     (drawn on every face-down card), the 3D booster model and the (small) opening and interface
     sounds. */
  './assets/img/card_back.webp',
  /* The counters of the header, in BOTH inks: they sit on screen from the first paint and the active
     theme decides which half of each pair is drawn (`js/utils/ThemeIcons.js`). Precache only the
     black file and a player on `dark` would open the app offline with four empty counters. */
  './assets/img/daily_boosters.png',
  './assets/img/daily_boosters_dark.png',
  './assets/img/bonus_booster.png',
  './assets/img/bonus_booster_dark.png',
  './assets/img/binders.png',
  './assets/img/binders_dark.png',
  './assets/img/sparks.png',
  /* The heart of the like counter: a mask filled with its own ink, shipped once for every theme. */
  './assets/img/heart.svg',
  /* The calendar of the daily connection rewards (a mask, so one file for every theme). */
  './assets/img/calendar.svg',
  /* The two illustrations of the daily quests button, one per scheme: the button sits on the mine
     screen, which is where a player lands, so both files are stored up front. */
  './assets/img/daily_quest_clear.webp',
  './assets/img/daily_quest_dark.webp',
  /* The 41 frames of the mine chest, packed into one 1050 × 900 sheet (7 columns): one request of
     65 KB instead of an animated webp whose frames the view could not address one by one. */
  './assets/img/chest-sprite.webp',
  './assets/img/bundle.png',
  './assets/boostermodel.glb',
  './assets/sound/booster_opening.mp3',
  './assets/sound/card_return.mp3',
  './assets/sound/card_rarity_3.mp3',
  './assets/sound/card_rarity_4.mp3',
  './assets/sound/card_rarity_5.mp3',
  /* The interface map of `settings/sounds.json` is small (a few tens of KB) and plays on the very
     first tab switch, so it belongs to the shell: precaching it with the reload cache mode is also
     what makes a corrected sound file reach a player whose HTTP cache still holds the previous one. */
  './assets/sound/ui/nav_view.mp3',
  './assets/sound/ui/nav_back.mp3',
  './assets/sound/ui/modal_open.mp3',
  './assets/sound/ui/modal_close.mp3',
  './assets/sound/ui/wandering_open.mp3',
  './assets/sound/ui/wandering_close.mp3',
  './assets/sound/ui/illager_shop_open.mp3',
  './assets/sound/ui/illager_shop_close.mp3',
  './assets/sound/ui/chest_open.mp3',
  './assets/sound/ui/chest_close.mp3',
  './assets/sound/ui/panel_open.mp3',
  './assets/sound/ui/panel_close.mp3',
  './assets/sound/ui/filter_change.mp3',
  './assets/sound/ui/section_switch.mp3',
  './assets/sound/ui/card_open.mp3',
  './assets/sound/ui/card_close.mp3',
  './assets/sound/ui/reveal_step.mp3',
  './assets/sound/ui/notification_show.mp3'
];

/**
 * Third-party files precached into `CDN_CACHE`, so the opening screen keeps its 3D booster with no
 * network at all.
 *
 * The list is exactly what `Booster3DRenderer` imports, version included: it loads `three`,
 * `three/addons/loaders/GLTFLoader.js` and `three/addons/environments/RoomEnvironment.js`, and the
 * loader pulls `../utils/BufferGeometryUtils.js` in turn. The import map of `index.html` resolves
 * those bare specifiers to the URLs below, so a typo here is a silently uncached module rather than
 * a broken page - which is why the four are spelled out in full instead of built from three pieces.
 *
 * Fetching them at install costs about 1.4 MB on top of the shell, and saves nothing to the player:
 * the opening screen downloads the same files a few seconds later anyway. A missing one only costs
 * the 2D fallback of the booster, never the game.
 */
const PRECACHE_CDN_URLS = [
  'https://unpkg.com/three@0.160.0/build/three.module.js',
  'https://unpkg.com/three@0.160.0/examples/jsm/loaders/GLTFLoader.js',
  'https://unpkg.com/three@0.160.0/examples/jsm/environments/RoomEnvironment.js',
  'https://unpkg.com/three@0.160.0/examples/jsm/utils/BufferGeometryUtils.js'
];

/* =============================================================================
   install - fill the shell cache
   ============================================================================= */

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

/**
 * Stores every entry of `PRECACHE_URLS` (in the shell cache) and of `PRECACHE_CDN_URLS` (in the CDN
 * cache, where the cache-first strategy looks for them).
 *
 * A single entry that cannot be stored must not abort the whole installation (the CDN unreachable
 * on a flaky network, a file removed from the deployment...): each one is fetched on its own and
 * the failures are reported together. The installation still succeeds, and the runtime strategy
 * picks the missing files up on the visit that requests them.
 *
 * `cache: 'reload'` is what guarantees a fresh copy: without it the browser could hand back the
 * HTTP cache, and a version bump could silently precache the previous files.
 *
 * @returns {Promise<void>} Resolves once the shell is stored (or its failures reported).
 */
async function precache() {
  const shell = await caches.open(SHELL_CACHE);
  const cdn = await caches.open(CDN_CACHE);

  /**
   * Fetches one URL into one cache.
   *
   * @param {Cache} cache - Destination cache.
   * @param {string} url - Absolute or relative (to this worker) URL to store.
   * @returns {Promise<string|null>} A description of the failure, or null on success.
   */
  const store = async (cache, url) => {
    try {
      await cache.add(new Request(url, { cache: 'reload' }));
      return null;
    } catch (error) {
      return `${url} (${error.message})`;
    }
  };

  const failures = await Promise.all([
    ...PRECACHE_URLS.map((url) => store(shell, url)),
    ...PRECACHE_CDN_URLS.map((url) => store(cdn, url))
  ]);

  const missing = failures.filter((failure) => failure !== null);
  if (missing.length > 0) {
    console.warn('[SW] Not precached:', missing.join(', '));
  }

  /* The new worker takes over on this visit rather than waiting for every tab of the game to be
     closed; `activate` then claims the open pages. The HTML is never served stale (see the fetch
     strategy), so this cannot show an outdated screen. */
  await self.skipWaiting();
}

/* =============================================================================
   activate - drop the previous version, take control of the open pages
   ============================================================================= */

self.addEventListener('activate', (event) => {
  event.waitUntil(activate());
});

/**
 * Deletes the caches left by an earlier version of this worker and starts controlling the pages.
 *
 * Only the caches carrying `CACHE_PREFIX` are touched: several projects of the host share one
 * origin, and their caches are none of this worker's business.
 *
 * @returns {Promise<void>} Resolves once the outdated caches are gone and the clients are claimed.
 */
async function activate() {
  const names = await caches.keys();
  const outdated = names.filter((name) => name.startsWith(CACHE_PREFIX) && !OWNED_CACHES.has(name));
  await Promise.all(outdated.map((name) => caches.delete(name)));
  await self.clients.claim();
}

/* =============================================================================
   fetch - one strategy per kind of request
   ============================================================================= */

self.addEventListener('fetch', (event) => {
  const request = event.request;

  /* Only the GETs of the browser are handled: a POST (there is none in the game) and a HEAD must
     reach the server untouched. */
  if (request.method !== 'GET') return;

  /* A media element seeking in a sound asks for a byte range; the answer is a 206, which the Cache
     API refuses to store, and a cached full body is not a valid substitute. Left to the browser. */
  if (request.headers.has('range')) return;

  /* `no-store`, `reload` and `no-cache` all mean "do not answer me with what you already have".
     The game uses the first one for the settings, the gift list and the redeem codes, so these
     requests are handed back to the browser, cache untouched, and reach the server. */
  if (request.cache === 'no-store' || request.cache === 'reload' || request.cache === 'no-cache') return;

  const url = new URL(request.url);

  /* Cross-origin: only the pinned CDN is cached, everything else is left alone - the time providers
     and the Google Sheets exports are only worth anything when they are fresh. */
  if (url.origin !== self.location.origin) {
    if (CDN_ORIGINS.has(url.origin)) {
      event.respondWith(cacheFirst(request, CDN_CACHE));
    }
    return;
  }

  if (isPrivate(url.pathname)) return;

  /* A page: the network is authoritative, the cache is the safety net. */
  if (request.mode === 'navigate') {
    event.respondWith(navigationRequest(request));
    return;
  }

  /* A picture: the only family answered from a cache first. Re-downloading a 200 KB illustration on
     every visit would be a waste, and an artwork never changes under the same path. */
  if (isImage(request, url)) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  /* Anything else same-origin - a stylesheet, a module, a sound, a JSON catalogue - is fetched, and
     the cache only takes over when the network fails. See `networkFirst`. */
  event.respondWith(networkFirst(request));
});

/**
 * True when a same-origin path must stay out of every cache.
 *
 * @param {string} pathname - Path of the request, starting with a slash.
 * @returns {boolean} Whether the request is bypassed (network, and nothing stored).
 */
function isPrivate(pathname) {
  return BYPASS_PATTERNS.some((pattern) => pattern.test(pathname));
}

/**
 * True when a same-origin request carries a picture, and may therefore be answered from the cache.
 *
 * `destination` is the reliable signal for an `<img>` or a CSS background; the extension catches the
 * images the game fetches itself, where `destination` is empty.
 *
 * @param {Request} request - The request.
 * @param {URL} url - Its parsed URL.
 * @returns {boolean} Whether the cache may answer first.
 */
function isImage(request, url) {
  if (request.destination === 'image') return true;
  return /\.(?:png|jpe?g|webp|avif|gif|svg|ico)$/i.test(url.pathname);
}

/**
 * Answers from the network, and falls back to a stored copy only when the network fails.
 *
 * This is what keeps an updated file from being shadowed by a stale one: the shell is still
 * precached at install (an offline start has to work), but while the player is online the server
 * always wins. Stylesheets, modules, sounds and the JSON catalogues therefore show up exactly as a
 * hard reload would show them, with no version query needed.
 *
 * A downloaded file that the shell cache does NOT hold - one shipped after the last `VERSION` bump
 * and forgotten in `PRECACHE_URLS` - is stored in the runtime cache, so that omission costs the
 * offline capability of that one file instead of the whole screen. Nothing else is written there:
 * the runtime cache keeps the pictures, and duplicates of the shell never pile up.
 *
 * @param {Request} request - The same-origin request.
 * @returns {Promise<Response>} The live answer, the stored one, or the offline notice.
 */
async function networkFirst(request) {
  try {
    /* `no-cache` means "ask the server whether your copy is still good", NOT "skip the network".
       The browser's own HTTP cache is what serves a MODULE from ten minutes ago while the page
       itself is fresh (GitHub Pages sends `max-age=600`), which is how a release ends up mixing two
       versions and how `ProfileView` came to demand markup that no longer existed. Revalidating
       costs one conditional request: the server answers 304 and the module arrives untouched when
       nothing changed, and the new bytes when something did. */
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.ok && response.type === 'basic') {
      await remember(request, response.clone());
    }
    return response;
  } catch (error) {
    const runtime = await caches.open(RUNTIME_CACHE);
    const shell = await caches.open(SHELL_CACHE);
    /* `ignoreSearch` matters: the shell stores the bare path and the page asks for `?v=<hash>`. */
    const cached =
      (await runtime.match(request)) ?? (await shell.match(request, { ignoreSearch: true }));
    if (cached) return cached;
    console.warn('[SW] Offline and not cached:', request.url);
    return offlineNotice();
  }
}

/**
 * Stores a downloaded file in the runtime cache, but only when the shell has no copy of it.
 *
 * @param {Request} request - The request that was just served.
 * @param {Response} response - Its cloned answer.
 * @returns {Promise<void>} Resolves once the copy is stored; a storage failure is swallowed so a
 *   working request never turns into an error.
 */
async function remember(request, response) {
  try {
    const shell = await caches.open(SHELL_CACHE);
    if (await shell.match(request, { ignoreSearch: true })) return;
    const runtime = await caches.open(RUNTIME_CACHE);
    await runtime.put(request, response);
  } catch (error) {
    /* Nothing to do: the answer already reached the page. */
  }
}

/**
 * Answers a page navigation.
 *
 * Order: the network, then the stored copy of THAT page, then `index.html`. The last step is what
 * the single-page application needs - `/`, `/?lang=en` and a deep link are all the same document,
 * so an offline reload of any of them must open the game rather than a browser error page. The
 * fallback is only reached when the exact URL is not cached either, which keeps `overlay.html` from
 * being answered with the game.
 *
 * @param {Request} request - The navigation request.
 * @returns {Promise<Response>} The live page, the stored one, or a plain offline notice.
 */
async function navigationRequest(request) {
  try {
    /* `no-cache` asks the server whether the stored page is still current, exactly like the
       same-origin assets below. Without it the HTML could come from the browser's HTTP cache for
       up to ten minutes after a release, and a reload would show the previous version even though
       the player asked for the new one. */
    return await fetch(request, { cache: 'no-cache' });
  } catch (error) {
    const cached = await caches.match(request) || await caches.match(SHELL_INDEX);
    if (cached) return cached;
    return offlineNotice();
  }
}

/**
 * Serves a stored copy immediately and refreshes it in the background.
 *
 * Reserved for the pictures (see `isImage`): they are heavy, and an artwork that changes gets a new
 * path instead of new bytes.
 *
 * The refresh is deliberately not awaited: the player gets the animation now and the next visit gets
 * the new file. A failed refresh is not an error - the stored copy is already the answer - so it is
 * logged and dropped instead of rejecting the promise, which would surface as an unhandled rejection
 * for every request made offline.
 *
 * TWO CACHES ARE READ, in this order:
 *   1. the runtime cache, which holds every file this worker has already passed through - the
 *      freshest copy there is, so it must never be shadowed by an older one;
 *   2. the shell cache, filled at install time. Without this fallback the precache would be dead
 *      weight: a player who installs the game and goes offline WITHOUT a reload in between would
 *      find an empty runtime cache, and every module, stylesheet and catalogue would answer 503
 *      even though they are all sitting in the shell cache.
 *
 * Only a plain same-origin `basic` 200 is stored: an error page or an opaque response would poison
 * the cache for every later visit.
 *
 * @param {Request} request - The asset request.
 * @returns {Promise<Response>} The stored copy, or the network answer when nothing is stored yet.
 */
async function staleWhileRevalidate(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const shell = await caches.open(SHELL_CACHE);
  const cached = (await cache.match(request)) ?? (await shell.match(request));

  const refresh = fetch(request).then((response) => {
    if (response.ok && response.type === 'basic') {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  });

  if (cached) {
    refresh.catch(() => {});
    return cached;
  }

  try {
    return await refresh;
  } catch (error) {
    console.warn('[SW] Offline and not cached:', request.url);
    return offlineNotice();
  }
}

/**
 * Serves a stored copy first, the network only when there is none.
 *
 * Used for the pinned CDN: `three@0.160.0` can never answer anything but the same bytes, so asking
 * for them again is a waste of the player's connection.
 *
 * @param {Request} request - The cross-origin module request.
 * @param {string} cacheName - Cache to read from and write to.
 * @returns {Promise<Response>} The stored copy, the network answer, or a failed response.
 */
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok || response.type === 'opaque') {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    /* A failed module import is not a broken page: `Booster3DRenderer` catches it and shows the 2D
       booster. Reporting the request is enough to explain the fallback in the console. */
    console.warn('[SW] Offline and not cached:', request.url);
    return Response.error();
  }
}

/**
 * Builds the last-resort answer of an offline request that nothing has stored yet.
 *
 * @returns {Response} A 503 with a short plain-text body.
 */
function offlineNotice() {
  return new Response('MineCards : ressource non disponible hors-ligne.', {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}
