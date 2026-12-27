/**
 * FastTradeManager - the "trade rapide" suggestions.
 *
 * GOAL
 *   A player picks one goal (the two tabs of the dialog) and the module lists exchanges that help
 *   BOTH sides: `collection` gives a duplicate the partner is missing to receive one this account
 *   misses, `friendship` prefers the exchanges that bring the most friendship XP. Every suggestion
 *   is a request the player can send with one click, and a trade always names the card it wants
 *   (`wanted_card_key`), so the partner can confirm it at once (see `TradeManager.proposeTrade`).
 *
 * PRIORITY (`tier`)
 *   2 - both sides receive a card they do not own: the exchanges the list leads with;
 *   1 - one side only receives a new card, the other receives a copy (the row says which side);
 *   0 - nobody receives a new card: refused by the `collection` goal, kept for `friendship`.
 *   Inside one tier, a wished card comes first, then the cards held the most times, so a trade
 *   always offers the safest duplicate (see `pairRank`).
 *
 * WHAT IS READ, AND WHERE
 *   - this account: its collection (`CollectionManager`), its tradable duplicates
 *     (`TradeManager.getTradableEntries`) and its wishlist;
 *   - every followed player: their newest online save (`POST /trades/missing`, which returns the
 *     copies of each key) and their wishlist (read with their trainer card).
 *   A partner without an online save is skipped: the game cannot know which of their cards are
 *   duplicates, and naming a single copy would only produce a trade their side refuses.
 *
 * ONE ANALYSIS, TWO ORDERS
 *   `readAnalysis()` reads the collections once and caches them; the rows are built from that
 *   analysis for the goal that is asked for, so switching tab never replays a request. Every
 *   skipped partner keeps the reason why (`noSave`, `readFailed`, `noDuplicate`), and a partner
 *   with no row gets one too (`noNewCard`, `noPair`): the dialog can explain an empty list.
 *
 * LIMITS
 *   One worker read per partner, so the analysis stops at `FAST_TRADE_MAX_PARTNERS` players,
 *   busiest partners first, and each partner offers at most `FAST_TRADE_MAX_PER_RARITY` rows per
 *   rarity (each one with different cards). The analysis is cached for a few minutes.
 *
 * The scoring and the sorting are pure functions, so they are tested without the worker.
 */

import collectionManager from './CollectionManager.js';
import friendshipManager from './FriendshipManager.js';
import socialManager, { safeSocialAssetPath } from './SocialManager.js';
import tradeManager, { getTradeCost, isPromoCard, loadTradePrices } from './TradeManager.js';
import wishlistManager from './WishlistManager.js';
import i18n from '../utils/I18n.js';

/** Goals a suggestion list can follow. */
export const FAST_TRADE_GOALS = Object.freeze({
  COLLECTION: 'collection',
  FRIENDSHIP: 'friendship',
});

/** Friends analysed in one run: each one costs one read of their online save. */
export const FAST_TRADE_MAX_PARTNERS = 12;

/** Exchanges one partner may offer for one rarity, each one with different cards. */
export const FAST_TRADE_MAX_PER_RARITY = 3;

/** Cards of one side kept before pairing, per rarity. Three rows need far fewer. */
const FAST_TRADE_MAX_POOL = 24;

/** Most suggestions shown at once. */
export const FAST_TRADE_MAX_ROWS = 24;

/** Reads started at the same time. */
const FAST_TRADE_BATCH = 4;

/** How long an analysis is reused, in milliseconds. */
const FAST_TRADE_CACHE_MS = 5 * 60_000;

/** Friendship XP a completed trade brings, per rarity (see `TradeManager.reconcile`). */
const FRIENDSHIP_XP_PER_RARITY = 10;

/** Reasons a partner brings no suggestion (see `getSuggestions`). */
export const FAST_TRADE_REASONS = Object.freeze({
  NO_FRIEND: 'noFriend',
  NO_SAVE: 'noSave',
  READ_FAILED: 'readFailed',
  NO_DUPLICATE: 'noDuplicate',
  NO_NEW_CARD: 'noNewCard',
  NO_PAIR: 'noPair',
});

/**
 * Reads the display name of one catalogue card.
 *
 * @param {object} entry - Collection entry.
 * @returns {string} The name in the active language, or the card id.
 */
