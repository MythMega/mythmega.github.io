/**
 * Client Steam : récupère les jeux possédés par un compte via le backend
 * Cloudflare Worker (`GET /GCG/steam?steamid=...`).
 *
 * Les jeux dont le temps de jeu (`playtime_forever`, en minutes) est inférieur
 * à 5 minutes sont ignorés. L'ordre renvoyé par l'API Steam n'est pas fiable :
 * on trie donc par temps de jeu décroissant.
 */
import Streamer from '../models/Streamer.js';
import GameEntry from '../models/GameEntry.js';
import { getApiBaseUrl } from './api-config.js';
import { StreamerNotFoundError, NoGamesError } from './errors.js';

export const MIN_STEAM_PLAYTIME_MINUTES = 5;
const STEAM_ICON_BASE = 'https://media.steampowered.com/steamcommunity/public/images/apps';
const STEAM_LIMIT = 200;
const STEAM_NON_EXTENDED_LIMIT = 50;

export function steamBoxArtUrl(appid, imgIconUrl) {
  if (!appid || !imgIconUrl) return '';
  return `${STEAM_ICON_BASE}/${appid}/${imgIconUrl}.jpg`;
}

export async function fetchSteamProfile(steamId, { extended = false } = {}) {
  const id = String(steamId || '').trim();
  if (!id) throw new StreamerNotFoundError('SteamID manquant');

  const url = new URL(`${getApiBaseUrl()}/GCG/steam`);
  url.searchParams.set('steamid', id);

  let response;
  try {
    response = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
  } catch (err) {
    throw new Error(`Impossible de contacter le backend : ${err.message}`);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new Error((payload && payload.error) || `HTTP ${response.status}`);
  }

  const gamesRaw = payload && payload.response && Array.isArray(payload.response.games)
    ? payload.response.games
    : [];

  const games = gamesRaw
    .filter((game) => game && game.name && Number(game.playtime_forever) >= MIN_STEAM_PLAYTIME_MINUTES)
    .sort((a, b) => Number(b.playtime_forever) - Number(a.playtime_forever))
    .slice(0, extended ? STEAM_LIMIT : STEAM_NON_EXTENDED_LIMIT)
    .map(
      (game, index) =>
        new GameEntry({
          name: String(game.name).trim(),
          slug: String(game.appid),
          streamTimeMinutes: Number(game.playtime_forever) || 0,
          boxArtUrl: steamBoxArtUrl(game.appid, game.img_icon_url),
          rank: index + 1,
        })
    );

  if (games.length === 0) {
    throw new NoGamesError(`Aucun jeu Steam trouvé pour "${id}"`);
  }

  const streamer = new Streamer({ name: id, sullyId: null, boxArtUrl: '' });
  return { streamer, games };
}
