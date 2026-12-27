/**
 * config/defaults.js - the shipped default blocks of `settings/config.json`.
 *
 * Reference: `settings/config.json`, `js/utils/ConfigLoader.js` (re-export), `.docs/steps/1.md`.
 *
 * Split out of `js/utils/ConfigLoader.js`, which re-exports every name below: the shipped values
 * stay apart from the class that reads `settings/config.json`, so a new default is added in one
 * short file instead of in the middle of the loader, and no importer had to change.
 */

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
 * Default settings of the set catalogue.
 *
 * `previewDays` is how many days before its release a set may be shown (booster picker and 3D model
 * only, never openable, never in the collection); 0 hides it completely until the release day.
 */
export const DEFAULT_CARDSET_SETTINGS = Object.freeze({
  previewDays: 3,
  announcementDays: 7,
});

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
 * account-wide tiers, `yearlyConfigPath` the Blocky Recap trophies and `directory` holds one
 * `<setId>.json` per extension with the collection trophies.
 */
export const DEFAULT_TROPHY_SETTINGS = Object.freeze({
  directory: 'data/trophies',
  boostersConfigPath: 'settings/boosters_trophy.json',
  globalConfigPath: 'settings/global_trophy.json',
  yearlyConfigPath: 'data/trophies/yearly.json',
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
    profileIconAlignTopLeft: Object.freeze({ priceSparks: 75 }),
    profileIconAlignTopRight: Object.freeze({ priceSparks: 75 }),
    profileIconAlignBottomLeft: Object.freeze({ priceSparks: 75 }),
    profileIconAlignBottomRight: Object.freeze({ priceSparks: 75 }),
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
/**
 * Default settings of the collection screen, used whenever `settings/config.json` omits a value.
 *
 * `virtualCardGridOptimization` is the default of the virtualised grid for an account that is not an
 * advanced developer: `false` builds every tile at once (the historical rendering), `true` builds a
 * tile only when it comes near the viewport. Only a real `true` turns it on, so a malformed value
 * can never change how the catalogue renders.
 */
export const DEFAULT_COLLECTION_SETTINGS = Object.freeze({
  virtualCardGridOptimization: false,
});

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
 * The rarity is always identical on both sides, so it is not configurable. The per-extension
 * permission is the `trade` flag of `settings/cardsets.json`; two different extensions can only
 * be exchanged when BOTH also carry `crosstrade: true`.
 */
export const DEFAULT_TRADE_SETTINGS = Object.freeze({
  prices: Object.freeze({}),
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
  dealsPath: 'data/shop/deals.json',
  deal: Object.freeze({ maxOfferCounts: 2 }),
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
 * Default window of the yearly recap ("Block Recap").
 *
 * The page unlocks at `startMonth`/`startDay` of a year and closes at the end of
 * `endMonth`/`endDay`; the personal recap covers January 1st up to the start day. `firstYear` is
 * the first recap that can exist, which also keeps a save written before the feature from showing
 * an empty year. An end that precedes the start runs into the next year. `aheadPreviewDays` opens
 * the menu entry and the year that many days early, with a countdown and no data yet.
 */
export const DEFAULT_YEARLY_RECAP_SETTINGS = Object.freeze({
  firstYear: 2026,
  startMonth: 12,
  startDay: 6,
  endMonth: 12,
  endDay: 31,
  aheadPreviewDays: 0,
});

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
  exposure: 1.1,
  environmentIntensity: 1,
  ambient: 1.45,
  key: 1.65,
  rim: 1,
  front: 0.4,
  hemisphere: 0.6,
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