function cardName(entry) {
  const card = entry?.card ?? null;
  if (card && typeof card.getName === 'function') {
    return card.getName(i18n.getLang()) || entry.cardId || entry.key;
  }
  return String(entry?.cardId ?? entry?.key ?? '');
}

/**
 * Groups cards by rarity.
 *
 * @param {object[]} cards - Cards of one side.
 * @returns {Map<number, object[]>} Rarity -> cards.
 */
function groupByRarity(cards) {
  const groups = new Map();
  for (const card of cards) {
    if (!groups.has(card.rarity)) groups.set(card.rarity, []);
    groups.get(card.rarity).push(card);
  }
  return groups;
}

/**
 * Reads how many copies of one card a side holds.
 *
 * @param {object} card - Card of one side.
 * @returns {number} A non-negative integer.
 */
function copiesOf(card) {
  return Math.max(0, Math.trunc(Number(card?.quantity) || 0));
}

/**
 * Ranks one card for a goal, larger first.
 *
 * `collection` leads with the card the other player wishes for, then with the card held the most
 * times; `friendship` does the opposite (the safest duplicate first, the wished card after it).
 *
 * @param {object} card - Card of one side.
 * @param {Set<string>} wishes - Keys the other player asked for.
 * @param {string} goal - One of `FAST_TRADE_GOALS`.
 * @returns {number} The rank.
 */
function cardRank(card, wishes, goal) {
  const wished = wishes?.has(card.key) ? 1 : 0;
  const copies = copiesOf(card);
  return goal === FAST_TRADE_GOALS.FRIENDSHIP ? copies * 2 + wished : wished * 2 + copies;
}

/**
 * Orders one side before pairing: the cards the other player does not own lead, then the goal.
 *
 * @param {object[]} cards - Cards of one side, for one rarity.
 * @param {Set<string>} wishes - Keys the other player asked for.
 * @param {string} goal - One of `FAST_TRADE_GOALS`.
 * @param {(card: object) => boolean} isNew - True when this card is new for the other side.
 * @returns {object[]} The cards kept for the pairing, best first.
 */
function orderPool(cards, wishes, goal, isNew) {
  return [...cards]
    .sort(
      (left, right) =>
        Number(isNew(right)) - Number(isNew(left)) ||
        cardRank(right, wishes, goal) - cardRank(left, wishes, goal) ||
        String(left.name).localeCompare(String(right.name))
    )
    .slice(0, FAST_TRADE_MAX_POOL);
}

/**
 * Builds the suggestions one partner allows, for one goal.
 *
 * A trade exchanges two cards of the SAME rarity, and the two extensions must be allowed to meet
 * (`TradeManager.canExchangeSets`: the same extension, or both open to cross-extension
 * exchanges). Every accepted pair of duplicates is a candidate, and each rarity keeps up to
 * `FAST_TRADE_MAX_PER_RARITY` rows with different cards: the best exchange comes first (both sides
 * gain a card, then the wished card, then the most copies).
 *
 * @param {object} input - Both sides.
 * @param {{duplicates: object[], owned: Set<string>, wishes: Set<string>}} input.mine - This
 *   account: its tradable duplicates, the keys it owns and its wishlist.
 * @param {{uuid: string, duplicates: object[], owned: Set<string>, wishes: Set<string>}}
 *   input.partner - The partner, same shape (their duplicates, their owned keys, their wishlist).
 * @param {number} [input.stars=0] - Friendship stars with the partner, which discount the Sparks.
 * @param {string} [input.goal='collection'] - One of `FAST_TRADE_GOALS`.
 * @returns {object[]} The rows, never sorted across rarities (see `sortFastTradeCandidates`).
 */
