/**
 * Custom reveal sounds.
 *
 * A card may carry an optional `Sound`: when it is turned face up, that sound replaces the rarity
 * sting (the card-turn sound stays). These tests protect the three links of that chain:
 *   - the catalogue field is kept by `Card` (it was silently dropped before);
 *   - only an HTTP(S) URL or a project media path may become an audio source;
 *   - `SoundManager.playCardReveal()` plays the custom sound INSTEAD of the rarity one, and can
 *     preload it before the opening starts.
 *
 * The Happy Ghast of A2 is used as the real-world fixture: it is the first card shipped with a
 * custom sound.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import Card from '../../js/classes/Card.js';
import { SOUNDS, SoundManager } from '../../js/utils/SoundManager.js';

/** Raw A2 catalogue, loaded once. */
const catalogue = JSON.parse(
  await readFile(new URL('../../data/boosters/A2.json', import.meta.url), 'utf8')
);

/** Happy Ghast entry, used by every assertion that needs a real custom sound. */
const happyGhast = catalogue.Cards.find((entry) => entry.Name_EN === 'Happy Ghast');

test('the Happy Ghast keeps its Sound through Card.fromSetEntry', () => {
  assert.ok(happyGhast, 'the A2 fixture must contain Happy Ghast');
  assert.match(happyGhast.Sound, /^https:\/\/.+\.ogg$/);

  const card = Card.fromSetEntry(happyGhast, { set: 'A2' });
  assert.equal(card.sound, happyGhast.Sound);
  assert.equal(card.toJSON().sound, happyGhast.Sound);

  // Every other printing defaults to "no custom sound" and keeps the rarity sting.
  const plain = Card.fromSetEntry({ ...happyGhast, Sound: null }, { set: 'A2' });
  assert.equal(plain.sound, '');
});

test('an unusable Sound value is dropped instead of reaching an audio element', () => {
  assert.equal(Card.normalizeSound('https://cdn.example/card.ogg'), 'https://cdn.example/card.ogg');
  assert.equal(Card.normalizeSound('http://localhost/card.ogg'), 'http://localhost/card.ogg');
  assert.equal(Card.normalizeSound('./assets/sound/card.ogg'), 'assets/sound/card.ogg');
  assert.equal(Card.normalizeSound('data/sound/card.ogg'), 'data/sound/card.ogg');

  for (const value of [null, undefined, '', '   ', 42, 'javascript:alert(1)', 'data:audio/ogg,x']) {
    assert.equal(Card.normalizeSound(value), '', `this value must be refused: ${String(value)}`);
  }
});

test('a card sound replaces the rarity sting but keeps the flip', () => {
  const manager = new SoundManager();
  const played = [];
  manager.play = (path) => {
    played.push(path);
    return true;
  };

  manager.playCardReveal(5, 'https://cdn.example/happy-ghast.ogg');
  assert.deepEqual(played, [SOUNDS.CARD_RETURN, 'https://cdn.example/happy-ghast.ogg']);

  played.length = 0;
  manager.playCardReveal(5);
  assert.deepEqual(played, [SOUNDS.CARD_RETURN, SOUNDS.CARD_RARITY_5]);

  played.length = 0;
  manager.playCardReveal(1);
  assert.deepEqual(played, [SOUNDS.CARD_RETURN]);
});

test('the custom sounds can be preloaded before the pack is torn open', () => {
  const manager = new SoundManager();
  const loaded = [];
  manager.getElement = (path) => ({
    load: () => loaded.push(path),
  });

  const RealAudio = globalThis.Audio;
  globalThis.Audio = function FakeAudio() {};
  try {
    assert.equal(manager.preloadPaths(['https://cdn.example/a.ogg', '', null]), 1);
    assert.deepEqual(loaded, ['https://cdn.example/a.ogg']);

    manager.setEnabled(false);
    assert.equal(manager.preloadPaths(['https://cdn.example/b.ogg']), 0);
    assert.deepEqual(loaded, ['https://cdn.example/a.ogg']);
  } finally {
    if (RealAudio === undefined) delete globalThis.Audio;
    else globalThis.Audio = RealAudio;
  }
});
