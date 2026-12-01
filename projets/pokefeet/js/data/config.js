// config.js — chargement et validation de settings/config.json
const AppConfig = (function () {
  const DEFAULTS = Object.freeze({
    historyChartDays: 60,
    oldDailyPageSize: 30,
    dexPageSize: 100,
    max3DRotate: 15,
    // Image de profil : largeur du cercle dans la pile, part du cercle
    // qu'occupe le plus grand sprite, plancher des petits sprites, hauteur du
    // plus grand fichier source et seuil de passage devant la photo.
    profileRingWidth: 80,
    pokefavSpriteScale: 0.7,
    pokefavMinScale: 0.45,
    pokefavMaxHeight: 80,
    pokefavFrontRatio: 0.5,
    // Weekly Match : nombre de Pokémon, chronomètre, barème et taille du
    // scoreboard. Tout est relu ici, la page ne code aucune valeur en dur ;
    // le match reste plafonné aux rounds acceptés par le Worker
    // (`PokefeetCloudMatch.weeklyCount()`, 20).
    weeklyMatch: Object.freeze({
      pokemonCount: 20,
      roundSeconds: 120,
      pointsPerSecond: 1.25,
      perfectWindowSeconds: 15,
      hintPenaltySeconds: 10,
      extraPenaltySeconds: 5,
      leaderboardSize: 50
    }),
    // Match privé : valeurs proposées à la création. `durationHours` est la
    // liste exacte des crans du curseur (1 h à 7 jours).
    privateMatch: Object.freeze({
      defaultPokemonCount: 10,
      maxPokemonCount: 50,
      durationHours: Object.freeze([1, 2, 4, 12, 24, 48, 72, 168]),
      defaultDurationHours: 24
    })
  });

  let config = { ...DEFAULTS };
  let loading = null;

  function positiveInteger(value, fallback, max) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) return fallback;
    return parsed;
  }

  function boundedInteger(value, fallback, min, max) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
    return parsed;
  }

  function boundedNumber(value, fallback, min, max) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
    return parsed;
  }

  // Crans du curseur de durée : entiers d'heures entre 1 h et 7 jours.
  function durationList(value) {
    if (!Array.isArray(value)) return DEFAULTS.privateMatch.durationHours.slice();
    const list = value.filter(function (hours) {
      return Number.isInteger(hours) && hours >= 1 && hours <= 168;
    });
    return list.length ? list : DEFAULTS.privateMatch.durationHours.slice();
  }

  function normalize(raw) {
    const match = raw.weeklyMatch || {};
    const custom = raw.privateMatch || {};
    return {
      historyChartDays: positiveInteger(raw.historyChartDays, DEFAULTS.historyChartDays, 3650),
      oldDailyPageSize: positiveInteger(raw.oldDailyPageSize, DEFAULTS.oldDailyPageSize, 500),
      dexPageSize: positiveInteger(raw.dexPageSize, DEFAULTS.dexPageSize, 500),
      max3DRotate: positiveInteger(raw.max3DRotate, DEFAULTS.max3DRotate, 90),
      profileRingWidth: boundedInteger(raw.profileRingWidth, DEFAULTS.profileRingWidth, 20, 100),
      pokefavSpriteScale: boundedNumber(raw.pokefavSpriteScale, DEFAULTS.pokefavSpriteScale, 0.05, 2),
      pokefavMinScale: boundedNumber(raw.pokefavMinScale, DEFAULTS.pokefavMinScale, 0.05, 1),
      pokefavMaxHeight: positiveInteger(raw.pokefavMaxHeight, DEFAULTS.pokefavMaxHeight, 1000),
      pokefavFrontRatio: boundedNumber(raw.pokefavFrontRatio, DEFAULTS.pokefavFrontRatio, 0.05, 1),
      weeklyMatch: {
        pokemonCount: positiveInteger(match.pokemonCount, DEFAULTS.weeklyMatch.pokemonCount, 100),
        roundSeconds: boundedInteger(match.roundSeconds, DEFAULTS.weeklyMatch.roundSeconds, 5, 600),
        pointsPerSecond: boundedNumber(match.pointsPerSecond, DEFAULTS.weeklyMatch.pointsPerSecond, 0.1, 100),
        perfectWindowSeconds: boundedNumber(match.perfectWindowSeconds, DEFAULTS.weeklyMatch.perfectWindowSeconds, 0, 600),
        hintPenaltySeconds: boundedNumber(match.hintPenaltySeconds, DEFAULTS.weeklyMatch.hintPenaltySeconds, 0, 600),
        extraPenaltySeconds: boundedNumber(match.extraPenaltySeconds, DEFAULTS.weeklyMatch.extraPenaltySeconds, 0, 600),
        leaderboardSize: positiveInteger(match.leaderboardSize, DEFAULTS.weeklyMatch.leaderboardSize, 100)
      },
      privateMatch: {
        defaultPokemonCount: positiveInteger(custom.defaultPokemonCount, DEFAULTS.privateMatch.defaultPokemonCount, 50),
        maxPokemonCount: positiveInteger(custom.maxPokemonCount, DEFAULTS.privateMatch.maxPokemonCount, 50),
        durationHours: durationList(custom.durationHours),
        defaultDurationHours: positiveInteger(custom.defaultDurationHours, DEFAULTS.privateMatch.defaultDurationHours, 168)
      }
    };
  }

  async function load() {
    if (loading) return loading;
    loading = (async function () {
      try {
        const response = await fetch('settings/config.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        config = normalize(await response.json());
      } catch (error) {
        console.warn('[Config] Impossible de charger settings/config.json, valeurs par défaut utilisées.', error);
        config = { ...DEFAULTS };
      }
      return config;
    })();
    return loading;
  }

  function get() {
    return config;
  }

  return { load, get, DEFAULTS };
})();
