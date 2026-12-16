/**
 * yearly_recap_saves.mjs - turns the latest saves of `GET /admin/saves/latest` into the lifetime
 * counters sent in the body of `POST /admin/yearlyrecap` by `yearly_recap.bat`.
 *
 * Input: the JSON answer of the worker on stdin.
 * Output: JSON `{ minePicks: { total, byRarity }, blocks: { total, byKind }, trophies: { total } }`.
 * The worker subtracts the previous year's stored snapshot to get the year's own quantity.
 *
 * Usage:
 *   node tools/yearly_recap_saves.mjs < saves.json
 */

import { analyzeSaves } from './save-analysis.mjs';

/** Reads all of stdin as UTF-8 text. */
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const raw = await readStdin();
let answer;
try {
  answer = JSON.parse(raw);
} catch {
  console.error('Réponse illisible : JSON attendu (vérifie la clé et l\'URL du worker).');
  process.exit(1);
}
if (!answer || !Array.isArray(answer.saves)) {
  console.error(`Erreur du worker : ${answer?.error ?? 'champ "saves" absent'}`);
  process.exit(1);
}

const totals = analyzeSaves(answer);
for (const failure of totals.failures) {
  console.warn(`Sauvegarde ignorée (${failure.uuid}): ${failure.message}`);
}

process.stdout.write(
  JSON.stringify({
    minePicks: { total: totals.picks, byRarity: totals.picksByRarity },
    blocks: { total: totals.blocks, byKind: totals.blocksByKind },
    trophies: { total: totals.trophies },
  })
);
