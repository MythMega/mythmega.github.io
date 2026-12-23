/**
 * Notification coalescing tests.
 *
 * Several notifications of the same kind usually arrive in one burst (the titles of one
 * evaluation, the quests that open on the same day). The queue must fold them into ONE readable
 * line: a group of titles or quests gets its own wording, and a run of level-ups keeps the highest
 * level reached. The tests run without a DOM: the display step is stubbed, only the queue is
 * observed.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  NotificationCenter,
  NOTIFICATION_TYPES,
  NOTIFICATION_VARIANTS,
  notificationCenter,
} from '../../js/UI/components/NotificationCenter.js';
import { setFocusMode } from '../../js/utils/FocusMode.js';
import {
  NotificationHistory,
  normalizeNotificationCards,
} from '../../js/utils/NotificationHistory.js';

/**
 * Builds a center whose queue can be inspected without a DOM.
 *
 * @returns {NotificationCenter} The center.
 */
function createCenter() {
  const center = new NotificationCenter();
  center.showNext = () => {};
  return center;
}

const TITLES = {
  key: 'title',
  title: (count) => `Plusieurs titres (${count})`,
};

test('several titles arriving together become one line', () => {
  const center = createCenter();
  center.push({ type: NOTIFICATION_TYPES.TITLE, title: 'Titre A', merge: TITLES });
  center.push({ type: NOTIFICATION_TYPES.TITLE, title: 'Titre B', merge: TITLES });
  center.push({ type: NOTIFICATION_TYPES.TITLE, title: 'Titre C', merge: TITLES });

  assert.equal(center.getQueuedCount(), 1);
  assert.equal(center.queue[0].count, 3);
  assert.equal(center.queue[0].title, 'Plusieurs titres (3)');
});

test('a level-up group keeps the latest, highest level', () => {
  const center = createCenter();
  const level = {
    type: NOTIFICATION_TYPES.EXPERIENCE,
    variant: NOTIFICATION_VARIANTS.LEVEL,
    title: 'Niveau 4 atteint',
    merge: { key: 'experience.level' },
  };
  center.push(level);
  center.push({ ...level, title: 'Niveau 5 atteint' });

  assert.equal(center.getQueuedCount(), 1);
  assert.equal(center.queue[0].title, 'Niveau 5 atteint');
});

test('different groups and ungrouped items stay apart', () => {
  const center = createCenter();
  center.push({ type: NOTIFICATION_TYPES.TITLE, title: 'Titre', merge: TITLES });
  center.push({
    type: NOTIFICATION_TYPES.QUEST,
    title: 'Quête',
    merge: { key: 'quest.available', title: (count) => `Plusieurs quêtes (${count})` },
  });
  center.push({ type: NOTIFICATION_TYPES.EXPERIENCE, title: 'Booster ouvert' });

  assert.equal(center.getQueuedCount(), 3);
  assert.equal(center.queue[0].title, 'Titre');
  assert.equal(center.queue[1].title, 'Quête');
  assert.equal(center.queue[2].title, 'Booster ouvert');
});

test('notification cards are sanitized, bounded and kept in the history entry', () => {
  const cards = normalizeNotificationCards([
    { key: 'A2_1', name: 'Un', image: './cards/A2/fr/A2_1.png', rarity: 2, chosen: false },
    { key: 'A2_9', name: 'Neuf', image: './cards/A2/fr/A2_9.png', rarity: 4, chosen: true },
    { key: '', name: 'Sans clé' },
    'garbage',
    { key: 'A2_2', rarity: 99, chosen: 'yes' },
  ]);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards[1], {
    key: 'A2_9',
    name: 'Neuf',
    image: './cards/A2/fr/A2_9.png',
    rarity: 4,
    chosen: true,
  });
  assert.equal(cards[2].rarity, 0);
  assert.equal(cards[2].chosen, false);

  const tooMany = Array.from({ length: 20 }, (_value, index) => ({ key: `K${index}` }));
  assert.equal(normalizeNotificationCards(tooMany).length, 12);

  const history = new NotificationHistory();
  const recorded = history.record({
    type: NOTIFICATION_TYPES.FRIEND,
    title: 'Alex a pioché Neuf',
    cards,
  });
  assert.equal(recorded.cards.length, 3);
  assert.equal(history.getEntries(NOTIFICATION_TYPES.FRIEND)[0].cards[1].chosen, true);
});

test('a pushed notification keeps its cards for display and for the journal', () => {
  const center = createCenter();
  const cards = [
    { key: 'A2_1', name: 'Un', image: './cards/A2/fr/A2_1.png', rarity: 2, chosen: false },
    { key: 'A2_9', name: 'Neuf', image: './cards/A2/fr/A2_9.png', rarity: 4, chosen: true },
  ];
  center.push({ type: NOTIFICATION_TYPES.FRIEND, title: 'Pick', cards });
  assert.equal(center.queue[0].cards.length, 2);
  assert.equal(center.queue[0].cards[1].chosen, true);
});

test('an item without a merge key never folds into another one', () => {
  const center = createCenter();
  center.push({ type: NOTIFICATION_TYPES.TITLE, title: 'Titre A' });
  center.push({ type: NOTIFICATION_TYPES.TITLE, title: 'Titre B', merge: TITLES });

  assert.equal(center.getQueuedCount(), 2);
  assert.equal(center.queue[1].title, 'Titre B');
});

test('a paused queue keeps what arrives and does not paint it', async () => {
  const center = new NotificationCenter();
  center.setPaused(true);
  center.push({ type: NOTIFICATION_TYPES.EXPERIENCE, title: 'Trophée obtenu' });

  // `push` schedules a microtask: the real `showNext()` must leave the queue untouched.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(center.isPaused(), true);
  assert.equal(center.getQueuedCount(), 1);
  assert.equal(center.current, null);

  let resumed = 0;
  center.showNext = () => {
    resumed += 1;
  };
  center.setPaused(false);
  assert.equal(center.isPaused(), false);
  assert.equal(resumed, 1, 'resuming must ask for the next notification');
});

test('focus mode pauses the shared notification queue and resumes it', () => {
  const previousDocument = globalThis.document;
  const previousPaused = notificationCenter.isPaused();
  globalThis.document = {
    body: { classList: { toggle: () => {} } },
  };
  try {
    setFocusMode(true);
    assert.equal(notificationCenter.isPaused(), true);
    // Pausing twice is harmless: several views may clear the same ritual state.
    setFocusMode(true);
    assert.equal(notificationCenter.isPaused(), true);

    setFocusMode(false);
    assert.equal(notificationCenter.isPaused(), false);
  } finally {
    notificationCenter.setPaused(previousPaused);
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
