// weekly-match.js — Weekly Match public
//
// Même liste que le weekly (seed `match-<lundi>`), mais 20 Pokémon joués contre
// la montre : la valeur d'un round est le temps restant multiplié par les points
// par seconde, sauf dans la fenêtre parfaite (`perfectWindowSeconds`) : trouver
// sans aucune erreur dans les premières secondes rapporte la totalité des points.
// Les échecs révèlent les indices et coûtent du temps. Chaque round
// est envoyé au Worker, et le scoreboard de la semaine est visible avant de
// commencer comme après le match.
(function () {
  'use strict';

  const T = function (key, fallback) {
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  };
  const $ = function (id) { return document.getElementById(id); };
  const STATS_KEY = 'pk_weekly_match_stats';
  const FALLBACK_CONFIG = Object.freeze({
    pokemonCount: 20,
    roundSeconds: 120,
    pointsPerSecond: 1.25,
    perfectWindowSeconds: 15,
    hintPenaltySeconds: 10,
    extraPenaltySeconds: 5,
    leaderboardSize: 50
  });

  let pokemons = [];
  let list = [];
  let results = [];
  let week = '';
  let pseudo = '';
  let index = 0;
  let started = false;
  let finished = false;
  let busy = false;
  let profileOk = false;
  let weekDone = false;   // match de la semaine déjà joué : aucune relance
  let deadline = 0;
  let timerId = null;
  let wrongGuesses = [];
  let hintsShown = 0;

  function config() {
    const all = (typeof AppConfig !== 'undefined') ? AppConfig.get() : null;
    return (all && all.weeklyMatch) || FALLBACK_CONFIG;
  }

  // Nombre de rounds réellement joués : `weeklyCount()` de `cloud-match.js` borne
  // déjà la configuration au plafond du Worker. Jouer plus long ferait refuser
  // les derniers rounds et les scores ne seraient plus enregistrés.
  function roundCount() {
    const cloud = (typeof PokefeetCloudMatch !== 'undefined') ? PokefeetCloudMatch : null;
    return (cloud && cloud.weeklyCount) ? cloud.weeklyCount() : FALLBACK_CONFIG.pokemonCount;
  }

  function round2(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  function formatScore(value) {
    const number = round2(value);
    if (Number.isInteger(number)) return String(number);
    return number.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  function formatNumber(value) {
    return (typeof PokefeetWallet !== 'undefined')
      ? PokefeetWallet.format(Math.round(Number(value) || 0))
      : String(Math.round(Number(value) || 0));
  }

  // ── Semaine et liste ───────────────────────────────────────
  function getMondayOfWeek(date) {
    const day = new Date(date);
    day.setHours(0, 0, 0, 0);
    const weekday = day.getDay();
    day.setDate(day.getDate() + (weekday === 0 ? -6 : 1 - weekday));
    return day;
  }

  function dateToStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function currentWeek() {
    return dateToStr(getMondayOfWeek(new Date()));
  }

  function stringToSeed(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = Math.imul(31, hash) + text.charCodeAt(i) | 0;
    return hash >>> 0;
  }

  function mulberry32(seed) {
    return function () {
      let t = seed += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function shuffle(listToShuffle, random) {
    const copy = listToShuffle.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  // Même liste pour tous : seed `match-<lundi>`, comme le weekly.
  function buildList(weekDate) {
    const count = roundCount();
    const available = PokemonVersions.getAvailablePokemons(pokemons, weekDate);
    const shuffled = shuffle(available, mulberry32(stringToSeed('match-' + weekDate)));
    const picked = shuffled.slice(0, Math.min(count, shuffled.length));
    let cursor = 0;
    while (picked.length < count && shuffled.length) {
      picked.push(shuffled[cursor % shuffled.length]);
      cursor++;
    }
    return picked;
  }

  // ── Statistiques locales ───────────────────────────────────
  function readStats() {
    try {
      const raw = JSON.parse(window.localStorage.getItem(STATS_KEY) || '{}');
      return {
        played: Math.max(0, Math.round(Number(raw.played) || 0)),
        found: Math.max(0, Math.round(Number(raw.found) || 0)),
        bestRound: Math.max(0, Number(raw.bestRound) || 0),
        bestTotal: Math.max(0, Number(raw.bestTotal) || 0)
      };
    } catch (e) {
      return { played: 0, found: 0, bestRound: 0, bestTotal: 0 };
    }
  }

  function renderStats() {
    const stats = readStats();
    if ($('statPlayed')) $('statPlayed').textContent = formatNumber(stats.played);
    if ($('statFound')) $('statFound').textContent = formatNumber(stats.found);
    if ($('statBestRound')) $('statBestRound').textContent = formatScore(stats.bestRound);
    if ($('statBestTotal')) $('statBestTotal').textContent = formatScore(stats.bestTotal);
  }

  function recordStats(foundCount, total, bestRound) {
    const stats = readStats();
    stats.played += 1;
    stats.found += foundCount;
    stats.bestRound = Math.max(stats.bestRound, round2(bestRound));
    stats.bestTotal = Math.max(stats.bestTotal, round2(total));
    try { window.localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (e) { /* stockage plein */ }
    renderStats();
  }

  // ── Affichage ──────────────────────────────────────────────
  function notify(message, type) {
    const host = $('notifications');
    if (!host) return;
    if (typeof PokefeetFX !== 'undefined') {
      if (!PokefeetFX.notificationsEnabled()) return;
      PokefeetFX.notificationSound(type || 'info');
    }
    const node = document.createElement('div');
    node.className = 'notification';
    node.textContent = message;
    if (type === 'fail') node.style.background = '#491111';
    if (type === 'hint') node.style.background = '#334155';
    host.appendChild(node);
    setTimeout(function () {
      node.style.opacity = 0;
      try { host.removeChild(node); } catch (e) { /* déjà retiré */ }
    }, 1600);
  }

  function setBoardStatus(message, isError) {
    const node = $('matchBoardStatus');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('is-error', Boolean(isError));
  }

  // Pendant une partie, les statistiques et le scoreboard de la semaine
  // laissent la place au jeu ; ils reviennent dès que le match est terminé.
  function setSidePanels(visible) {
    if ($('matchStatsCard')) $('matchStatsCard').hidden = !visible;
    if ($('matchBoardCard')) $('matchBoardCard').hidden = !visible;
  }

  function setSaveStatus(message, isError) {
    const node = $('matchSaveStatus');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('is-error', Boolean(isError));
  }

  function renderDots() {
    const host = $('matchDots');
    if (!host) return;
    host.textContent = '';
    const count = roundCount();
    for (let i = 0; i < count; i++) {
      const dot = document.createElement('div');
      dot.className = 'round-dot';
      host.appendChild(dot);
    }
  }

  function markDot(position, state) {
    const dot = $('matchDots') ? $('matchDots').children[position] : null;
    if (!dot) return;
    dot.classList.remove('active');
    dot.classList.add(state);
  }

  function totalScore() {
    return results.reduce(function (sum, result) { return sum + result.score; }, 0);
  }

  function remainingSeconds() {
    return Math.max(0, (deadline - Date.now()) / 1000);
  }

  // Fenêtre parfaite : trouver le Pokémon dans les premières secondes, sans un
  // seul essai raté, rapporte la totalité des points du round (le maximum).
  function perfectWindow() {
    const total = Math.max(1, Number(config().roundSeconds) || FALLBACK_CONFIG.roundSeconds);
    const value = Number(config().perfectWindowSeconds);
    if (!Number.isFinite(value) || value < 0) return Math.min(FALLBACK_CONFIG.perfectWindowSeconds, total);
    return Math.min(value, total);
  }

  function inPerfectWindow(left) {
    if (wrongGuesses.length) return false;
    const total = Math.max(1, Number(config().roundSeconds) || FALLBACK_CONFIG.roundSeconds);
    return left >= total - perfectWindow();
  }

  function updateScore() {
    if ($('matchScore')) $('matchScore').textContent = formatScore(totalScore());
  }

  function updateTimer() {
    const left = remainingSeconds();
    const total = Math.max(1, Number(config().roundSeconds) || FALLBACK_CONFIG.roundSeconds);
    if ($('matchTimer')) $('matchTimer').textContent = String(Math.ceil(left));
    if ($('matchTimerFill')) $('matchTimerFill').style.width = Math.max(0, Math.min(100, left / total * 100)) + '%';
    if ($('matchPotential')) {
      const pointsPerSecond = Number(config().pointsPerSecond) || 0;
      const points = inPerfectWindow(left) ? total * pointsPerSecond : left * pointsPerSecond;
      $('matchPotential').textContent = '+' + formatScore(points) + ' ' +
        T('daily.pointsReward', 'points');
    }
  }

  function tick() {
    const left = remainingSeconds();
    updateTimer();
    if (left <= 0) endRound(false);
  }

  function addHint(text) {
    const host = $('matchHints');
    if (!host) return;
    const item = document.createElement('li');
    item.textContent = text;
    host.appendChild(item);
  }

  function typeLabel(type) {
    return T('types.' + String(type || '').toLowerCase(), type);
  }

  // Quatre indices, révélés par les premiers échecs seulement.
  function showHint(pokemon) {
    const hints = [
      function () {
        return T('daily.types', 'Type(s)') + ' : ' +
          [pokemon.Type1, pokemon.Type2].filter(Boolean).map(typeLabel).join(' / ');
      },
      function () {
        return T('daily.index', 'Index') + ' : ' + pokemon.Index +
          ' (' + T('daily.generation', 'Génération') + ' ' + pokemon.Generation + ')';
      },
      function () {
        return T('daily.eggGroups', "Groupes d'oeuf") + ' : ' + pokemon.getEggGroupsDisplay();
      },
      function () {
        return T('daily.category', 'Catégorie') + ' : ' + pokemon.getCategoryDisplay();
      }
    ];
    if (hintsShown >= hints.length) return false;
    addHint(hints[hintsShown]());
    hintsShown++;
    return true;
  }

  function updateFailed() {
    const node = $('matchFailed');
    if (!node) return;
    if (!wrongGuesses.length) {
      node.classList.add('hidden');
      node.textContent = '';
      return;
    }
    node.classList.remove('hidden');
    node.textContent = T('daily.failed', 'Échecs') + ' : ' + wrongGuesses.join(', ');
  }

  function shake(input) {
    input.classList.remove('shake');
    void input.offsetWidth;
    input.classList.add('shake');
    setTimeout(function () { input.classList.remove('shake'); }, 500);
  }

  function normalizeStr(value) {
    return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  function findPokemon(value) {
    const wanted = normalizeStr(String(value).trim());
    for (let i = 0; i < pokemons.length; i++) {
      const item = pokemons[i];
      if (normalizeStr(item.NameFR) === wanted || normalizeStr(item.NameEN) === wanted) return item;
    }
    return null;
  }

  // ── Déroulé d'un round ─────────────────────────────────────
  function startRound() {
    if (index >= list.length) { finish(); return; }
    const pokemon = list[index];
    busy = false;
    wrongGuesses = [];
    hintsShown = 0;
    const answer = $('matchAnswer');
    if (answer) { answer.hidden = true; answer.textContent = ''; }
    if ($('matchFailed')) { $('matchFailed').classList.add('hidden'); $('matchFailed').textContent = ''; }
    if ($('matchHints')) $('matchHints').textContent = '';
    if ($('matchImg')) $('matchImg').src = pokemon.Image || pokemon.FullImage || '';
    const input = $('matchInput');
    if (input) { input.value = ''; input.disabled = false; input.focus(); }
    if ($('matchSubmit')) $('matchSubmit').disabled = false;
    if ($('matchDots') && $('matchDots').children[index]) {
      $('matchDots').children[index].classList.add('active');
    }
    deadline = Date.now() + (Number(config().roundSeconds) || FALLBACK_CONFIG.roundSeconds) * 1000;
    updateTimer();
    clearInterval(timerId);
    timerId = setInterval(tick, 100);
  }

  function showAnswer(pokemon, found, result) {
    if ($('matchImg') && pokemon.FullImage) $('matchImg').src = pokemon.FullImage;
    const answer = $('matchAnswer');
    if (!answer) return;
    answer.hidden = false;
    answer.textContent = found
      ? T('match.foundLine', 'Trouvé en {seconds} s : +{score} points')
        .replace('{seconds}', formatScore(result.timeLeft))
        .replace('{score}', formatScore(result.score))
      : T('match.answerWas', 'La réponse était {name}')
        .replace('{name}', pokemon.NameFR || pokemon.NameEN || '?');
  }

  function sendRound(result) {
    if (typeof PokefeetCloudMatch === 'undefined' || !week) return;
    PokefeetCloudMatch.saveRound(week, {
      index: result.index,
      timeLeft: result.timeLeft,
      score: result.score
    }).then(function (response) {
      if (response.ok) result.sent = true;
    });
  }

  function endRound(found) {
    if (busy || finished) return;
    busy = true;
    clearInterval(timerId);
    timerId = null;
    const left = found ? remainingSeconds() : 0;
    const total = Math.max(1, Number(config().roundSeconds) || FALLBACK_CONFIG.roundSeconds);
    const pointsPerSecond = Number(config().pointsPerSecond) || 0;
    const perfect = found && inPerfectWindow(left);
    const score = found ? round2((perfect ? total : left) * pointsPerSecond) : 0;
    const pokemon = list[index];
    const result = {
      index: index,
      timeLeft: round2(left),
      score: score,
      found: found,
      sent: false
    };
    results.push(result);
    updateScore();
    markDot(index, found ? 'completed' : 'failed');
    if ($('matchInput')) $('matchInput').disabled = true;
    if ($('matchSubmit')) $('matchSubmit').disabled = true;
    showAnswer(pokemon, found, result);
    sendRound(result);
    setTimeout(function () {
      index++;
      startRound();
    }, 1500);
  }

  // Passer le Pokémon courant : il compte comme non trouvé, zéro point, et le
  // round suivant démarre (même règle qu'en daily).
  function skipRound() {
    if (busy || finished || !started) return;
    const message = T('daily.confirmSkip', 'Es-tu sûr de vouloir passer ce Pokémon ?');
    if (typeof confirm === 'function' && !confirm(message)) return;
    notify(T('daily.skipRevealed', 'Passé — Pokémon révélé'), 'hint');
    endRound(false);
  }

  function submitGuess() {
    if (busy || finished || !started) return;
    const input = $('matchInput');
    const value = input ? input.value.trim() : '';
    if (!value) return;
    const current = list[index];
    if (current && current.matchesName(value)) {
      endRound(true);
      return;
    }
    const other = findPokemon(value);
    if (!other) {
      shake(input);
      notify(T('daily.invalidName', 'Nom invalide'), 'fail');
      return;
    }
    if (wrongGuesses.indexOf(normalizeStr(value)) !== -1) {
      notify(T('daily.alreadyTried', 'Déjà essayé'), 'hint');
      if (input) input.value = '';
      return;
    }
    wrongGuesses.push(normalizeStr(value));
    if (input) input.value = '';
    const revealed = showHint(current);
    const penalty = revealed
      ? Number(config().hintPenaltySeconds) || 0
      : Number(config().extraPenaltySeconds) || 0;
    deadline -= penalty * 1000;
    notify(
      T(revealed ? 'match.hintPenalty' : 'match.extraPenalty',
        revealed ? '−{seconds} s (indice révélé)' : '−{seconds} s').replace('{seconds}', penalty),
      'hint'
    );
    updateFailed();
    updateTimer();
    if (remainingSeconds() <= 0) endRound(false);
  }

  // ── Envoi et fin de match ──────────────────────────────────
  async function flushScores() {
    const pending = results.filter(function (result) { return !result.sent; });
    if (!pending.length) {
      setSaveStatus(results.length ? T('match.saved', 'Scores envoyés.') : '');
      return;
    }
    setSaveStatus(T('match.saving', 'Envoi des scores…'));
    let failed = 0;
    for (const result of pending) {
      const response = await PokefeetCloudMatch.saveRound(week, {
        index: result.index,
        timeLeft: result.timeLeft,
        score: result.score
      });
      if (response.ok) result.sent = true;
      else failed++;
    }
    if (failed) {
      setSaveStatus(T('match.saveError', 'Scores non envoyés ({count}) — réessayez.')
        .replace('{count}', failed), true);
      $('matchResend').hidden = false;
    } else {
      setSaveStatus(T('match.saved', 'Scores envoyés.'));
      $('matchResend').hidden = true;
    }
  }

  function finish() {
    finished = true;
    started = false;
    busy = true;
    clearInterval(timerId);
    timerId = null;
    const total = round2(totalScore());
    const foundCount = results.filter(function (result) { return result.found; }).length;
    const bestRound = results.reduce(function (best, result) {
      return Math.max(best, result.score);
    }, 0);
    recordStats(foundCount, total, bestRound);
    if ($('matchGame')) $('matchGame').hidden = true;
    if ($('matchDone')) $('matchDone').hidden = false;
    setSidePanels(true);
    if ($('matchTotal')) $('matchTotal').textContent = formatScore(total);
    if ($('matchFound')) {
      $('matchFound').textContent = T('match.foundOf', '{found}/{count} trouvés')
        .replace('{found}', foundCount)
        .replace('{count}', list.length);
    }
    if ($('matchBestRound')) $('matchBestRound').textContent = formatScore(bestRound);
    notify(T('match.finished', 'Match terminé'), 'success');
    if (typeof PokefeetCloudAutoSave !== 'undefined') PokefeetCloudAutoSave.afterGame('match');
    // Le scoreboard est relu après l'envoi des derniers rounds, pas avant.
    flushScores().then(loadBoard);
  }

  // Aucune relance : un match terminé reste terminé, et une semaine déjà jouée
  // (ligne `you` complète) bloque aussi le départ après un rechargement.
  function start() {
    if (weekDone || finished || !pokemons.length) return;
    started = true;
    busy = false;
    index = 0;
    results = [];
    wrongGuesses = [];
    hintsShown = 0;
    clearInterval(timerId);
    timerId = null;
    list = buildList(week);
    if (!list.length) {
      showGate(T('match.noPokemon', 'Aucun Pokémon disponible pour cette semaine.'), true);
      return;
    }
    if ($('matchLobby')) $('matchLobby').hidden = true;
    if ($('matchDone')) $('matchDone').hidden = true;
    if ($('matchGame')) $('matchGame').hidden = false;
    setSidePanels(false);
    renderDots();
    updateScore();
    startRound();
  }

  // ── Scoreboard ─────────────────────────────────────────────
  function boardRow(cells, className) {
    const row = document.createElement('tr');
    if (className) row.className = className;
    cells.forEach(function (value) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.appendChild(cell);
    });
    return row;
  }

  function renderBoard(entries) {
    const body = $('matchBoardBody');
    if (!body) return;
    body.textContent = '';
    const limit = Math.max(1, Number(config().leaderboardSize) || FALLBACK_CONFIG.leaderboardSize);
    if (!entries.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 5;
      cell.className = 'match-empty';
      cell.textContent = T('match.boardEmpty', 'Aucun score enregistré cette semaine.');
      row.appendChild(cell);
      body.appendChild(row);
      return;
    }
    entries.slice(0, limit).forEach(function (entry, position) {
      body.appendChild(boardRow([
        String(position + 1),
        entry.pseudo,
        formatScore(entry.total),
        String(entry.rounds),
        formatScore(entry.best_round)
      ], entry.pseudo === pseudo ? 'is-me' : null));
    });
  }

  async function loadBoard() {
    if (typeof PokefeetCloudMatch === 'undefined') return;
    setBoardStatus(T('match.loading', 'Chargement…'));
    const response = await PokefeetCloudMatch.leaderboard(week);
    if (!response.ok) {
      setBoardStatus(
        T('match.boardError', 'Scoreboard indisponible : {msg}')
          .replace('{msg}', response.error || response.code || ''),
        true
      );
      return;
    }
    setBoardStatus('');
    renderBoard(response.entries || []);
    applyOwn(response.you);
  }

  // La ligne `you` du scoreboard dit si le joueur a déjà terminé son match de
  // la semaine : un seul match par semaine et par joueur, la relance est donc
  // refusée ici (le Worker n'accepte plus aucun round ensuite).
  function applyOwn(you) {
    if (!you || Number(you.rounds) < roundCount()) return;
    weekDone = true;
    const note = $('matchAlreadyPlayed');
    if (note) {
      note.hidden = false;
      note.textContent = T('match.alreadyPlayed',
        'Match déjà joué cette semaine : {total} points sur {rounds} manches. Revenez lundi.')
        .replace('{total}', formatScore(you.total))
        .replace('{rounds}', String(you.rounds));
    }
    if ($('matchIntro')) $('matchIntro').hidden = true;
    setStartEnabled();
  }

  // ── Profil public ──────────────────────────────────────────
  function showGate(message, retry) {
    if ($('matchLobby')) $('matchLobby').hidden = true;
    if ($('matchGate')) $('matchGate').hidden = false;
    if ($('matchGateText')) $('matchGateText').textContent = message;
    if ($('matchGateRetry')) $('matchGateRetry').hidden = !retry;
  }

  function showLobby() {
    if ($('matchGate')) $('matchGate').hidden = true;
    if ($('matchLobby')) $('matchLobby').hidden = false;
  }

  async function checkProfile() {
    if (typeof PokefeetCloudProfile === 'undefined') {
      showGate(T('match.serverError', 'Serveur indisponible.'), true);
      return;
    }
    const own = await PokefeetCloudProfile.getOwn();
    if (!own.ok) {
      if (own.code === 'network') {
        const message = (typeof PokefeetCloud !== 'undefined' && PokefeetCloud.networkError)
          ? PokefeetCloud.networkError()
          : T('match.serverError', 'Serveur injoignable.');
        showGate(message, true);
      } else {
        showGate(T('match.needProfile', "Envoyez d'abord votre profil en ligne pour jouer au Weekly Match."), false);
      }
      return;
    }
    if (!own.exists) {
      showGate(T('match.needProfile', "Envoyez d'abord votre profil en ligne pour jouer au Weekly Match."), false);
      return;
    }
    pseudo = own.pseudo || '';
    profileOk = true;
    showLobby();
    setStartEnabled();
  }

  function setStartEnabled() {
    const button = $('matchStart');
    if (button) button.disabled = weekDone || !(profileOk && list.length);
  }

  // ── Initialisation ─────────────────────────────────────────
  function bind() {
    if ($('matchSubmit')) $('matchSubmit').addEventListener('click', submitGuess);
    if ($('matchSkip')) $('matchSkip').addEventListener('click', skipRound);
    if ($('matchStart')) $('matchStart').addEventListener('click', start);
    if ($('matchRefresh')) $('matchRefresh').addEventListener('click', loadBoard);
    if ($('matchGateCreate')) $('matchGateCreate').addEventListener('click', async function () {
      if (typeof PokefeetOnlineAccount === 'undefined') return;
      const ok = await PokefeetOnlineAccount.ensure('match');
      if (ok) await checkProfile();
    });
    if ($('matchGateRetry')) $('matchGateRetry').addEventListener('click', function () {
      if ($('matchGate')) $('matchGate').hidden = true;
      checkProfile();
    });
    if ($('matchResend')) $('matchResend').addEventListener('click', function () {
      $('matchResend').hidden = true;
      flushScores();
    });
    if (typeof PokefeetAutocomplete !== 'undefined') {
      PokefeetAutocomplete.attach({
        input: $('matchInput'),
        getPokemons: function () { return pokemons; },
        onPick: submitGuess,
        onSubmit: submitGuess
      });
    }
  }

  async function init() {
    if (typeof document === 'undefined' || !$('matchImg')) return;
    bind();
    if (typeof AppConfig !== 'undefined') {
      try { await AppConfig.load(); } catch (e) { /* valeurs par défaut */ }
    }
    week = currentWeek();
    if ($('matchWeek')) $('matchWeek').textContent = week;
    if ($('matchTimer')) $('matchTimer').textContent = String(config().roundSeconds);
    renderDots();
    renderStats();
    loadBoard();
    try {
      await PokemonVersions.load();
      pokemons = await PokemonFiles.load();
      list = buildList(week);
    } catch (error) {
      console.error('[WeeklyMatch] Pokémon illisibles :', error);
      showGate(T('match.noPokemon', 'Pokémon indisponibles.'), true);
      return;
    }
    setStartEnabled();
    checkProfile();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
