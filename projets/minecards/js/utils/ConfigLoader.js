/**
 * ConfigLoader - Loads, validates and caches `settings/config.json`.
 *
 * Reference: `.docs/steps/1.md` (languages list for I18n, themes list for ThemeManager)
 * and `.docs/steps/8.md` (gift sheet identifiers).
 *
 * A single cached copy is shared by I18n, ThemeManager and the business layer so the
 * file is fetched exactly once per page load. The loader is intentionally the only
 * module reading `settings/config.json`: consumers use the typed accessors below, so
 * adding a language, a theme or a new set requires no code change anywhere else.
 */

/** Default configuration file path, relative to the application root. */
export const CONFIG_PATH = 'settings/config.json';

/**
 * Languages the card data is written in, when `cardLanguages` is absent from `config.json`.
 *
 * The card language is independent from the interface language (see `js/utils/CardLanguage.js`):
 * a catalogue only carries the handful of languages its `Name_XX`/`Desc_XX` fields were exported
 * with, which is why this list is not derived from `languages`.
 */
export const DEFAULT_CARD_LANGUAGES = Object.freeze(['fr', 'en']);

/** Card language used when nothing else matches: every catalogue carries it. */
export const DEFAULT_CARD_LANG = 'en';

/**
 * Catalogue of the booster sets, relative to the application root.
 *
 * It holds what the old `boosters.sets` array could not say: the release date of a set and whether
 * it has promo cards. `ConfigLoader.getBoosterSettings().sets` is built from it, so every consumer
 * (the quota, the draw pools, the catalogue) keeps reading one single source.
 */
export const CARDSETS_PATH = 'settings/cardsets.json';

/**
 * Release notes of the game, relative to the application root.
 *
 * One entry per published version, written in release order, each carrying notes translated per
 * language. `SettingsView` draws the page from it, so documenting a release never needs a code
 * change.
 */
export const CHANGELOG_PATH = 'settings/changelog.json';

/**
 * Card render presets, relative to the application root.
 *
 * One entry per generated-card design offered by the "Card render" picker of the settings
 * screen (`js/utils/CardRenderManager.js`). A preset is a complete design, so choosing one only
 * copies its values into the account: nothing else has to know the file exists.
 */
export const CARD_RENDER_PATH = 'settings/cardrender.json';

/**
 * Default settings of the set catalogue.
 *
 * `previewDays` is how many days before its release a set may be shown (booster picker and 3D model
 * only, never openable, never in the collection); 0 hides it completely until the release day.
 */
export const DEFAULT_CARDSET_SETTINGS = Object.freeze({
  previewDays: 3,
  announcementDays: 7,
});

/** Supported timestamp interpretation modes for the time synchronization providers. */
export const TIME_UNITS = Object.freeze(['seconds', 'milliseconds', 'iso', 'http-date']);

/**
 * Supported response formats of the time synchronization providers:
 *   - `json`    : the value is read from `payload[field]`;
 *   - `trace`   : the value is read from a `key=value` line of a plain-text body
 *                 (Cloudflare's `/cdn-cgi/trace` answers `ts=1790903600.000`);
 *   - `headers` : the value is read from `response.headers.get(field)`. Only usable on a
 *                 same-origin URL, where CORS does not filter the response headers.
 */
export const TIME_FORMATS = Object.freeze(['json', 'trace', 'headers']);

/**
 * Default Sparks economy (currency), used whenever `settings/config.json` omits a value.
 * `sellPrice` / `buyPrice` map a card rarity (1-6) to its value in Sparks; `boosterReward`
 * is credited on every booster opening.
 */
export const DEFAULT_SPARKS_SETTINGS = Object.freeze({
  sellPrice: Object.freeze({ 1: 1, 2: 3, 3: 10, 4: 25, 5: 100, 6: 250 }),
  buyPrice: Object.freeze({ 1: 10, 2: 25, 3: 100, 4: 500, 5: 2500, 6: 10000 }),
  boosterReward: 5,
});

/**
 * Default location of the trophy catalogue, used whenever `settings/config.json` omits a path.
 *
 * `boostersConfigPath` describes the tiers recurring on every extension, `globalConfigPath` the
 * account-wide tiers, and `directory` holds one `<setId>.json` per extension with the collection
 * trophies.
 */
export const DEFAULT_TROPHY_SETTINGS = Object.freeze({
  directory: 'data/trophies',
  boostersConfigPath: 'settings/boosters_trophy.json',
  globalConfigPath: 'settings/global_trophy.json',
});

/**
 * Default profile limits: the number of cards that can be pinned in the collection and the number
 * of unlocked trophies highlighted on the profile page.
 */
export const DEFAULT_PROFILE_SETTINGS = Object.freeze({
  maxFavorites: 5,
  maxFeaturedTrophies: 5,
  defaultFavorites: 3,
  defaultFeaturedTrophies: 1,
  favoriteSlotPrices: Object.freeze({ 4: 100, 5: 250 }),
  featuredSlotPrices: Object.freeze({ 2: 25, 3: 100, 4: 250, 5: 500 }),
  defaultName: '',
});

/**
 * Default binder allowance, for a `settings/config.json` that omits or breaks its `binders` section:
 * one binder at level 1, then one more every `unlockEveryLevels` levels.
 */
export const DEFAULT_BINDER_SETTINGS = Object.freeze({
  unlockEveryLevels: 3,
});

/**
 * Default prices of the purchasable features, used whenever `settings/config.json` omits a value.
 *
 * A feature is an extra the player buys with Sparks (`js/business/FeatureManager.js`). The keys are
 * the identifiers the code knows (`FeatureManager.FEATURES`); an identifier declared by the
 * configuration but absent here is kept as written, and one whose price is malformed is dropped
 * rather than sold at an unknown price.
 */
export const DEFAULT_FEATURE_SETTINGS = Object.freeze({
  items: Object.freeze({
    cardLayoutFullArt: Object.freeze({ priceSparks: 1000 }),
    profileIconTiny: Object.freeze({ priceSparks: 75 }),
    profileIconVerySmall: Object.freeze({ priceSparks: 75 }),
    profileIconSmall: Object.freeze({ priceSparks: 75 }),
    profileIconLarge: Object.freeze({ priceSparks: 75 }),
    profileIconVeryLarge: Object.freeze({ priceSparks: 75 }),
    profileIconHuge: Object.freeze({ priceSparks: 75 }),
    profileIconAlignTop: Object.freeze({ priceSparks: 75 }),
    profileIconAlignLeft: Object.freeze({ priceSparks: 75 }),
    profileIconAlignRight: Object.freeze({ priceSparks: 75 }),
    profileIconAlignBottom: Object.freeze({ priceSparks: 75 }),
  }),
});

/**
 * Default settings of the profile card, used whenever `settings/config.json` omits a value.
 *
 * `rarityThresholds` maps a card rarity (1 = Commune … 6 = Unique) to the number of unlocked
 * trophies it takes to reach it. `showRarityBeforeUnlock` maps the same rarities to whether their
 * choice stays listed before that threshold is reached: a missing entry is `true`, which keeps the
 * locked option visible with its trophy count. `defaultArtPath` is the illustration used as the
 * card background when the account has no favourite card to borrow one from, and `seriesDigits` is
 * how many last characters of the account UUID the series line prints.
 */
export const DEFAULT_PROFILE_CARD_SETTINGS = Object.freeze({
  rarityThresholds: Object.freeze({ 1: 0, 2: 5, 3: 15, 4: 30, 5: 50, 6: 150 }),
  showRarityBeforeUnlock: Object.freeze({ 1: true, 2: true, 3: true, 4: true, 5: true, 6: true }),
  defaultArtPath: 'assets/img/card_back.webp',
  seriesDigits: 4,
});

/**
 * Default settings of the tilt interaction on the CARD DETAIL surfaces.
 *
 * A card detail can be dragged with the mouse or the finger: it tilts by at most `maxTiltDegrees`
 * on each axis and shows a slight `thicknessPx` edge, so it reads as an object rather than a flat
 * picture. `enabled: false` puts every card back to a plain image.
 */
export const DEFAULT_CARD_DETAIL_SETTINGS = Object.freeze({
  enabled: true,
  maxTiltDegrees: 15,
  thicknessPx: 6,
});

/**
 * Default locations of the profile avatars, used whenever `settings/config.json` omits a path.
 *
 * `defaultPath` holds the icons every account can pick from the start, `unlockablePath` the icons a
 * trophy unlocks, and `directory` one `<setId>.json` per extension mapping a collection trophy name
 * to the icons it unlocks.
 */
export const DEFAULT_PROFILE_ICON_SETTINGS = Object.freeze({
  defaultPath: 'settings/default_profile_icons.json',
  unlockablePath: 'data/icon.json',
  directory: 'data/profile_icons',
});

/**
 * Default locations of the player titles, used whenever `settings/config.json` omits a path.
 *
 * `defaultPath` holds the titles a LEVEL unlocks, `directory` one `<setId>.json` per extension
 * mapping a collection trophy name to the titles it unlocks. Unlike the icons, a title carries its
 * own text (one per language), so there is no shared unlockable list: the titles of a collection
 * trophy are written in the file that grants them.
 */
export const DEFAULT_TITLE_SETTINGS = Object.freeze({
  defaultPath: 'settings/default_titles.json',
  directory: 'data/titles',
});

/**
 * Default levelling curve: the first level-up costs `baseRequiredExpToLevelUp` XP, every next one
 * costs `incrementRequiredXpBy` XP more, and `experience` is what the account itself earns.
 */
export const DEFAULT_LEVELLING_SETTINGS = Object.freeze({
  defaultLevel: 1,
  baseRequiredExpToLevelUp: 100,
  incrementRequiredXpBy: 25,
  experience: Object.freeze({ everyBooster: 5, everyDistinctCard: 3, nameChanged: 10 }),
});

/**
 * Default locations of the promo card catalogue, used whenever `settings/config.json` omits them.
 *
 * Promo cards (`data/promo_cards/<serie>.json`) are only granted by a redeem code or a gift: they
 * are never drawn from a booster and never counted in a completion ratio. `sets` lists the files to
 * load, named after the series they decorate; it is built from the `promo` flag of
 * `settings/cardsets.json`, so a promo file always sits next to the extension it belongs to.
 */
export const DEFAULT_PROMO_SETTINGS = Object.freeze({
  directory: 'data/promo_cards',
  sets: Object.freeze([]),
});

/**
 * Default settings of the Mine Pick, used whenever `settings/config.json` omits a value.
 *
 * The board holds `boosterCount` simulated openings (10) built from the real booster
 * parameters, `picksPerDay` free picks per UTC day (3) and keeps `historySize` picks for the
 * statistics. `seedSalt` + the UTC day + the account UUID seed the deterministic draw;
 * `setWeightExponent` is the exponent of the extension weight (the highest id is the likeliest).
 */
/**
 * Default rules of the card exchanges (`settings/config.json`, section `trades`).
 *
 * `sameExtension` forces both cards of a trade into the same extension; the rarity is always
 * identical on both sides, so it is not configurable. The per-extension permission is the `trade`
 * flag of `settings/cardsets.json`.
 */
export const DEFAULT_TRADE_SETTINGS = Object.freeze({
  sameExtension: true,
});

export const DEFAULT_MINE_PICK_SETTINGS = Object.freeze({
  boosterCount: 10,
  picksPerDay: 3,
  historySize: 10,
  seedSalt: 'minecards-mine-pick-v1',
  setWeightExponent: 2,
});

/**
 * Default settings of the Mine (MineBlock), used whenever `settings/config.json` omits a value.
 *
 * `configPath` locates the rules of the blocks themselves (`settings/mining.json`: the five kinds,
 * their weight, their hardness and their loot), `blocksPerDay` is the daily allowance of blocks
 * (reset at midnight UTC, like the boosters), `nextBlockDelayMs` is how long the broken block stays
 * on screen before the next one drops in, and `seedSalt` salts the order of the day, which is
 * derived from the account UUID so two accounts never share one.
 */
export const DEFAULT_MINING_SETTINGS = Object.freeze({
  configPath: 'settings/mining.json',
  blocksPerDay: 10,
  nextBlockDelayMs: 100,
  seedSalt: 'minecards-mining-v1',
  blocksPerBundle: 10,
  bundlePriceSparks: 50,
  monthlyBundleLimit: 10,
});

/**
 * Default settings of the shop of the Wandering Trader (`settings/config.json`, section `shop`).
 *
 * `seedSalt` salts the WEEKLY draw, which is derived from the Monday of the current week and from
 * nothing else: every player sees the same shop, and changing the salt rerolls it. `offers` is the
 * composition of that shop (rarity -> how many cards), `rarityValues` what a card of each rarity is
 * worth and `itemsValues` what one unit of each mined resource is worth, both in the same unit, so
 * a price is a sum of resources worth exactly the rarity of the card. `allItemsUniques` decides
 * whether an offer can be bought again once it was bought (false) or is exhausted until the next
 * reroll (true). `pinnedPath` locates the hand-written offers, sold during the window they declare
 * and limited by their own stock.
 */
export const DEFAULT_SHOP_SETTINGS = Object.freeze({
  seedSalt: 'minecards-trader-v1',
  allItemsUniques: true,
  pinnedPath: 'data/shop/pinned_offers.json',
  // Daily resource-for-resource trades shown by the trader: each one exchanges two mined resources
  // for the same value, the dearest side counting one unit (`1 Ultima` against `2 Void Dust`). They
  // are drawn from the UTC day alone, so every player sees the same ones, and they roll over at
  // midnight UTC.
  tradesPerDay: 3,
  rarityValues: Object.freeze({ 1: 50, 2: 100, 3: 250, 4: 500 }),
  itemsValues: Object.freeze({
    'Stone Dust': 1,
    'Sculk Dust': 5,
    'Glowstone Dust': 20,
    'Void Dust': 50,
    Ultima: 100,
  }),
  offers: Object.freeze([
    Object.freeze([1, 2]),
    Object.freeze([2, 1]),
    Object.freeze([3, 1]),
    Object.freeze([4, 1]),
  ]),
  // One resource sold for Sparks, once a day: the quantity is drawn so that its value never
  // exceeds `maxResourceValue`, and the price is `priceMultiplier` times that value.
  dailySparkOffer: Object.freeze({
    maxResourceValue: 100,
    priceMultiplier: 2,
  }),
});

