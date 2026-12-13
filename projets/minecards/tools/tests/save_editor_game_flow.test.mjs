/**
 * End-to-end test of the edit -> export -> import -> reload journey, the one an operator had to
 * check by hand: open a save in the admin editor, change statistics, pearls and purchases, export
 * it, import the exported file through the game's onboarding and read the values back.
 *
 * The two halves run in their own fresh Chrome profiles - the second pass of the player included -
 * like the real gesture (an operator's browser, then a player's install), so the game meets the
 * onboarding and imports the file the way a player does. The values are read twice on the game side: from the managers that own the state
 * (storage, pearls, purchases) and from the screens the player looks at. Purchases are read on the
 * profile page, where the game shows each one: the full-art layout unlocks, the favourite strip
 * gains the fourth slot, the icon size and the title colour are marked as owned - with an
 * unpurchased icon size checked as a control. The edited counters are then read on the statistics
 * page and the item stocks in the inventory dialog.
 *
 * The player's journey is played twice: first with the save as the operator exported it, then with
 * the same save switched to English, so no screen is ever proved against French strings only.
 *
 * The browser harness lives in `helpers/browser.mjs`; on a machine without Chrome or a global
 * `WebSocket` (Node 22+) the test is skipped.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';

import { PROJECT_ROOT, evaluate, findChrome, openChrome, serveProject, until, unlockSaveEditor } from './helpers/browser.mjs';

const UUID = '123e4567-e89b-42d3-a456-426614174000';

/** The purchases the editor must add, chosen from the ids the catalogue sells. */
const PURCHASES = ['cardLayoutFullArt', 'profileIconHuge', 'cardTitleColor.gold', 'profileFavoriteSlot.4'];

/** The counters the test edits, and the value it expects to read back in the game. */
const EDITS = {
  'Boosters ouverts': 321,
  'Quêtes terminées': 42,
  'Jours de connexion': 77,
  'Sparks gagnés': 4321,
  pearl: 9,
  golden_pickaxe: 4,
};

/**
 * A save the game accepts: every state its managers normalize, one card, no purchase yet.
 */