export function buildFastTradeCandidates({
  mine,
  partner,
  stars = 0,
  goal = FAST_TRADE_GOALS.COLLECTION,
}) {
  const myWishes = mine?.wishes ?? new Set();
  const theirWishes = partner?.wishes ?? new Set();
  const theirOwned = partner?.owned ?? new Set();
  const myOwned = mine?.owned ?? new Set();
  const collection = goal === FAST_TRADE_GOALS.COLLECTION;

  const gives = groupByRarity(mine?.duplicates ?? []);
  const receives = groupByRarity(partner?.duplicates ?? []);

  const rows = [];
  for (const [rarity, myCards] of gives) {
    const theirCards = receives.get(rarity);
    if (!theirCards || theirCards.length === 0) continue;
    const cost = getTradeCost(rarity, stars);
    // Rarity 6 below four stars is refused by the game: a suggestion nobody could send is noise.
    if (!cost.tradable) continue;

    const myPool = orderPool(myCards, theirWishes, goal, (card) => !theirOwned.has(card.key));
    const theirPool = orderPool(theirCards, myWishes, goal, (card) => !myOwned.has(card.key));
    const pairs = [];
    for (const give of myPool) {
      const theirNew = !theirOwned.has(give.key);
      for (const receive of theirPool) {
        // A suggestion that breaks the cross-extension rule would only be refused by the side
        // that sends it (`TradeManager.createTrade`): it is never listed.
        if (!tradeManager.canExchangeSets(give.set, receive.set)) continue;
        const myNew = !myOwned.has(receive.key);
        // Nobody would get a card they do not own: the collection goal never offers it.
        if (!theirNew && !myNew && collection) continue;
        pairs.push({
          give,
          receive,
          myNew,
          theirNew,
          tier: theirNew && myNew ? 2 : theirNew || myNew ? 1 : 0,
          rank: cardRank(give, theirWishes, goal) + cardRank(receive, myWishes, goal),
        });
      }
    }
    pairs.sort(
      (left, right) =>
        right.tier - left.tier ||
        right.rank - left.rank ||
        String(left.give.name).localeCompare(String(right.give.name)) ||
        String(left.receive.name).localeCompare(String(right.receive.name))
    );

    const usedGives = new Set();
    const usedReceives = new Set();
    for (const pair of pairs) {
      if (usedGives.size >= FAST_TRADE_MAX_PER_RARITY) break;
      if (usedGives.has(pair.give.key) || usedReceives.has(pair.receive.key)) continue;
      usedGives.add(pair.give.key);
      usedReceives.add(pair.receive.key);
      rows.push({
        id: `${partner.uuid}:${rarity}:${pair.give.key}:${pair.receive.key}`,
        partnerUuid: partner.uuid,
        rarity,
        give: pair.give,
        receive: pair.receive,
        tier: pair.tier,
        myNew: pair.myNew,
        theirNew: pair.theirNew,
        theirWish: theirWishes.has(pair.give.key),
        myWish: myWishes.has(pair.receive.key),
        cost,
        xp: rarity * FRIENDSHIP_XP_PER_RARITY,
      });
    }
  }
  return rows;
}

/**
 * Scores one suggestion inside its tier and price band.
 *
 * @param {object} row - Row built by `buildFastTradeCandidates`.
 * @param {string} goal - One of `FAST_TRADE_GOALS`.
 * @returns {number} A larger score means a better trade for that goal.
 */
function scoreCandidate(row, goal) {
  const wished = (row.theirWish ? 1 : 0) + (row.myWish ? 1 : 0);
  const copies = copiesOf(row.give) + copiesOf(row.receive);
  return goal === FAST_TRADE_GOALS.FRIENDSHIP ? copies * 2 + wished : wished * 2 + copies;
}

/**
 * Sorts the suggestions of one goal.
 *
 * The tier leads (both sides gain a card, then one side, then none), then the price (Sparks, then
 * Ender Eyes), then the score of the goal, the partner name and the row id: the same analysis
 * always gives the same list.
 *
 * @param {object[]} rows - Rows built by `buildFastTradeCandidates`.
 * @param {string} [goal='collection'] - One of `FAST_TRADE_GOALS`.
 * @returns {object[]} A new, ordered array.
 */
export function sortFastTradeCandidates(rows, goal = FAST_TRADE_GOALS.COLLECTION) {
  return [...rows].sort(
    (left, right) =>
      Number(right.tier ?? 0) - Number(left.tier ?? 0) ||
      left.cost.sparks - right.cost.sparks ||
      left.cost.enderEyes - right.cost.enderEyes ||
      scoreCandidate(right, goal) - scoreCandidate(left, goal) ||
      String(left.partnerName ?? '').localeCompare(String(right.partnerName ?? '')) ||
      String(left.id).localeCompare(String(right.id))
  );
}

