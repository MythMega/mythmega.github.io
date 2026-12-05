/**
 * Regression tests for the per-card `Animate` field.
 *
 * A set entry may freeze one layer of the card the app builds (`Animate: { Underlay: false }`).
 * The guarantees tested here are:
 *   - an absent field, a `null` field and `true` keep both layers moving, so a catalogue written
 *     before the field existed behaves exactly as it used to;
 *   - `false` freezes that layer alone, and only a real `false` does;
 *   - the card built from a set entry carries the flags;
 *   - the stylesheet really stops the frozen layer, and only that one.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { Card } from '../../js/classes/Card.js';

const ROOT = new URL('../../', import.meta.url);

test('an absent, null or true Animate keeps both layers moving', () => {
  [undefined, null, {}, { Background: true, Underlay: true }].forEach((value) => {
    assert.deepEqual(Card.normalizeAnimate(value), { background: true, underlay: true });
  });
});

test('false freezes that layer alone', () => {
  assert.deepEqual(Card.normalizeAnimate({ Underlay: false, Background: false }), {
    background: false,
    underlay: false,
  });
  assert.deepEqual(Card.normalizeAnimate({ Underlay: false }), {
    background: true,
    underlay: false,
  });
  // Only a real `false` on the documented key stops a layer: a string, `null` and a stray case
  // all keep it.
  assert.deepEqual(Card.normalizeAnimate({ Background: 'false', Underlay: null, underlay: false }), {
    background: true,
    underlay: true,
  });
});

test('a card built from a set entry carries its Animate field', () => {
  const entry = {
    Index: 'SERIE-A2 / F001',
    Name_FR: 'Test',
    Desc_FR: 'Test.',
    Rarity: 1,
    Background: 'https://example.test/background.webp',
    Underlay: 'https://example.test/underlay.webp',
    Layout: 'classic',
    Path: 'cards/A2/<lang>/SERIE-A2 _ F001_classic.webp',
  };

  const frozen = Card.fromSetEntry({ ...entry, Animate: { Underlay: false, Background: false } }, { set: 'A2' });
  assert.deepEqual({ ...frozen.animate }, { background: false, underlay: false });
  assert.equal(Object.isFrozen(frozen.animate), true);

  const legacy = Card.fromSetEntry(entry, { set: 'A2' });
  assert.deepEqual({ ...legacy.animate }, { background: true, underlay: true });
});

test('the stylesheet stops a frozen layer and only that one', async () => {
  const css = await readFile(new URL('css/components/generated-card.css', ROOT), 'utf8');
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((match) => ({ selector: match[1].trim(), body: match[2] }))
    .filter((rule) => rule.body.includes('animation:'));

  const artwork = rules.find((rule) => /\.card-art\s*$/.test(rule.selector));
  const underlay = rules.find((rule) => /\.card-underlay\s*$/.test(rule.selector));

  assert.ok(artwork, 'The artwork layer must keep its movement rule.');
  assert.ok(underlay, 'The underlay layer must keep its movement rule.');
  assert.match(artwork.selector, /:not\(\[no-animate-background\]\)/,
    'The artwork must stop when the card freezes its background.');
  assert.doesNotMatch(artwork.selector, /no-animate-underlay/,
    'The artwork must stay independent from the underlay flag.');
  assert.match(underlay.selector, /:not\(\[no-animate-underlay\]\)/,
    'The underlay must stop when the card freezes it.');
  assert.doesNotMatch(underlay.selector, /no-animate-background/,
    'The underlay must stay independent from the background flag.');
});