/**
 * Price of one booster bought from the monthly shop.
 *
 * A bought booster lands in its own quota bucket: it survives the daily reset and is only spent
 * after the daily allowance and the bonuses of the selected extension.
 */
export const DEFAULT_EXTRA_BOOSTER_PRICE_SPARKS = 125;

/** Default number of boosters the shop sells per UTC month, shared by every extension. */
export const DEFAULT_MONTHLY_BOOSTER_LIMIT = 10;

/**
 * Default durations (milliseconds) of the opening animation, used whenever an entry of the
 * `animations.list` section omits one of them.
 *
 * `tearMs` is the opening of the pack, `flipMs` a card flip and `staggerMs` the delay between two
 * cards of the summary grid. They are published as `--anim-tear-ms` / `--anim-flip-ms` /
 * `--anim-stagger-ms` by `js/utils/AnimationManager.js`.
 */
export const DEFAULT_ANIMATION_TIMING = Object.freeze({
  tearMs: 700,
  flipMs: 220,
  staggerMs: 60,
});

/**
 * Default pause between two steps of the Illager quest walkthrough, in milliseconds.
 *
 * Read from `questGuide.stepDelayMs` of `settings/config.json`; a value that is absent, negative
 * or not a number falls back to this one. It is a pace, never a rule: the walkthrough can be made
 * instant (0) or deliberately slow without touching the route itself.
 */
export const DEFAULT_QUEST_GUIDE_STEP_DELAY_MS = 250;

/**
 * Default range of the foil intensity setting (`settings.foil` of `config.json`).
 *
 * The values are PERCENTAGES, not the 0-1 factor the stylesheet reads: a percentage is what the
 * slider shows, what the save file stores and what a human edits in the configuration, while
 * `js/utils/FoilManager.js` is the only place that divides by 100. The default (100 %) is the
 * intensity the foil was tuned at, so a player who never touches the setting sees the cards exactly
 * as they were designed.
 */
export const DEFAULT_FOIL_SETTINGS = Object.freeze({
  min: 0,
  max: 100,
  step: 5,
  default: 100,
});

/**
 * Default range of the animated-layers speed slider (`animatedLayers.speed` of `config.json`).
 *
 * The value is a PERCENTAGE of the reference speed: 100 draws one cycle in 30 seconds, 200 in 15
 * seconds, 50 in 60 seconds. Keeping the unit as an integer percentage lets the existing slider
 * validation and clamping apply, while the card only reads the resulting duration.
 */
export const DEFAULT_ANIMATED_LAYERS_SETTINGS = Object.freeze({
  min: 25,
  max: 300,
  step: 5,
  default: 100,
});

/**
 * Defaults of the generated-card module (`cardGenerate` of `config.json`).
 *
 * The module has two sides:
 *   - `animation`: whether each layer animates by default on each layout, how far they zoom, how
 *     much they blur and which speed presets the settings screen offers. The speed RANGE itself
 *     stays next to them, so a developer can edit the bounds and the presets in one place.
 *   - `construction`: the geometry of the classic layout (frame width, header and description
 *     heights) and, per rarity, the frame colour, the accent colour, the symbol printed at the top
 *     right and the colour of that symbol.
 *
 * The values here are the shipped design. A malformed or partial block only falls back to them;
 * it never leaves a card without a colour or a symbol.
 */
/**
 * Default range of the scale a generated layer keeps while it is NOT animated.
 *
 * The value is a PERCENTAGE of the layer's own box: 100 % is the card maker's framing, 120 %
 * crops a little into the artwork, which is what the moving layers look like at rest. It is
 * stored per layout and per layer (`animation.still`), bounded by this single range.
 */
export const DEFAULT_STILL_SCALE_SETTINGS = Object.freeze({
  min: 100,
  max: 150,
  step: 1,
  default: 100,
});

export const DEFAULT_CARD_GENERATE_SETTINGS = Object.freeze({
  animation: Object.freeze({
    background: Object.freeze({ classic: true, fullart: true }),
    underlay: Object.freeze({ classic: true, fullart: true }),
    zoom: Object.freeze({ min: 100, max: 150, step: 1, default: 110 }),
    zoomUnderlay: Object.freeze({ min: 100, max: 150, step: 1, default: 110 }),
    stillScale: DEFAULT_STILL_SCALE_SETTINGS,
    blur: Object.freeze({ min: 0, max: 5, step: 0.5, default: 1.5 }),
    speed: DEFAULT_ANIMATED_LAYERS_SETTINGS,
    speeds: Object.freeze([50, 75, 100, 150, 200, 300]),
  }),
  construction: Object.freeze({
    borderWidth: Object.freeze({ min: 1, max: 8, step: 1, default: 4 }),
    headerHeight: Object.freeze({ min: 8, max: 20, step: 1, default: 10 }),
    bodyHeight: Object.freeze({ min: 30, max: 60, step: 1, default: 50 }),
    rarities: Object.freeze([
      Object.freeze({
        id: 1,
        labelKey: 'rarity.1',
        color: '#4a4a5a',
        accent: '#a0a0b0',
        symbol: '★',
        symbolColor: '#ffffff',
      }),
      Object.freeze({
        id: 2,
        labelKey: 'rarity.2',
        color: '#93b5c6',
        accent: '#4dd0e1',
        symbol: '★★',
        symbolColor: '#ffffff',
      }),
      Object.freeze({
        id: 3,
        labelKey: 'rarity.3',
        color: '#a855f7',
        accent: '#c084fc',
        symbol: '★★★',
        symbolColor: '#ffffff',
      }),
      Object.freeze({
        id: 4,
        labelKey: 'rarity.4',
        color: '#ffd700',
        accent: '#ffb300',
        symbol: '👑',
        symbolColor: '#ffffff',
      }),
      Object.freeze({
        id: 5,
        labelKey: 'rarity.5',
        color: '#ff2a8d',
        accent: '#00ffff',
        symbol: '💎',
        symbolColor: '#ffffff',
      }),
      Object.freeze({
        id: 6,
        labelKey: 'rarity.6',
        color: '#c25700',
        accent: '#e58a2e',
        symbol: '🔶',
        symbolColor: '#ffffff',
      }),
    ]),
  }),
});

/**
 * Completes a per-layout layer switch.
 *
 * Earlier saves stored one boolean for both layouts. A boolean therefore applies to every layout,
 * while a missing or malformed entry falls back to the shipped value of that layout.
 *
 * @param {unknown} value - Stored switch, either a per-layout object or a legacy boolean.
 * @param {Record<string, boolean>} fallback - Shipped value per layout.
 * @returns {Record<string, boolean>} A complete switch per layout.
 */
export function normalizeCardGenerateLayerSwitches(value, fallback) {
  const stored = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  return Object.fromEntries(Object.entries(fallback).map(([layout, enabled]) => {
    const candidate = stored ? stored[layout] : value;
    return [layout, typeof candidate === 'boolean' ? candidate : enabled];
  }));
}

/**
 * Builds the complete per-account design from a normalized `cardGenerate` block.
 *
 * The account and the settings screen both need the same plain object: animation values, geometry
 * values and one rarity row keyed by level. Keeping that conversion next to the configuration
 * defaults means a new module field only has to be added here, not in two methods.
 *
 * @param {{animation: {zoom: object, blur: object},
 *   construction: {borderWidth: object, headerHeight: object, bodyHeight: object,
 *   rarities: Array<object>}}} config - Result of `getCardGenerateSettings()`.
 * @returns {{animation: {background: Record<string, boolean>,
 *   underlay: Record<string, boolean>, zoom: number, blur: number},
 *   construction: {borderWidth: number, headerHeight: number, bodyHeight: number,
 *   rarities: Record<string, {color: string, accent: string, symbol: string,
 *   symbolColor: string}>}}} The complete shipped design.
 */
export function buildCardGenerateDefaults(config) {
  const rarities = {};
  config.construction.rarities.forEach((rarity) => {
    rarities[rarity.id] = {
      color: rarity.color,
      accent: rarity.accent,
      symbol: rarity.symbol,
      symbolColor: rarity.symbolColor,
    };
  });
  const stillRange = config.animation.stillScale ?? DEFAULT_STILL_SCALE_SETTINGS;
  const still = () => ({ classic: stillRange.default, fullart: stillRange.default });
  return {
    animation: {
      background: { ...DEFAULT_CARD_GENERATE_SETTINGS.animation.background },
      underlay: { ...DEFAULT_CARD_GENERATE_SETTINGS.animation.underlay },
      // Two zooms, because a preset can zoom its background and its underlay differently. A design
      // written before they were split carries a single `zoom`, read as the background one.
      zoomBackground: config.animation.zoom.default,
      zoomUnderlay:
        (config.animation.zoomUnderlay ?? config.animation.zoom).default,
      still: { background: still(), underlay: still() },
      blur: config.animation.blur.default,
    },
    construction: {
      borderWidth: config.construction.borderWidth.default,
      headerHeight: config.construction.headerHeight.default,
      bodyHeight: config.construction.bodyHeight.default,
      rarities,
    },
  };
}

/**
 * Default range of the trophy glow slider (`glow.trophies` of `config.json`).
 *
 * A level, not a percentage: 0 switches every trophy halo off, 5 is the strongest one the stylesheet
 * draws, and a new account starts at 2 (the intensity the halos of silver to emerald were tuned at).
 * The cards get their own block later (`glow.cards`), which is why the range is declared per effect.
 */
export const DEFAULT_GLOW_SETTINGS = Object.freeze({
  min: 0,
  max: 5,
  step: 1,
  default: 2,
});

/**
 * Classic lighting and material recipe of the 3D booster.
 *
 * These are the values the opening scene was tuned at before the render modes existed: a fairly
 * matte, slightly metallic surface with a small self-illumination. Every mode of
 * `boosterRender.modes` is completed with the values it omits, and a mode that cannot be read at
 * all falls back to this one, so the scene always has a complete recipe.
 */
export const DEFAULT_BOOSTER_RENDER_MODE = Object.freeze({
  exposure: 0.94,
  environmentIntensity: 0.9,
  ambient: 1.1,
  key: 1.5,
  rim: 0.9,
  front: 0.25,
  hemisphere: 0.4,
  metalness: 0.25,
  roughness: 0.55,
  clearcoat: 0,
  clearcoatRoughness: 0.4,
  emissive: 0.06,
  normalScale: 1,
});

/**
 * Default rendering modes of the 3D booster (`boosterRender` of `settings/config.json`).
 *
 * A single classic mode is enough to keep the opening alive when the block is missing; the shipped
 * `config.json` declares the full set (blister, classic, satin, metal). The ids are stable and are
 * what `settings.boosterRenderMode` stores in the save.
 */
export const DEFAULT_BOOSTER_RENDER_SETTINGS = Object.freeze({
  defaultMode: 'classic',
  modes: Object.freeze([
    Object.freeze({
      id: 'classic',
      labelKey: 'settings.render.classic',
      helpKey: 'settings.render.classicHelp',
      ...DEFAULT_BOOSTER_RENDER_MODE,
    }),
  ]),
});

/**
 * Defaults of the game notifications (`notifications` of `settings/config.json`).
 *
 * `duration` bounds the slider deciding how many SECONDS one notification stays on screen, and
 * `types` lists the kinds the player may switch off (`collection`, `experience`, `title`). A missing
 * or malformed block falls back to these values: the queue always has a readable duration and the
 * settings screen always has at least the three kinds it knows to draw.
 */
export const DEFAULT_NOTIFICATION_SETTINGS = Object.freeze({
  duration: Object.freeze({ min: 1, max: 8, step: 1, default: 3 }),
  // Every kind `settings/config.json` may declare. A kind missing HERE is refused by
  // `AccountManager.updateSettings()` even though the settings screen offers it, which is what made
  // the "quest" and "trade" switches answer "settings could not be saved": the shipped list has to
  // follow the file it validates.
  types: Object.freeze(['collection', 'experience', 'title', 'quest', 'trade', 'friend']),
});

/**
 * Default card render mode (`cardRender` of `config.json`).
 *
 * `default` is the id of the mode a new account renders with (`images`, `custom` or the id of a
 * preset of `cardrender.json`), or null to keep the historical images. The game ships a preset id
 * so the look of a card is a design decision, not the leftover of the first implementation.
 */
export const DEFAULT_CARD_RENDER_SETTINGS = Object.freeze({ default: null });

/**
 * Default bounds of the Follow List refresh delay (`settings.social.refresh` of `config.json`).
 *
 * The value is a number of MINUTES: a followed card read less than that long ago is reused when
 * the Social view opens, while the manual Refresh button remains a forced read.
 */
export const DEFAULT_SOCIAL_REFRESH_SETTINGS = Object.freeze({
  min: 0,
  max: 60,
  step: 1,
  default: 2,
});

/**
 * Default range of the "brillance" setting (`settings.foil.glare` of `config.json`).
 *
 * Same unit and same rules as `DEFAULT_FOIL_SETTINGS`, for the OTHER foil effect: the bright line
 * that sweeps across a card (`css/components/card-shine.css`, layer `.card-shine__gleam`) instead of
 * the shapes of the foil itself. Two ranges rather than one, because the two effects are tuned
 * separately: "Brillance" at 0 % keeps the honeycomb and the embossing of a mythic while leaving the
 * moving line out.
 */
export const DEFAULT_GLARE_SETTINGS = Object.freeze({
  min: 0,
  max: 100,
  step: 5,
  default: 100,
});

/**
 * Default XP granted by a trophy, per rarity ("bronze" … "emerald").
 *
 * A trophy JSON may override it with its own `Experience` field.
 */
export const DEFAULT_EXPERIENCE_PER_TROPHY = Object.freeze({
  bronze: 25,
  silver: 100,
  gold: 250,
  diamond: 500,
  emerald: 1000,
});

