/**
 * CardBackdrop tests - which card may light the room up, and when it stops.
 *
 * The module only writes three things on the decorative layer of `index.html`: the picture of a
 * LEGENDARY, MYTHIC or UNIQUE card, the rarity that picks its alpha, and the class that fades it in.
 * All are checked here on a stub layer, so the threshold, the escaping of the path and the clearing
 * can not drift without a failing run.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { setCardBackdrop, clearCardBackdrop, CARD_BACKDROP_MIN_RARITY } from '../../js/utils/CardBackdrop.js';

/**
 * Builds the smallest parent node the module needs: `prepend`, `insertBefore` and the links back to
 * the parent, so a move can be read like it would be in a browser.
 *
 * @returns {object} The stub parent.
 */
function makeParent() {
  const parent = {
    firstChild: null,
    /** Puts `node` before `before`, or first when `before` is null. */
    insertBefore(node, before = null) {
      node.parentNode = parent;
      node.nextSibling = before ?? null;
      if (parent.firstChild === null) parent.firstChild = node;
      return node;
    },
    /** Puts `node` first, like the browser does. */
    prepend(node) {
      return parent.insertBefore(node, parent.firstChild);
    },
  };
  return parent;
}

/**
 * Installs a stub `<document>` with one fake backdrop layer, already in the page.
 *
 * @returns {{layer: object, page: object, setBackgroundImage: () => string, restore: () => void}}
 *   The layer, its parent, a reader of what was written on it, and the cleanup.
 */
function installDocument() {
  const classes = new Set();
  const layer = {
    style: {},
    dataset: {},
    parentNode: null,
    nextSibling: null,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    },
  };
  const trace = [];
  layer.classList.add = (name) => {
    trace.push(`add:${name}`);
    classes.add(name);
  };
  layer.classList.remove = (name) => {
    trace.push(`remove:${name}`);
    classes.delete(name);
  };
  // A plain object would swallow the restart of the animation: the test must see it written.
  let animation = '';
  Object.defineProperty(layer.style, 'animation', {
    get: () => animation,
    set: (value) => {
      trace.push(`animation:\"${value}\"`);
      animation = value;
    },
  });
  const page = makeParent();
  page.prepend(layer);
  const previous = globalThis.document;
  globalThis.document = {
    body: {},
    querySelector: (selector) => (selector === '[data-card-backdrop]' ? layer : null),
  };
  return {
    layer,
    page,
    trace,
    setBackgroundImage: () => layer.style.backgroundImage ?? '',
    restore: () => {
      if (previous === undefined) delete globalThis.document;
      else globalThis.document = previous;
    },
  };
}

test('the backdrop lights up from the fourth rarity on', () => {
  const document = installDocument();
  try {
    assert.equal(CARD_BACKDROP_MIN_RARITY, 4);

    assert.equal(setCardBackdrop({ rarity: 3, illustration: 'assets/img/card.png' }), false);
    assert.equal(document.layer.classList.contains('is-visible'), false, 'a super rare stays quiet');

    assert.equal(setCardBackdrop({ rarity: 4, illustration: 'assets/img/card.png' }), true);
    assert.equal(document.layer.classList.contains('is-visible'), true, 'a legendary lights the room faintly');
    assert.equal(document.layer.dataset.rarity, '4', 'a legendary picks the legendary alpha');

    assert.equal(setCardBackdrop({ rarity: 5, illustration: 'assets/img/card.png' }), true);
    assert.equal(document.layer.classList.contains('is-visible'), true, 'a mythic lights the room');
    assert.equal(document.setBackgroundImage(), 'url("assets/img/card.png")');
    assert.equal(document.layer.dataset.rarity, '5', 'a mythic picks the mythic alpha');

    assert.equal(setCardBackdrop({ rarity: 6, illustration: 'assets/img/other.png' }), true);
    assert.equal(document.setBackgroundImage(), 'url("assets/img/other.png")', 'the picture follows the card');
    assert.equal(document.layer.dataset.rarity, '6', 'a unique picks the unique alpha');

    // Rarity is written even when the picture does not change: it is the only source of the alpha.
    assert.equal(setCardBackdrop({ rarity: 5, illustration: 'assets/img/other.png' }), true);
    assert.equal(document.setBackgroundImage(), 'url("assets/img/other.png")');
    assert.equal(document.layer.dataset.rarity, '5', 'the alpha follows the card, not the picture');
  } finally {
    document.restore();
  }
});

