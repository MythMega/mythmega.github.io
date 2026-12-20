/**
 * EventBus - Minimal publish/subscribe hub shared by every module of the app.
 *
 * Reference: `.docs/main.md` section 1 (`js/utils/`) and `.docs/steps/2.md` (event names).
 *
 * The bus is intentionally dependency-free and synchronous: listeners are called in
 * registration order, and a throwing listener never prevents the remaining listeners
 * from being notified (the error is logged instead).
 *
 * Usage:
 *   import eventBus, { EVENTS } from '../utils/EventBus.js';
 *   const unsubscribe = eventBus.on(EVENTS.LANG_CHANGED, handler);
 *   eventBus.emit(EVENTS.LANG_CHANGED, { lang: 'en' });
 *   unsubscribe();
 */

/** Canonical event names. Steps 2, 6, 7 and 8 rely on the ones already declared here. */
export const EVENTS = Object.freeze({
  /** Payload: `{ lang, previousLang }`. Emitted by I18n after a successful language switch. */
  LANG_CHANGED: 'LANG_CHANGED',
  /** Payload: `{ lang, previousLang, preference, previousPreference }`. Emitted by CardLanguage
   * after a successful switch of the CARD language (independent from the interface language):
   * every view showing card names, descriptions or artwork re-renders from it. */
  CARD_LANG_CHANGED: 'CARD_LANG_CHANGED',
  /** Payload: `{ theme, previousTheme }`. Emitted by ThemeManager after a successful switch. */
  THEME_CHANGED: 'THEME_CHANGED',
  /** Payload: `{ mode, previousMode, parodic }`. Emitted by AnimationManager after a successful
   * switch: the opening view re-reads its timings and adapts its comic burst to the new mode. */
  ANIMATION_CHANGED: 'ANIMATION_CHANGED',
  /** Payload: `{ percent, previousPercent, intensity }`. Emitted by FoilManager after a successful
   * switch: the settings slider and anything else showing the strength of a foil read it here. */
  FOIL_INTENSITY_CHANGED: 'FOIL_INTENSITY_CHANGED',
  /** Payload: `{ percent, previousPercent, intensity }`. Same as `FOIL_INTENSITY_CHANGED`, for the
   * OTHER foil slider: the "brillance", the bright line sweeping across a card. */
  GLARE_INTENSITY_CHANGED: 'GLARE_INTENSITY_CHANGED',
  /** Payload: `{ mode, previousMode, settings }`. Emitted by BoosterRenderManager after a successful
   * switch: the opening view applies the new lighting/material recipe to its live 3D scenes. */
  BOOSTER_RENDER_CHANGED: 'BOOSTER_RENDER_CHANGED',
  /** Payload: `{ view, previousView }`. Emitted by the SPA router. */
  VIEW_CHANGED: 'VIEW_CHANGED',
  /** Payload: `{ daily, bonusBySet, bonusTotal, availableForSet }`. Emitted by DateSyncManager. */
  QUOTA_UPDATED: 'QUOTA_UPDATED',
  /** Payload: `{ setId, cards, newKeys, source, quantity, remaining }`. Emitted by
   * BoosterManager once a pack is persisted: the reveal animation only renders it. */
  BOOSTER_OPENED: 'BOOSTER_OPENED',
  /** Payload: `{ online }`. Emitted by DateSyncManager (step 2). */
  CONNECTION_STATUS: 'CONNECTION_STATUS',
  /** Payload: `{ utc: Date, formatted: 'HH:MM:SS', timeUntilReset: 'HH:MM:SS' }`. Emitted every
   * second by DateSyncManager: the header clock listens to it instead of running its own timer. */
  CLOCK_TICK: 'CLOCK_TICK',
  /** Payload: `{ uuid }`. Emitted by AccountManager after the first save is created. */
  ACCOUNT_CREATED: 'ACCOUNT_CREATED',
  /** Payload: `null`. Emitted by AccountManager after a full reset (UUID included). */
  ACCOUNT_REMOVED: 'ACCOUNT_REMOVED',
  /** Payload: `{ uuid }`. Emitted by SaveFile right before an imported save replaces the whole
   * database (step 6): the data changes identity, so the application must release its in-memory
   * state (time anchor, views) the same way it does after a full reset. */
  SAVE_IMPORTED: 'SAVE_IMPORTED',
  /** Payload: `{ count, lines }`. Emitted by GiftManager once a distribution check credited at
   * least one gift (step 8): the gift history reloads itself instead of waiting for the next
   * activation. A booster gift also refreshes the header through `QUOTA_UPDATED`. */
  GIFTS_UPDATED: 'GIFTS_UPDATED',
  /** Payload: `{ balance }`. Emitted by SparksManager whenever the currency balance changes
   * (booster reward, code, distribution, collection sale or purchase): the header listens to it. */
  /** Payload: `{ claims, reason }` where `claims` is `[{ message, rewards, code }]`. Emitted by
   * `AutoClaimManager` once at least one `AutoClaim` code was granted: the popup displays the gift
   * wherever the player is. The rewards are already credited when it is emitted. */
  AUTO_CLAIM_GRANTED: 'AUTO_CLAIM_GRANTED',
  /** Payload: `{ likes, sparks, bonus, likesSent }`. Emitted by `LikesManager.sync()` after the
   * authenticated read of the header: the likes received by the player and the Sparks the bonus
   * paid. The counter stays hidden when the read fails, so listeners only ever see real values. */
  LIKES_UPDATED: 'LIKES_UPDATED',
  /** Payload: `null`. Emitted by `FriendshipManager` once a change really moved the XP of at least
   * one friendship (a like sent or received, a completed trade, a card picked from the pack of a
   * friend): the social screen is ordered by that XP, so its two tabs reorder without a reload. A
   * cycle that only rewrites bookkeeping (a like already counted, a trade id) emits nothing. */
  FRIENDSHIP_UPDATED: 'FRIENDSHIP_UPDATED',
  SPARKS_UPDATED: 'SPARKS_UPDATED',
  /** Payload: `{ cards }`. Emitted by `WishlistManager` after every write: the collection grid
   * repaints the star of its tiles, and the settings screen refreshes the list of the cards it can
   * empty. */
  WISHLIST_CHANGED: 'WISHLIST_CHANGED',
  /** Payload: `{ balance }`. Emitted by `TradeManager` after the Ender Eyes balance was read from
   * the worker or spent: the header counter and the inventory listen to it. Ender Eyes are
   * server-authoritative (max 5, +1 per UTC day), so this is a cache of the last known value. */
  TRADES_UPDATED: 'TRADES_UPDATED',
  /** Payload: `{ count }`. Emitted by `EnderPearlManager` when the stock of Ender Pearls changed
   * (a code, a gift, a daily reward, or a pearl used): the inventory dialog repaints its row. */
  PEARLS_UPDATED: 'PEARLS_UPDATED',
  /** Payload: `{ count }`. Emitted by `GoldenPickaxeManager` when the stock of Golden Pickaxes
   * changed (a code, a gift, a daily reward, or one used): the inventory repaints its row. */
  GOLDEN_PICKAXES_UPDATED: 'GOLDEN_PICKAXES_UPDATED',
  /** Payload: `{ blocksAdded }`. Emitted by `MiningManager.useBundle()` once a bundle was spent:
   * the `UseBundle` quest counts it. The new allowance is carried by `MINING_UPDATED`. */
  BUNDLE_USED: 'BUNDLE_USED',
  /** Payload: `{ count, enderEyes }`. Emitted by `EnderPearlManager.usePearl()` once the pearl was
   * spent: the `UseEnderPearl` quest counts it (a granted pearl does not). */
  ENDER_PEARL_USED: 'ENDER_PEARL_USED',
  /** Payload: `{ count, remaining }`. Emitted by `GoldenPickaxeManager.use()` once the pickaxe was
   * spent: the `UserGoldPickaxe` quest counts it (a granted pickaxe does not). */
  GOLDEN_PICKAXE_USED: 'GOLDEN_PICKAXE_USED',
  /** Payload: `{ active, ready }`. Emitted by `TradeManager` after every refresh: `active` is true
   * when at least one trade is still running, `ready` when one of them waits for THIS player to
   * claim the card it received. The dots of the shell (`TradeIndicators`) are painted from it:
   * orange for a running trade, green for a card to collect. */
  TRADE_ATTENTION: 'TRADE_ATTENTION',
  /** Payload: `{ uuid }`. Emitted by `SocialManager` once a player is stored in the Follow List:
   * the `AddFriend` quest counts a successful follow (never a follow that failed the check). */
  FOLLOW_ADDED: 'FOLLOW_ADDED',
  /** Payload: `{ uuid }`. Emitted by `SocialManager.removeFollow()` once a player was removed
   * from the Follow List of the save. */
  FOLLOW_REMOVED: 'FOLLOW_REMOVED',
  /** Payload: `null`. Emitted by `SocialManager.deleteOnlineData()`: the Follow List drops the
   * players of the erased account. The friendship XP is local and kept on purpose, so refollowing
   * after a republication finds the same stars. */
  SOCIAL_RESET: 'SOCIAL_RESET',
  /** Payload: `{ tradeId }`. Emitted by `TradeManager` when a refresh observes a trade that just
   * reached `completed`, once per trade: the `TradeComplete` quest counts it. */
  TRADE_COMPLETED: 'TRADE_COMPLETED',
  /** Payload: `{ action, tradeId }`. Emitted by `TradeManager` once the worker accepted a trade
   * action (`created`, `proposed`, `fast`, `denied`, `accepted`, `cancelled`, `claimed`,
   * `refused`) and the local save reflects it: the automatic upload follows that online action. */
  TRADE_ACTION: 'TRADE_ACTION',
  /** Payload: `{ action }` (`created` or `updated`). Emitted by `SocialManager` once the worker
   * accepted the publication of the trainer card: the `PublishProfilCard` quest counts it. */
  PROFILE_CARD_PUBLISHED: 'PROFILE_CARD_PUBLISHED',
  /** Payload: `{ count }`. Emitted by `LikesManager` once the worker accepted the likes of one
   * request (one friend, or one chunk of a batch): the `LikeFriend` quest counts the likes really
   * credited, never a refused one. */
  FRIEND_LIKED: 'FRIEND_LIKED',
  /** Payload: `null`. Emitted by `FriendBinderDialog` once the shared binder of a followed player
   * is displayed: the `OpenFriendBinder` quest counts that visit. */
  FRIEND_BINDER_OPENED: 'FRIEND_BINDER_OPENED',
  /** Payload: `null`. Emitted by `WishlistManager` once a card was ADDED to the wishlist (a
   * removal never moves the counter): the `AddWishlistCard` quest counts it. */
  WISHLIST_CARD_ADDED: 'WISHLIST_CARD_ADDED',
  /** Payload: `null`. Emitted by `InfoView` every time the information page is displayed: the
   * `OpenInfoPage` quest counts the visit (the router announces the screen, the view tells it). */
  INFO_PAGE_OPENED: 'INFO_PAGE_OPENED',
  /** Payload: `{ profile }`. Emitted by ProfileManager after the name, the photo or the pinned
   * trophies changed: the profile page and the identity displays re-render from it. */
  PROFILE_UPDATED: 'PROFILE_UPDATED',
  /** Payload: `{ favorites }`. Emitted by ProfileManager whenever the favourite cards changed:
   * the collection grid repaints its hearts without reloading the whole catalogue. */
  FAVORITES_UPDATED: 'FAVORITES_UPDATED',
  /** Payload: `{ setId, card, revealed, total }`. Emitted by the opening view every time a card of
   * the reveal is turned face up (including the ones a player who jumped to the summary never
   * flipped): `GameNotifier` announces the collections those cards belong to as they appear. */
  CARD_REVEALED: 'CARD_REVEALED',
  /** Payload: `{ setId }`. Emitted by the opening view when the reveal ends (the summary is shown,
   * or the scene is left with Escape): the notifications prepared for cards that were never turned
   * face up are sent now instead of being lost. */
  REVEAL_FINISHED: 'REVEAL_FINISHED',
  /** Payload: `{ cards, newKeys, source }` where `source` is `'purchase'`, `'redeem'`, `'gift'`,
   * `'minepick'`, `'trader'` or `'dailyreward'`. Emitted AFTER the commit by the flows that credit
   * cards outside an opening — SparksManager (purchase), RedeemManager (promo code), GiftManager
   * (distribution) and DailyRewardManager (daily connection reward) — because they own the
   * transactions they write in (see `SparksManager.addSparks`): the trophies are re-evaluated and
   * the experience/collection notifications are announced. */
  CARDS_OBTAINED: 'CARDS_OBTAINED',
  /** Payload: `{ trophies }`. Emitted by TrophyManager once at least one trophy is unlocked for
   * the first time (the state is persisted before the event): the UI announces them. */
  TROPHY_UNLOCKED: 'TROPHY_UNLOCKED',
  /** Payload: `{ titles }` (`{ id, text, source, unlocked, … }`). Emitted by TitleManager when a
   * title becomes selectable and was never announced (`GameNotifier` announces it). The unlock
   * itself is derived — a level or a trophy — so nothing is persisted by that event. */
  TITLE_UNLOCKED: 'TITLE_UNLOCKED',
  /** Payload: `{ experience, level }`. Emitted by TrophyManager whenever the experience total or
   * the level changes: the profile page repaints its progress bar. */
  EXPERIENCE_UPDATED: 'EXPERIENCE_UPDATED',
  /** Payload: `{ day, remaining, picksPerDay, totalPicks }`. Emitted by MinePickManager after a
   * pick and whenever the daily allowance rolls over: the Mine Pick screen and the dedicated
   * statistics repaint. The card itself is announced through `CARDS_OBTAINED` (`source: 'minepick'`). */
  MINE_PICK_UPDATED: 'MINE_PICK_UPDATED',
  /** Payload: `{ day, picks }`. Emitted by `FriendPickManager` once the friend packs of the day are
   * read from the worker and stored in the save: the Mine Pick board rebuilds its first rows, and
   * the automatic upload (its own switch) is scheduled. Emitted once per UTC day at most. */
  FRIEND_PICKS_UPDATED: 'FRIEND_PICKS_UPDATED',
  /** Payload: `{ picker, cardName, xp }`. Emitted by `FriendPickManager` when the worker returns a
   * card a followed player took from a pack of THIS account: the friendship of the two players was
   * credited with the same `xp` on both sides, and `GameNotifier` announces it ("X, ton ami, a pioché
   * … depuis ton booster"). */
  FRIEND_PICK_TAKEN: 'FRIEND_PICK_TAKEN',
  /** Payload: `{ recipeId, result, crafted, total }`. Emitted by `CraftManager` once a craft is
   * committed: the crafting table clears its grid and repaints its inventory from it. The Sparks
   * it may grant go through `SPARKS_UPDATED`, the resources and the pearls through
   * `MINING_UPDATED` / `PEARLS_UPDATED`, like every other credit. */
  CRAFT_UPDATED: 'CRAFT_UPDATED',
  /** Payload: `{ day, minedToday, remaining, blocksPerDay, totalMined, broke? }`. Emitted by
   * MiningManager after a tap on a block and whenever the daily allowance rolls over: the mine
   * screen and its dedicated statistics repaint. `broke: true` is added when the tap broke the
   * block (and therefore wrote the save); `remaining: 0` on that same payload means the last
   * block of the allowance was just mined. The rewards themselves are carried by the result of
   * `mine()`, and the Sparks go through `SPARKS_UPDATED` like every other credit. */
  MINING_UPDATED: 'MINING_UPDATED',
  /** Payload: `{ week, offers }`. Emitted by TraderManager after a purchase and whenever the shop
   * is rebuilt: the trading screen repaints its offers and its prices. The card itself is announced
   * through `CARDS_OBTAINED` (`source: 'trader'`), and the resources spent through `MINING_UPDATED`
   * (`getState()` of the mine, which the trade also changes). */
  TRADER_UPDATED: 'TRADER_UPDATED',
  /** The Illager Shop changed: a purchase, or a currency that expired and was converted. */
  ILLAGER_SHOP_UPDATED: 'ILLAGER_SHOP_UPDATED',
  /** Payload: `{ type, amount }` or `{ questId, claimed, daily }`. Emitted by
   * `IllagerQuestManager` once a counter moved or a quest was claimed: the quests dialog repaints
   * from it. `daily: true` on a claim tells a daily quest from a dated Illager quest. */
  ILLAGER_QUESTS_UPDATED: 'ILLAGER_QUESTS_UPDATED',
  /** Payload: `{ questId, typeKey, labels, currencyId, currencyName, rewards }`. Emitted by
   * `IllagerQuestManager` when a quest reaches its requirement, once: the notifier announces it. */
  ILLAGER_QUEST_READY: 'ILLAGER_QUEST_READY',
  /** Payload: `{ questId, typeKey, labels, currencyId, currencyName, rewards }`. Emitted by
   * `IllagerQuestManager` when a quest becomes available and was never announced, once per quest:
   * the notifier announces the opening (the completion keeps `ILLAGER_QUEST_READY`). */
  ILLAGER_QUEST_AVAILABLE: 'ILLAGER_QUEST_AVAILABLE',
  /** Payload: `{ key, rarity, copies }`. Emitted by `SparksManager` once a sale is committed: the
   * quests count the copies sold from it (the balance itself goes through `SPARKS_UPDATED`). */
  CARD_SOLD: 'CARD_SOLD',
  /** Payload: `{ id }`. Emitted by `CollectionView` once the share link of a binder was copied to
   * the clipboard: a link that was only built (or a binder that was only opened) is not a share. */
  BINDER_SHARED: 'BINDER_SHARED',
  /** Payload: `{ file }`. Emitted by `ProfileView` once the profile card was written to a file. */
  PROFILE_CARD_EXPORTED: 'PROFILE_CARD_EXPORTED',
  /** Payload: `null`. Emitted by `SettingsView` when the changelog panel of the settings is
   * displayed: this is the visit the `OpenChangelog` quest counts. */
  CHANGELOG_OPENED: 'CHANGELOG_OPENED',
  /** Payload: `{ id }`. Emitted by `TitlesView` once a title was stored on the profile (the empty
   * id included, when the player chose no title): the `ChangeSelectedTitle` quest counts it. */
  TITLE_SELECTED: 'TITLE_SELECTED',
  /** Payload: `{ filename }`. Emitted by `SaveFile` once a save backup was written to a file: the
   * `DownloadCurrentSaveBackup` quest counts the download. */
  SAVE_EXPORTED: 'SAVE_EXPORTED',
  /** Payload: `{ savedAt, kept }`. Emitted by `SaveSyncManager` once the current game was sent to
   * the online backup: the `UploadSave` quest counts the upload. */
  SAVE_UPLOADED: 'SAVE_UPLOADED',
  /** Payload: `{ modeId }`. Emitted by `SettingsView` once a card render mode was stored on the
   * account: the `ChangeCardRendering` quest counts the change. */
  CARD_RENDER_MODE_CHANGED: 'CARD_RENDER_MODE_CHANGED',
  /** Payload: `{ questId, type }`. Emitted by `MineBlockView` when the player clicks "Y aller" on
   * an Illager quest: the application walks to the screen where that quest happens (or jumps
   * straight there when `settings.questNavigationTutorial` is off). */
  QUEST_GUIDE_REQUESTED: 'QUEST_GUIDE_REQUESTED',
  /** Payload: `{ binders }`. Emitted by BinderManager after a binder was created, edited, deleted or
   * after a card sold from the collection was taken out of the binders that showed it: the binder
   * list and the open binder repaint from it. */
  BINDERS_UPDATED: 'BINDERS_UPDATED',
  /** Payload: `{ snapshot, chapterId }` (and `source: 'code'` when a code moved a run). Emitted by
   * `DailyRewardManager` after a claim (the state is already persisted): the daily reward popup and
   * the header badge repaint from it, and the popup ignores a chapter it is not showing. */
  DAILY_REWARDS_UPDATED: 'DAILY_REWARDS_UPDATED',
  /** Payload: `{ stepId }`. Emitted by `LevelRewardManager` once a step of the level rewards is
   * claimed and persisted: the popup repaints the step and the menu badge follows. */
  LEVEL_REWARDS_UPDATED: 'LEVEL_REWARDS_UPDATED',
  /** Payload: `{ id, priceSparks, balance }`. Emitted by FeatureManager once a feature is bought
   * and persisted: the screens that lock something behind it unlock it (the profile card switch
   * stops showing a price). The Sparks themselves go through `SPARKS_UPDATED`, like every other
   * debit. */
  FEATURE_UNLOCKED: 'FEATURE_UNLOCKED',
});

