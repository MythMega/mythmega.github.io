/**
 * CollectionSelection - the batch computations behind the "selection mode" of the collection.
 *
 * Reference: `js/UI/views/CollectionView.js` (the screen that owns the selection), `SparksManager`
 * (the sale that is finally run, card by card) and `WishlistManager` (the bounded wishlist).
 *
 * The view keeps ONE set of collection keys - the selection - and asks this module what a batch
 * action would do with it. Everything here is pure: no storage, no DOM, no network, so the rules of
 * a sale ("never the last copy", "a promo keeps its fixed price", "a card without a price cannot be
 * sold") are decided once, in a place a test can call.
 *
 * A selection is NOT cleared by a filter or a sort: it is a set of keys, and the grid draws its
 * buttons from that set on every render. `mergeSelection()` is what "select the visible cards"
 * uses, and it never loses a card that is currently hidden.
 */

/** The two batch sales offered by the action panel. */
export const SALE_MODE = Object.freeze({
  /** One copy of every sellable selected card. */
  ONE: 'one',
  /** Every copy except the last one, card by card. */
  DUPLICATES: 'duplicates',
});

/** The two batch purchases offered by the action panel. */
export const BUY_MODE = Object.freeze({
  /** One copy of every selected buyable card. */
  ONE: 'one',
  /** One copy of every selected card the player does not own yet. */
  MISSING: 'missing',
});

/** Why a selected card is left out of a batch purchase. */
export const BUY_SKIP = Object.freeze({
  /** The player already owns the card (the "buy missing" mode skips it). */
  OWNED: 'owned',
  /** Promo cards can never be bought. */
  PROMO: 'promo',
  /** The rarity has no buy price in `settings/config.json`. */
  NO_PRICE: 'noPrice',
  /** The key is not in the catalogue. */
  MISSING: 'missing',
});

/** Why a selected card is left out of a batch sale. */
export const SALE_SKIP = Object.freeze({
  /** The player does not own the card at all. */
  MISSING: 'missing',
  /** The player owns a single copy, which is the collection itself. */
  LAST_COPY: 'lastCopy',
  /** The rarity has no sell price in `settings/config.json`. */
  NO_PRICE: 'noPrice',
});

/**
 * Normalizes one collection key.
 *
 * @param {unknown} value - Candidate key.
 * @returns {string} The key, or an empty string when it cannot be one.
 */
