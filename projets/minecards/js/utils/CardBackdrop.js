/**
 * CardBackdrop - the room takes the colours of a rare card.
 *
 * Reference: `.docs/main.md` (ouverture des boosters, Mine Pick).
 *
 * A LEGENDARY (4), MYTHIC (5) or UNIQUE (6) card is the moment of a pack. While one is face up in
 * focus mode (`js/utils/FocusMode.js`), the page fades to the artwork of that card: the very picture
 * the card shows is laid over the whole window, blurred hard and kept very faint, so the player sees
 * the colours of the card around it without a second card appearing behind the first one.
 *
 * The layer itself is `[data-card-backdrop]` in `index.html`; `css/base.css` owns how it looks
 * (the blur, the overscan that hides the edge of the blur, and the three
 * `--card-backdrop-opacity-*` tokens that rule its weight). This module only decides WHICH picture is on it, which rarity it is
 * (the `data-rarity` attribute), where the layer sits, and whether it shows.
 *
 * INSIDE A DIALOG
 *   A ritual that happens in a dialog (the wheel of `CardRoulettePopup`) has a veil over the page
 *   (`--overlay`, `.modal` in `css/components/modal.css`): a layer left in the page would sit under
 *   that veil and its colours would be lost. A caller that passes `{ host }` hands the layer over to
 *   the overlay for the time of the reveal: the layer then paints above the veil and under the
 *   dialog box. The original place is remembered, so the layer always comes back to the page.
 *
 * LIFECYCLE
 *   The backdrop follows what is being looked at, never the history of the pack: a caller hands it
 *   the card currently revealed, or `null`. A card below the threshold, a card without an
 *   illustration or an unknown `document` all mean "nothing on the backdrop" - the state is never
 *   left half set. `setFocusMode(false)` clears it too, so a backdrop can never outlive the ritual
 *   that turned it on.
 *
 * The picture is cached between two cards: showing the same card again does not restyle the layer,
 * and clearing only fades it out (the fade would be lost if the image were dropped at once). A NEW
 * rare card, on the other hand, always restarts the fade of `css/base.css`, even when the previous
 * one is still on screen: the room must never switch colour in one frame.
 */

import i18n from './I18n.js';

/** First rarity that lights the backdrop up (4 = legendary, 5 = mythic, 6 = unique). */
export const CARD_BACKDROP_MIN_RARITY = 4;

/** Class that fades the layer in; `css/base.css` reads it. */
const VISIBLE_CLASS = 'is-visible';

/** Attribute that tells the stylesheet which rarity alpha to use. */
const RARITY_ATTRIBUTE = 'rarity';

/** Picture currently on the layer, so a same card is not written twice. */
let currentUrl = '';

/** Dialog the layer was moved into, or null while it sits on the page. */
let hostLayer = null;

/**
 * Place of the layer in the page, remembered on the first move into a dialog.
 *
 * @type {{parent: Node, next: Node|null}|null}
 */
let home = null;

/**
 * Returns the decorative layer of `index.html`.
 *
 * @returns {HTMLElement|null} The layer, or null on a document that has none (a test stub, a page
 *   of the site that does not import the game).
 */
function getLayer() {
  if (typeof document === 'undefined' || !document?.body) return null;
  if (typeof document.querySelector !== 'function') return null;
  return document.querySelector('[data-card-backdrop]');
}

/**
 * Makes a URL safe inside `url("…")`.
 *
 * An illustration path is a plain file path, but it comes from a data file: a quote or a backslash
 * in it must not be able to close the value and inject a second declaration.
 *
 * @param {string} url - Resolved path of the picture.
 * @returns {string} The escaped path.
 */