/** Suggestion engine: one analysis in memory, rows built per goal. */
export class FastTradeManager {
  constructor() {
    /** @type {{at: number, analysis: object}|null} Last analysis, reused while it is fresh. */
    this.cache = null;
    /** @type {Promise<object>|null} Analysis in flight, shared by two openings. */
    this.pending = null;
    /** Bumped by `invalidate()`: an analysis started before a trade must not be cached. */
    this.version = 0;
  }

  /**
   * Reads the suggestions of one goal, from the cache when it is fresh.
   *
   * @param {{goal?: string, force?: boolean}} [options] - Goal and cache control.
   * @returns {Promise<{rows: object[], report: {entries: object[], noFriend: boolean}>}> The rows,
   *   cheapest first, and why the partners that bring nothing bring nothing.
   */
  async getSuggestions({ goal = FAST_TRADE_GOALS.COLLECTION, force = false } = {}) {
    // The prices are read before the rows: a suggestion shows the price `createTrade` charges.
    await loadTradePrices();
    const analysis = await this.load({ force });
    const rows = [];
    const kept = new Set();
    for (const partner of analysis.partners) {
      const partnerRows = buildFastTradeCandidates({
        mine: analysis.mine,
        partner,
        stars: partner.stars,
        goal,
      });
      if (partnerRows.length > 0) kept.add(partner.uuid);
      for (const row of partnerRows) {
        rows.push({
          ...row,
          partnerName: partner.name,
          iconPath: partner.iconPath,
          stars: partner.stars,
          trades: partner.trades,
        });
      }
    }

    const report = { entries: [...analysis.skipped], noFriend: analysis.noFriend };
    for (const partner of analysis.partners) {
      if (kept.has(partner.uuid)) continue;
      // The goal refuses a trade nobody gains from; a looser goal tells the two cases apart.
      const relaxed = buildFastTradeCandidates({
        mine: analysis.mine,
        partner,
        stars: partner.stars,
        goal: FAST_TRADE_GOALS.FRIENDSHIP,
      });
      report.entries.push({
        name: partner.name,
        reason: relaxed.length > 0 ? FAST_TRADE_REASONS.NO_NEW_CARD : FAST_TRADE_REASONS.NO_PAIR,
      });
    }
    return { rows: sortFastTradeCandidates(rows, goal).slice(0, FAST_TRADE_MAX_ROWS), report };
  }

  /**
   * Builds (or reuses) the analysis of every followed player.
   *
   * @param {{force?: boolean}} [options] - `force` ignores the cache.
   * @returns {Promise<{mine: object, partners: object[], skipped: object[], noFriend: boolean}>}
   *   The analysis: this account, the tradable partners, and the partners that were skipped.
   */
  async load({ force = false } = {}) {
    if (!force && this.cache && Date.now() - this.cache.at < FAST_TRADE_CACHE_MS) {
      return this.cache.analysis;
    }
    if (this.pending) return this.pending;
    const version = this.version;
    const promise = this.compute()
      .then((analysis) => {
        // A trade landed while the analysis was running: it already describes an old collection.
        if (version === this.version) this.cache = { at: Date.now(), analysis };
        return analysis;
      })
      .finally(() => {
        if (this.pending === promise) this.pending = null;
      });
    this.pending = promise;
    return promise;
  }

  /**
   * Forgets the analysis, including one that is still running.
   *
   * Called after a trade: the duplicate that just left the collection must not be offered again.
   *
   * @returns {void}
   */
  invalidate() {
    this.version += 1;
    this.cache = null;
  }