class EventBus {
  constructor() {
    /** @type {Map<string, Array<{handler: Function, context: unknown, once: boolean}>>} */
    this.listeners = new Map();
  }

  /**
   * Registers a listener.
   *
   * @param {string} eventName - One of the `EVENTS` values.
   * @param {Function} handler - Callback invoked with `(payload, eventName)`.
   * @param {unknown} [context=null] - `this` binding used when calling the handler.
   * @returns {Function} An unsubscribe function, convenient for cleanup.
   * @throws {TypeError} When `eventName` is not a non-empty string or `handler` is not a function.
   */
  on(eventName, handler, context = null) {
    this.assertValidRegistration(eventName, handler);
    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, []);
    }
    this.listeners.get(eventName).push({ handler, context, once: false });
    return () => this.off(eventName, handler, context);
  }

  /**
   * Registers a listener that is automatically removed after its first call.
   *
   * @param {string} eventName - One of the `EVENTS` values.
   * @param {Function} handler - Callback invoked with `(payload, eventName)`.
   * @param {unknown} [context=null] - `this` binding used when calling the handler.
   * @returns {Function} An unsubscribe function.
   * @throws {TypeError} When `eventName` is not a non-empty string or `handler` is not a function.
   */
  once(eventName, handler, context = null) {
    this.assertValidRegistration(eventName, handler);
    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, []);
    }
    this.listeners.get(eventName).push({ handler, context, once: true });
    return () => this.off(eventName, handler, context);
  }

  /**
   * Removes a previously registered listener.
   *
   * @param {string} eventName - Event name.
   * @param {Function} [handler] - Handler to remove. When omitted, every listener of the
   *   event is removed (including the `once` ones).
   * @param {unknown} [context=null] - Context used at registration time.
   * @returns {void}
   */
  off(eventName, handler = null, context = null) {
    const registered = this.listeners.get(eventName);
    if (!registered) return;

    if (typeof handler !== 'function') {
      this.listeners.delete(eventName);
      return;
    }

    const remaining = registered.filter(
      (entry) => entry.handler !== handler || entry.context !== context
    );
    if (remaining.length === 0) {
      this.listeners.delete(eventName);
    } else {
      this.listeners.set(eventName, remaining);
    }
  }

  /**
   * Notifies every listener of an event.
   *
   * @param {string} eventName - Event name.
   * @param {unknown} [payload=null] - Data passed to the listeners.
   * @returns {number} The number of listeners that were called successfully.
   * @throws {TypeError} When `eventName` is not a non-empty string.
   */
  emit(eventName, payload = null) {
    if (typeof eventName !== 'string' || eventName === '') {
      throw new TypeError('EventBus.emit requires a non-empty event name.');
    }
    const registered = this.listeners.get(eventName);
    if (!registered || registered.length === 0) return 0;

    // Iterate over a copy: a listener may subscribe or unsubscribe during the dispatch.
    const snapshot = registered.slice();
    let called = 0;
    snapshot.forEach((entry) => {
      if (entry.once) {
        this.off(eventName, entry.handler, entry.context);
      }
      try {
        entry.handler.call(entry.context, payload, eventName);
        called += 1;
      } catch (error) {
        console.error(`[EventBus] Listener for "${eventName}" failed.`, error);
      }
    });
    return called;
  }

  /**
   * Removes every listener, either for a single event or for the whole bus.
   *
   * @param {string} [eventName] - Event to clear. When omitted, all events are cleared.
   * @returns {void}
   */
  clear(eventName = null) {
    if (eventName) {
      this.listeners.delete(eventName);
    } else {
      this.listeners.clear();
    }
  }

  /**
   * Counts the listeners registered for an event.
   *
   * @param {string} eventName - Event name.
   * @returns {number} The listener count (0 when the event is unknown).
   */
  listenerCount(eventName) {
    const registered = this.listeners.get(eventName);
    return registered ? registered.length : 0;
  }

  /**
   * Validates registration arguments.
   *
   * @param {unknown} eventName - Candidate event name.
   * @param {unknown} handler - Candidate handler.
   * @returns {void}
   * @throws {TypeError} When an argument is invalid.
   */
  assertValidRegistration(eventName, handler) {
    if (typeof eventName !== 'string' || eventName === '') {
      throw new TypeError('EventBus requires a non-empty event name.');
    }
    if (typeof handler !== 'function') {
      throw new TypeError(`EventBus requires a function handler for "${eventName}".`);
    }
  }
}

/** Shared bus instance used by every module. */
export const eventBus = new EventBus();

export { EventBus };
export default eventBus;
