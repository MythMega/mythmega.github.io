/**
 * Client Twitch : récupère les statistiques d'un streamer via le backend
 * Cloudflare Worker (`GET /GCG/twitch`), qui relaie l'API SullyGnome.
 *
 * Le navigateur ne peut pas appeler SullyGnome directement (pas de CORS) :
 * tout le réseau passe donc par le worker.
 *
 * Les données locales embarquées dans `data/main_users/` (pré-récupérées par
 * `data/main_users/grab/script.py`) restent utilisées en premier pour les
 * profils connus : instantanées et sans réseau.
 */
import Streamer from '../models/Streamer.js';
import GameEntry, { parseGameRow } from '../models/GameEntry.js';
import { getApiBaseUrl } from './api-config.js';
import { NoGamesError, StreamerNotFoundError } from './errors.js';

const DEFAULT_GAME_LIMIT = 200;
const NON_EXTENDED_LIMIT = 50;

/** Appelle le backend `/GCG/twitch` et renvoie le JSON. */
async function workerFetch(params) {
  const url = new URL(`${getApiBaseUrl()}/GCG/twitch`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  });

  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (response.status === 404) {
    throw new StreamerNotFoundError((payload && payload.error) || 'Streamer not found');
  }
  if (!response.ok) {
    throw new Error((payload && payload.error) || `HTTP ${response.status}`);
  }
  return payload || {};
}

/**
 * Recherche un pseudo Twitch et renvoie le Streamer correspondant,
 * ou null s'il est introuvable.
 */
export async function searchStreamerByName(pseudo) {
  // 1) Données locales embarquées (grab/script.py).
  const localRows = await fetchLocalProfile(pseudo);
  if (Array.isArray(localRows) && localRows.length) {
    const localStreamer = buildStreamer(localRows);
    if (localStreamer) return localStreamer;
  }

  // 2) Backend worker (SullyGnome).
  const payload = await workerFetch({ pseudo, limit: 1 });
  return payload.streamer ? new Streamer(payload.streamer) : null;
}

/** `itemtype: 1` désigne une chaîne ; on préfère ces entrées aux jeux. */
function buildStreamer(rows) {
  const candidate =
    rows.find((entry) => Number(entry.itemtype) === 1) ||
    rows.find((entry) => entry.siteurl);
  if (!candidate) return null;

  return new Streamer({
    name: candidate.displaytext || candidate.siteurl,
    sullyId: Number(candidate.value),
    boxArtUrl: candidate.boxart || '',
  });
}

/** Charge le profil local embarqué pour un pseudo donné. */
async function fetchLocalProfile(pseudo) {
  try {
    const normalized = normalizePseudo(pseudo);
    const response = await fetch(
      `./data/main_users/profile_data/${encodeURIComponent(normalized)}.json`,
      { cache: 'no-cache' }
    );
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function normalizePseudo(pseudo) {
  return pseudo.toLowerCase().trim().replace(/\s+/g, '');
}

/**
 * Récupère les jeux les plus streamés d'un streamer, triés par temps de stream
 * décroissant (limite : 50 jeux par défaut, 200 en données étendues).
 */
export async function fetchStreamerGames(
  sullyId,
  { extended = false, pseudo = '', limit = 0 } = {}
) {
  const gameLimit = limit || (extended ? DEFAULT_GAME_LIMIT : NON_EXTENDED_LIMIT);

  // 1) Données locales embarquées d'abord.
  if (pseudo) {
    const localGames = await fetchLocalGames(pseudo);
    if (localGames.length > 0) {
      return localGames.slice(0, gameLimit);
    }
  }

  // 2) Backend worker (SullyGnome).
  let payload;
  try {
    payload = await workerFetch({ sullyid: sullyId, limit: gameLimit });
  } catch (error) {
    if (pseudo) {
      const localGames = await fetchLocalGames(pseudo);
      if (localGames.length > 0) return localGames.slice(0, gameLimit);
    }
    throw error;
  }

  const games = Array.isArray(payload.games)
    ? payload.games
        .map((game) =>
          new GameEntry({
            name: game.name,
            slug: game.slug || '',
            streamTimeMinutes: Number(game.streamTimeMinutes) || 0,
            boxArtUrl: game.boxArtUrl || '',
            rank: Number(game.rank) || 0,
          })
        )
        .filter((entry) => entry.name && entry.streamTimeMinutes > 0)
    : [];

  if (games.length > 0) return games.slice(0, gameLimit);

  // 3) Dernier recours : données locales embarquées.
  if (pseudo) {
    const localGames = await fetchLocalGames(pseudo);
    if (localGames.length > 0) return localGames.slice(0, gameLimit);
  }

  throw new NoGamesError(`Aucune donnée de jeu récupérée pour ${pseudo || sullyId}`);
}

/** Charge les données de jeux locales embarquées pour un pseudo donné. */
async function fetchLocalGames(pseudo) {
  try {
    const normalized = normalizePseudo(pseudo);
    const response = await fetch(
      `./data/main_users/game_data/${encodeURIComponent(normalized)}.json`,
      { cache: 'no-cache' }
    );
    if (!response.ok) return [];
    const data = await response.json();
    if (!data || !Array.isArray(data.data)) return [];
    return data.data.map(parseGameRow).filter(Boolean);
  } catch {
    return [];
  }
}
