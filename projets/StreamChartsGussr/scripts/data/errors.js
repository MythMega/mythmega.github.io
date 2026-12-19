/**
 * Erreurs métier partagées par les clients de données (Twitch et Steam).
 */
export class StreamerNotFoundError extends Error {
  constructor(message = 'Streamer not found') {
    super(message);
    this.name = 'StreamerNotFoundError';
  }
}

export class NoGamesError extends Error {
  constructor(message = 'No games data') {
    super(message);
    this.name = 'NoGamesError';
  }
}