  /**
   * Computes the analysis: this collection, then every followed player's save.
   *
   * @returns {Promise<{mine: object, partners: object[], skipped: object[], noFriend: boolean}>}
   *   The analysis.
   */
  async compute() {
    const collection = await collectionManager.getCollectionView();
    const [duplicates, following, counts, wishes] = await Promise.all([
      tradeManager.getTradableEntries(collection),
      socialManager.refreshFollowing(),
      tradeManager.getPartnerCounts(),
      wishlistManager.getCards(),
    ]);

    const entries = Array.isArray(collection?.entries) ? collection.entries : [];
    const catalogue = new Map();
    for (const entry of entries) {
      if (entry && typeof entry.key === 'string') catalogue.set(entry.key, entry);
    }
    const mine = {
      duplicates: duplicates.map((entry) => ({
        key: entry.key,
        cardId: entry.cardId,
        rarity: entry.rarity,
        // Extension kept for the cross-extension rule of `buildFastTradeCandidates`.
        set: entry.set ?? '',
        name: cardName(entry),
        quantity: Number(entry.quantity),
        entry,
      })),
      owned: new Set(
        entries
          .filter((entry) => entry?.owned === true && Number(entry.quantity) > 0)
          .map((entry) => entry.key)
      ),
      wishes: new Set(wishes),
    };

    const friends = (following?.cards ?? []).filter(
      (card) => card && typeof card.uuid === 'string' && card.uuid !== ''
    );
    const wishlists = following?.wishlists ?? {};
    // The players this account already exchanges with lead: their collections are the most
    // likely to complete both sides, and the analysis is capped.
    const selected = [...friends]
      .sort((left, right) => (counts?.[right.uuid] ?? 0) - (counts?.[left.uuid] ?? 0))
      .slice(0, FAST_TRADE_MAX_PARTNERS);

    const partners = [];
    const skipped = [];
    for (let index = 0; index < selected.length; index += FAST_TRADE_BATCH) {
      const batch = selected.slice(index, index + FAST_TRADE_BATCH);
      const results = await Promise.all(
        batch.map((card) => this.readPartner({ card, catalogue, wishlists, counts }))
      );
      for (const result of results) {
        if (result.partner) partners.push(result.partner);
        else skipped.push({ name: result.name, reason: result.reason });
      }
    }
    return { mine, partners, skipped, noFriend: friends.length === 0 };
  }

  /**
   * Reads one partner: their duplicates, the keys they own and their wishlist.
   *
   * @param {object} input - Partner and shared data.
   * @param {object} input.card - Public trainer card of the partner.
   * @param {Map<string, object>} input.catalogue - This account's catalogue, key -> entry.
   * @param {Record<string, string[]>} input.wishlists - Wishlists of the followed players.
   * @param {Record<string, number>} input.counts - Completed trades per partner UUID.
   * @returns {Promise<{partner?: object, name: string, reason?: string}>} Their data, or the
   *   reason why they cannot trade right now.
   */
  async readPartner({ card, catalogue, wishlists, counts }) {
    const name = card.username || i18n.t('profile.anonymous');
    let data;
    try {
      data = await tradeManager.getPartnerCards(card.uuid);
    } catch (error) {
      console.warn(`[FastTradeManager] The collection of ${card.uuid} could not be read.`, error);
      return { name, reason: FAST_TRADE_REASONS.READ_FAILED };
    }
    // No online save, or a worker that does not report the copies: their duplicates are unknown,
    // and a suggestion built on a guess would only be refused by their side.
    if (!data?.exists || !data.quantities) return { name, reason: FAST_TRADE_REASONS.NO_SAVE };

    const duplicates = [];
    for (const [key, rawQuantity] of Object.entries(data.quantities)) {
      const quantity = Number(rawQuantity);
      if (!Number.isInteger(quantity) || quantity < 2) continue;
      const entry = catalogue.get(key);
      if (!entry) continue;
      if (isPromoCard(entry)) continue;
      if (!Number.isInteger(entry.rarity) || entry.rarity < 1 || entry.rarity > 6) continue;
      if (!tradeManager.isSetTradable(entry.set)) continue;
      duplicates.push({
        key,
        cardId: entry.cardId,
        rarity: entry.rarity,
        // Extension kept for the cross-extension rule of `buildFastTradeCandidates`.
        set: entry.set ?? '',
        name: cardName(entry),
        quantity,
      });
    }
    if (duplicates.length === 0) return { name, reason: FAST_TRADE_REASONS.NO_DUPLICATE };

    return {
      name,
      partner: {
        uuid: card.uuid,
        name,
        iconPath: safeSocialAssetPath(card.profile_picture_id),
        stars: await friendshipManager.getStars(card.uuid).catch(() => 0),
        trades: counts?.[card.uuid] ?? 0,
        duplicates,
        owned: new Set(Object.keys(data.quantities)),
        wishes: new Set(wishlists?.[card.uuid] ?? []),
      },
    };
  }
}

/** Shared manager instance. */
export const fastTradeManager = new FastTradeManager();

export default fastTradeManager;