function escapeUrl(url) {
  return url.replace(/["\\]/g, '\\$&');
}

/**
 * Puts the layer where it must paint: in a dialog overlay, or back in the page.
 *
 * The move is remembered, not guessed: the page keeps the place the layer had, and only a layer
 * that was moved into `hostLayer` is put back. A document without that place (a test stub) is left
 * untouched instead of throwing.
 *
 * @param {HTMLElement} layer - The decorative layer.
 * @param {HTMLElement|null} host - Overlay to move the layer into, or null for the page.
 * @returns {void}
 */
function placeLayer(layer, host) {
  if (host && typeof host.prepend === 'function') {
    if (hostLayer === host && layer.parentNode === host) return;
    if (layer.parentNode) home = { parent: layer.parentNode, next: layer.nextSibling ?? null };
    host.prepend(layer);
    hostLayer = host;
    return;
  }
  // Only a layer this module moved is put back: a dialog that was torn down with the layer in it
  // must not pull a fresh layer to the place of an old one.
  if (!hostLayer || layer.parentNode !== hostLayer) return;
  hostLayer = null;
  if (home && layer.parentNode !== home.parent) home.parent.insertBefore(layer, home.next);
}

/**
 * Shows the artwork of a card on the backdrop.
 *
 * @param {object|null} card - Revealed card (`rarity`, `illustration`), or null to clear.
 * @param {object} [options] - Where the layer must paint.
 * @param {HTMLElement|null} [options.host=null] - Overlay of a dialog to move the layer into (see
 *   "INSIDE A DIALOG" at the top of this file). Omitted for a ritual that runs on the page.
 * @returns {boolean} True when the card is now on the layer.
 */
export function setCardBackdrop(card, { host = null } = {}) {
  const rarity = Number(card?.rarity);
  const illustration = typeof card?.illustration === 'string' ? card.illustration : '';
  if (!Number.isFinite(rarity) || rarity < CARD_BACKDROP_MIN_RARITY || illustration === '') {
    clearCardBackdrop();
    return false;
  }

  const layer = getLayer();
  if (!layer) return false;

  let url;
  try {
    url = i18n.resolveImagePath(illustration);
  } catch (error) {
    // A card whose path cannot be resolved is not a reason to break the reveal.
    console.warn('[CardBackdrop] The illustration could not be resolved.', error);
    clearCardBackdrop();
    return false;
  }
  if (url === '') {
    clearCardBackdrop();
    return false;
  }

  const rarityValue = String(rarity);
  const isNewCard = url !== currentUrl || layer.dataset[RARITY_ATTRIBUTE] !== rarityValue;
  if (url !== currentUrl) {
    currentUrl = url;
    layer.style.backgroundImage = `url("${escapeUrl(url)}")`;
  }
  // Rarity is always written, even for the same picture: it is the only thing that sets the alpha.
  layer.dataset[RARITY_ATTRIBUTE] = rarityValue;
  placeLayer(layer, host);
  // A second rare card reached while the first one is still on screen (the player goes back to a
  // card already revealed, or taps through the pack fast) would only change the alpha, with no
  // motion at all: the fade is restarted, so every reveal arrives the same way. The class is left
  // alone on purpose - taking it away would start the fade OUT at the same time, and that fade
  // would win as soon as the animation ends. Cutting the animation, forcing a layout read, then
  // letting the stylesheet give it back is the restart that plays it again from zero.
  if (isNewCard && layer.classList.contains(VISIBLE_CLASS)) {
    layer.style.animation = 'none';
    void layer.offsetWidth;
    layer.style.animation = '';
  }
  layer.classList.add(VISIBLE_CLASS);
  console.debug(`[CardBackdrop] Showing "${url}" (rarity ${rarity}).`);
  return true;
}

/**
 * Fades the backdrop out.
 *
 * Idempotent, and safe on a document without the layer. The picture is kept on the element, so the
 * fade plays on a picture and not on an empty box; the next card overwrites it. A layer moved into
 * a dialog comes back to the page, because the fade must not outlive the dialog that carried it.
 *
 * @returns {void}
 */
export function clearCardBackdrop() {
  const layer = getLayer();
  if (!layer) return;
  placeLayer(layer, null);
  if (!layer.classList.contains(VISIBLE_CLASS)) return;
  layer.classList.remove(VISIBLE_CLASS);
  console.debug('[CardBackdrop] Cleared.');
}
