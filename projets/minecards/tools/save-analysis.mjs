/**
 * save-analysis.mjs - shared decoding and aggregation of the latest saves returned by
 * `GET /admin/saves/latest`.
 *
 * Used by `save_stats.mjs` (human-readable community totals) and `yearly_recap_saves.mjs`
 * (lifetime counters sent to `POST /admin/yearlyrecap` by `yearly_recap.bat`).
 *
 * The `save` field is the `.save` container of the game: Base64 text of a deflate stream of
 * `{ version, exportedAt, stores: { user_state: { stats, mining, minePick, trophies, … }, … } }`.
 */

import zlib from 'node:zlib';

/**
 * Decodes one `.save` text into its payload.
 *
 * @param {string} text - Base64 deflate stream.
 * @returns {object} The decoded payload.
 */
export function decodeSave(text) {
  const bytes = Buffer.from(String(text).replace(/\s+/g, ''), 'base64');
  let inflated;
  try {
    inflated = zlib.inflateSync(bytes);
  } catch {
    inflated = zlib.inflateRawSync(bytes);
  }
  return JSON.parse(inflated.toString('utf8'));
}

/**
 * Sums a `{ key: count }` record into a target record.
 *
 * @param {Record<string, number>} target - Aggregated counters.
 * @param {unknown} source - Raw per-account record.
 * @returns {void}
 */
export function addCounts(target, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return;
  for (const [key, value] of Object.entries(source)) {
    const count = Number(value);
    if (!Number.isFinite(count) || count <= 0) continue;
    target[key] = (target[key] ?? 0) + Math.trunc(count);
  }
}

/**
 * Sums the positive values of a counter record.
 *
 * @param {unknown} source - Raw per-account record.
 * @returns {number} The sum.
 */
function sumRecord(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return 0;
  let sum = 0;
  for (const value of Object.values(source)) {
    const count = Number(value);
    if (Number.isFinite(count) && count > 0) sum += Math.trunc(count);
  }
  return sum;
}

/**
 * Aggregates the community counters carried by the latest save of each account.
 *
 * @param {{saves: Array<{uuid?: string, save?: string}>}} answer - Worker answer.
 * @returns {object} The aggregated counters and the list of unreadable saves.
 */
export function analyzeSaves(answer) {
  const totals = {
    accounts: answer.saves.length,
    analyzed: 0,
    failed: 0,
    boosters: 0,
    boostersBySet: {},
    godpacks: 0,
    blocks: 0,
    blocksByKind: {},
    picks: 0,
    picksByRarity: {},
    trophies: 0,
  };
  const failures = [];

  for (const entry of answer.saves) {
    let userState;
    try {
      const payload = decodeSave(entry.save);
      userState = payload?.stores?.user_state;
      if (!userState || typeof userState !== 'object') throw new Error('user_state absent');
    } catch (error) {
      totals.failed += 1;
      failures.push({ uuid: entry.uuid, message: error.message });
      continue;
    }
    totals.analyzed += 1;

    const stats = userState.stats && typeof userState.stats === 'object' ? userState.stats : {};
    const boostersBySet = stats.boostersOpenedBySet;
    let accountBoosters = Number.isFinite(Number(stats.boostersOpened))
      ? Math.max(0, Math.trunc(Number(stats.boostersOpened)))
      : 0;
    if (boostersBySet && typeof boostersBySet === 'object') {
      addCounts(totals.boostersBySet, boostersBySet);
      const sum = sumRecord(boostersBySet);
      // Older saves may have one counter but not the other: keep the larger consistent value.
      if (sum > accountBoosters) accountBoosters = sum;
    }
    totals.boosters += accountBoosters;
    const godpacks = Number(stats.godpacksOpened);
    if (Number.isFinite(godpacks) && godpacks > 0) totals.godpacks += Math.trunc(godpacks);

    const mining = userState.mining && typeof userState.mining === 'object' ? userState.mining : {};
    addCounts(totals.blocksByKind, mining.blocksMined);
    const blocksSum = sumRecord(mining.blocksMined);
    const totalMined = Number.isFinite(Number(mining.totalMined))
      ? Math.max(0, Math.trunc(Number(mining.totalMined)))
      : 0;
    totals.blocks += Math.max(totalMined, blocksSum);

    const minePick =
      userState.minePick && typeof userState.minePick === 'object' ? userState.minePick : {};
    addCounts(totals.picksByRarity, minePick.picksByRarity);
    const picksSum = sumRecord(minePick.picksByRarity);
    const totalPicks = Number.isFinite(Number(minePick.totalPicks))
      ? Math.max(0, Math.trunc(Number(minePick.totalPicks)))
      : 0;
    totals.picks += Math.max(totalPicks, picksSum);

    const trophies =
      userState.trophies && typeof userState.trophies === 'object' ? userState.trophies : {};
    if (trophies.unlocked && typeof trophies.unlocked === 'object') {
      totals.trophies += Array.isArray(trophies.unlocked)
        ? trophies.unlocked.length
        : Object.keys(trophies.unlocked).length;
    }
  }

  return { ...totals, failures };
}