function buildPayload() {
  const now = '2026-01-01T10:00:00.000Z';
  return {
    version: 1,
    exportedAt: now,
    stores: {
      collection: [
        {
          key: 'zombie_classic',
          cardId: 'zombie',
          style: 'classic',
          set: 'A1',
          quantity: 2,
          firstObtainedAt: now,
          lastObtainedAt: now,
        },
      ],
      user_state: {
        account: { uuid: UUID, createdAt: now },
        settings: { lang: 'fr', theme: 'dark', sound: false, animation: 'epic' },
        quota: { lastResetDay: null, dailyRemaining: 3, purchasedBoosters: 0, bonusBoosters: {} },
        stats: {
          boostersOpened: 10,
          godpacksOpened: 0,
          drawsByRarity: { 1: 1, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
          drawsByCard: { zombie_classic: 2 },
          soldByRarity: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
          questsCompleted: 1,
          daysConnected: 2,
          cardsSold: 0,
          sparksEarned: 900,
          sparksSpent: 100,
          sparksEarnedBySource: { mining: 900 },
          sparksSpentBySource: { card: 100 },
          boostersOpenedBySet: { A1: 10 },
          itemsCrafted: 0,
          craftedByResult: {},
        },
        giftSync: { lastCheckedLine: 1 },
        items: { pearl: 2, golden_pickaxe: 1 },
        purchases: {},
        trades: { enderEyes: 1 },
        sparks: 800,
        profile: { name: 'Flow', favorites: [], featured: [] },
        trophies: { unlocked: {} },
        mining: { minedToday: 0, clicks: 0, totalMined: 0, sparksFound: 0, resources: {} },
        minePick: { remaining: 0, totalPicks: 0 },
        illagerShop: { balances: {} },
        dailyRewards: { chapters: {} },
        binders: [],
        illagerQuests: { experience: 0, progress: {} },
      },
      redeemed_codes: [],
      gifts_received: [],
    },
  };
}

/** Unlocks the editor page and loads a save through its drop zone. */
async function openEditor(send, port, save) {
  await send('Page.navigate', { url: `http://localhost:${port}/admin/save-editor.html` });
  await unlockSaveEditor(send);
  await evaluate(send, `(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(save)}], 'flow.save', { type: 'application/octet-stream' }));
    document.getElementById('dropzone').dispatchEvent(
      new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
    );
    return true;
  })()`);
  await until(send, `!document.getElementById('workspace').hidden`, 15000, 'the save to load');
}

/** Waits for a selector to show an exact text, reporting the text it found instead. */
async function untilText(send, selector, expected, timeoutMs, label) {
  try {
    await until(
      send,
      `document.querySelector(${JSON.stringify(selector)})?.textContent.trim() === ${JSON.stringify(expected)}`,
      timeoutMs,
      label
    );
  } catch (error) {
    const actual = await evaluate(send, `document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? null`);
    throw new Error(`${error.message} (found ${JSON.stringify(actual)})`);
  }
}

/** Decodes a save exported by the editor (base64 of a deflate stream). */
function decodeSave(save) {
  return JSON.parse(zlib.inflateSync(Buffer.from(save.trim(), 'base64')).toString('utf8'));
}

/** Encodes a save payload the way the editor exports it. */
function encodeSave(payload) {
  return zlib.deflateSync(Buffer.from(JSON.stringify(payload))).toString('base64');
}

/**
 * Imports a save into a fresh player profile and reads the game back: the managers that own the
 * state, then the screens a player looks at.
 *
 * @param {string} executable - Chrome binary.
 * @param {number} port - Port serving the project.
 * @param {string} save - The save content, as the editor exports it.
 * @returns {Promise<{game: object, state: object, statsScreen: object, inventory: string}>} The
 *   observations; the caller closes `game`.
 */
async function playSave(executable, port, save) {
  const game = await openChrome(executable);
  try {
    await game.send('Page.navigate', { url: `http://localhost:${port}/index.html` });
    await until(
      game.send,
      `Boolean(document.querySelector('[data-onboarding-file]'))
        && document.querySelector('[data-view="onboarding"]').classList.contains('is-active')`,
      60000,
      'the onboarding'
    );

    await evaluate(game.send, `(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([${JSON.stringify(save)}], 'editor.save', { type: 'application/octet-stream' }));
      const input = document.querySelector('[data-onboarding-file]');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    try {
      await until(
        game.send,
        `!document.querySelector('[data-view="onboarding"]').classList.contains('is-active')
          && document.querySelector('[data-view="opening"]').classList.contains('is-active')
          && !document.getElementById('app-boot')`,
        60000,
        'the imported save to boot the game'
      );
    } catch (error) {
      const feedback = await evaluate(game.send, `document.querySelector('[data-onboarding-feedback]')?.textContent ?? ''`);
      throw new Error(`${error.message} (onboarding feedback: "${feedback}")`);
    }
    // The boot ends before every manager finished reading the store: wait for the imported account
    // itself instead of a fixed delay.
    await until(
      game.send,
      `(async () => {
        const { storageRepository } = await import('/js/models/StorageRepository.js');
        const account = await storageRepository.getUserState('account');
        return account?.uuid === ${JSON.stringify(UUID)};
      })()`,
      20000,
      'the imported account to be readable',
      true
    );

    const state = await evaluate(game.send, `(async () => {
      const { storageRepository } = await import('/js/models/StorageRepository.js');
      const { enderPearlManager } = await import('/js/business/EnderPearlManager.js');
      const { featureManager } = await import('/js/business/FeatureManager.js');
      const stats = await storageRepository.getUserState('stats');
      const items = await storageRepository.getUserState('items');
      const purchases = await storageRepository.getUserState('purchases');
      return {
        stats: {
          boostersOpened: stats.boostersOpened,
          questsCompleted: stats.questsCompleted,
          daysConnected: stats.daysConnected,
          sparksEarned: stats.sparksEarned,
        },
        items: { pearl: items.pearl, golden_pickaxe: items.golden_pickaxe },
        purchases: Object.keys(purchases ?? {}).sort(),
        pearls: await enderPearlManager.getCount(),
        owned: {
          fullArt: await featureManager.has('cardLayoutFullArt'),
          hugeIcon: await featureManager.has('profileIconHuge'),
          goldTitle: await featureManager.has('cardTitleColor.gold'),
          slot4: await featureManager.has('profileFavoriteSlot.4'),
        },
      };
    })()`, true);

    // The profile is where the game shows the ownership of every imported purchase: the layout
    // button unlocks, the favourite strip gains its fourth slot, the icon size and the title
    // colour are marked as owned.
    await evaluate(game.send, `document.querySelector('[data-nav-target="profile"]')?.click(), true`);
    await until(
      game.send,
      `document.querySelector('[data-view="profile"]')?.classList.contains('is-active')`,
      15000,
      'the profile page'
    );
    await until(
      game.send,
      `Boolean(document.querySelector('[data-profile-card-layout="fullart"]'))
        && document.querySelectorAll('[data-profile-favorites] > li').length > 0`,
      20000,
      'the profile card panel'
    );
    await evaluate(game.send, `document.querySelector('[data-profile-title-color-open]')?.click(), true`);
    await until(
      game.send,
      `Boolean(document.querySelector('[data-profile-color-owned] [data-profile-color-pick="gold"]'))`,
      15000,
      'the title colour picker'
    );
    const profileScreen = await evaluate(game.send, `(() => {
      const tiles = [...document.querySelectorAll('[data-profile-favorites] > li')];
      // The avatar sizes live in the dialog behind the "Taille" chooser: open it, read the chip,
      // close it again. The data-owned attribute tells whether the save buys that size.
      const iconSizeOwned = (id) => {
        document.querySelector('[data-profile-card-icon-open="size"]')?.click();
        const chip = document.querySelector(
          '[data-profile-card-icon-owned] [data-profile-card-icon-size="' + id + '"], '
          + '[data-profile-card-icon-shop] [data-profile-card-icon-size="' + id + '"]'
        );
        const owned = chip?.dataset.owned === 'true';
        document.querySelector('[data-profile-card-icon-settings-close]')?.click();
        return owned;
      };
      const result = {
        fullArtUnlocked: document.querySelector('[data-profile-card-layout="fullart"]')?.dataset.locked === 'false',
        fullArtPriceHidden: document.querySelector('[data-profile-card-layout-price]')?.hidden === true,
        favouriteSlots: tiles.filter((tile) => !tile.classList.contains('profile__tile--slot-locked')).length,
        lockedFavouriteSlots: tiles.filter((tile) => tile.classList.contains('profile__tile--slot-locked')).length,
        hugeIconOwned: iconSizeOwned('huge'),
        // Control: an icon size the save does not buy stays locked, so the read above is not a
        // constant that would pass whatever the purchases are.
        unpurchasedIconOwned: iconSizeOwned('veryLarge'),
        goldTitleOwned: document.querySelector('[data-profile-color-owned] [data-profile-color-pick="gold"]')?.dataset.owned === 'true',
      };
      document.querySelector('[data-profile-color-close]')?.click();
      return result;
    })()`);

    await evaluate(game.send, `document.querySelector('[data-profile-stats]').click(), true`);
    await until(
      game.send,
      `document.querySelector('[data-view="stats"]')?.classList.contains('is-active')`,
      15000,
      'the statistics page'
    );
    await untilText(game.send, '[data-stats-boosters]', '321', 20000, 'the statistics page to show the edited counters');

    const statsScreen = await evaluate(game.send, `(() => {
      const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
      return {
        title: text('[data-view="stats"] .view__title'),
        boosters: text('[data-stats-boosters]'),
        quests: text('[data-stats-quests]'),
        connections: text('[data-stats-connections]'),
      };
    })()`);

    await evaluate(game.send, `document.querySelector('[data-header-inventory]').click(), true`);
    await until(
      game.send,
      `!document.querySelector('[data-inventory-modal]')?.hidden
        && (document.querySelector('[data-inventory-modal-body]')?.textContent ?? '').trim() !== ''`,
      15000,
      'the inventory dialog'
    );
    const inventory = await evaluate(
      game.send,
      `document.querySelector('[data-inventory-modal-body]')?.innerText?.replace(/\\s+/g, ' ') ?? ''`
    );

    return { game, state, profileScreen, statsScreen, inventory };
  } catch (error) {
    await game.close();
    throw error;
  }
}

test('a save edited in the admin editor boots the game with the edited stats, pearls and purchases', { timeout: 240000 }, async (t) => {
  const executable = findChrome();
  if (!executable) {
    t.skip('Chrome/Chromium not found - set CHROME_PATH to run the editor-to-game test.');
    return;
  }
  if (typeof WebSocket !== 'function') {
    t.skip('This Node has no global WebSocket (22+) - the editor-to-game test cannot run.');
    return;
  }

  const { server, port } = await serveProject(PROJECT_ROOT);
  const editor = await openChrome(executable);
  t.after(async () => {
    await editor.close();
    await new Promise((resolve) => server.close(resolve));
  });

  /* ---------------------------------------------------------------- editor -- */

  await openEditor(editor.send, port, zlib.deflateSync(Buffer.from(JSON.stringify(buildPayload()))).toString('base64'));

  const edited = await evaluate(editor.send, `(() => {
    document.querySelector('.editor-tab[data-tab="progress"]').click();
    const setNumber = (label, value) => {
      const input = [...document.querySelectorAll('input[aria-label]')]
        .find((field) => field.getAttribute('aria-label') === label);
      if (!input) throw new Error('missing the "' + label + '" field');
      input.value = String(value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    Object.entries(${JSON.stringify(EDITS)}).forEach(([label, value]) => setNumber(label, value));

    document.querySelector('.editor-tab[data-tab="purchases"]').click();
    const owned = ${JSON.stringify(PURCHASES)}.filter((id) => {
      const tile = document.querySelector('#purchases-content button[title="' + id + '"]');
      if (!tile) throw new Error('missing the purchase "' + id + '"');
      tile.click();
      // Feature tiles mark ownership with is-owned, colour toggles with is-on.
      const marked = document.querySelector('#purchases-content button[title="' + id + '"]');
      return marked.classList.contains('is-owned') || marked.classList.contains('is-on');
    });
    return { owned };
  })()`);
  assert.deepEqual(edited.owned, PURCHASES, 'the editor marks every added purchase as owned');

  const exported = await evaluate(editor.send, `(async () => {
    window.__flowBlob = null;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { window.__flowBlob = blob; return create(blob); };
    HTMLAnchorElement.prototype.click = function () {};
    document.getElementById('download').click();
    for (let attempt = 0; attempt < 40 && !window.__flowBlob; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return window.__flowBlob ? await window.__flowBlob.text() : null;
  })()`, true);
  assert.ok(typeof exported === 'string' && exported.trim() !== '', 'the editor exported the edited save');

  const written = JSON.parse(zlib.inflateSync(Buffer.from(exported.trim(), 'base64')).toString('utf8')).stores.user_state;
  assert.equal(written.stats.boostersOpened, 321, 'the export carries the edited counter');
  assert.equal(written.items.pearl, 9, 'the export carries the edited pearl stock');
  assert.deepEqual(Object.keys(written.purchases).sort(), [...PURCHASES].sort(), 'the export carries the purchases');
  assert.deepEqual(editor.exceptions, [], 'the editor runs without an uncaught exception');
  await editor.close();

  /* ------------------------------------------------------------------ game -- */

  // The player's half runs twice in a fresh profile: the save as the operator made it, then the
  // same save switched to English, so the journey is never proved only against French strings.
  const french = await playSave(executable, port, exported);
  try {
    assert.deepEqual(
      french.state.stats,
      { boostersOpened: 321, questsCompleted: 42, daysConnected: 77, sparksEarned: 4321 },
      'the game stores the edited statistics'
    );
    assert.deepEqual(french.state.items, { pearl: 9, golden_pickaxe: 4 }, 'the game stores the edited item stocks');
    assert.equal(french.state.pearls, 9, 'the pearl manager counts the imported stock');
    assert.deepEqual(french.state.purchases, [...PURCHASES].sort(), 'the game owns exactly the imported purchases');
    assert.deepEqual(french.state.owned, { fullArt: true, hugeIcon: true, goldTitle: true, slot4: true });
    assert.deepEqual(
      french.profileScreen,
      {
        fullArtUnlocked: true,
        fullArtPriceHidden: true,
        favouriteSlots: 4,
        lockedFavouriteSlots: 1,
        hugeIconOwned: true,
        unpurchasedIconOwned: false,
        goldTitleOwned: true,
      },
      'the profile screen shows the imported purchases as owned'
    );
    assert.equal(french.statsScreen.title, 'Statistiques', 'the statistics page is in French');
    assert.deepEqual(
      {
        boosters: french.statsScreen.boosters,
        quests: french.statsScreen.quests,
        connections: french.statsScreen.connections,
      },
      { boosters: '321', quests: '42', connections: '77' },
      'the statistics page shows the edited counters'
    );
    assert.match(french.inventory, /Perles de l'End\s+9\b/, 'the inventory shows the edited pearls');
    assert.match(french.inventory, /Pioches en or\s+4\b/, 'the inventory shows the edited golden pickaxes');
    assert.deepEqual(french.game.exceptions, [], 'the imported game runs without an uncaught exception');
  } finally {
    await french.game.close();
  }

  const englishPayload = decodeSave(exported);
  englishPayload.stores.user_state.settings.lang = 'en';
  const english = await playSave(executable, port, encodeSave(englishPayload));
  try {
    assert.deepEqual(english.state.stats, french.state.stats, 'the English save keeps the edited statistics');
    assert.deepEqual(english.state.items, french.state.items, 'the English save keeps the edited item stocks');
    assert.deepEqual(english.state.owned, french.state.owned, 'the English save keeps the imported purchases');
    assert.deepEqual(
      english.profileScreen,
      french.profileScreen,
      'the English profile screen shows the imported purchases as owned'
    );
    assert.equal(english.statsScreen.title, 'Statistics', 'the statistics page follows the language of the save');
    assert.deepEqual(
      {
        boosters: english.statsScreen.boosters,
        quests: english.statsScreen.quests,
        connections: english.statsScreen.connections,
      },
      { boosters: '321', quests: '42', connections: '77' },
      'the English statistics page shows the edited counters'
    );
    assert.match(english.inventory, /Ender Pearls\s+9\b/, 'the English inventory shows the edited pearls');
    assert.match(english.inventory, /Golden Pickaxes\s+4\b/, 'the English inventory shows the edited golden pickaxes');
    assert.deepEqual(english.game.exceptions, [], 'the English game runs without an uncaught exception');
  } finally {
    await english.game.close();
  }
});
