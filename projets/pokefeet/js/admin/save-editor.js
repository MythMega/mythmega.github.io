// save-editor.js — lire, modifier et réécrire une sauvegarde Pokefeet
//
// Une sauvegarde est un texte `POKEFEET_SAVE v3` : un en-tête, le JSON des
// données entre `---DATA---` et `---HASH---`, puis le hash FNV-1a de ce JSON.
// Ce module ne lit ni n'écrit aucun stockage : il sert à la page d'administration
// (charger, modifier, resigner, retélécharger) et aux tests.
const PokefeetSaveEditor = (function () {
  const HEADER = 'POKEFEET_SAVE v3';
  const BASE_POINTS = 10;
  const HINT_PENALTY = 2;
  const MAX_ATTEMPTS = 5;
  // Même plafond que `DataManager` et `src/saveService.ts` du Worker.
  const MAX_BYTES = 1000000;
  const DAILY_ROUNDS = 5;
  const WEEKLY_ROUNDS = 10;
  const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  // Code compact des résultats : g = trouvé du premier coup, y = trouvé avec un
  // indice, r = échec.
  const CODE_LETTERS = /[gyr]/g;

  // FNV-1a 32 bits, identique à `DataManager.createExportText`.
  function hash(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
      h >>>= 0;
    }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }

  function isDate(value) {
    return DATE_PATTERN.test(String(value || ''));
  }

  function toInt(value, fallback) {
    const parsed = Math.trunc(Number(value));
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function normalizeResults(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map(function (item) {
      const attempts = Math.min(MAX_ATTEMPTS, Math.max(0, toInt(item && item.attempts, 0)));
      return { outcome: (item && item.outcome === 'fail') ? 'fail' : 'win', attempts: attempts };
    });
  }

  function normalizeEntries(raw) {
    const entries = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return entries;
    Object.keys(raw).forEach(function (date) {
      const entry = raw[date];
      if (!entry || typeof entry !== 'object') return;
      entries[date] = {
        score: Math.max(0, toInt(entry.score, 0)),
        results: normalizeResults(entry.results)
      };
    });
    return entries;
  }

  function normalizeChallenges(raw) {
    const challenges = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return challenges;
    Object.keys(raw).forEach(function (key) {
      const entry = raw[key];
      if (!entry || typeof entry !== 'object') return;
      challenges[key] = {
        challengeId: entry.challengeId === undefined ? key : entry.challengeId,
        completedAt: entry.completedAt || new Date(0).toISOString(),
        fails: Math.max(0, toInt(entry.fails, 0))
      };
    });
    return challenges;
  }

  function normalizePurchases(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = [];
    raw.forEach(function (value) {
      const id = toInt(value, null);
      if (id === null || seen.indexOf(id) !== -1) return;
      seen.push(id);
    });
    return seen;
  }

  // Ancre du sprite : -2 … 2, ou null pour « automatique ».
  function normalizePosition(value) {
    if (value === null || value === undefined || value === '' || value === 'auto') return null;
    const parsed = toInt(value, null);
    return (parsed !== null && parsed >= -2 && parsed <= 2) ? parsed : null;
  }

  // Mêmes règles que `PokefeetPokefav.normalizeStyle` : seuls `true`/`1` et
  // `false`/`0` comptent (une chaîne `"0"` ne doit pas devenir `true`).
  function normalizeFlag(value) {
    if (value === true || value === 1 || value === '1') return true;
    if (value === false || value === 0 || value === '0') return false;
    return null;
  }

  // Mise en page de la photo de profil (zoom du dresseur et du Pokémon, plan,
  // ancrage), telle que la popup du profil l'écrit dans la sauvegarde.
  // Absente d'un ancien fichier : null.
  function normalizePokefavLayout(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
      zoom: normalizeFlag(raw.zoom) === true,
      spriteZoom: normalizeFlag(raw.spriteZoom) === true,
      front: normalizeFlag(raw.front),
      x: normalizePosition(raw.x),
      y: normalizePosition(raw.y)
    };
  }

  function normalizeProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const purchases = Array.isArray(raw.purchases) ? raw.purchases.filter(function (entry) {
      return entry && entry.id;
    }).map(function (entry) {
      return { id: String(entry.id), price: Math.max(0, toInt(entry.price, 0)) };
    }) : [];
    const favorite = raw.pokefav;
    return {
      icon: raw.icon === undefined ? null : String(raw.icon),
      purchases: purchases,
      pokefav: (favorite && favorite.index !== undefined && favorite.index !== null)
        ? { index: String(favorite.index), shiny: Boolean(favorite.shiny) }
        : null,
      pokefavLayout: normalizePokefavLayout(raw.pokefavLayout)
    };
  }

  // Copie propre d'une sauvegarde : modules absents recréés, nombres et dates
  // vérifiés. Une sauvegarde ancienne (sans `account`, sans `marathon`) reste
  // lisible et ressort au même format.
  function normalize(input) {
    let payload;
    try {
      payload = JSON.parse(JSON.stringify(input || {}));
    } catch (e) {
      payload = {};
    }
    let account = null;
    if (typeof payload.account === 'string') account = { uuid: payload.account };
    else if (payload.account && typeof payload.account === 'object') {
      account = { uuid: payload.account.uuid || null };
    }
    const marathon = (payload.marathon && typeof payload.marathon === 'object') ? payload.marathon : {};
    return {
      account: account,
      daily: normalizeEntries(payload.daily),
      weekly: normalizeEntries(payload.weekly),
      best: typeof payload.best === 'number' ? payload.best : null,
      marathon: {
        bestScore: (marathon.bestScore === null || marathon.bestScore === undefined) ? null : toInt(marathon.bestScore, 0),
        bestStreak: (marathon.bestStreak === null || marathon.bestStreak === undefined) ? null : toInt(marathon.bestStreak, 0)
      },
      challenges: normalizeChallenges(payload.challenges),
      purchases: normalizePurchases(payload.purchases),
      profile: normalizeProfile(payload.profile)
    };
  }

  function empty() {
    return normalize({});
  }

  // Texte complet, re-signé : c'est ce que la page télécharge.
  function serialize(payload, when) {
    const json = JSON.stringify(normalize(payload));
    const date = when ? new Date(when) : new Date();
    return HEADER + '\nExported: ' + date.toISOString() + '\n---DATA---\n' +
      json + '\n---HASH---\n' + hash(json) + '\n';
  }

  function parse(text) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, error: 'Sauvegarde vide.' };
    }
    const dataIndex = text.indexOf('---DATA---');
    if (dataIndex === -1) {
      return { ok: false, error: 'Sauvegarde invalide : bloc ---DATA--- manquant.' };
    }
    const hashIndex = text.indexOf('---HASH---', dataIndex + 1);
    if (hashIndex === -1) {
      return { ok: false, error: 'Sauvegarde invalide : bloc ---HASH--- manquant.' };
    }
    const json = text.slice(dataIndex + '---DATA---'.length, hashIndex).trim();
    const declaredHash = text.slice(hashIndex + '---HASH---'.length).trim().split(/\s+/)[0] || '';
    let payload;
    try {
      payload = JSON.parse(json);
    } catch (e) {
      return { ok: false, error: 'JSON invalide : ' + e.message };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Sauvegarde invalide : objet JSON attendu.' };
    }
    return {
      ok: true,
      payload: normalize(payload),
      declaredHash: declaredHash,
      computedHash: hash(json),
      hashOk: hash(json) === declaredHash
    };
  }

  function resultsFromCode(code, rounds) {
    const letters = String(code || '').toLowerCase().match(CODE_LETTERS) || [];
    return letters.slice(0, rounds).map(function (letter) {
      if (letter === 'r') return { outcome: 'fail', attempts: MAX_ATTEMPTS };
      return { outcome: 'win', attempts: letter === 'y' ? 1 : 0 };
    });
  }

  function codeFromResults(results) {
    return normalizeResults(results).map(function (result) {
      if (result.outcome === 'fail') return 'r';
      return result.attempts > 0 ? 'y' : 'g';
    }).join('');
  }

  function scoreFromResults(results) {
    return normalizeResults(results).reduce(function (total, result) {
      if (result.outcome === 'fail') return total;
      return total + Math.max(BASE_POINTS - result.attempts * HINT_PENALTY, 0);
    }, 0);
  }

  function fileName(when) {
    const stamp = (when ? new Date(when) : new Date()).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return 'pokefeet_save_' + stamp + '.txt';
  }

  return {
    HEADER: HEADER,
    MAX_BYTES: MAX_BYTES,
    MAX_ATTEMPTS: MAX_ATTEMPTS,
    DAILY_ROUNDS: DAILY_ROUNDS,
    WEEKLY_ROUNDS: WEEKLY_ROUNDS,
    hash: hash,
    isDate: isDate,
    empty: empty,
    normalize: normalize,
    serialize: serialize,
    parse: parse,
    resultsFromCode: resultsFromCode,
    codeFromResults: codeFromResults,
    scoreFromResults: scoreFromResults,
    fileName: fileName
  };
})();