export class ConfigLoader {
  /**
   * @param {string} [path=CONFIG_PATH] - Path of the configuration file to fetch.
   */
  constructor(path = CONFIG_PATH) {
    this.path = path;
    /** @type {object|null} Parsed configuration kept in memory. */
    this.cachedConfig = null;
    /** @type {Promise<object>|null} In-flight request used to de-duplicate concurrent loads. */
    this.pendingLoad = null;
    /** @type {Array<{id: string, releaseDate: string|null, promo: boolean}>|null} Set catalogue. */
    this.cachedCardSets = null;
    /** @type {Promise<Array<object>>|null} In-flight request of the set catalogue. */
    this.pendingCardSets = null;
    /** @type {Array<{id: number, version: string, notes: Array<object>}>|null} Release notes. */
    this.cachedChangelog = null;
    /** @type {Promise<Array<object>>|null} In-flight request of the release notes. */
    this.pendingChangelog = null;
    /** @type {Array<object>|null} Card render presets (`cardrender.json`). */
    this.cachedCardRenderModes = null;
    /** @type {Promise<Array<object>>|null} In-flight request of those presets. */
    this.pendingCardRenderModes = null;
  }

  /**
   * Loads `settings/config.json` (cached).
   *
   * @param {object} [options] - Load options.
   * @param {boolean} [options.force=false] - Re-fetch the file even when a cached copy exists.
   * @returns {Promise<object>} The validated configuration object.
   * @throws {Error} When the request fails, when the payload is not valid JSON, or when the
   *   mandatory sections (`languages`, `themes`) are missing or malformed.
   */
  async load({ force = false } = {}) {
    if (this.cachedConfig && !force) return this.cachedConfig;
    if (this.pendingLoad && !force) return this.pendingLoad;

    this.pendingLoad = this.fetchConfig(force);

    try {
      return await this.pendingLoad;
    } catch (error) {
      this.pendingLoad = null;
      throw error;
    }
  }

  /**
   * Performs the fetch, parse and validate steps of `load()`.
   *
   * @param {boolean} force - When true, the browser HTTP cache is bypassed.
   * @returns {Promise<object>} The validated configuration object.
   * @throws {Error} See `load()`.
   */
  async fetchConfig(force) {
    let response;
    try {
      response = await fetch(this.path, { cache: 'no-store' });
    } catch (error) {
      throw new Error(`Unable to fetch "${this.path}" (network error).`, { cause: error });
    }
    if (!response.ok) {
      throw new Error(`Unable to fetch "${this.path}" (HTTP ${response.status}).`);
    }

    let rawConfig;
    try {
      rawConfig = await response.json();
    } catch (error) {
      throw new Error(`"${this.path}" is not valid JSON.`, { cause: error });
    }

    this.cachedConfig = this.validate(rawConfig);
    this.pendingLoad = null;
    return this.cachedConfig;
  }

  /**
   * Returns the cached configuration, loading it when needed.
   *
   * @returns {Promise<object>} The validated configuration object.
   * @throws {Error} See `load()`.
   */
  async getConfig() {
    return this.cachedConfig ?? this.load();
  }

  /**
   * Validates the raw configuration payload.
   *
   * @param {unknown} rawConfig - Parsed JSON payload.
   * @returns {object} The same object, validated (treated as read-only by convention).
   * @throws {Error} When mandatory sections are missing or malformed.
   */
  validate(rawConfig) {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      throw new Error(`"${this.path}" must contain a JSON object.`);
    }

    const languages = rawConfig.languages;
    if (!Array.isArray(languages) || languages.length === 0) {
      throw new Error(`"${this.path}" must declare at least one language in "languages".`);
    }
    languages.forEach((entry, index) => {
      if (!entry || typeof entry.code !== 'string' || entry.code.trim() === '') {
        throw new Error(`"${this.path}" language #${index} is missing a valid "code".`);
      }
    });

    // Optional section: the languages the CARD data is written in (see `CardLanguage`). An older
    // cached `config.json` simply has none, and `CardLanguage` then falls back to `fr`/`en`.
    const cardLanguages = rawConfig.cardLanguages;
    if (cardLanguages !== undefined) {
      if (!Array.isArray(cardLanguages) || cardLanguages.length === 0) {
        throw new Error(`"${this.path}" must declare at least one language in "cardLanguages".`);
      }
      cardLanguages.forEach((entry, index) => {
        if (!entry || typeof entry.code !== 'string' || entry.code.trim() === '') {
          throw new Error(`"${this.path}" card language #${index} is missing a valid "code".`);
        }
      });
    }

    const themes = rawConfig.themes;
    if (!Array.isArray(themes) || themes.length === 0) {
      throw new Error(`"${this.path}" must declare at least one theme in "themes".`);
    }
    themes.forEach((entry, index) => {
      if (!entry || typeof entry.id !== 'string' || entry.id.trim() === '') {
        throw new Error(`"${this.path}" theme #${index} is missing a valid "id".`);
      }
    });

    // Optional section: a browser still holding an older cached `config.json` must not fail its
    // whole boot over it. An absent `animations` simply means "the neutral mode alone", which is
    // what `AnimationManager` falls back to.
    const animationList = rawConfig.animations?.list;
    if (animationList !== undefined) {
      if (!Array.isArray(animationList) || animationList.length === 0) {
        throw new Error(`"${this.path}" must declare at least one animation in "animations.list".`);
      }
      animationList.forEach((entry, index) => {
        if (!entry || typeof entry.id !== 'string' || entry.id.trim() === '') {
          throw new Error(`"${this.path}" animation #${index} is missing a valid "id".`);
        }
      });
    }

