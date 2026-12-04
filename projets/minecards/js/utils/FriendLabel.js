/**
 * Reads the two values of the ARIA label of a friend card: the name shown over the card and the
 * level the game actually displays.
 *
 * Shared by the row of the Follow List and by the tile of the Crew Gallery, so a player hears the
 * same sentence in both places. The name and the level are read on a published card, so the level
 * is clamped to the 1 the game shows for a card that never recorded one.
 *
 * @param {unknown} name - Pseudo, already resolved to its fallback.
 * @param {unknown} level - Raw level of the published card.
 * @returns {{name: string, level: string}} The label values.
 */
export function friendLabel(name, level) {
  return {
    name: String(name ?? ''),
    level: String(Math.max(1, Math.trunc(Number(level) || 1))),
  };
}

export default friendLabel;
