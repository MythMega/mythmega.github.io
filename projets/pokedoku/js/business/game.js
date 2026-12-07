import { matchesCriterion } from '../data/criteria.js';
import { findMatching, generateGrid } from './grid.js';

export function createGame({ dataset, size, rng = Math.random, mode = 'free', level = null, criteria }) {
  const grid = generateGrid(dataset, size, rng, criteria);
  if (!grid) throw new Error('Unable to generate a solvable grid');

  const placements = new Map();
  let status = 'playing';
  let solution = grid.solution ? [...grid.solution] : null;

  function usedIds() {
    return new Set(placements.values());
  }

  function isStillSolvable() {
    const emptyCells = [];
    for (let index = 0; index < grid.cells.length; index += 1) {
      if (!placements.has(index)) emptyCells.push(index);
    }
    if (emptyCells.length === 0) return true;

    const graph = emptyCells.map((index) => grid.cells[index]);
    return findMatching(graph, usedIds(), rng) !== null;
  }

  function place(index, pokemonId) {
    if (status !== 'playing') return { ok: false, reason: 'invalid' };
    if (!Number.isInteger(index) || index < 0 || index >= grid.cells.length) {
      return { ok: false, reason: 'invalid' };
    }
    if (placements.has(index)) return { ok: false, reason: 'invalid' };

    const pokemon = dataset.byId.get(pokemonId);
    if (!pokemon) return { ok: false, reason: 'invalid' };
    if (usedIds().has(pokemonId)) return { ok: false, reason: 'used' };

    const column = index % grid.size;
    const row = Math.floor(index / grid.size);

    if (!pokemon.types.includes(grid.types[column].id)) {
      return { ok: false, reason: 'type' };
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
    return placements.delete(index);
  }

  function rollSolution() {
    if (!solution) return null;
    const previous = new Set(solution);

    for (let attempt = 0; attempt < 80; attempt += 1) {
      const match = findMatching(grid.cells, new Set(), rng);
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
    mode,
    level,
    get status() {
      return status;
    },
    place,
    remove,
    getSolution() {
      return solution ? [...solution] : null;
    },
    rollSolution
  };
}
