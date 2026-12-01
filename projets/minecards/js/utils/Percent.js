/**
 * Percent - the whole percentage shown to the player, for every bar and every counter.
 *
 * The value is TRUNCATED, never rounded: a bar at 99.8 % must not read "100 %" while the thing it
 * measures is not reached (a trophy at 99.8 % completion, a level at 99.8 % of its XP, a set missing
 * one card). The epsilon absorbs the floating point noise of a ratio the game computed as a whole
 * percentage: `0.29 * 100` is `28.999999999999996`, which must not be lowered to 28.
 */

/**
 * Turns a ratio (`0` … `1`) into the whole percentage shown to the player.
 *
 * @param {unknown} ratio - Progress between 0 and 1; anything unreadable reads 0.
 * @returns {number} A whole percentage: 0 … 99 while incomplete, 100 only when reached.
 */
export function truncatePercent(ratio) {
  const value = Number(ratio);
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 100;
  return Math.min(99, Math.floor(value * 100 + 1e-9));
}

export default truncatePercent;