test('a card without a picture, or no card at all, clears the backdrop', () => {
  const document = installDocument();
  try {
    setCardBackdrop({ rarity: 6, illustration: 'assets/img/card.png' });
    assert.equal(setCardBackdrop(null), false);
    assert.equal(document.layer.classList.contains('is-visible'), false);

    setCardBackdrop({ rarity: 6, illustration: 'assets/img/card.png' });
    clearCardBackdrop();
    assert.equal(document.layer.classList.contains('is-visible'), false);

    // An unusable rarity or illustration must not leave the previous picture on screen either.
    setCardBackdrop({ rarity: 6, illustration: 'assets/img/card.png' });
    assert.equal(setCardBackdrop({ rarity: 5 }), false);
    assert.equal(document.layer.classList.contains('is-visible'), false);
    assert.equal(setCardBackdrop({ illustration: 'assets/img/card.png' }), false);
    assert.equal(document.layer.classList.contains('is-visible'), false);
  } finally {
    document.restore();
  }
});

/**
 * Two rare cards in a row, or a card reached again with the arrows: the room must not switch colour
 * in one frame, so the fade is restarted when the card is a new one.
 */
test('a new rare card restarts the fade, the same card does not', () => {
  const document = installDocument();
  try {
    setCardBackdrop({ rarity: 5, illustration: 'assets/img/card.png' });
    document.trace.length = 0;

    setCardBackdrop({ rarity: 6, illustration: 'assets/img/other.png' });
    assert.deepEqual(
      document.trace,
      ['animation:"none"', 'animation:""', 'add:is-visible'],
      'the fade restarts, without taking the class away',
    );

    document.trace.length = 0;
    setCardBackdrop({ rarity: 6, illustration: 'assets/img/other.png' });
    assert.deepEqual(document.trace, ['add:is-visible'], 'the same card is only re-asserted');
  } finally {
    document.restore();
  }
});

test('a quote in a path can not close the url() value', () => {
  const document = installDocument();
  try {
    setCardBackdrop({ rarity: 6, illustration: 'assets/img/ca"rd.png' });
    assert.equal(document.setBackgroundImage(), 'url("assets/img/ca\\"rd.png")');
  } finally {
    document.restore();
  }
});

/**
 * The wheel of `CardRoulettePopup` reveals its winner inside a dialog, whose veil would hide a layer
 * left in the page: the layer is handed to the overlay, then goes back to the page.
 */
test('a dialog carries the layer, then gives it back to the page', () => {
  const document = installDocument();
  try {
    const modal = makeParent();
    assert.equal(
      setCardBackdrop({ rarity: 6, illustration: 'assets/img/card.png' }, { host: modal }),
      true,
    );
    assert.equal(document.layer.parentNode, modal, 'the layer paints inside the dialog');

    // A second card of the same dialog does not move the layer a second time.
    setCardBackdrop({ rarity: 5, illustration: 'assets/img/other.png' }, { host: modal });
    assert.equal(document.layer.parentNode, modal, 'the layer stays in the dialog');

    clearCardBackdrop();
    assert.equal(document.layer.parentNode, document.page, 'the layer goes back to the page');

    // A ritual on the page still finds its layer where it has always been.
    setCardBackdrop({ rarity: 5, illustration: 'assets/img/card.png' });
    assert.equal(document.layer.parentNode, document.page);
    clearCardBackdrop();
  } finally {
    document.restore();
  }
});

test('a document without the layer is harmless', () => {
  const previous = globalThis.document;
  globalThis.document = { body: {}, querySelector: () => null };
  try {
    assert.equal(setCardBackdrop({ rarity: 6, illustration: 'assets/img/card.png' }), false);
    assert.doesNotThrow(() => clearCardBackdrop());
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});
