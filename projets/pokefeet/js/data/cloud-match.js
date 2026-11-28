// cloud-match.js — scores du Weekly Match public (Worker `pokefeet-backend`)
//
// Le score de chaque round est envoyé dès qu'il est terminé (`POST
// /matches/weekly`) ; le scoreboard de la semaine se lit sans compte (`GET
// /matches/weekly`). Le Worker refuse l'écriture tant que le profil public n'a
// pas été envoyé.
const PokefeetCloudMatch = (function () {
  const PATH = '/matches/weekly';

  function baseUrl() {
    return (typeof PokefeetCloud !== 'undefined')
      ? PokefeetCloud.API_URL.replace(/\/+$/, '')
      : '';
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch (e) {
      return {};
    }
  }

  async function call(path, options) {
    const base = baseUrl();
    if (!base) return { ok: false, code: 'no_server', error: 'Adresse du serveur indisponible.' };
    const init = Object.assign({}, options || {});
    if (typeof PokefeetCloud !== 'undefined' && PokefeetCloud.headers) {
      init.headers = PokefeetCloud.headers(init.headers);
    }
    let response;
    try {
      response = await fetch(base + path, init);
    } catch (e) {
      return { ok: false, code: 'network', error: String((e && e.message) || e) };
    }
    const data = await readJson(response);
    if (!response.ok) {
      return {
        ok: false,
        code: data.code || 'http',
        status: response.status,
        error: data.error || null
      };
    }
    return Object.assign({ ok: true }, data);
  }

  function accountUuid() {
    if (typeof PokefeetAccount === 'undefined') return null;
    return PokefeetAccount.get();
  }

  // Enregistre un round : { index, timeLeft, score }.
  async function saveRound(week, round) {
    const uuid = accountUuid();
    if (!uuid) return { ok: false, code: 'no_account', error: 'Compte local indisponible.' };
    return call(PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uuid: uuid, week: week, rounds: [round] })
    });
  }

  // Scoreboard de la semaine : { entries: [{ pseudo, total, best_round, rounds }], you }.
  async function leaderboard(week) {
    const uuid = accountUuid();
    const query = '?week=' + encodeURIComponent(week) +
      (uuid ? '&uuid=' + encodeURIComponent(uuid) : '');
    return call(PATH + query, { method: 'GET' });
  }

  return {
    saveRound: saveRound,
    leaderboard: leaderboard
  };
})();
