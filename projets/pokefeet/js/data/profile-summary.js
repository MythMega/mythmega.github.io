// profile-summary.js — résumé de statistiques publié sur le compte en ligne
//
// Une seule ligne `userstats` par compte côté Worker : ce module rassemble les
// compteurs que le jeu sait calculer sans envoyer la sauvegarde complète.
const PokefeetProfileSummary = (function () {
  const DAILY_COUNT = 5;
  const WEEKLY_COUNT = 10;
  const DAILY_MAX = DAILY_COUNT * 10;
  const WEEKLY_MAX = WEEKLY_COUNT * 10;
  // Même clé que `js/features/match/weekly-match.js` : les stats du Weekly
  // Match sont locales, puis publiées avec le reste du résumé.
  const MATCH_STATS_KEY = 'pk_weekly_match_stats';

  function countCompleted(history, rounds) {
    return Object.keys(history || {}).filter(function (date) {
      return ((history[date] || {}).results || []).length === rounds;
    }).length;
  }

  function countPerfect(history, maxScore) {
    return Object.keys(history || {}).filter(function (date) {
      return Number((history[date] || {}).score) === maxScore;
    }).length;
  }

  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }

  function readMatchStats() {
    try {
      const raw = JSON.parse(window.localStorage.getItem(MATCH_STATS_KEY) || '{}');
      return {
        played: Math.max(0, Math.round(Number(raw.played) || 0)),
        found: Math.max(0, Math.round(Number(raw.found) || 0)),
        bestRound: Math.max(0, Math.round(Number(raw.bestRound) || 0)),
        bestTotal: Math.max(0, Math.round(Number(raw.bestTotal) || 0))
      };
    } catch (e) {
      return { played: 0, found: 0, bestRound: 0, bestTotal: 0 };
    }
  }

  // Pokémon enregistrés dans le Pokédex (IndexedDB), sans dépendre de Dex.
  function readDexFound() {
    return new Promise(function (resolve) {
      let request;
      try {
        request = indexedDB.open('PokefeetDexDB');
      } catch (e) {
        resolve(0);
        return;
      }
      request.onerror = function () { resolve(0); };
      request.onsuccess = function () {
        const db = request.result;
        if (!db.objectStoreNames.contains('dex_entries')) { db.close(); resolve(0); return; }
        const get = db.transaction('dex_entries', 'readonly').objectStore('dex_entries').getAll();
        get.onsuccess = function () {
          const rows = get.result || [];
          db.close();
          resolve(rows.filter(function (entry) { return entry && entry.found; }).length);
        };
        get.onerror = function () { db.close(); resolve(0); };
      };
    });
  }

  async function build() {
    const payload = (typeof DataManager !== 'undefined' && DataManager.buildPayloadObj)
      ? await DataManager.buildPayloadObj()
      : {};
    const daily = payload.daily || {};
    const weekly = payload.weekly || {};
    const marathon = payload.marathon || {};
    const match = readMatchStats();

    let totalXP = 0;
    try {
      totalXP = (typeof PokefeetXP !== 'undefined') ? await PokefeetXP.computeTotalXP() : 0;
    } catch (e) {
      console.error('[ProfileSummary] XP illisible :', e);
    }

    const level = (typeof PokefeetXP !== 'undefined') ? PokefeetXP.getLevel(totalXP) : 1;
    const icon = (typeof PokefeetProfileIcons !== 'undefined')
      ? PokefeetProfileIcons.getSelectedId()
      : 'default';
    const favorite = (typeof PokefeetPokefav !== 'undefined')
      ? PokefeetPokefav.getSelected()
      : null;
    // Mise en page de la photo choisie sur cet appareil (`null` = auto).
    const layout = (typeof PokefeetPokefav !== 'undefined')
      ? PokefeetPokefav.getStyle()
      : null;

    return {
      level: level,
      total_xp: totalXP,
      profile_icon: icon,
      idpokefav: favorite ? favorite.index : null,
      pokefavshiny: favorite ? favorite.shiny : false,
      avatar_zoom: layout ? layout.zoom : false,
      sprite_zoom: layout ? layout.spriteZoom : false,
      sprite_front: layout ? layout.front : null,
      sprite_x_pos: layout ? layout.x : null,
      sprite_y_pos: layout ? layout.y : null,
      daily_played: Object.keys(daily).length,
      daily_completed: countCompleted(daily, DAILY_COUNT),
      daily_perfects: countPerfect(daily, DAILY_MAX),
      weekly_played: Object.keys(weekly).length,
      weekly_completed: countCompleted(weekly, WEEKLY_COUNT),
      weekly_perfects: countPerfect(weekly, WEEKLY_MAX),
      match_played: match.played,
      match_found: match.found,
      match_best_round: match.bestRound,
      match_best_score: match.bestTotal,
      marathon_best_score: Number(marathon.bestScore || getCookie('pk_best') || 0) || 0,
      marathon_best_streak: Number(marathon.bestStreak || getCookie('pk_best_streak') || 0) || 0,
      challenges_completed: Object.keys(payload.challenges || {}).length,
      dex_found: await readDexFound()
    };
  }

  return {
    build: build
  };
})();
