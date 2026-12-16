/**
 * save_stats.mjs - reads the latest saves sent by `GET /admin/saves/latest` and prints the
 * community statistics they contain.
 *
 * Input: the JSON answer of the worker on stdin, e.g. piped straight from curl.
 * Output: total boosters opened per extension (godpacks included), blocks mined per block,
 * picks per rarity and total unlocked trophies, summed over the last save of every account.
 *
 * Usage:
 *   node tools/save_stats.mjs < saves.json
 */

import { analyzeSaves } from './save-analysis.mjs';

/** Reads all of stdin as UTF-8 text. */
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Writes one line to stdout.
 *
 * @param {string} line - Line to print.
 * @returns {void}
 */
function out(line) {
  process.stdout.write(`${line}\n`);
}

/**
 * Prints one sorted `key: value` block.
 *
 * @param {Record<string, number>} map - Counters.
 * @param {string} indent - Prefix of every line.
 * @returns {void}
 */
function printMap(map, indent) {
  const entries = Object.entries(map).sort((left, right) => {
    const byCount = right[1] - left[1];
    return byCount !== 0 ? byCount : left[0].localeCompare(right[0], 'en', { numeric: true });
  });
  if (entries.length === 0) {
    out(`${indent}(aucun)`);
    return;
  }
  for (const [key, count] of entries) {
    out(`${indent}${key}: ${count}`);
  }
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

out(`\nComptes : ${totals.accounts} (${totals.analyzed} analysés, ${totals.failed} illisibles)`);
out(`\nBoosters ouverts : ${totals.boosters}`);
out(`  dont godpacks : ${totals.godpacks}`);
out('  par set :');
printMap(totals.boostersBySet, '    ');
out(`\nBlocs minés : ${totals.blocks}`);
out('  par bloc :');
printMap(totals.blocksByKind, '    ');
out(`\nPicks faits : ${totals.picks}`);
out('  par rareté :');
printMap(totals.picksByRarity, '    ');
out(`\nTrophées totaux : ${totals.trophies}\n`);
