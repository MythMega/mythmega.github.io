/**
 * Point d'entrée de la donnée : combine les clients Twitch (SullyGnome via
 * backend) / Steam, et le cache IndexedDB. Un profil chargé est conservé
 * 14 jours, ensuite on le re-télécharge à la prochaine visite.
 */
import GameEntry from '../models/GameEntry.js';
import Streamer from '../models/Streamer.js';
import {
  keyForStreamer,
  readCached,
  writeCached,
  clearCache,
  countCached,
  isFresh,
} from './database.js';
import {
  searchStreamerByName,
  fetchStreamerGames,
} from './sullygnome-client.js';
import { fetchSteamProfile } from './steam-client.js';
import { StreamerNotFoundError, NoGamesError } from './errors.js';

/**
 * Charge le profil d'un streamer : cache local, sinon API de la plateforme.
 * `onPhase` reçoit les étapes pour alimenter l'écran de chargement.
 *
 * @param {string} id         - Pseudo Twitch ou SteamID64.
 * @param {object} opts
 * @param {'twitch'|'steam'} opts.platform
 * @param {function} opts.onPhase - Callback de progression.
 * @param {boolean} opts.extended - Si true, charge 200 jeux ; si false, 50.
 */
export async function loadStreamer(
  id,
  { platform = 'twitch', onPhase = () => {}, extended = false } = {}
) {
  const normalized = String(id || '').trim();
  if (!normalized) throw new StreamerNotFoundError();

  const source = platform === 'steam' ? 'steam' : 'twitch';

  onPhase('search');
  const cacheKey = keyForStreamer(source, normalized);
  const cached = await readCached(cacheKey);

  // Cache frais (< 14 jours) : aucun appel réseau.
  if (cached && isFresh(cached) && cached.extended === extended && cached.platform === source) {
    onPhase('cache');
    return buildResult(cached, { fromCache: true });
  }

  onPhase('fetch');
  try {
    let streamer;
    let games;

    if (source === 'steam') {
      ({ streamer, games } = await fetchSteamProfile(normalized, { extended }));
    } else {
      streamer = await searchStreamerByName(normalized);
      if (!streamer) throw new StreamerNotFoundError(`No profile for "${normalized}"`);

      games = await fetchStreamerGames(streamer.sullyId, { extended, pseudo: normalized });
      if (games.length === 0) throw new NoGamesError(`No data for "${normalized}"`);
    }

    onPhase('done');
    await writeCached({
      key: cacheKey,
      platform: source,
      streamer: streamer.toPlain(),
      games: games.map((entry) => entry.toPlain()),
      cachedAt: Date.now(),
      extended,
    });

    return { streamer, games, fromCache: false };
  } catch (error) {
    // Réseau indisponible mais une vieille copie existe : on la restitue.
    if (cached) {
      onPhase('cache');
      return buildResult(cached, { fromCache: true, stale: true });
    }
    throw error;
  }
}

function buildResult(cached, { fromCache, stale = false }) {
  return {
    streamer: Streamer.fromPlain(cached.streamer),
    games: cached.games.map((entry) => GameEntry.fromPlain(entry)),
    fromCache,
    stale,
  };
}

export { clearCache, countCached };
export { StreamerNotFoundError, NoGamesError } from './errors.js';
