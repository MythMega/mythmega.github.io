import { matchesCriterion } from '../data/criteria.js';
import { findMatching, generateGrid } from './grid.js';

// Nuzlock: a placed Pokémon is locked in place, so levels and the daily never take one back.
export function createGame({ dataset, size, rng = Math.random, mode = 'free', level = null, variants, nuzlock = mode !== 'free' }) {
  const grid = generateGrid(dataset, size, rng, variants);
  if (!grid) throw new Error('Unable to generate a solvable grid');

  const placements = new Map();
  // Cells the game filled in when the player gave up.
  const revealed = new Set();
  let status = 'playing';
  let solution = grid.solution ? [...grid.solution] : null;

  // A Mega form and its base Pokémon share one use, so both lock the same key.
  const lockOf = (id) => dataset.byId.get(id)?.lockId ?? id;

  function usedIds() {
    return new Set([...placements.values()].map(lockOf));
  }

  function isStillSolvable() {
    const emptyCells = [];
    for (let index = 0; index < grid.cells.length; index += 1) {
      if (!placements.has(index)) emptyCells.push(index);
    }
    if (emptyCells.length === 0) return true;

    const graph = emptyCells.map((index) => grid.cells[index]);
    return findMatching(graph, usedIds(), rng, lockOf) !== null;
  }

  function place(index, pokemonId) {
    if (status !== 'playing') return { ok: false, reason: 'invalid' };
    if (!Number.isInteger(index) || index < 0 || index >= grid.cells.length) {
      return { ok: false, reason: 'invalid' };
    }
    if (placements.has(index)) return { ok: false, reason: 'invalid' };

    const pokemon = dataset.byId.get(pokemonId);
    if (!pokemon) return { ok: false, reason: 'invalid' };
    if (usedIds().has(lockOf(pokemonId))) return { ok: false, reason: 'used' };

    const column = index % grid.size;
    const row = Math.floor(index / grid.size);

    if (!pokemon.types.includes(grid.types[column].id)) {
      return { ok: false, reason: 'type' };
    }
    if (pokemon.isMega && grid.criteria[row].kind !== 'gimmick') {
      return { ok: false, reason: 'mega' };
    }
    if (!matchesCriterion(pokemon, grid.criteria[row])) {
      return { ok: false, reason: 'criterion' };
    }

    placements.set(index, pokemonId);

    if (placements.size === grid.cells.length) {
      status = 'won';
    } else if (!isStillSolvable()) {
      status = 'lost';
    }

    return { ok: true, status };
  }

  function remove(index) {
    if (nuzlock) return false;
    return placements.delete(index);
  }

  // Saved pairs go back into the grid, then the status follows from them.
  // Cells the game gave after a give-up come back red, and the run stays over.
  function restore(saved, given = []) {
    for (const pair of saved) {
      if (!Array.isArray(pair)) continue;
      const [index, pokemonId] = pair;
      if (!Number.isInteger(index) || index < 0 || index >= grid.cells.length) continue;
      if (!dataset.byId.has(pokemonId)) continue;
      placements.set(index, pokemonId);
    }

    for (const index of given) {
      if (placements.has(index)) revealed.add(index);
    }

    if (revealed.size > 0) status = 'lost';
    else if (placements.size === grid.cells.length) status = 'won';
    else if (placements.size > 0 && !isStillSolvable()) status = 'lost';
  }

  // Giving up fills every empty cell with a fitting Pokémon, and the run is over.
  function abandon() {
    if (status !== 'playing') return false;

    const empty = [];
    for (let index = 0; index < grid.cells.length; index += 1) {
      if (!placements.has(index)) empty.push(index);
    }
    if (empty.length === 0) return false;

    const match = findMatching(empty.map((index) => grid.cells[index]), usedIds(), rng, lockOf);
    if (!match) return false;

    empty.forEach((index, slot) => {
      placements.set(index, match[slot]);
      revealed.add(index);
    });
    status = 'lost';
    return true;
  }

  function rollSolution() {
    if (!solution) return null;
    const previous = new Set(solution);

    for (let attempt = 0; attempt < 80; attempt += 1) {
      const match = findMatching(grid.cells, new Set(), rng, lockOf);
      if (!match) continue;
      const unchanged = match.every((pokemonId) => previous.has(pokemonId));
      if (!unchanged) {
        solution = match;
        return [...solution];
      }
    }

    return [...solution];
  }

  return {
    grid,
    placements,
    revealed,
    mode,
    level,
    nuzlock,
    get status() {
      return status;
    },
    place,
    remove,
    restore,
    abandon,
    getSolution() {
      return solution ? [...solution] : null;
    },
    rollSolution
  };
}