function normalizeKey(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Adds keys to a selection without losing what is already selected.
 *
 * This is the rule of "select the visible cards": the cards hidden by the current filter stay
 * selected, so changing a filter never throws the work away.
 *
 * @param {Iterable<string>} selection - Keys already selected.
 * @param {Iterable<string>} keys - Keys to add.
 * @returns {string[]} The merged keys, in the order of the selection, then of the additions.
 */
export function mergeSelection(selection, keys) {
  const merged = [];
  for (const value of selection ?? []) {
    const key = normalizeKey(value);
    if (key !== '' && !merged.includes(key)) merged.push(key);
  }
  for (const value of keys ?? []) {
    const key = normalizeKey(value);
    if (key !== '' && !merged.includes(key)) merged.push(key);
  }
  return merged;
}

/**
 * Reads the price of one copy of a card.
 *
 * A promo card never follows the rarity table: its duplicates always sell for the fixed price the
 * caller passes (`PROMO_SELL_PRICE`). This mirrors what `SparksManager.sellCard()` charges, since it
 * reads the group from the stored row.
 *
 * @param {object} entry - Collection entry.
 * @param {Record<string, number>} sellPrice - Price per rarity (keys are the rarity numbers).
 * @param {number} promoPrice - Fixed price of one promo duplicate.
 * @returns {number} Sparks earned per copy (0 when the card has no price).
 */
export function copyPrice(entry, sellPrice, promoPrice) {
  if (entry?.promo === true) return Number.isFinite(promoPrice) ? promoPrice : 0;
  const rarity = entry?.rarity ?? entry?.card?.rarity ?? null;
  if (rarity === null || rarity === undefined) return 0;
  const price = sellPrice?.[String(rarity)];
  return Number.isFinite(price) && price > 0 ? price : 0;
}

/**
 * Builds the plan of a batch sale for a selection.
 *
 * A card is sold only when the plan keeps at least one copy of it: "one copy" needs two owned
 * copies, "every duplicate" sells `quantity - 1`. The last copy of a card is never part of a plan,
 * whatever the selection says, and a card without a sell price is reported instead of silently
 * sold for nothing.
 *
 * @param {object} options - Plan options.
 * @param {object[]} options.entries - Collection entries (owned or not).
 * @param {Iterable<string>} options.keys - Selected collection keys, in display order.
 * @param {string} options.mode - One of `SALE_MODE`.
 * @param {Record<string, number>} [options.sellPrice={}] - Price per rarity.
 * @param {number} [options.promoPrice=0] - Fixed price of one promo duplicate.
 * @returns {{sold: object[], skipped: object[], copies: number, sparks: number}}
 *   The lines that will be sold (key, rarity, copies, price, sparks), the cards left out (key,
 *   reason, and the rarity that colours their name in the recap), and the totals of the sale.
 */
export function planBatchSale({
  entries,
  keys,
  mode,
  sellPrice = {},
  promoPrice = 0,
} = {}) {
  const byKey = new Map((Array.isArray(entries) ? entries : []).map((entry) => [entry.key, entry]));
  const sold = [];
  const skipped = [];

  for (const value of keys ?? []) {
    const key = normalizeKey(value);
    if (key === '') continue;
    const entry = byKey.get(key);
    const quantity = entry?.owned && Number.isFinite(entry.quantity) ? entry.quantity : 0;
    if (quantity < 1) {
      // A key the catalogue does not carry has no rarity to colour its line with.
      skipped.push({ key, reason: SALE_SKIP.MISSING, rarity: null });
      continue;
    }
    const rarity = entry.rarity ?? entry.card?.rarity ?? null;
    const copies = mode === SALE_MODE.DUPLICATES ? quantity - 1 : 1;
    // The last copy is never sold, whatever the mode asks: `quantity - copies >= 1`.
    if (copies < 1 || quantity - copies < 1) {
      skipped.push({ key, reason: SALE_SKIP.LAST_COPY, rarity });
      continue;
    }
    const price = copyPrice(entry, sellPrice, promoPrice);
    if (price <= 0) {
      skipped.push({ key, reason: SALE_SKIP.NO_PRICE, rarity });
      continue;
    }
    sold.push({
      key,
      rarity,
      copies,
      price,
      sparks: price * copies,
    });
  }

  return {
    sold,
    skipped,
    copies: sold.reduce((total, line) => total + line.copies, 0),
    sparks: sold.reduce((total, line) => total + line.sparks, 0),
  };
}

/**
 * Builds the plan of a batch purchase for a selection.
 *
 * Each bought card costs one copy at its rarity's buy price. Promo cards are never buyable and are
 * reported in `skipped` so the recap can show them apart in grey; "buy missing" also skips the
 * cards already owned, and a rarity without a buy price is reported instead of bought for nothing.
 *
 * @param {object} options - Plan options.
 * @param {object[]} options.entries - Collection entries (owned or not).
 * @param {Iterable<string>} options.keys - Selected collection keys.
 * @param {string} options.mode - One of `BUY_MODE`.
 * @param {Record<string, number>} [options.buyPrice={}] - Buy price per rarity.
 * @returns {{bought: object[], skipped: object[], copies: number, sparks: number}}
 *   The bought lines (key, rarity, copies, price, sparks), the skipped cards (key, reason, rarity),
 *   and the totals of the purchase.
 */
export function planBatchPurchase({ entries, keys, mode, buyPrice = {} } = {}) {
  const byKey = new Map((Array.isArray(entries) ? entries : []).map((entry) => [entry.key, entry]));
  const bought = [];
  const skipped = [];

  for (const value of keys ?? []) {
    const key = normalizeKey(value);
    if (key === '') continue;
    const entry = byKey.get(key);
    const rarity = entry?.rarity ?? entry?.card?.rarity ?? null;
    if (!entry) {
      skipped.push({ key, reason: BUY_SKIP.MISSING, rarity: null });
      continue;
    }
    if (entry.promo === true || /-promo$/i.test(String(entry.set ?? entry.card?.set ?? ''))) {
      skipped.push({ key, reason: BUY_SKIP.PROMO, rarity });
      continue;
    }
    if (mode === BUY_MODE.MISSING && entry.owned === true) {
      skipped.push({ key, reason: BUY_SKIP.OWNED, rarity });
      continue;
    }
    if (rarity === null || rarity === undefined) {
      skipped.push({ key, reason: BUY_SKIP.NO_PRICE, rarity: null });
      continue;
    }
    const price = buyPrice?.[String(rarity)];
    if (!Number.isFinite(price) || price <= 0) {
      skipped.push({ key, reason: BUY_SKIP.NO_PRICE, rarity });
      continue;
    }
    bought.push({
      key,
      rarity,
      copies: 1,
      price,
      sparks: price,
    });
  }

  return {
    bought,
    skipped,
    copies: bought.reduce((total, line) => total + line.copies, 0),
    sparks: bought.reduce((total, line) => total + line.sparks, 0),
  };
}

/**
 * Builds the plan of "add the selection to the wishlist".
 *
 * The wishlist holds a bounded number of DISTINCT cards: a key already wished for is not counted
 * again, and only what fits is added. The view asks for room for every card before it offers the
 * action; the partial list is what a race (a wish added meanwhile) falls back on.
 *
 * @param {object} options - Plan options.
 * @param {Iterable<string>} options.keys - Selected collection keys.
 * @param {Iterable<string>} [options.wishlist=[]] - Keys already in the wishlist.
 * @param {number} options.max - Size of the wishlist.
 * @returns {{added: string[], skipped: string[]}} The keys that will be added and the ones left
 *   out because the list is full.
 */
export function planWishlist({ keys, wishlist = [], max } = {}) {
  const known = new Set(
    [...(wishlist ?? [])].map((value) => normalizeKey(value)).filter((key) => key !== '')
  );
  const candidates = mergeSelection([], keys).filter((key) => !known.has(key));
  const limit = Number.isInteger(max) && max > 0 ? max : 0;
  const room = Math.max(0, limit - known.size);
  return {
    added: candidates.slice(0, room),
    skipped: candidates.slice(room),
  };
}