    return rawConfig;
  }

  /**
   * Available language codes, in declaration order.
   *
   * @returns {Promise<string[]>} Language codes (e.g. `["fr", "en"]`).
   * @throws {Error} See `load()`.
   */
  async getLanguages() {
    const config = await this.getConfig();
    return config.languages.map((entry) => entry.code);
  }

  /**
   * Available languages with their display labels.
   *
   * @returns {Promise<Array<{code: string, label: string}>>} Language descriptors.
   * @throws {Error} See `load()`.
   */
  async getLanguageOptions() {
    const config = await this.getConfig();
    return config.languages.map((entry) => ({ code: entry.code, label: entry.label || entry.code }));
  }

  /**
   * Language codes the card data is written in, in declaration order.
   *
   * Read from the optional `cardLanguages` array; an older cached `config.json` (or a stripped one)
   * falls back to the languages every catalogue ships with, so the cards always have one.
   *
   * @returns {Promise<string[]>} Language codes (e.g. `["fr", "en"]`).
   * @throws {Error} See `load()`.
   */
  async getCardLanguages() {
    const config = await this.getConfig();
    const declared = Array.isArray(config.cardLanguages) ? config.cardLanguages : [];
    const codes = declared
      .map((entry) =>
        typeof entry?.code === 'string' ? entry.code.trim().toLowerCase() : ''
      )
      .filter((code) => code !== '');
    return codes.length > 0 ? codes : DEFAULT_CARD_LANGUAGES.slice();
  }

  /**
   * Card language used when the browser language is not available.
   *
   * An undeclared or absent `defaultCardLang` falls back to English, then to the first declared
   * language: a typo can never leave the cards in a language the catalogue does not carry.
   *
   * @returns {Promise<string>} A declared card language code.
   * @throws {Error} See `load()`.
   */
  async getDefaultCardLang() {
    const config = await this.getConfig();
    const codes = await this.getCardLanguages();
    const declared =
      typeof config.defaultCardLang === 'string'
        ? config.defaultCardLang.trim().toLowerCase()
        : '';
    if (codes.includes(declared)) return declared;
    return codes.includes(DEFAULT_CARD_LANG) ? DEFAULT_CARD_LANG : codes[0];
  }

  /**
   * Card languages with their display labels, for the settings picker.
   *
   * @returns {Promise<Array<{code: string, label: string}>>} Card language descriptors.
   * @throws {Error} See `load()`.
   */
  async getCardLanguageOptions() {
    const config = await this.getConfig();
    const declared = Array.isArray(config.cardLanguages) ? config.cardLanguages : [];
    const options = declared
      .filter((entry) => typeof entry?.code === 'string' && entry.code.trim() !== '')
      .map((entry) => ({
        code: entry.code.trim().toLowerCase(),
        label: entry.label || entry.code.trim().toUpperCase(),
      }));
    return options.length > 0
      ? options
      : DEFAULT_CARD_LANGUAGES.map((code) => ({ code, label: code.toUpperCase() }));
  }

  /**
   * Animation modes with their labels, durations and their "parodic" flag.
   *
   * @returns {Promise<Array<{id: string, labelKey: string, parodic: boolean, tearMs: number,
   *   flipMs: number, staggerMs: number}>>} Animation descriptors, in declaration order.
   *   Returns an empty array when the section is missing (an older cached `config.json`):
   *   `AnimationManager` then falls back to its built-in neutral mode.
   * @throws {Error} See `load()`.
   */
  async getAnimationOptions() {
    const config = await this.getConfig();
    const list = config.animations?.list;
    if (!Array.isArray(list)) return [];
    return list.map((entry) => ({
      id: entry.id,
      labelKey: entry.labelKey || `settings.animation.${entry.id}`,
      parodic: entry.parodic === true,
      tearMs: ConfigLoader.normalizeDuration(entry.tearMs, DEFAULT_ANIMATION_TIMING.tearMs),
      flipMs: ConfigLoader.normalizeDuration(entry.flipMs, DEFAULT_ANIMATION_TIMING.flipMs),
      staggerMs: ConfigLoader.normalizeDuration(entry.staggerMs, DEFAULT_ANIMATION_TIMING.staggerMs),
    }));
  }

  /**
   * Default animation id (falls back to the first declared mode, then to "normal").
   *
   * @returns {Promise<string>} An animation id guaranteed to be declared.
   * @throws {Error} See `load()`.
   */
  async getDefaultAnimation() {
    const config = await this.getConfig();
    const ids = (config.animations?.list ?? []).map((entry) => entry.id);
    if (ids.length === 0) return 'normal';
    return ids.includes(config.animations?.default) ? config.animations.default : ids[0];
  }

  /**
   * Pause between two steps of the guided navigation of the Illager quests.
   *
   * Declared in `questGuide.stepDelayMs` of `settings/config.json`. A missing, negative or
   * non-numeric value keeps the shipped default; a valid value is rounded to a whole number of
   * milliseconds, so a hand-edited 250.7 can only change the pace by half a millisecond.
   *
   * @returns {Promise<number>} The delay in milliseconds (0 allowed).
   * @throws {Error} See `load()`.
   */
  async getQuestGuideStepDelay() {
    const config = await this.getConfig();
    const delay = Number(config.questGuide?.stepDelayMs);
    if (!Number.isFinite(delay) || delay < 0) return DEFAULT_QUEST_GUIDE_STEP_DELAY_MS;
    return Math.round(delay);
  }

  /**
   * Foil rendering settings: the range of the intensity slider.
   *
   * The four values are made consistent here rather than trusted: `min` stays under `max`, `step`
   * never exceeds the span, and the default sits inside the range. A partially edited section can
   * therefore only cost a wider or narrower slider, never a broken one.
   *
   * @returns {Promise<{min: number, max: number, step: number, default: number}>} The bounds, in
   *   percentages.
   * @throws {Error} See `load()`.
   */
  async getFoilSettings() {
    const config = await this.getConfig();
    return ConfigLoader.normalizeSliderRange(config.foil, DEFAULT_FOIL_SETTINGS);
  }

  /**
   * Brillance settings: the range of the slider driving the sweeping line of the foil.
   *
   * It is declared as `foil.glare`, next to the foil it belongs to, so the two sliders of the same
   * panel are configured side by side; a missing or malformed block falls back to its own defaults
   * through the very same validation as the foil above.
   *
   * @returns {Promise<{min: number, max: number, step: number, default: number}>} The bounds, in
   *   percentages.
   * @throws {Error} See `load()`.
   */
  async getGlareSettings() {
    const config = await this.getConfig();
    return ConfigLoader.normalizeSliderRange(config.foil?.glare, DEFAULT_GLARE_SETTINGS);
  }

  /**
   * Range of the trophy glow slider (`glow.trophies` of `settings/config.json`).
   *
   * A level from 0 to 5 by default, declared per effect so a future card glow can have its own
   * bounds. Same validation as the foil sliders: a partially edited block only costs a narrower
   * slider, never a broken one.
   *
   * @returns {Promise<{min: number, max: number, step: number, default: number}>} The bounds.
   * @throws {Error} See `load()`.
   */
  async getGlowSettings() {
    const config = await this.getConfig();
    return ConfigLoader.normalizeSliderRange(config.glow?.trophies, DEFAULT_GLOW_SETTINGS);
  }

  /**
   * Range and default of the animated-layers speed slider
   * (`cardGenerate.animation.speed`; the old `animatedLayers.speed` is still read).
   *
   * The percentage is a speed multiplier: 100 % keeps the reference 30-second cycle, 200 % runs
   * it in 15 seconds, 50 % stretches it to 60 seconds. A partially edited block only changes the
   * slider bounds; a missing block falls back to these shipped values.
   *
   * @returns {Promise<{min: number, max: number, step: number, default: number}>} The bounds, in
   *   percent of the reference speed.
   * @throws {Error} See `load()`.
   */
  async getAnimatedLayersSettings() {
    const config = await this.getConfig();
    // The block moved under `cardGenerate.animation`; the old `animatedLayers.speed` is still
    // accepted so a configuration written before the module existed keeps working.
    return ConfigLoader.normalizeSliderRange(
      config.cardGenerate?.animation?.speed ?? config.animatedLayers?.speed,
      DEFAULT_ANIMATED_LAYERS_SETTINGS
    );
  }

  /**
   * Settings of the generated-card module (`cardGenerate` of `config.json`).
   *
   * The method returns the validated defaults and bounds, not the values of an account: the caller
   * merges the stored overrides with `AccountManager.sanitizeCardGenerateSettings()`. Every slider
   * block goes through `normalizeDecimalRange` so the blur can carry a half-pixel step; numeric
   * values are clamped, never trusted. Rarities are always returned as one complete entry per
   * level 1-6, in display order, even when the configuration omits one.
   *
   * @returns {Promise<{animation: {zoom: {min: number, max: number, step: number, default: number},
   *   blur: {min: number, max: number, step: number, default: number},
   *   speed: {min: number, max: number, step: number, default: number}, speeds: number[]},
   *   construction: {borderWidth: {min: number, max: number, step: number, default: number},
   *   headerHeight: {min: number, max: number, step: number, default: number},
   *   bodyHeight: {min: number, max: number, step: number, default: number},
   *   rarities: Array<{id: number, labelKey: string, color: string, accent: string,
   *   symbol: string, symbolColor: string}>}}>} The validated module.
   * @throws {Error} See `load()`.
   */
  async getCardGenerateSettings() {
    const config = await this.getConfig();
    return ConfigLoader.normalizeCardGenerateSettings(config.cardGenerate);
  }

  /**
   * Validates a raw `cardGenerate` block.
   *
   * Kept separate from `getCardGenerateSettings()` so a caller that already has the parsed
   * configuration (the admin card browser) can normalize it without fetching the file again.
   *
   * @param {unknown} block - Raw `cardGenerate` value.
   * @returns {object} The validated module (see `getCardGenerateSettings()`).
   */
  static normalizeCardGenerateSettings(block) {
    const animation = block?.animation;
    const construction = block?.construction;
    const speed = ConfigLoader.normalizeSliderRange(
      animation?.speed,
      DEFAULT_CARD_GENERATE_SETTINGS.animation.speed
    );

    return {
      animation: {
        zoom: ConfigLoader.normalizeDecimalRange(
          animation?.zoom,
          DEFAULT_CARD_GENERATE_SETTINGS.animation.zoom
        ),
        zoomUnderlay: ConfigLoader.normalizeDecimalRange(
          animation?.zoomUnderlay ?? animation?.zoom,
          DEFAULT_CARD_GENERATE_SETTINGS.animation.zoomUnderlay
        ),
        stillScale: ConfigLoader.normalizeDecimalRange(
          animation?.stillScale ?? animation?.still,
          DEFAULT_CARD_GENERATE_SETTINGS.animation.stillScale
        ),
        blur: ConfigLoader.normalizeDecimalRange(
          animation?.blur,
          DEFAULT_CARD_GENERATE_SETTINGS.animation.blur
        ),
        speed,
        speeds: ConfigLoader.normalizeAnimatedSpeeds(
          animation?.speeds,
          DEFAULT_CARD_GENERATE_SETTINGS.animation.speeds,
          speed
        ),
      },
      construction: {
        borderWidth: ConfigLoader.normalizeDecimalRange(
          construction?.borderWidth,
          DEFAULT_CARD_GENERATE_SETTINGS.construction.borderWidth
        ),
        headerHeight: ConfigLoader.normalizeDecimalRange(
          construction?.headerHeight,
          DEFAULT_CARD_GENERATE_SETTINGS.construction.headerHeight
        ),
        bodyHeight: ConfigLoader.normalizeDecimalRange(
          construction?.bodyHeight,
          DEFAULT_CARD_GENERATE_SETTINGS.construction.bodyHeight
        ),
        rarities: ConfigLoader.normalizeCardGenerateRarities(construction?.rarities),
      },
    };
  }

  /**
   * Card render presets (`settings/cardrender.json`).
   *
   * Read once and kept in memory: the Appearance picker and the advanced panel both read the very
   * same list, so they can never disagree on what a mode is. The file is validated here rather
   * than by its consumers: an entry without an id is dropped (the picker could neither label nor
   * store it), a duplicate keeps its first declaration, and every number is snapped to the range
   * of the matching `cardGenerate` setting.
   *
   * @param {object} [options] - Load options.
   * @param {boolean} [options.force=false] - Re-fetch the file even when a cached copy exists.
   * @returns {Promise<Array<{id: string, name: Record<string, string>,
   *   requiresDeveloperMode: boolean, animatedLayers: boolean, speedPercent: number,
   *   design: object}>>} The validated presets, in declaration order.
   * @throws {Error} When the file cannot be read or is not valid JSON.
   */
  async getCardRenderModes({ force = false } = {}) {
    if (this.cachedCardRenderModes && !force) return this.cachedCardRenderModes;
    if (this.pendingCardRenderModes && !force) return this.pendingCardRenderModes;

    this.pendingCardRenderModes = (async () => {
      let response;
      try {
        response = await fetch(CARD_RENDER_PATH, { cache: 'no-store' });
      } catch (error) {
        throw new Error(`Unable to fetch "${CARD_RENDER_PATH}" (network error).`, { cause: error });
      }
      if (!response.ok) {
        throw new Error(`Unable to fetch "${CARD_RENDER_PATH}" (HTTP ${response.status}).`);
      }

      let raw;
      try {
        raw = await response.json();
      } catch (error) {
        throw new Error(`"${CARD_RENDER_PATH}" is not valid JSON.`, { cause: error });
      }

      this.cachedCardRenderModes = ConfigLoader.normalizeCardRenderModes(raw);
      this.pendingCardRenderModes = null;
      return this.cachedCardRenderModes;
    })();

    try {
      return await this.pendingCardRenderModes;
    } catch (error) {
      this.pendingCardRenderModes = null;
      throw error;
    }
  }

  /**
   * Validates the raw card render presets.
   *
   * The accepted shape is `{ modes: [...] }`; a bare array is still read, so a file written before
   * the wrapper existed keeps working. Each entry carries a name, whether it needs the basic
   * developer mode, and a complete design: nothing is merged with the configuration at use time.
   *
   * @param {unknown} raw - Parsed JSON of `settings/cardrender.json`.
   * @returns {Array<object>} The validated presets, in declaration order.
   */
  static normalizeCardRenderModes(raw) {
    const declared = Array.isArray(raw) ? raw : Array.isArray(raw?.modes) ? raw.modes : [];
    const seen = new Set();
    const modes = [];

    declared.forEach((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      if (typeof entry.id !== 'string' || entry.id.trim() === '') return;
      const id = entry.id.trim();
      if (seen.has(id)) return;
      seen.add(id);

      const design = buildCardGenerateDefaults(DEFAULT_CARD_GENERATE_SETTINGS);
      const layout = (name) =>
        entry.animation && typeof entry.animation[name] === 'object' ? entry.animation[name] : {};
      const classic = layout('classic');
      const fullart = layout('fullart');
      const still = (layoutEntry, key) =>
        ConfigLoader.normalizeValueInRange(
          layoutEntry[key],
          DEFAULT_CARD_GENERATE_SETTINGS.animation.stillScale
        );

      design.animation.background = {
        classic: classic.animateBackground !== false,
        fullart: fullart.animateBackground !== false,
      };
      design.animation.underlay = {
        classic: classic.animateUnderlay !== false,
        fullart: fullart.animateUnderlay !== false,
      };
      design.animation.still = {
        background: {
          classic: still(classic, 'stillBackgroundScalePercent'),
          fullart: still(fullart, 'stillBackgroundScalePercent'),
        },
        underlay: {
          classic: still(classic, 'stillUnderlayScalePercent'),
          fullart: still(fullart, 'stillUnderlayScalePercent'),
        },
      };
      design.animation.zoomBackground = ConfigLoader.normalizeValueInRange(
        entry.backgroundZoomPercent,
        DEFAULT_CARD_GENERATE_SETTINGS.animation.zoom
      );
      design.animation.zoomUnderlay = ConfigLoader.normalizeValueInRange(
        entry.underlayZoomPercent,
        DEFAULT_CARD_GENERATE_SETTINGS.animation.zoomUnderlay
      );
      design.animation.blur = ConfigLoader.normalizeValueInRange(
        entry.blurPx,
        DEFAULT_CARD_GENERATE_SETTINGS.animation.blur
      );
      design.construction.borderWidth = ConfigLoader.normalizeValueInRange(
        entry.borderWidth,
        DEFAULT_CARD_GENERATE_SETTINGS.construction.borderWidth
      );
      design.construction.headerHeight = ConfigLoader.normalizeValueInRange(
        entry.headerHeightPercent,
        DEFAULT_CARD_GENERATE_SETTINGS.construction.headerHeight
      );
      design.construction.bodyHeight = ConfigLoader.normalizeValueInRange(
        entry.bodyHeightPercent,
        DEFAULT_CARD_GENERATE_SETTINGS.construction.bodyHeight
      );

      // The file names the columns from the point of view of the designer (`tier`, `borderColor`);
      // the shared rarity normalizer speaks the vocabulary of `cardGenerate`.
      const declaredRarities = Array.isArray(entry.rarities)
        ? entry.rarities.map((row) => ({
            id: row?.tier,
            color: row?.borderColor,
            accent: row?.accentColor,
            symbol: row?.symbol,
            symbolColor: row?.symbolColor,
          }))
        : [];
      ConfigLoader.normalizeCardGenerateRarities(declaredRarities).forEach((rarity) => {
        design.construction.rarities[rarity.id] = {
          color: rarity.color,
          accent: rarity.accent,
          symbol: rarity.symbol,
          symbolColor: rarity.symbolColor,
        };
      });

      const declaredName =
        entry.name && typeof entry.name === 'object' && !Array.isArray(entry.name)
          ? Object.fromEntries(
              Object.entries(entry.name).filter(
                ([, value]) => typeof value === 'string' && value.trim() !== ''
              )
            )
          : {};
      const singleName = typeof entry.name === 'string' ? entry.name.trim() : '';
      const name =
        Object.keys(declaredName).length > 0
          ? declaredName
          : { fr: singleName || id, en: singleName || id };

      modes.push({
        id,
        name,
        requiresDeveloperMode: entry.requiresDeveloperMode === true,
        animatedLayers: entry.animatedLayers === true,
        speedPercent: ConfigLoader.normalizeValueInRange(
          entry.speedPercent,
          DEFAULT_ANIMATED_LAYERS_SETTINGS
        ),
        design,
      });
    });

    return modes;
  }

  /**
   * Rendering modes of the 3D booster (`boosterRender` of `settings/config.json`).
   *
   * Every mode is a complete recipe: a numeric value that is missing or unusable is replaced by
   * the classic one, and a value outside its documented range is clamped. A mode without an `id`
   * is ignored (the picker could neither label nor store it), a duplicate id keeps its first
   * declaration, and an empty list falls back to the classic mode so the opening always has a
   * scene to build. `labelKey` / `helpKey` default to `settings.render.<id>` and
   * `settings.render.<id>Help`, which is what a new mode only needs in the dictionaries.
   *
   * @returns {Promise<{defaultMode: string, modes: Array<{id: string, labelKey: string,
   *   helpKey: string, exposure: number, environmentIntensity: number, ambient: number,
   *   key: number, rim: number, front: number, hemisphere: number, metalness: number,
   *   roughness: number, clearcoat: number, clearcoatRoughness: number, emissive: number,
   *   normalScale: number}>}>} The default id and the validated modes, in declaration order.
   * @throws {Error} See `load()`.
   */
  async getBoosterRenderSettings() {
    const config = await this.getConfig();
    const block = config.boosterRender;
    const declared = Array.isArray(block?.modes) ? block.modes : [];
    const seen = new Set();
    const modes = [];

    declared.forEach((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      if (typeof entry.id !== 'string' || entry.id.trim() === '') return;
      const id = entry.id.trim().toLowerCase();
      if (seen.has(id)) return;
      seen.add(id);

      const fallback = DEFAULT_BOOSTER_RENDER_MODE;
      modes.push({
        id,
        labelKey:
          typeof entry.labelKey === 'string' && entry.labelKey.trim() !== ''
            ? entry.labelKey.trim()
            : `settings.render.${id}`,
        helpKey:
          typeof entry.helpKey === 'string' && entry.helpKey.trim() !== ''
            ? entry.helpKey.trim()
            : `settings.render.${id}Help`,
        exposure: ConfigLoader.normalizeNumberInRange(entry.exposure, fallback.exposure, 0.1, 3),
        environmentIntensity: ConfigLoader.normalizeNumberInRange(
          entry.environmentIntensity,
          fallback.environmentIntensity,
          0,
          4
        ),
        ambient: ConfigLoader.normalizeNumberInRange(entry.ambient, fallback.ambient, 0, 5),
        key: ConfigLoader.normalizeNumberInRange(entry.key, fallback.key, 0, 5),
        rim: ConfigLoader.normalizeNumberInRange(entry.rim, fallback.rim, 0, 5),
        front: ConfigLoader.normalizeNumberInRange(entry.front, fallback.front, 0, 5),
        hemisphere: ConfigLoader.normalizeNumberInRange(
          entry.hemisphere,
          fallback.hemisphere,
          0,
          5
        ),
        metalness: ConfigLoader.normalizeNumberInRange(entry.metalness, fallback.metalness, 0, 1),
        roughness: ConfigLoader.normalizeNumberInRange(entry.roughness, fallback.roughness, 0, 1),
        clearcoat: ConfigLoader.normalizeNumberInRange(entry.clearcoat, fallback.clearcoat, 0, 1),
        clearcoatRoughness: ConfigLoader.normalizeNumberInRange(
          entry.clearcoatRoughness,
          fallback.clearcoatRoughness,
          0,
          1
        ),
        emissive: ConfigLoader.normalizeNumberInRange(entry.emissive, fallback.emissive, 0, 2),
        normalScale: ConfigLoader.normalizeNumberInRange(
          entry.normalScale,
          fallback.normalScale,
          0,
          3
        ),
      });
    });

    const list =
      modes.length > 0
        ? modes
        : DEFAULT_BOOSTER_RENDER_SETTINGS.modes.map((mode) => ({ ...mode }));
    const requested =
      typeof block?.defaultMode === 'string' ? block.defaultMode.trim().toLowerCase() : '';
    const defaultMode = list.some((mode) => mode.id === requested)
      ? requested
      : list[0].id;

    return { defaultMode, modes: list };
  }

  /**
   * Bounds of the notification duration slider, and the kinds that can be switched off.
   *
   * The duration is expressed in SECONDS (`notifications.duration`); the center converts it to
   * milliseconds when it schedules a message. An unknown type in the configuration is ignored and
   * an empty list falls back to the shipped three, so the settings screen can always render one
   * switch per kind it knows.
   *
   * @returns {Promise<{duration: {min: number, max: number, step: number, default: number},
   *   types: string[]}>} The duration bounds and the known types.
   * @throws {Error} See `load()`.
   */
  async getNotificationSettings() {
    const config = await this.getConfig();
    const block = config.notifications;
    const duration = ConfigLoader.normalizeSliderRange(
      block?.duration,
      DEFAULT_NOTIFICATION_SETTINGS.duration
    );
    const declared = Array.isArray(block?.types) ? block.types : [];
    const known = DEFAULT_NOTIFICATION_SETTINGS.types;
    const types = known.filter((type) => declared.includes(type));
    return { duration, types: types.length > 0 ? types : known.slice() };
  }

  /**
   * Card render mode a new account starts with (`cardRender.default` of `config.json`).
   *
   * The value is either `images`, `custom`, or the id of a preset of `settings/cardrender.json`;
   * null keeps the historical images. The id is returned as written: an unknown one is resolved by
   * `AccountManager` (it simply finds no preset), so the configuration can never break a card.
   *
   * @returns {Promise<{default: string|null}>} The shipped mode id, or null.
   * @throws {Error} See `load()`.
   */
  async getCardRenderSettings() {
    const config = await this.getConfig();
    const block = config?.cardRender;
    const value = block && typeof block === 'object' ? block.default : null;
    const id = typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
    return { default: id ?? DEFAULT_CARD_RENDER_SETTINGS.default };
  }

  /**
   * Bounds of the minimum delay between two reads of a followed player's card.
   *
   * The unit is MINUTES. A missing or malformed block falls back to the shipped two minutes, so a
   * partially edited configuration can never disable the cache or make the slider unusable.
   *
   * @returns {Promise<{min: number, max: number, step: number, default: number}>} The delay bounds.
   * @throws {Error} See `load()`.
   */
  async getSocialRefreshSettings() {
    const config = await this.getConfig();
    return ConfigLoader.normalizeSliderRange(
      config.social?.refresh,
      DEFAULT_SOCIAL_REFRESH_SETTINGS
    );
  }

  /**
   * Validates one `{ min, max, step, default }` slider block.
   *
   * Shared by the two foil sliders and the trophy glow slider: they are bounded by the same rules,
   * and having a single implementation is what keeps a partially edited section harmless for all of
   * them. The unit (percents or levels) belongs to the caller.
   *
   * @param {unknown} raw - Raw block read from `config.json`.
   * @param {{min: number, max: number, step: number, default: number}} defaults - Fallback bounds.
   * @returns {{min: number, max: number, step: number, default: number}} Consistent bounds.
   */
  static normalizeSliderRange(raw, defaults) {
    const block = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

    const min = ConfigLoader.normalizeIntegerInRange(block.min, defaults.min, 0, defaults.max - 1);
    const max = ConfigLoader.normalizeIntegerInRange(block.max, defaults.max, min + 1, defaults.max);
    const step = ConfigLoader.normalizeIntegerInRange(block.step, defaults.step, 1, max - min);
    const fallbackDefault = Math.min(Math.max(defaults.default, min), max);

    return {
      min,
      max,
      step,
      default: ConfigLoader.normalizeIntegerInRange(block.default, fallbackDefault, min, max),
    };
  }

  /**
   * Validates a slider block that may carry decimal steps (the card blur uses half pixels).
   *
   * The same contract as `normalizeSliderRange()`, without forcing whole numbers. A min/max pair
   * that cannot be read keeps the shipped bounds, and the step is always positive.
   *
   * @param {unknown} raw - Raw block read from `config.json`.
   * @param {{min: number, max: number, step: number, default: number}} defaults - Fallback bounds.
   * @returns {{min: number, max: number, step: number, default: number}} Consistent bounds.
   */
  static normalizeDecimalRange(raw, defaults) {
    const block = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const finite = (value, fallback) => {
      const number = Number(value);
      return Number.isFinite(number) ? number : fallback;
    };

    const min = Math.max(0, finite(block.min, defaults.min));
    const max = Math.max(min + 0.1, finite(block.max, defaults.max));
    const step = Math.max(0.1, finite(block.step, defaults.step));
    const fallbackDefault = Math.min(Math.max(finite(block.default, defaults.default), min), max);
    return { min, max, step, default: fallbackDefault };
  }

  /**
   * Snaps a value to a declared slider range.
   *
   * Unlike `normalizeDecimalRange()` this validates a VALUE, not the bounds: it is what a preset
   * of `cardrender.json` needs, since a hand-edited file can only cost a narrower effect.
   *
   * @param {unknown} value - Candidate value.
   * @param {{min: number, max: number, step: number, default: number}} range - Declared bounds.
   * @returns {number} The value, clamped to the range and snapped to its step.
   */
  static normalizeValueInRange(value, range) {
    const number = Number(value);
    const candidate = Number.isFinite(number) ? number : range.default;
    const clamped = Math.min(range.max, Math.max(range.min, candidate));
    const steps = Math.round((clamped - range.min) / range.step);
    return Number(Math.min(range.max, range.min + steps * range.step).toFixed(4));
  }

  /**
   * Validates the speed presets offered by the card animation panel.
   *
   * The values are integer percentages of the reference speed. Duplicates are dropped, the order
   * of the file is kept, and an empty or unreadable list falls back to the shipped presets.
   *
   * @param {unknown} raw - `cardGenerate.animation.speeds`.
   * @param {readonly number[]} defaults - Shipped presets.
   * @returns {number[]} Unique speeds, slowest/fastest in declaration order.
   */
  static normalizeAnimatedSpeeds(raw, defaults, range = DEFAULT_ANIMATED_LAYERS_SETTINGS) {
    const between = (value) => value >= range.min && value <= range.max;
    const valid = (list) => {
      const seen = new Set();
      const speeds = [];
      list.forEach((entry) => {
        const value = Number(entry);
        if (!Number.isFinite(value) || !between(value)) return;
        const steps = Math.round((value - range.min) / range.step);
        const speed = range.min + steps * range.step;
        if (!between(speed) || seen.has(speed)) return;
        seen.add(speed);
        speeds.push(speed);
      });
      return speeds;
    };

    if (Array.isArray(raw)) {
      const speeds = valid(raw);
      if (speeds.length > 0) return speeds;
    }
    const fallback = valid(defaults);
    return fallback.length > 0 ? fallback : [range.default];
  }

  /**
   * Reads one colour as a six-digit hex code.
   *
   * A short `#abc` is expanded; anything else falls back to the shipped colour. The stylesheet and
   * the `<input type="color">` both expect the same six-digit form, so normalizing here avoids a
   * card that reads a valid colour while the picker shows black.
   *
   * @param {unknown} value - Candidate colour.
   * @param {string} fallback - Shipped colour.
   * @returns {string} A lowercase `#rrggbb` colour.
   */
  static normalizeHexColor(value, fallback) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(text)) {
      return `#${text
        .slice(1)
        .split('')
        .map((part) => part + part)
        .join('')}`.toLowerCase();
    }
    return fallback;
  }

  /**
   * Reads the symbol printed at the top right of a generated card.
   *
   * Symbols are short by design (`★`, `★★★`, `💎`): the first eight code points are kept, which
   * leaves room for a composed emoji without letting a pasted paragraph crush the header.
   *
   * @param {unknown} value - Candidate symbol.
   * @param {string} fallback - Shipped symbol.
   * @returns {string} The symbol, or the fallback when empty.
   */
  static normalizeGeneratedSymbol(value, fallback) {
    const text = typeof value === 'string' ? value.trim() : '';
    const symbol = [...text].slice(0, 8).join('');
    return symbol === '' ? fallback : symbol;
  }

  /**
   * Completes the rarity construction list of the card module.
   *
   * The configuration declares an array (the shipped form). Each of the six levels always gets
   * one complete row, in level order, so the settings screen never has to guess what a partial
   * configuration omitted.
   *
   * @param {unknown} raw - `cardGenerate.construction.rarities`.
   * @returns {Array<{id: number, labelKey: string, color: string, accent: string, symbol: string,
   *   symbolColor: string}>} One entry per rarity.
   */
  static normalizeCardGenerateRarities(raw) {
    const entries = Array.isArray(raw) ? raw : [];
    const byId = new Map();
    entries.forEach((entry) => {
      if (!entry || typeof entry !== 'object') return;
      const id = Number(entry.id);
      if (!Number.isInteger(id) || id < 1 || id > 6 || byId.has(id)) return;
      byId.set(id, entry);
    });

    return DEFAULT_CARD_GENERATE_SETTINGS.construction.rarities.map((fallback) => {
      const entry = byId.get(fallback.id) ?? {};
      return {
        id: fallback.id,
        labelKey:
          typeof entry.labelKey === 'string' && entry.labelKey.trim() !== ''
            ? entry.labelKey.trim()
            : fallback.labelKey,
        color: ConfigLoader.normalizeHexColor(entry.color, fallback.color),
        accent: ConfigLoader.normalizeHexColor(entry.accent, fallback.accent),
        symbol: ConfigLoader.normalizeGeneratedSymbol(entry.symbol, fallback.symbol),
        symbolColor: ConfigLoader.normalizeHexColor(entry.symbolColor, fallback.symbolColor),
      };
    });
  }

  /**
   * Catalogue of the booster sets (`settings/cardsets.json`).
   *
   * The file is fetched once and cached like the configuration: the sets ship with the application
   * and never change while the page is open. Entries are validated here rather than at each use -
   * an empty identifier is dropped, a duplicate is ignored, an unreadable release date becomes
   * `null` (meaning "available right away") - so a partially edited catalogue can never make the
   * game throw: it can only hide a set or make it available earlier than intended.
   *
   * @param {object} [options] - Load options.
   * @param {boolean} [options.force=false] - Re-fetch the file even when a cached copy exists.
   * @returns {Promise<Array<{id: string, releaseDate: string|null, promo: boolean,
   *   trade: boolean}>>} The sets, in
   *   the order of the file.
   * @throws {Error} When the file cannot be fetched or is not valid JSON.
   */
  async getCardSets({ force = false } = {}) {
    if (this.cachedCardSets && !force) return this.cachedCardSets;
    if (this.pendingCardSets && !force) return this.pendingCardSets;

    this.pendingCardSets = this.fetchCardSets();
    try {
      return await this.pendingCardSets;
    } catch (error) {
      this.pendingCardSets = null;
      throw error;
    }
  }

  /**
   * Fetches, validates and caches `settings/cardsets.json`.
   *
   * @returns {Promise<Array<{id: string, releaseDate: string|null, promo: boolean,
   *   trade: boolean}>>} The sets.
   * @throws {Error} When the request fails, the status is not 2xx or the payload is not valid JSON.
   */
  async fetchCardSets() {
    let response;
    try {
      response = await fetch(CARDSETS_PATH, { cache: 'no-store' });
    } catch (error) {
      throw new Error(`Unable to fetch "${CARDSETS_PATH}".`, { cause: error });
    }
    if (!response.ok) {
      throw new Error(`Unable to fetch "${CARDSETS_PATH}" (HTTP ${response.status}).`);
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error(`"${CARDSETS_PATH}" is not valid JSON.`, { cause: error });
    }

    const declared = Array.isArray(payload?.sets) ? payload.sets : [];
    const seen = new Set();
    const sets = [];
    declared.forEach((entry) => {
      const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
      if (id === '' || seen.has(id)) {
        console.warn(`[ConfigLoader] Set catalogue: entry ignored (${JSON.stringify(entry)}).`);
        return;
      }
      seen.add(id);
      sets.push({
        id,
        releaseDate: ConfigLoader.normalizeReleaseDate(entry.releaseDate),
        promo: entry.promo === true,
        // A missing flag allows the exchange: only an explicit `false` closes an extension.
        trade: entry.trade !== false,
      });
    });

    this.cachedCardSets = sets;
    this.pendingCardSets = null;
    return sets;
  }

  /**
   * Normalizes a release date to the `YYYY-MM-DD` form the availability check compares.
   *
   * @param {unknown} value - Raw value read from the catalogue.
   * @returns {string|null} The UTC day, or `null` when absent or unreadable ("available now").
   */
  static normalizeReleaseDate(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
    // Rejects the impossible days a regex accepts (2026-02-31), which would silently shift the
    // release by a day once turned into a timestamp.
    const time = Date.parse(`${trimmed}T00:00:00.000Z`);
    if (!Number.isFinite(time)) return null;
    return new Date(time).toISOString().slice(0, 10) === trimmed ? trimmed : null;
  }

  /**
   * Release notes (`settings/changelog.json`).
   *
   * The file is written in release order, newest last; the versions come back NEWEST FIRST and
   * already cleaned, so the settings screen only has to draw them. A malformed entry is dropped
   * instead of throwing: the page is documentation and must never be the reason the game fails to
   * start.
   *
   * @param {object} [options] - Load options.
   * @param {boolean} [options.force=false] - Re-fetch the file even when a cached copy exists.
   * @returns {Promise<Array<{id: number, date: string|null, version: string,
   *   title: Record<string, string>, notes: Array<{type: string, label: string, important: boolean,
   *   text: Record<string, string>}>}>>} The versions, newest first.
   * @throws {Error} When the file cannot be fetched or is not valid JSON.
   */
  async getChangelog({ force = false } = {}) {
    if (this.cachedChangelog && !force) return this.cachedChangelog;
    if (this.pendingChangelog && !force) return this.pendingChangelog;

    this.pendingChangelog = this.fetchChangelog();
    try {
      return await this.pendingChangelog;
    } catch (error) {
      this.pendingChangelog = null;
      throw error;
    }
  }

  /**
   * Fetches, validates and caches `settings/changelog.json`.
   *
   * @returns {Promise<Array<object>>} The versions, newest first.
   * @throws {Error} When the request fails, the status is not 2xx or the payload is not valid JSON.
   */
  async fetchChangelog() {
    let response;
    try {
      response = await fetch(CHANGELOG_PATH, { cache: 'no-store' });
    } catch (error) {
      throw new Error(`Unable to fetch "${CHANGELOG_PATH}".`, { cause: error });
    }
    if (!response.ok) {
      throw new Error(`Unable to fetch "${CHANGELOG_PATH}" (HTTP ${response.status}).`);
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error(`"${CHANGELOG_PATH}" is not valid JSON.`, { cause: error });
    }

    this.cachedChangelog = ConfigLoader.normalizeChangelog(payload);
    this.pendingChangelog = null;
    return this.cachedChangelog;
  }

  /**
   * Cleans a raw release-note payload and orders it from the newest version to the oldest.
   *
   * @param {unknown} payload - Parsed content of `settings/changelog.json`.
   * @returns {Array<{id: number, date: string|null, version: string,
   *   title: Record<string, string>, notes: Array<object>}>} The versions.
   */
  static normalizeChangelog(payload) {
    const entries = Array.isArray(payload) ? payload : [];
    const versions = [];

    entries.forEach((entry, position) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const version = typeof entry.Version === 'string' ? entry.Version.trim() : '';
      if (version === '') {
        console.warn('[ConfigLoader] Changelog: entry ignored (no Version).', entry);
        return;
      }

      const rawNotes = Array.isArray(entry.Notes) ? entry.Notes : [];
      versions.push({
        // `Id` orders the versions; a file that forgets one still keeps its declaration order.
        id: Number.isInteger(entry.Id) ? entry.Id : position + 1,
        date: ConfigLoader.normalizeChangelogDay(entry.Date),
        version,
        title: ConfigLoader.normalizeChangelogTitle(entry.Titles),
        notes: rawNotes.map((note) => ConfigLoader.normalizeChangelogNote(note)).filter(Boolean),
      });
    });

    return versions.sort((left, right) => right.id - left.id);
  }

  /**
   * Cleans the display title of one changelog version.
   *
   * The title is optional: a version without one still shows its number. Languages are keyed in
   * lowercase so the active language can be looked up directly, and a blank translation is dropped
   * rather than replacing the fallback with an empty line.
   *
   * @param {unknown} titles - Raw `Titles` object of the file.
   * @returns {Record<string, string>} The title per language.
   */
  static normalizeChangelogTitle(titles) {
    const localized = {};
    if (!titles || typeof titles !== 'object' || Array.isArray(titles)) return localized;

    Object.entries(titles).forEach(([lang, value]) => {
      const key = lang.trim().toLowerCase();
      if (key === '' || typeof value !== 'string' || value.trim() === '') return;
      localized[key] = value.trim();
    });
    return localized;
  }

  /**
   * Reads the release day of one changelog version.
   *
   * The file dates its versions `DD-MM-YYYY` (the form its first two versions carry); `YYYY-MM-DD`
   * and slashes are accepted too, so a note written by hand cannot fail over punctuation. The day
   * comes back as `YYYY-MM-DD`, the shape `I18n.formatUtcDay()` and the release age work on; a day
   * that does not exist (`2026-02-31`) is refused instead of rolling into March.
   *
   * @param {unknown} value - Raw `Date` of a version.
   * @returns {string|null} The day, or null when it is missing or unreadable.
   */
  static normalizeChangelogDay(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text === '') return null;

    const yearFirst = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    const dayFirst = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    let year;
    let month;
    let day;
    if (yearFirst) [, year, month, day] = yearFirst;
    else if (dayFirst) [, day, month, year] = dayFirst;
    else return null;

    const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    const time = Date.parse(`${iso}T00:00:00.000Z`);
    if (!Number.isFinite(time)) return null;
    // A day the calendar does not hold would be shown as the month after: refuse it instead.
    return new Date(time).toISOString().slice(0, 10) === iso ? iso : null;
  }

  /**
   * Cleans one note of the changelog.
   *
   * The type is kept twice: as a key (`qol`, from `QoL`) the view can translate, and as the label
   * of the file (`QoL`) it falls back to when the game does not know that kind yet.
   *
   * @param {unknown} note - Raw note.
   * @returns {{type: string, label: string, important: boolean, text: Record<string, string>}|null}
   *   The note, or null when it holds no readable text at all.
   */
  static normalizeChangelogNote(note) {
    if (!note || typeof note !== 'object' || Array.isArray(note)) return null;

    const label = typeof note.Type === 'string' ? note.Type.trim() : '';
    const text = {};
    if (note.Text && typeof note.Text === 'object' && !Array.isArray(note.Text)) {
      Object.entries(note.Text).forEach(([lang, value]) => {
        const key = lang.trim().toLowerCase();
        if (key === '' || typeof value !== 'string' || value.trim() === '') return;
        text[key] = value.trim();
      });
    }
    if (Object.keys(text).length === 0) {
      console.warn('[ConfigLoader] Changelog: note ignored (no text).', note);
      return null;
    }

    return {
      type: label.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'other',
      label: label || 'Other',
      important: note.IsImportant === true,
      text,
    };
  }

  /**
   * Promo card catalogue settings.
   *
   * @returns {Promise<{directory: string, sets: string[]}>} The directory holding the promo files
   *   and the series that declare promo cards in `settings/cardsets.json`.
   * @throws {Error} See `load()`.
   */
  async getPromoSettings() {
    const [config, cardSets] = await Promise.all([this.getConfig(), this.getCardSets()]);
    const promos = config.promos || {};

    return {
      directory:
        typeof promos.directory === 'string' && promos.directory.trim() !== ''
          ? promos.directory.trim()
          : DEFAULT_PROMO_SETTINGS.directory,
      sets: cardSets.filter((entry) => entry.promo).map((entry) => entry.id),
    };
  }

  /**
   * Rules of the card exchanges (`settings/config.json`, section `trades`).
   *
   * A missing section or a malformed value falls back to `DEFAULT_TRADE_SETTINGS`: only an explicit
   * `false` reopens the exchanges between two extensions.
   *
   * @returns {Promise<{sameExtension: boolean, prices: object}>} The trade rules. `prices` is the
   *   raw `trades.prices` block, normalized by `TradeManager.parseTradePrices()`.
   * @throws {Error} See `load()`.
   */
  async getTradeSettings() {
    const config = await this.getConfig();
    const trades = config.trades || {};
    return {
      sameExtension: trades.sameExtension === true,
      prices: trades.prices && typeof trades.prices === 'object' ? trades.prices : {},
    };
  }

  /**
   * Mine Pick settings, completed with `DEFAULT_MINE_PICK_SETTINGS`.
   *
   * Every value falls back to its default when the section is missing or a value is unusable: a
   * partially edited configuration must never break the daily board.
   *
   * @returns {Promise<{boosterCount: number, picksPerDay: number, historySize: number,
   *   seedSalt: string, setWeightExponent: number}>} The Mine Pick settings.
   * @throws {Error} See `load()`.
   */
  async getMinePickSettings() {
    const config = await this.getConfig();
    const minePick = config.minePick || {};
    const exponent = Number(minePick.setWeightExponent);
    return {
      boosterCount: ConfigLoader.normalizePositiveInteger(
        minePick.boosterCount,
        DEFAULT_MINE_PICK_SETTINGS.boosterCount
      ),
      picksPerDay: ConfigLoader.normalizePositiveInteger(
        minePick.picksPerDay,
        DEFAULT_MINE_PICK_SETTINGS.picksPerDay
      ),
      historySize: ConfigLoader.normalizePositiveInteger(
        minePick.historySize,
        DEFAULT_MINE_PICK_SETTINGS.historySize
      ),
      seedSalt:
        typeof minePick.seedSalt === 'string' && minePick.seedSalt.trim() !== ''
          ? minePick.seedSalt.trim()
          : DEFAULT_MINE_PICK_SETTINGS.seedSalt,
      setWeightExponent:
        Number.isFinite(exponent) && exponent >= 0
          ? exponent
          : DEFAULT_MINE_PICK_SETTINGS.setWeightExponent,
    };
  }

  /**
   * Mine (MineBlock) settings, completed with `DEFAULT_MINING_SETTINGS`.
   *
   * The daily allowance of blocks, the path of the block rules and the seed salt fall back to
   * their shipped defaults when the section is missing or a value is unusable: a partially edited
   * configuration must never leave the mine without a block to mine. The bundle values are read
   * from the same section, so the item, its price and its monthly allowance are tuned together.
   *
   * @returns {Promise<{configPath: string, blocksPerDay: number, nextBlockDelayMs: number,
   *   seedSalt: string, blocksPerBundle: number, bundlePriceSparks: number,
   *   monthlyBundleLimit: number}>} The mine settings.
   * @throws {Error} See `load()`.
   */
  async getMiningSettings() {
    const config = await this.getConfig();
    const mining = config.mining || {};
    return {
      configPath: ConfigLoader.normalizePath(mining.configPath, DEFAULT_MINING_SETTINGS.configPath),
      blocksPerDay: ConfigLoader.normalizePositiveInteger(
        mining.blocksPerDay,
        DEFAULT_MINING_SETTINGS.blocksPerDay
      ),
      nextBlockDelayMs: ConfigLoader.normalizePositiveInteger(
        mining.nextBlockDelayMs,
        DEFAULT_MINING_SETTINGS.nextBlockDelayMs
      ),
      seedSalt:
        typeof mining.seedSalt === 'string' && mining.seedSalt.trim() !== ''
          ? mining.seedSalt.trim()
          : DEFAULT_MINING_SETTINGS.seedSalt,
      blocksPerBundle: ConfigLoader.normalizePositiveInteger(
        mining.blocksPerBundle,
        DEFAULT_MINING_SETTINGS.blocksPerBundle
      ),
      bundlePriceSparks: ConfigLoader.normalizePrice(
        mining.bundlePriceSparks,
        DEFAULT_MINING_SETTINGS.bundlePriceSparks
      ),
      monthlyBundleLimit: ConfigLoader.normalizePositiveInteger(
        mining.monthlyBundleLimit,
        DEFAULT_MINING_SETTINGS.monthlyBundleLimit
      ),
    };
  }

  /**
   * Shop (Wandering Trader) settings, completed with `DEFAULT_SHOP_SETTINGS`.
   *
   * A missing or unusable value falls back to the shipped default, exactly like the mine and the
   * Mine Pick: a partially edited `settings/config.json` must never leave the trader without a shop.
   * An empty list of offers, or a value map without a single usable entry, is read as the default
   * one - a price needs resources to be built from, and a shop needs cards.
   *
   * @returns {Promise<{seedSalt: string, allItemsUniques: boolean, tradesPerDay: number,
   *   pinnedPath: string,
   *   rarityValues: Record<string, number>, itemsValues: Record<string, number>,
   *   offers: Array<[number, number]>,
   *   dailySparkOffer: {maxResourceValue: number, priceMultiplier: number}}>} The shop settings.
   *   `offers` is a list of `[rarity, count]`, from the lowest rarity to the highest.
   * @throws {Error} See `load()`.
   */
  async getShopSettings() {
    const config = await this.getConfig();
    const shop = config.shop || {};
    const spark = shop.dailySparkOffer && typeof shop.dailySparkOffer === 'object'
      ? shop.dailySparkOffer
      : {};
    const multiplier = Number(spark.priceMultiplier);
    return {
      seedSalt:
        typeof shop.seedSalt === 'string' && shop.seedSalt.trim() !== ''
          ? shop.seedSalt.trim()
          : DEFAULT_SHOP_SETTINGS.seedSalt,
      allItemsUniques:
        typeof shop.allItemsUniques === 'boolean'
          ? shop.allItemsUniques
          : DEFAULT_SHOP_SETTINGS.allItemsUniques,
      tradesPerDay: ConfigLoader.normalizePositiveInteger(
        shop.tradesPerDay,
        DEFAULT_SHOP_SETTINGS.tradesPerDay
      ),
      pinnedPath: ConfigLoader.normalizePath(shop.pinnedPath, DEFAULT_SHOP_SETTINGS.pinnedPath),
      rarityValues: ConfigLoader.normalizeValueMap(shop.rarityValues, DEFAULT_SHOP_SETTINGS.rarityValues),
      itemsValues: ConfigLoader.normalizeValueMap(shop.itemsValues, DEFAULT_SHOP_SETTINGS.itemsValues),
      offers: ConfigLoader.normalizeOffers(shop.offers, DEFAULT_SHOP_SETTINGS.offers),
      dailySparkOffer: {
        maxResourceValue: ConfigLoader.normalizePositiveInteger(
          spark.maxResourceValue,
          DEFAULT_SHOP_SETTINGS.dailySparkOffer.maxResourceValue
        ),
        priceMultiplier: Number.isFinite(multiplier) && multiplier > 0
          ? multiplier
          : DEFAULT_SHOP_SETTINGS.dailySparkOffer.priceMultiplier,
      },
    };
  }

  /**
   * Normalizes a `{ key: value }` map of positive numbers (the worth of a rarity or a resource).
   *
   * @param {unknown} raw - Raw value read from the configuration.
   * @param {Record<string, number>} fallback - Value used when nothing usable is declared.
   * @returns {Record<string, number>} The map, without its unusable entries.
   */
  static normalizeValueMap(raw, fallback) {
    const map = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      Object.entries(raw).forEach(([key, value]) => {
        const number = Number(value);
        if (typeof key === 'string' && key.trim() !== '' && Number.isFinite(number) && number > 0) {
          map[key.trim()] = number;
        }
      });
    }
    return Object.keys(map).length > 0 ? map : { ...fallback };
  }

  /**
   * Normalizes the composition of the weekly shop (`{ "1": 2, "2": 1 }`).
   *
   * @param {unknown} raw - Raw value read from the configuration.
   * @param {Array<[number, number]>} fallback - Value used when nothing usable is declared.
   * @returns {Array<[number, number]>} `[rarity, count]`, from the lowest rarity to the highest.
   */
  static normalizeOffers(raw, fallback) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback.map((entry) => [...entry]);
    const entries = Object.entries(raw)
      .map(([rarity, count]) => [Math.trunc(Number(rarity)), ConfigLoader.normalizePositiveInteger(count, 0)])
      .filter(([rarity, count]) => Number.isFinite(rarity) && rarity > 0 && count > 0)
      .sort((left, right) => left[0] - right[0]);
    return entries.length > 0 ? entries : fallback.map((entry) => [...entry]);
  }

  /**
   * Normalizes a Sparks price (a whole number of Sparks, zero meaning "free").
   *
   * @param {unknown} value - Raw value.
   * @param {number} fallback - Value used when the raw one is unusable.
   * @returns {number} A non-negative integer.
   */
  static normalizePrice(value, fallback) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0) return fallback;
    return number;
  }

  /**
   * Normalizes a strictly positive whole number.
   *
   * @param {unknown} value - Raw value.
   * @param {number} fallback - Value used when the raw one is unusable.
   * @returns {number} A positive integer.
   */
  static normalizePositiveInteger(value, fallback) {
    const number = Number(value);
    if (!Number.isInteger(number) || number <= 0) return fallback;
    return number;
  }

  /**
   * Normalizes a whole number into an allowed range.
   *
   * An unusable value (`null`, `undefined`, an empty string, anything that is not a number) falls
   * back to the given default; a usable but out-of-range value is CLAMPED instead, because a
   * configuration asking for 150 out of a 100 maximum clearly means "as much as possible".
   *
   * @param {unknown} value - Raw value.
   * @param {number} fallback - Value used when the raw one is unusable.
   * @param {number} min - Lower bound, inclusive.
   * @param {number} max - Upper bound, inclusive.
   * @returns {number} A whole number within `[min, max]`.
   */
  static normalizeIntegerInRange(value, fallback, min, max) {
    if (value === null || value === undefined || value === '') return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(Math.max(Math.round(number), min), max);
  }

  /**
   * Normalizes a decimal number into an allowed range.
   *
   * Same contract as `normalizeIntegerInRange()` for the values that cannot be rounded: an
   * exposure, a roughness or a clearcoat is a real number, and rounding it would quietly retune
   * the render. An unusable value falls back to the given default; a usable but out-of-range one
   * is clamped.
   *
   * @param {unknown} value - Raw value.
   * @param {number} fallback - Value used when the raw one is unusable.
   * @param {number} min - Lower bound, inclusive.
   * @param {number} max - Upper bound, inclusive.
   * @returns {number} A decimal number within `[min, max]`.
   */
  static normalizeNumberInRange(value, fallback, min, max) {
    if (value === null || value === undefined || value === '') return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(Math.max(number, min), max);
  }

  /**
   * Normalizes one duration of an animation entry.
   *
   * @param {unknown} value - Raw duration in milliseconds.
   * @param {number} fallback - Value used when the entry is missing or unusable.
   * @returns {number} A positive whole number of milliseconds.
   */
  static normalizeDuration(value, fallback) {
    const duration = Number(value);
    if (!Number.isFinite(duration) || duration <= 0) return fallback;
    return Math.round(duration);
  }

  /**
   * Available themes with their i18n label keys.
   *
   * @returns {Promise<Array<{id: string, labelKey: string}>>} Theme descriptors.
   * @throws {Error} See `load()`.
   */
  async getThemeOptions() {
    const config = await this.getConfig();
    return config.themes.map((entry) => ({
      id: entry.id,
      labelKey: entry.labelKey || `settings.theme.${entry.id}`,
    }));
  }

  /**
   * Default language code (falls back to the first declared language).
   *
   * @returns {Promise<string>} A language code guaranteed to be available.
   * @throws {Error} See `load()`.
   */
  async getDefaultLang() {
    const config = await this.getConfig();
    const codes = config.languages.map((entry) => entry.code);
    return codes.includes(config.defaultLang) ? config.defaultLang : codes[0];
  }

  /**
   * Default theme id (falls back to the first declared theme).
   *
   * @returns {Promise<string>} A theme id guaranteed to be available.
   * @throws {Error} See `load()`.
   */
  async getDefaultTheme() {
    const config = await this.getConfig();
    const ids = config.themes.map((entry) => entry.id);
    return ids.includes(config.defaultTheme) ? config.defaultTheme : ids[0];
  }

  /**
   * Booster-related global settings.
   *
   * @returns {Promise<{sets: string[], directory: string, rarityConfigPath: string, model: string, cardsPerBooster: number, dailyFreeBoosters: number, extraBoosterPriceSparks: number, monthlyBoosterLimit: number, godpackChancePercent: number, historySize: number, upcomingPreviewDays: number, releaseAnnouncementDays: number}>}
   *   Booster settings completed with safe defaults. `sets` are the ids of `settings/cardsets.json`
   *   (in the order of the file, including the sets that are not released yet: the data layer loads
   *   them all, the availability check is what hides or blocks them). `directory` locates the
   *   extension JSONs (`data/boosters`), `rarityConfigPath` the default rarity table
   *   (`settings/defaultRarity.json`) and `model` the 3D booster model used in step 4.
   *   `extraBoosterPriceSparks` is the price of one shop booster and `monthlyBoosterLimit` how many
   *   may be bought per UTC month across every extension. `godpackChancePercent` is the probability
   *   (0-100) of a "god pack": a booster made only of full art printings. `historySize` is the number
   *   of past openings kept for the stats view, `upcomingPreviewDays` how many days before its release
   *   a set may be previewed, and `releaseAnnouncementDays` how long after its release a set is still
   *   announced once.
   * @throws {Error} See `load()`.
   */
  async getBoosterSettings() {
    const [config, cardSets] = await Promise.all([this.getConfig(), this.getCardSets()]);
    const boosters = config.boosters || {};
    return {
      sets: cardSets.map((entry) => entry.id),
      directory:
        typeof boosters.directory === 'string' && boosters.directory.trim() !== ''
          ? boosters.directory.trim()
          : 'data/boosters',
      rarityConfigPath:
        typeof boosters.rarityConfigPath === 'string' && boosters.rarityConfigPath.trim() !== ''
          ? boosters.rarityConfigPath.trim()
          : 'settings/defaultRarity.json',
      model:
        typeof boosters.model === 'string' && boosters.model.trim() !== ''
          ? boosters.model.trim()
          : 'assets/boostermodel.glb',
      cardsPerBooster: Number.isInteger(boosters.cardsPerBooster) ? boosters.cardsPerBooster : 5,
      dailyFreeBoosters: Number.isInteger(boosters.dailyFreeBoosters) ? boosters.dailyFreeBoosters : 3,
      extraBoosterPriceSparks: ConfigLoader.normalizePrice(
        boosters.extraBoosterPriceSparks,
        DEFAULT_EXTRA_BOOSTER_PRICE_SPARKS
      ),
      monthlyBoosterLimit:
        Number.isInteger(boosters.monthlyBoosterLimit) && boosters.monthlyBoosterLimit > 0
          ? boosters.monthlyBoosterLimit
          : DEFAULT_MONTHLY_BOOSTER_LIMIT,
      // A percentage (0.5 = 0.5 %, 5 = 5 %), clamped to the documented 0-100 range.
      godpackChancePercent:
        typeof boosters.godpackChancePercent === 'number' && Number.isFinite(boosters.godpackChancePercent)
          ? Math.min(Math.max(boosters.godpackChancePercent, 0), 100)
          : 0.5,
      historySize:
        Number.isInteger(boosters.historySize) && boosters.historySize > 0 ? boosters.historySize : 10,
      upcomingPreviewDays:
        Number.isInteger(boosters.upcomingPreviewDays) && boosters.upcomingPreviewDays >= 0
          ? boosters.upcomingPreviewDays
          : DEFAULT_CARDSET_SETTINGS.previewDays,
      releaseAnnouncementDays:
        Number.isInteger(boosters.releaseAnnouncementDays) && boosters.releaseAnnouncementDays >= 0
          ? boosters.releaseAnnouncementDays
          : DEFAULT_CARDSET_SETTINGS.announcementDays,
    };
  }

  /**
   * Gift sheet identifiers used by GiftManager (step 8).
   *
   * @returns {Promise<{id: string|null, gid: string}>} Sheet id and tab id ("0" when absent).
   * @throws {Error} See `load()`.
   */
  async getGiftSheet() {
    const config = await this.getConfig();
    const sheet = config.giftSheet || {};
    return {
      id: typeof sheet.id === 'string' && sheet.id.trim() !== '' ? sheet.id.trim() : null,
      gid: typeof sheet.gid === 'string' && sheet.gid.trim() !== '' ? sheet.gid.trim() : '0',
    };
  }

  /**
   * Personal code settings (step 10).
   *
   * `key` is the 32-byte shared secret (base64) used to verify the `useritem` codes. It is only
   * read lazily, when a code is actually being verified, and never logged.
   *
   * @returns {Promise<{version: number, key: string}>} The section (empty strings when absent).
   * @throws {Error} See `load()`.
   */
  async getUserItemCode() {
    const config = await this.getConfig();
    const section = config.useritemCode || {};
    return {
      version: Number.isInteger(section.version) ? section.version : 1,
      key: typeof section.key === 'string' ? section.key.trim() : '',
    };
  }

  /**
   * Sparks economy (currency): sell/buy price per rarity and the booster reward.
   *
   * Every price falls back to `DEFAULT_SPARKS_SETTINGS` when the section is missing, incomplete
   * or malformed, so a partially edited `config.json` can never make a card free or unaffordable.
   *
   * @returns {Promise<{sellPrice: Record<string, number>, buyPrice: Record<string, number>, boosterReward: number}>}
   *   The validated economy (rarity keys are strings, as in the JSON).
   * @throws {Error} See `load()`.
   */
  async getSparksSettings() {
    const config = await this.getConfig();
    const sparks = config.sparks || {};
    return {
      sellPrice: ConfigLoader.normalizePriceMap(sparks.sellPrice, DEFAULT_SPARKS_SETTINGS.sellPrice),
      buyPrice: ConfigLoader.normalizePriceMap(sparks.buyPrice, DEFAULT_SPARKS_SETTINGS.buyPrice),
      boosterReward:
        Number.isInteger(sparks.boosterReward) && sparks.boosterReward >= 0
          ? sparks.boosterReward
          : DEFAULT_SPARKS_SETTINGS.boosterReward,
    };
  }

  /**
   * Normalizes a `{ rarity: price }` map against its built-in defaults.
   *
   * Only the rarities declared by the defaults are kept, and a negative or non-integer price is
   * replaced by the default: a typo yields the shipped price instead of `NaN` or a free card.
   *
   * @param {unknown} raw - Raw map read from `config.json`.
   * @param {Record<string, number>} defaults - Reference prices.
   * @returns {Record<string, number>} The normalized map.
   */
  static normalizePriceMap(raw, defaults) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const map = {};
    Object.keys(defaults).forEach((rarity) => {
      const value = source[rarity];
      map[rarity] = Number.isInteger(value) && value >= 0 ? value : defaults[rarity];
    });
    return map;
  }

  /**
   * Trophy catalogue location (`trophies` section of `settings/config.json`).
   *
   * Every path falls back to `DEFAULT_TROPHY_SETTINGS`, so a partially edited configuration still
   * loads the shipped catalogue.
   *
   * @returns {Promise<{directory: string, boostersConfigPath: string, globalConfigPath: string}>}
   *   The directory of the per-extension trophy files and the two shared tier files.
   * @throws {Error} See `load()`.
   */
  async getTrophySettings() {
    const config = await this.getConfig();
    const trophies = config.trophies || {};
    return {
      directory: ConfigLoader.normalizePath(trophies.directory, DEFAULT_TROPHY_SETTINGS.directory),
      boostersConfigPath: ConfigLoader.normalizePath(
        trophies.boostersConfigPath,
        DEFAULT_TROPHY_SETTINGS.boostersConfigPath
      ),
      globalConfigPath: ConfigLoader.normalizePath(
        trophies.globalConfigPath,
        DEFAULT_TROPHY_SETTINGS.globalConfigPath
      ),
    };
  }

  /**
   * Profile limits (`profile` section of `settings/config.json`).
   *
   * A missing or malformed limit falls back to its shipped default, so a typo in the configuration
   * can never block the feature (a limit of 0 simply disables the corresponding pin).
   *
   * @returns {Promise<{maxFavorites: number, maxFeaturedTrophies: number, defaultFavorites: number,
   *   defaultFeaturedTrophies: number, favoriteSlotPrices: Record<number, number>,
   *   featuredSlotPrices: Record<number, number>, defaultName: string}>}
   *   The validated profile settings.
   * @throws {Error} See `load()`.
   */
  async getProfileSettings() {
    const config = await this.getConfig();
    const profile = config.profile || {};
    const maxFavorites = ConfigLoader.normalizePinCount(
      profile.maxFavorites,
      DEFAULT_PROFILE_SETTINGS.maxFavorites
    );
    const maxFeaturedTrophies = ConfigLoader.normalizePinCount(
      profile.maxFeaturedTrophies,
      DEFAULT_PROFILE_SETTINGS.maxFeaturedTrophies
    );
    const defaultFavorites = Math.min(
      maxFavorites,
      ConfigLoader.normalizePinCount(
        profile.defaultFavorites,
        Math.min(DEFAULT_PROFILE_SETTINGS.defaultFavorites, maxFavorites)
      )
    );
    const defaultFeaturedTrophies = Math.min(
      maxFeaturedTrophies,
      ConfigLoader.normalizePinCount(
        profile.defaultFeaturedTrophies,
        Math.min(DEFAULT_PROFILE_SETTINGS.defaultFeaturedTrophies, maxFeaturedTrophies)
      )
    );
    return {
      maxFavorites,
      maxFeaturedTrophies,
      defaultFavorites,
      defaultFeaturedTrophies,
      favoriteSlotPrices: ConfigLoader.normalizeSlotPriceMap(
        profile.favoriteSlotPrices,
        DEFAULT_PROFILE_SETTINGS.favoriteSlotPrices,
        defaultFavorites,
        maxFavorites
      ),
      featuredSlotPrices: ConfigLoader.normalizeSlotPriceMap(
        profile.featuredSlotPrices,
        DEFAULT_PROFILE_SETTINGS.featuredSlotPrices,
        defaultFeaturedTrophies,
        maxFeaturedTrophies
      ),
      defaultName: typeof profile.defaultName === 'string' ? profile.defaultName.trim() : '',
    };
  }

  /**
   * Binder allowance (`binders` section of `settings/config.json`).
   *
   * A missing, negative, null or non-integer interval falls back to its shipped default: the level-1
   * binder is granted by the code itself, so a typo here can never leave an account without any
   * binder.
   *
   * @returns {Promise<{unlockEveryLevels: number}>} The validated binder settings.
   * @throws {Error} See `load()`.
   */
  async getBinderSettings() {
    const config = await this.getConfig();
    const step = (config.binders || {}).unlockEveryLevels;
    const unlockEveryLevels =
      Number.isInteger(step) && step >= 1 ? step : DEFAULT_BINDER_SETTINGS.unlockEveryLevels;
    return { unlockEveryLevels };
  }

  /**
   * Prices of the purchasable features (`features` section of `settings/config.json`).
   *
   * Only whole, non-negative prices survive: a known feature whose price is missing or malformed
   * falls back to its shipped price, and an unknown one is dropped (the code could not honour it
   * anyway, and selling it at a guessed price would be worse than not selling it).
   *
   * @returns {Promise<{items: Record<string, {priceSparks: number}>}>} The validated catalogue.
   * @throws {Error} See `load()`.
   */
  async getFeatureSettings() {
    const config = await this.getConfig();
    const features = config.features || {};
    const raw = features.items && typeof features.items === 'object' && !Array.isArray(features.items)
      ? features.items
      : {};
    const defaults = DEFAULT_FEATURE_SETTINGS.items;
    const items = {};

    Object.entries(raw).forEach(([id, entry]) => {
      if (id.startsWith('_') || typeof id !== 'string' || id === '') return;
      const declared = entry && typeof entry === 'object' ? entry.priceSparks : null;
      const known = Object.prototype.hasOwnProperty.call(defaults, id);
      if (Number.isInteger(declared) && declared >= 0) {
        items[id] = { priceSparks: declared };
        return;
      }
      if (known) items[id] = { priceSparks: defaults[id].priceSparks };
    });

    // A feature the code knows but the file does not declare is still offered at its shipped price.
    Object.entries(defaults).forEach(([id, entry]) => {
      if (!Object.prototype.hasOwnProperty.call(items, id)) items[id] = { ...entry };
    });
    return { items };
  }

  /**
   * Settings of the drag-to-tilt interaction of a card detail (`cardDetail` section).
   *
   * The angle is capped at 45 degrees and the edge at 24 px, so an edited configuration can make
   * the card dramatic but never unreadable. A malformed value falls back to its shipped default.
   *
   * @returns {Promise<{enabled: boolean, maxTiltDegrees: number, thicknessPx: number}>}
   *   The validated interaction settings.
   * @throws {Error} See `load()`.
   */
  async getCardDetailSettings() {
    const config = await this.getConfig();
    const section = config.cardDetail || {};
    const maxTiltDegrees = section.maxRotationDeg;
    const thicknessPx = section.thicknessPx;
    return {
      enabled: section.enabled !== false,
      maxTiltDegrees: typeof maxTiltDegrees === 'number' && Number.isFinite(maxTiltDegrees)
        ? Math.min(45, Math.max(0, maxTiltDegrees))
        : DEFAULT_CARD_DETAIL_SETTINGS.maxTiltDegrees,
      thicknessPx: typeof thicknessPx === 'number' && Number.isFinite(thicknessPx)
        ? Math.min(24, Math.max(0, Math.round(thicknessPx)))
        : DEFAULT_CARD_DETAIL_SETTINGS.thicknessPx,
    };
  }

  /**
   * Settings of the profile card (`profileCard` section of `settings/config.json`).
   *
   * The thresholds are read for the six card rarities only, a malformed one falls back to its
   * shipped value, and the sequence is kept ascending so a typo can never make a rarer card
   * easier to reach than the one below it.
   *
   * @returns {Promise<{rarityThresholds: Record<number, number>,
   *   showRarityBeforeUnlock: Record<number, boolean>, defaultArtPath: string, seriesDigits: number}>}
   *   The validated profile card settings.
   * @throws {Error} See `load()`.
   */
  async getProfileCardSettings() {
    const config = await this.getConfig();
    const card = config.profileCard || {};
    const raw = card.rarityThresholds && typeof card.rarityThresholds === 'object' ? card.rarityThresholds : {};
    const rarityThresholds = {};
    let previous = 0;
    for (let rarity = 1; rarity <= 6; rarity += 1) {
      const value = raw[rarity];
      const fallback = DEFAULT_PROFILE_CARD_SETTINGS.rarityThresholds[rarity];
      const threshold = Number.isInteger(value) && value >= 0 ? value : fallback;
      previous = Math.max(previous, threshold);
      rarityThresholds[rarity] = previous;
    }
    const rawVisibility = card.showRarityBeforeUnlock
      && typeof card.showRarityBeforeUnlock === 'object'
      && !Array.isArray(card.showRarityBeforeUnlock)
      ? card.showRarityBeforeUnlock
      : {};
    const showRarityBeforeUnlock = {};
    for (let rarity = 1; rarity <= 6; rarity += 1) {
      const value = rawVisibility[rarity];
      showRarityBeforeUnlock[rarity] = typeof value === 'boolean'
        ? value
        : DEFAULT_PROFILE_CARD_SETTINGS.showRarityBeforeUnlock[rarity];
    }
    return {
      rarityThresholds,
      showRarityBeforeUnlock,
      defaultArtPath: ConfigLoader.normalizePath(
        card.defaultArtPath,
        DEFAULT_PROFILE_CARD_SETTINGS.defaultArtPath
      ),
      seriesDigits: Number.isInteger(card.seriesDigits)
        ? Math.min(8, Math.max(1, card.seriesDigits))
        : DEFAULT_PROFILE_CARD_SETTINGS.seriesDigits,
    };
  }

  /**
   * Player title catalogue (`titles` section of `settings/config.json`).
   *
   * Every path falls back to `DEFAULT_TITLE_SETTINGS`, so a partially edited configuration still
   * finds the shipped titles.
   *
   * @returns {Promise<{defaultPath: string, directory: string}>}
   *   The level-unlocked list and the per-extension directory of the trophy-unlocked titles.
   * @throws {Error} See `load()`.
   */
  async getTitleSettings() {
    const config = await this.getConfig();
    const titles = config.titles || {};
    return {
      defaultPath: ConfigLoader.normalizePath(titles.defaultPath, DEFAULT_TITLE_SETTINGS.defaultPath),
      directory: ConfigLoader.normalizePath(titles.directory, DEFAULT_TITLE_SETTINGS.directory),
    };
  }

  /**
   * Profile avatar catalogue (`profileIcons` section of `settings/config.json`).
   *
   * Every path falls back to `DEFAULT_PROFILE_ICON_SETTINGS`, so a partially edited configuration
   * still finds the shipped icons.
   *
   * @returns {Promise<{defaultPath: string, unlockablePath: string, directory: string}>}
   *   The default list, the trophy-unlocked list and the per-extension mapping directory.
   * @throws {Error} See `load()`.
   */
  async getProfileIconSettings() {
    const config = await this.getConfig();
    const icons = config.profileIcons || {};
    return {
      defaultPath: ConfigLoader.normalizePath(icons.defaultPath, DEFAULT_PROFILE_ICON_SETTINGS.defaultPath),
      unlockablePath: ConfigLoader.normalizePath(
        icons.unlockablePath,
        DEFAULT_PROFILE_ICON_SETTINGS.unlockablePath
      ),
      directory: ConfigLoader.normalizePath(icons.directory, DEFAULT_PROFILE_ICON_SETTINGS.directory),
    };
  }

  /**
   * Levelling curve (`levelling` section of `settings/config.json`).
   *
   * `baseRequiredExpToLevelUp` is kept strictly positive (a zero requirement would make the level
   * explode to infinity) and none of the XP rewards can be negative.
   *
   * @returns {Promise<{defaultLevel: number, baseRequiredExpToLevelUp: number, incrementRequiredXpBy: number, experience: {everyBooster: number, everyDistinctCard: number, nameChanged: number}}>}
   *   The validated levelling settings.
   * @throws {Error} See `load()`.
   */
  async getLevellingSettings() {
    const config = await this.getConfig();
    const levelling = config.levelling || {};
    const experience = levelling.experience || {};
    return {
      defaultLevel: Math.max(1, ConfigLoader.normalizePinCount(
        levelling.defaultLevel,
        DEFAULT_LEVELLING_SETTINGS.defaultLevel
      )),
      baseRequiredExpToLevelUp: Math.max(
        1,
        ConfigLoader.normalizePinCount(
          levelling.baseRequiredExpToLevelUp,
          DEFAULT_LEVELLING_SETTINGS.baseRequiredExpToLevelUp
        )
      ),
      incrementRequiredXpBy: ConfigLoader.normalizePinCount(
        levelling.incrementRequiredXpBy,
        DEFAULT_LEVELLING_SETTINGS.incrementRequiredXpBy
      ),
      experience: {
        everyBooster: ConfigLoader.normalizePinCount(
          experience.everyBooster,
          DEFAULT_LEVELLING_SETTINGS.experience.everyBooster
        ),
        everyDistinctCard: ConfigLoader.normalizePinCount(
          experience.everyDistinctCard,
          DEFAULT_LEVELLING_SETTINGS.experience.everyDistinctCard
        ),
        nameChanged: ConfigLoader.normalizePinCount(
          experience.nameChanged,
          DEFAULT_LEVELLING_SETTINGS.experience.nameChanged
        ),
      },
    };
  }

  /**
   * XP granted by a trophy of a given rarity (`ExperiencePerTrophy`).
   *
   * Only the five known rarities are returned, so an unknown rarity in a trophy file yields 0 XP
   * instead of `NaN`.
   *
   * @returns {Promise<Record<string, number>>} The XP per rarity ("bronze" … "emerald").
   * @throws {Error} See `load()`.
   */
  async getExperiencePerTrophy() {
    const config = await this.getConfig();
    const raw = config.ExperiencePerTrophy || {};
    const map = {};
    Object.keys(DEFAULT_EXPERIENCE_PER_TROPHY).forEach((rarity) => {
      map[rarity] = ConfigLoader.normalizePinCount(raw[rarity], DEFAULT_EXPERIENCE_PER_TROPHY[rarity]);
    });
    return map;
  }

  /**
   * Normalizes a relative path read from the configuration.
   *
   * @param {unknown} value - Raw value.
   * @param {string} fallback - Path used when the value is absent or blank.
   * @returns {string} The trimmed path without a leading `./`.
   */
  static normalizePath(value, fallback) {
    const raw = typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
    return raw.replace(/^\.\//, '').replace(/\/+$/, '');
  }

  /**
   * Normalizes the price of every purchasable profile slot.
   *
   * Only slots ABOVE the free ones and up to the absolute maximum survive, and a price that is
   * missing or malformed falls back to the shipped one: a typo can never make an extra slot free
   * (or make it disappear from the page).
   *
   * @param {unknown} raw - `{ "4": 100 }` read from the configuration.
   * @param {Record<number, number>} fallback - Shipped prices, by slot.
   * @param {number} base - Number of free slots.
   * @param {number} max - Absolute number of slots.
   * @returns {Record<number, number>} One price per purchasable slot, in ascending order.
   */
  static normalizeSlotPriceMap(raw, fallback, base, max) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const prices = {};
    for (let slot = base + 1; slot <= max; slot += 1) {
      const declared = Number(source[String(slot)]);
      const shipped = Number(fallback?.[slot]);
      if (Number.isInteger(declared) && declared >= 0) prices[slot] = declared;
      else if (Number.isInteger(shipped) && shipped >= 0) prices[slot] = shipped;
    }
    return prices;
  }

  /**
   * Normalizes a small non-negative integer read from the configuration.
   *
   * @param {unknown} value - Raw value.
   * @param {number} fallback - Value used when the input is not a valid integer.
   * @returns {number} The validated integer.
   */
  static normalizePinCount(value, fallback) {
    return Number.isInteger(value) && value >= 0 ? value : fallback;
  }

  /**
   * Time synchronization settings used by `DateSyncManager` (step 2).
   *
   * `providers` is tried in order until one answers. Each descriptor carries:
   *   - `url`    : endpoint to fetch. A relative URL (e.g. `index.html`) targets our own origin;
   *   - `format` : how to read the timestamp ("json", "trace" or "headers");
   *   - `field`  : where the timestamp lives inside that format;
   *   - `unit`   : how to convert it ("seconds", "milliseconds", "iso", "http-date").
   *
   * @returns {Promise<{providers: Array<{url: string, format: string, field: string, unit: string}>, requestTimeoutMs: number, resyncIntervalMs: number}>}
   *   The validated time synchronization settings (`providers` is empty when nothing is declared,
   *   in which case `DateSyncManager` falls back to its own built-in providers).
   * @throws {Error} See `load()`.
   */
  async getTimeSyncSettings() {
    const config = await this.getConfig();
    const timeSync = config.timeSync || {};
    const providers = Array.isArray(timeSync.providers) ? timeSync.providers : [];

    return {
      providers: providers
        .filter((provider) => provider && typeof provider.url === 'string' && provider.url.trim() !== '')
        .map((provider) => {
          const format = TIME_FORMATS.includes(provider.format) ? provider.format : 'json';
          return {
            url: provider.url.trim(),
            format,
            field:
              typeof provider.field === 'string' && provider.field !== ''
                ? provider.field
                : format === 'json'
                  ? 'unixtime'
                  : 'date',
            unit: TIME_UNITS.includes(provider.unit) ? provider.unit : 'seconds',
          };
        }),
      requestTimeoutMs: Number.isInteger(timeSync.requestTimeoutMs) ? timeSync.requestTimeoutMs : 4000,
      resyncIntervalMs: Number.isInteger(timeSync.resyncIntervalMs) ? timeSync.resyncIntervalMs : 900000,
    };
  }

  /**
   * Drops the cached configuration (used for a forced reload).
   *
   * @returns {void}
   */
  reset() {
    this.cachedConfig = null;
    this.pendingLoad = null;
    this.cachedCardSets = null;
    this.pendingCardSets = null;
  }
}

/** Shared loader instance used by I18n, ThemeManager and the business layer. */
export const configLoader = new ConfigLoader();

export default configLoader;
