/**
 * Smoke test of the admin save editor - the page runs in a real headless Chrome, exactly as an
 * operator uses it: unlock, drop a save, check that the panel is there, edit a counter, delete a
 * counter key and export the save again.
 *
 * It replaces the manual scenario (create a save, open the editor, scroll the tabs, compare the
 * downloaded file) and catches the regressions that matter: a section that stops rendering, a
 * counter edited in memory but not written into the exported payload, a key removed from the grid
 * but left in the save.
 *
 * Expectations are structural on purpose: presence of the sections, one delete button per row, one
 * add field per record section, a count that drops by one. Adding a section or a counter must not
 * break it - only a broken editor should. The browser harness lives in `helpers/browser.mjs`; on a
 * machine without Chrome or a global `WebSocket` (Node 22+) the test is skipped.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';

import { evaluate, findChrome, openChrome, serveProject, until, unlockSaveEditor } from './helpers/browser.mjs';

const UUID = '123e4567-e89b-42d3-a456-426614174000';

/**
 * The save the editor opens: the states the validator requires, one card, and one record per
 * counter family the editor renders from the save.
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
        settings: { lang: 'fr' },
        quota: { lastResetDay: null, dailyRemaining: 3, bonusBoosters: {} },
        stats: {
          boostersOpened: 10,
          boostersOpenedBySet: { A1: 10, A2: 4 },
          drawsByCard: { zombie_classic: 2 },
          sparksEarned: 900,
        },
        giftSync: { lastCheckedLine: 1 },
        items: { pearl: 2, golden_pickaxe: 1, test_item: 5 },
      },
      redeemed_codes: [],
      gifts_received: [],
    },
  };
}

test('the save editor renders a save, edits a counter, deletes a key and exports it', { timeout: 120000 }, async (t) => {
  const executable = findChrome();
  if (!executable) {
    t.skip('Chrome/Chromium not found - set CHROME_PATH to run the save editor smoke test.');
    return;
  }
  if (typeof WebSocket !== 'function') {
    t.skip('This Node has no global WebSocket (22+) - the save editor smoke test cannot run.');
    return;
  }

  const { server, port } = await serveProject();
  const browser = await openChrome(executable);
  t.after(async () => {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  });
  const { send } = browser;

  await send('Page.navigate', { url: `http://localhost:${port}/admin/save-editor.html` });
  await unlockSaveEditor(send);

  const payload = buildPayload();
  const save = zlib.deflateSync(Buffer.from(JSON.stringify(payload))).toString('base64');
  await evaluate(send, `(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(save)}], 'smoke.save', { type: 'application/octet-stream' }));
    document.getElementById('dropzone').dispatchEvent(
      new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
    );
    return true;
  })()`);
  await until(send, `!document.getElementById('workspace').hidden`, 15000, 'the save to load');

  const structure = await evaluate(send, `(() => {
    document.querySelector('.editor-tab[data-tab="progress"]').click();
    const panel = document.querySelector('.panel[data-panel="progress"]');
    const rows = [...panel.querySelectorAll('.counter-row')];
    const deletions = (row) => [...row.querySelectorAll('button[aria-label]')]
      .filter((button) => button.getAttribute('aria-label').startsWith('Supprimer '));
    const recordSections = [...panel.querySelectorAll('.section-block')]
      .filter((block) => block.querySelector('.counter-row'));
    return {
      uuid: document.querySelector('#summary-uuid')?.textContent?.trim() ?? null,
      sections: [...panel.querySelectorAll('.section-block__title')].map((entry) => entry.textContent.trim()),
      rows: rows.length,
      // A counter row is a field plus the button that deletes its key, never anything else.
      malformedRows: rows.filter((row) => row.querySelectorAll('input').length !== 1 || deletions(row).length !== 1).length,
      recordSectionsWithoutAdd: recordSections
        .filter((block) => !block.querySelector('input[aria-label^="Nouvelle entrée"]'))
        .map((block) => block.querySelector('.section-block__title')?.textContent.trim() ?? ''),
    };
  })()`);

  assert.equal(structure.uuid, UUID, 'the summary shows the account of the loaded save');
  assert.ok(structure.rows > 0, 'the panel renders at least one counter');
  assert.equal(structure.malformedRows, 0, 'every counter row is a field with its delete button');
  assert.deepEqual(structure.recordSectionsWithoutAdd, [], 'every record section keeps its add field');
  const expectedSections = [
    'Boosters ouverts par extension',
    'Cartes tirées par carte',
    'Sparks gagnés par source',
    'Sparks dépensés par source',
    'Inventaire',
    'Échanges',
  ];
  assert.deepEqual(
    expectedSections.filter((entry) => !structure.sections.includes(entry)),
    [],
    `the progress panel lost a section (rendered: ${structure.sections.join(', ')})`
  );

  const edited = await evaluate(send, `(() => {
    const input = [...document.querySelectorAll('input[aria-label]')]
      .find((field) => field.getAttribute('aria-label') === 'Boosters ouverts');
    if (!input) throw new Error('missing the "Boosters ouverts" field');
    input.value = '321';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));

    const inventory = [...document.querySelectorAll('.section-block')]
      .find((block) => block.querySelector('.section-block__title')?.textContent.trim() === 'Inventaire');
    const count = () => {
      const line = [...inventory.querySelectorAll('p')]
        .map((entry) => entry.textContent)
        .find((entry) => entry.includes('entrée(s)')) ?? '';
      return Number(line.match(/\\d+/)?.[0] ?? Number.NaN);
    };
    const before = count();
    const first = inventory.querySelector('.counter-row');
    const key = first.querySelector('input').getAttribute('aria-label');
    first.querySelector('button[aria-label^="Supprimer "]').click();
    return {
      boostersOpened: input.value,
      key,
      before,
      after: count(),
      stillRendered: [...inventory.querySelectorAll('input')].some((field) => field.getAttribute('aria-label') === key),
    };
  })()`);

  assert.equal(edited.boostersOpened, '321');
  assert.ok(typeof edited.key === 'string' && edited.key !== '', 'the row names the key it deletes');
  assert.equal(edited.stillRendered, false, 'the deleted key is no longer rendered');
  assert.equal(edited.after, edited.before - 1, 'the record counter follows the deletion');

  const exported = await evaluate(send, `(async () => {
    window.__smokeBlob = null;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { window.__smokeBlob = blob; return create(blob); };
    HTMLAnchorElement.prototype.click = function () {};
    document.getElementById('download').click();
    for (let attempt = 0; attempt < 40 && !window.__smokeBlob; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return window.__smokeBlob ? await window.__smokeBlob.text() : null;
  })()`, true);

  assert.ok(typeof exported === 'string' && exported.trim() !== '', 'the download button produced a save');
  const state = JSON.parse(zlib.inflateSync(Buffer.from(exported.trim(), 'base64')).toString('utf8')).stores.user_state;
  const items = payload.stores.user_state.items;
  assert.equal(state.stats.boostersOpened, 321, 'the edited counter is in the exported save');
  assert.equal(state.items[edited.key], undefined, 'the deleted key is gone from the export');
  assert.deepEqual(
    Object.keys(state.items).sort(),
    Object.keys(items).filter((key) => key !== edited.key).sort(),
    'the other keys of the record survive the deletion'
  );
  assert.deepEqual(state.stats.boostersOpenedBySet, { A1: 10, A2: 4 }, 'deleting a key leaves other records alone');
  assert.equal(state.account.uuid, UUID, 'the export keeps the account');
  assert.deepEqual(browser.exceptions, [], 'the editor runs without an uncaught exception');
});
