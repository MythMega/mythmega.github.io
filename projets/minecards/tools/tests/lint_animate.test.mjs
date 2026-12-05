/**
 * Regression tests for the `Animate` check of the card catalogues (`data/card-catalogue`).
 *
 * The field freezes one layer of the card the game builds, and a mistake in it is silent: a misspelt
 * key or a quoted `"false"` leaves the layer moving, exactly as if the field were absent. These
 * tests pin the three refusals of the linter (unknown key, non-boolean value, value that is not an
 * object) and the tolerance kept on purpose (`null`, absent), then run the check over the shipped
 * catalogues so the rule is exercised on real data and not only on synthetic entries.
 */

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

import { checkAnimateField } from '../lint/rules/data.mjs';

const ROOT = new URL('../../', import.meta.url);

/** Directories the linter walks for card catalogues (`readPaths` of `data.mjs`). */
const DIRECTORIES = ['data/boosters', 'data/promo_cards'];

/**
 * Runs the check on one field and returns the reported messages.
 *
 * @param {unknown} value - Raw `Animate` value.
 * @returns {string[]} The messages, in report order.
 */
function messagesFor(value) {
  const messages = [];
  checkAnimateField(value, 'card #1', (message) => messages.push(message));
  return messages;
}

/**
 * Reads every card of the shipped catalogues.
 *
 * The directories are walked rather than listed by hand, so a new extension is covered without
 * touching the test.
 *
 * @returns {Promise<Array<{file: string, card: object}>>} The cards and the file they come from.
 */
async function shippedCards() {
  const cards = [];
  for (const directory of DIRECTORIES) {
    const names = (await readdir(new URL(`${directory}/`, ROOT))).filter((name) => name.endsWith('.json'));
    for (const name of names) {
      const file = `${directory}/${name}`;
      const payload = JSON.parse(await readFile(new URL(file, ROOT), 'utf8'));
      const list = Array.isArray(payload?.Cards)
        ? payload.Cards
        : Array.isArray(payload?.Card)
          ? payload.Card
          : [];
      list.forEach((card) => cards.push({ file, card }));
    }
  }
  return cards;
}

test('an absent or null Animate is accepted', () => {
  assert.deepEqual(messagesFor(undefined), []);
  assert.deepEqual(messagesFor(null), []);
});

test('the two documented layers accept real booleans', () => {
  assert.deepEqual(messagesFor({ Background: false, Underlay: true }), []);
  // One layer alone is what a card without an underlay writes.
  assert.deepEqual(messagesFor({ Background: false }), []);
  // An empty object keeps both layers moving, like an absent field.
  assert.deepEqual(messagesFor({}), []);
});

test('an unknown key is reported', () => {
  const messages = messagesFor({ Backgroud: false });
  assert.equal(messages.length, 1);
  assert.match(messages[0], /unknown key "Backgroud"/);
});

test('a value that is not a boolean is reported', () => {
  const messages = messagesFor({ Background: 'false', Underlay: null });
  assert.equal(messages.length, 2);
  assert.match(messages[0], /Animate\.Background must be a boolean \(received: "false"\)/);
  assert.match(messages[1], /Animate\.Underlay must be a boolean \(received: null\)/);
});

test('a scalar Animate is reported instead of being read as "keep everything"', () => {
  const messages = messagesFor(true);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /Animate must be an object/);
});

test('the shipped catalogues pass the check, and some of them declare Animate', async () => {
  const declared = (await shippedCards()).filter(({ card }) => card && card.Animate !== undefined);

  assert.ok(declared.length > 0, 'No shipped catalogue declares Animate: the rule would never run on real data.');
  declared.forEach(({ file, card }) => {
    assert.deepEqual(messagesFor(card.Animate), [], `${file}: ${card.Index} has a malformed Animate`);
  });
});
