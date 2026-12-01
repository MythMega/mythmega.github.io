// custom-match.js — Match privé (page match.html)
//
// Un match privé se joue comme le Weekly Match (même chronomètre, même barème
// — fenêtre parfaite comprise —, mêmes pénalités d'indices) sur une liste de 1
// à 50 Pokémon, tirée par le
// Worker ou choisie Pokémon par Pokémon. Le match est partagé par un code de 12
// caractères, reste ouvert de 1 h à 7 jours, et son scoreboard garde le
// meilleur résultat de chaque joueur. La liste n'arrive qu'au démarrage de la
// partie (`POST /matches/custom/:code/start`) : personne ne peut la lire avant.
// Sans `?code=` dans l'URL, la page propose de créer un match ou d'en rejoindre
// un.
(function () {
  'use strict';

  const T = function (key, fallback) {
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  };
  const $ = function (id) { return document.getElementById(id); };

  const SCORING = Object.freeze({
    roundSeconds: 120,
    pointsPerSecond: 1.25,
    perfectWindowSeconds: 15,
    hintPenaltySeconds: 10,
    extraPenaltySeconds: 5
  });
  const PRIVATE = Object.freeze({
    defaultPokemonCount: 10,
    maxPokemonCount: 50,
    durationHours: [1, 2, 4, 12, 24, 48, 72, 168],
    defaultDurationHours: 24
  });

  const PANELS = ['cmChoose', 'cmCreate', 'cmCodeBox', 'cmLobby', 'cmGame', 'cmDone', 'cmOver'];

  let pokemons = [];
  let byIndex = new Map();
  let current = null;        // match rejoint : réponse de `GET /matches/custom/:code`
  let code = '';             // code du match courant
  let picker = [];           // identifiants choisis pour un match défini
  let profileOk = false;
  let profileIssue = '';     // 'missing' | 'network' | 'unsupported'
  let creating = false;      // création en cours : bouton grisé volontairement
  let nickname = '';

  // Partie en cours
  let list = [];
  let results = [];
  let index = 0;
  let started = false;
  let starting = false;
  let finished = false;
  let busy = false;
  let deadline = 0;
  let timerId = null;
  let countdownId = null;
  let wrongGuesses = [];
  let hintsShown = 0;

  // ── Configuration ──────────────────────────────────────────
  function scoring() {
    const all = (typeof AppConfig !== 'undefined') ? AppConfig.get() : null;
    return (all && all.weeklyMatch) || SCORING;
  }

  function options() {
    const all = (typeof AppConfig !== 'undefined') ? AppConfig.get() : null;
    const raw = (all && all.privateMatch) || {};
    const durations = Array.isArray(raw.durationHours) && raw.durationHours.length
      ? raw.durationHours
      : PRIVATE.durationHours;
    return {
      defaultPokemonCount: numberOr(raw.defaultPokemonCount, PRIVATE.defaultPokemonCount, 1, maxCount()),
      maxPokemonCount: maxCount(),
      durationHours: durations.map(Number).filter(function (value) { return value > 0; }),
      defaultDurationHours: numberOr(raw.defaultDurationHours, PRIVATE.defaultDurationHours, 1, 168)
    };
  }

  function maxCount() {
    const all = (typeof AppConfig !== 'undefined') ? AppConfig.get() : null;
    const value = Number(all && all.privateMatch && all.privateMatch.maxPokemonCount);
    return value >= 1 && value <= 50 ? Math.floor(value) : PRIVATE.maxPokemonCount;
  }

  function numberOr(value, fallback, min, max) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
    return parsed;
  }

  // ── Petits utilitaires ─────────────────────────────────────
  function round2(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  function formatScore(value) {
    const number = round2(value);
    if (Number.isInteger(number)) return String(number);
    return number.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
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

  function pokemonName(pokemon) {
    return pokemon.NameFR || pokemon.NameEN || String(pokemon.Index);
  }

  function todayStr() {
    const now = new Date();
    return now.getFullYear() + '-' +
      String(now.getMonth() + 1).padStart(2, '0') + '-' +
      String(now.getDate()).padStart(2, '0');
  }

  function formatDuration(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const parts = [];
    if (days) parts.push(T('customMatch.dayShort', '{n} j').replace('{n}', days));
    if (hours) parts.push(T('customMatch.hourShort', '{n} h').replace('{n}', hours));
    if (!days && minutes) parts.push(T('customMatch.minuteShort', '{n} min').replace('{n}', minutes));
    if (!days && !hours && seconds) parts.push(T('customMatch.secondShort', '{n} s').replace('{n}', seconds));
    return parts.length ? parts.join(' ') : T('customMatch.expired', 'terminé');
  }

  function formatDate(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    const locale = document.documentElement.lang === 'en' ? 'en-GB' : 'fr-FR';
    return date.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
  }

  // ── Affichage ──────────────────────────────────────────────
  function showPanel(id) {
    PANELS.forEach(function (panel) {
      const node = $(panel);
      if (node) node.hidden = panel !== id;
    });
  }

  function setBoardVisible(visible) {
    if ($('cmBoardCard')) $('cmBoardCard').hidden = !visible;
  }

  function setHeaderVisible(visible) {
    if ($('cmHeaderScore')) $('cmHeaderScore').hidden = !visible;
  }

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

  // ── Création impossible : expliquer au clic ────────────────
  // Un bouton `disabled` n'émet aucun événement : le bouton inactif est en
  // `pointer-events: none` (styles/match.css) et c'est son conteneur qui reçoit
  // le clic, ce qui permet d'afficher la raison au lieu de ne rien faire.
  function createBlockedReason() {
    if (profileOk || creating) return '';
    if (profileIssue === 'network') {
      return (typeof PokefeetCloud !== 'undefined' && PokefeetCloud.networkError)
        ? PokefeetCloud.networkError()
        : T('match.serverError', 'Serveur injoignable.');
    }
    return T('customMatch.needProfile',
      'Envoyez votre profil en ligne (depuis votre profil) pour créer ou jouer un match privé.');
  }

  let blockedPopup = null;

  function closeBlockedPopup() {
    if (!blockedPopup) return;
    blockedPopup.remove();
    blockedPopup = null;
  }

  function showCreateBlocked(message) {
    if (blockedPopup || !message) return;

    const backdrop = document.createElement('div');
    backdrop.className = 'cm-popup-backdrop';

    const popup = document.createElement('div');
    popup.className = 'cm-popup-card';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-modal', 'true');
    popup.setAttribute('aria-labelledby', 'cmBlockedTitle');

    const title = document.createElement('h2');
    title.id = 'cmBlockedTitle';
    title.className = 'cm-popup-title';
    title.textContent = T('customMatch.createBlockedTitle', 'Création impossible');

    const text = document.createElement('p');
    text.className = 'cm-popup-text';
    text.textContent = message;

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = T('common.close', 'Fermer');
    close.addEventListener('click', closeBlockedPopup);

    popup.appendChild(title);
    popup.appendChild(text);
    popup.appendChild(close);
    backdrop.appendChild(popup);
    backdrop.addEventListener('click', function (event) {
      if (event.target === backdrop) closeBlockedPopup();
    });
    document.body.appendChild(backdrop);
    blockedPopup = backdrop;
    close.focus();
  }

  function setText(id, message, isError) {
    const node = $(id);
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('is-error', Boolean(isError));
  }

  function copy(text) {
    if (!navigator.clipboard) return Promise.reject(new Error('no clipboard'));
    return navigator.clipboard.writeText(text);
  }

  // ── Profil public ──────────────────────────────────────────
  async function checkProfile() {
    if (typeof PokefeetCloudProfile === 'undefined') {
      profileOk = false;
      profileIssue = 'unsupported';
      updateProfileUi();
      return;
    }
    const own = await PokefeetCloudProfile.getOwn();
    if (!own.ok && own.code === 'network') {
      profileOk = false;
      profileIssue = 'network';
      setText('cmGate', (typeof PokefeetCloud !== 'undefined' && PokefeetCloud.networkError)
        ? PokefeetCloud.networkError()
        : T('match.serverError', 'Serveur injoignable.'), true);
      updateProfileUi();
      return;
    }
    profileOk = Boolean(own.ok && own.exists);
    profileIssue = profileOk ? '' : 'missing';
    nickname = (own.ok && own.pseudo) || '';
    updateProfileUi();
  }

  // Crée le compte en ligne au moment de l'action, puis relit le profil.
  async function ensureAccount(reason) {
    if (profileOk) return true;
    if (typeof PokefeetOnlineAccount === 'undefined') return false;
    const ok = await PokefeetOnlineAccount.ensure(reason);
    if (!ok) return false;
    await checkProfile();
    return profileOk;
  }

  // En mode défini, le créateur a choisi la liste : il ne joue pas son match.
  function creatorCannotPlay() {
    return Boolean(current && current.mode === 'defined' && current.created_by_you);
  }

  function updateProfileUi() {
    const gate = $('cmGate');
    if (gate) {
      const blocked = creatorCannotPlay();
      gate.hidden = profileOk && !blocked;
      gate.textContent = blocked
        ? T('customMatch.creatorCannotPlay',
          'Match défini : en tant que créateur, vous ne pouvez pas y participer. Partagez le code.')
        : T('customMatch.needProfile',
          'Envoyez votre profil en ligne (depuis votre profil) pour créer ou jouer un match privé.');
    }
    // Le bouton ne sert qu'à un joueur sans profil : le gate explique le reste.
    const createAccount = $('cmCreateAccount');
    if (createAccount) createAccount.hidden = profileOk;
    setStartEnabled();
    setCreateEnabled();
  }

  // ── Scoreboard ─────────────────────────────────────────────
  function renderBoard(entries) {
    const body = $('cmBoardBody');
    if (!body) return;
    body.textContent = '';
    if (!entries.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 4;
      cell.className = 'match-empty';
      cell.textContent = T('customMatch.boardEmpty', 'Aucun score enregistré pour ce match.');
      row.appendChild(cell);
      body.appendChild(row);
      return;
    }
    entries.forEach(function (entry, position) {
      const row = document.createElement('tr');
      if (entry.pseudo === nickname) row.className = 'is-me';
      [String(position + 1), entry.pseudo, formatScore(entry.score), String(entry.found)].forEach(function (value) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      });
      body.appendChild(row);
    });
  }

  async function refreshBoard() {
    if (!code || typeof PokefeetCloudMatch === 'undefined') return;
    setText('cmBoardStatus', T('match.loading', 'Chargement…'));
    const response = await PokefeetCloudMatch.getPrivate(code);
    if (!response.ok) {
      setText('cmBoardStatus', T('match.boardError', 'Scoreboard indisponible : {msg}')
        .replace('{msg}', response.error || response.code || ''), true);
      return;
    }
    current = response;
    setText('cmBoardStatus', '');
    renderBoard(response.entries || []);
    updateProfileUi();
    updateCountdown();
  }

  // ── Création ───────────────────────────────────────────────
  function setCreateEnabled() {
    const button = $('cmCreateBtn');
    if (button) button.disabled = !profileOk;
  }

  function readMode() {
    const checked = document.querySelector('input[name="cmMode"]:checked');
    return checked ? checked.value : 'random';
  }

  function readCount() {
    const input = $('cmCount');
    const parsed = input ? Number(input.value) : NaN;
    const max = maxCount();
    if (!Number.isInteger(parsed) || parsed < 1) return Math.min(1, max);
    return Math.min(parsed, max);
  }

  function applyMode() {
    const defined = readMode() === 'defined';
    if ($('cmPickField')) $('cmPickField').hidden = !defined;
    if (defined && picker.length > readCount()) picker = picker.slice(0, readCount());
    if (!defined) picker = [];
    renderPicker();
  }

  function renderPicker() {
    const host = $('cmPickList');
    if (!host) return;
    host.textContent = '';
    picker.forEach(function (id, position) {
      const pokemon = byIndex.get(String(id));
      const item = document.createElement('li');
      item.className = 'cm-pick-item';
      const label = document.createElement('span');
      label.textContent = (position + 1) + '. ' + (pokemon ? pokemonName(pokemon) : id);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'cm-pick-remove';
      remove.textContent = '✕';
      remove.setAttribute('aria-label', T('customMatch.remove', 'Retirer'));
      remove.addEventListener('click', function () {
        picker.splice(position, 1);
        renderPicker();
      });
      item.appendChild(label);
      item.appendChild(remove);
      host.appendChild(item);
    });
    const count = readCount();
    setText('cmPickStatus', T('customMatch.pickedCount', '{picked}/{count} Pokémon choisis')
      .replace('{picked}', picker.length)
      .replace('{count}', count));
  }

  function addPicked(name) {
    const value = String(name || '').trim();
    if (!value) return;
    const pokemon = findPokemon(value);
    if (!pokemon) {
      notify(T('daily.invalidName', 'Nom invalide'), 'fail');
      return;
    }
    const id = String(pokemon.Index);
    if (picker.indexOf(id) !== -1) {
      notify(T('customMatch.alreadyPicked', 'Déjà dans la liste'), 'hint');
      return;
    }
    if (picker.length >= readCount()) {
      notify(T('customMatch.pickLimit', 'Maximum {count} Pokémon')
        .replace('{count}', readCount()), 'fail');
      return;
    }
    picker.push(id);
    if ($('cmPickInput')) $('cmPickInput').value = '';
    renderPicker();
  }

  // Réserve d'un match aléatoire : le catalogue disponible aujourd'hui. Le
  // Worker y tire la liste, le navigateur du créateur ne la connaît donc pas.
  function catalogue() {
    let pool = pokemons;
    if (typeof PokemonVersions !== 'undefined') {
      try {
        const available = PokemonVersions.getAvailablePokemons(pokemons, todayStr());
        if (available.length) pool = available;
      } catch (e) { /* toutes les données disponibles */ }
    }
    const ids = [];
    const seen = new Set();
    pool.forEach(function (pokemon) {
      const id = String(pokemon.Index);
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    });
    return ids;
  }

  function durationHours() {
    const durations = options().durationHours;
    const slider = $('cmDuration');
    const position = slider ? Number(slider.value) : 0;
    return durations[Math.max(0, Math.min(durations.length - 1, position))] || 24;
  }

  function updateDurationLabel() {
    const hours = durationHours();
    const days = hours % 24 === 0;
    const amount = days ? hours / 24 : hours;
    const key = days
      ? (amount === 1 ? 'customMatch.dayOne' : 'customMatch.dayMany')
      : (amount === 1 ? 'customMatch.hourOne' : 'customMatch.hourMany');
    const label = T(key, '{n}').replace('{n}', amount);
    if ($('cmDurationLabel')) $('cmDurationLabel').textContent = label;
  }

  async function createMatch() {
    if (!profileOk && !(await ensureAccount('match'))) {
      setText('cmCreateStatus', T('customMatch.needProfile',
        'Envoyez votre profil en ligne pour créer ou jouer un match privé.'), true);
      return;
    }
    const mode = readMode();
    const count = readCount();
    const payload = { mode: mode, hours: durationHours() };
    if (mode === 'defined') {
      if (picker.length !== count) {
        setText('cmCreateStatus', T('customMatch.pickMismatch',
          'Choisissez exactement {count} Pokémon pour ce match.')
          .replace('{count}', count), true);
        return;
      }
      payload.pokemons = picker.slice();
    } else {
      payload.pool = catalogue();
      payload.count = count;
      if (!payload.pool.length) {
        setText('cmCreateStatus', T('customMatch.noPokemon', 'Pokémon indisponibles.'), true);
        return;
      }
    }

    const button = $('cmCreateBtn');
    creating = true;
    if (button) button.disabled = true;
    setText('cmCreateStatus', T('customMatch.creating', 'Création du match…'));
    const response = await PokefeetCloudMatch.createPrivate(payload);
    creating = false;
    if (button) button.disabled = !profileOk;
    if (!response.ok) {
      setText('cmCreateStatus', T('customMatch.createError', 'Création impossible : {msg}')
        .replace('{msg}', response.error || response.code || ''), true);
      return;
    }

    code = response.code;
    const defined = response.mode === 'defined';
    if ($('cmCodeValue')) $('cmCodeValue').textContent = code;
    if ($('cmCodeEnds')) $('cmCodeEnds').textContent = formatDate(response.ends_at);
    if ($('cmPlayLink')) {
      $('cmPlayLink').hidden = defined;
      $('cmPlayLink').href = 'match.html?code=' + encodeURIComponent(code);
    }
    if ($('cmCreatorNote')) $('cmCreatorNote').hidden = !defined;
    setText('cmCreateStatus', '');
    setText('cmCopyStatus', '');
    showPanel('cmCodeBox');
  }

  function matchUrl() {
    if (!code) return '';
    return new URL('match.html?code=' + encodeURIComponent(code), window.location.href).href;
  }

  // ── Rejoindre ──────────────────────────────────────────────
  function joinFromInput() {
    const input = $('cmCode');
    const value = (input ? input.value : '').trim().toUpperCase().replace(/\s+/g, '');
    if (!value) {
      setText('cmJoinStatus', T('customMatch.codeRequired', 'Saisissez le code d’un match.'), true);
      return;
    }
    window.location.href = 'match.html?code=' + encodeURIComponent(value);
  }

  function showOver() {
    const info = $('cmOverInfo');
    if (info && current) {
      info.textContent = T('customMatch.overInfo',
        'Le match de {name} ({count} Pokémon) a fermé le {date}. Seul son scoreboard reste lisible.')
        .replace('{name}', current.initiator || '—')
        .replace('{count}', current.pokemon_count)
        .replace('{date}', formatDate(current.ends_at));
    }
    setHeaderVisible(false);
    showPanel('cmOver');
    setBoardVisible(true);
  }

  function showLobby() {
    if (!current) return;
    if ($('cmLobbyInfo')) {
      $('cmLobbyInfo').textContent = T('customMatch.lobbyInfo',
        'Match de {name} · {count} Pokémon · {seconds} s par Pokémon')
        .replace('{name}', current.initiator || '—')
        .replace('{count}', current.pokemon_count)
        .replace('{seconds}', Number(scoring().roundSeconds) || SCORING.roundSeconds);
    }
    if ($('cmBoardCode')) $('cmBoardCode').textContent = code;
    setText('cmStartStatus', '');
    updateProfileUi();
    updateCountdown();
    setHeaderVisible(false);
    showPanel('cmLobby');
    setBoardVisible(true);
  }

  function updateCountdown() {
    const node = $('cmCountdown');
    if (!node || !current) return;
    const left = new Date(current.ends_at).getTime() - Date.now();
    node.textContent = formatDuration(left);
    if (left > 0) return;
    if (!started) {
      current.ended = true;
      setStartEnabled();
      if ($('cmLobby') && !$('cmLobby').hidden) showOver();
    }
  }

  function startCountdown() {
    clearInterval(countdownId);
    countdownId = setInterval(updateCountdown, 1000);
  }

  function setStartEnabled() {
    const button = $('cmStart');
    if (!button) return;
    const playable = Boolean(current) && !current.ended && !creatorCannotPlay() &&
      Number(current.pokemon_count) > 0;
    button.disabled = !(profileOk && playable);
  }

  // ── Partie ─────────────────────────────────────────────────
  function resolveList(ids) {
    return (ids || [])
      .map(function (id) { return byIndex.get(String(id)); })
      .filter(Boolean);
  }

  function renderDots() {
    const host = $('cmDots');
    if (!host) return;
    host.textContent = '';
    for (let i = 0; i < list.length; i++) {
      const dot = document.createElement('div');
      dot.className = 'round-dot';
      host.appendChild(dot);
    }
  }

  function markDot(position, state) {
    const dot = $('cmDots') ? $('cmDots').children[position] : null;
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
    const total = Math.max(1, Number(scoring().roundSeconds) || SCORING.roundSeconds);
    const value = Number(scoring().perfectWindowSeconds);
    if (!Number.isFinite(value) || value < 0) return Math.min(SCORING.perfectWindowSeconds, total);
    return Math.min(value, total);
  }

  function inPerfectWindow(left) {
    if (wrongGuesses.length) return false;
    const total = Math.max(1, Number(scoring().roundSeconds) || SCORING.roundSeconds);
    return left >= total - perfectWindow();
  }

  function updateScore() {
    if ($('cmScore')) $('cmScore').textContent = formatScore(totalScore());
  }

  function updateTimer() {
    const left = remainingSeconds();
    const total = Math.max(1, Number(scoring().roundSeconds) || SCORING.roundSeconds);
    if ($('cmTimer')) $('cmTimer').textContent = String(Math.ceil(left));
    if ($('cmTimerFill')) $('cmTimerFill').style.width = Math.max(0, Math.min(100, left / total * 100)) + '%';
    if ($('cmPotential')) {
      const pointsPerSecond = Number(scoring().pointsPerSecond) || 0;
      const points = inPerfectWindow(left) ? total * pointsPerSecond : left * pointsPerSecond;
      $('cmPotential').textContent = '+' + formatScore(points) + ' ' +
        T('daily.pointsReward', 'points');
    }
  }

  function tick() {
    updateTimer();
    if (remainingSeconds() <= 0) endRound(false);
  }

  function addHint(text) {
    const host = $('cmHints');
    if (!host) return;
    const item = document.createElement('li');
    item.textContent = text;
    host.appendChild(item);
  }

  function typeLabel(type) {
    return T('types.' + String(type || '').toLowerCase(), type);
  }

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
    const node = $('cmFailed');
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
    if (!input) return;
    input.classList.remove('shake');
    void input.offsetWidth;
    input.classList.add('shake');
    setTimeout(function () { input.classList.remove('shake'); }, 500);
  }

  function startRound() {
    if (index >= list.length) { finish(); return; }
    const pokemon = list[index];
    busy = false;
    wrongGuesses = [];
    hintsShown = 0;
    const answer = $('cmAnswer');
    if (answer) { answer.hidden = true; answer.textContent = ''; }
    if ($('cmFailed')) { $('cmFailed').classList.add('hidden'); $('cmFailed').textContent = ''; }
    if ($('cmHints')) $('cmHints').textContent = '';
    if ($('cmImg')) $('cmImg').src = pokemon.Image || pokemon.FullImage || '';
    const input = $('cmInput');
    if (input) { input.value = ''; input.disabled = false; input.focus(); }
    if ($('cmSubmit')) $('cmSubmit').disabled = false;
    if ($('cmDots') && $('cmDots').children[index]) {
      $('cmDots').children[index].classList.add('active');
    }
    deadline = Date.now() + (Number(scoring().roundSeconds) || SCORING.roundSeconds) * 1000;
    updateTimer();
    clearInterval(timerId);
    timerId = setInterval(tick, 100);
  }

  function showAnswer(pokemon, found, result) {
    if ($('cmImg') && pokemon.FullImage) $('cmImg').src = pokemon.FullImage;
    const answer = $('cmAnswer');
    if (!answer) return;
    answer.hidden = false;
    answer.textContent = found
      ? T('match.foundLine', 'Trouvé en {seconds} s : +{score} points')
        .replace('{seconds}', formatScore(result.timeLeft))
        .replace('{score}', formatScore(result.score))
      : T('match.answerWas', 'La réponse était {name}')
        .replace('{name}', pokemonName(pokemon));
  }

  function endRound(found) {
    if (busy || finished) return;
    busy = true;
    clearInterval(timerId);
    timerId = null;
    const left = found ? remainingSeconds() : 0;
    const total = Math.max(1, Number(scoring().roundSeconds) || SCORING.roundSeconds);
    const pointsPerSecond = Number(scoring().pointsPerSecond) || 0;
    const perfect = found && inPerfectWindow(left);
    const score = found ? round2((perfect ? total : left) * pointsPerSecond) : 0;
    const pokemon = list[index];
    const result = { index: index, timeLeft: round2(left), score: score, found: found };
    results.push(result);
    updateScore();
    markDot(index, found ? 'completed' : 'failed');
    if ($('cmInput')) $('cmInput').disabled = true;
    if ($('cmSubmit')) $('cmSubmit').disabled = true;
    showAnswer(pokemon, found, result);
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
    const input = $('cmInput');
    const value = input ? input.value.trim() : '';
    if (!value) return;
    const currentPokemon = list[index];
    if (currentPokemon && currentPokemon.matchesName(value)) {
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
    const revealed = showHint(currentPokemon);
    const penalty = revealed
      ? Number(scoring().hintPenaltySeconds) || 0
      : Number(scoring().extraPenaltySeconds) || 0;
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

  // Un match terminé ne se rejoue pas depuis la page : le scoreboard reste
  // consultable, la relance passe par un rechargement de match.html.
  async function start() {
    if (finished || !current || creatorCannotPlay() || started || starting) return;
    if (!(await ensureAccount('match'))) {
      setText('cmStartStatus', T('customMatch.needProfile',
        'Envoyez votre profil en ligne pour créer ou jouer un match privé.'), true);
      return;
    }
    starting = true;
    const button = $('cmStart');
    if (button) button.disabled = true;
    setText('cmStartStatus', T('match.loading', 'Chargement…'));
    // La liste n'arrive qu'ici : c'est le Worker qui l'a tirée à la création.
    let response;
    try {
      response = await PokefeetCloudMatch.startPrivate(code);
    } finally {
      starting = false;
    }
    if (!response.ok) {
      if (response.code === 'match_over') {
        current.ended = true;
        showOver();
        return;
      }
      setText('cmStartStatus', T('customMatch.startError', 'Démarrage impossible : {msg}')
        .replace('{msg}', response.error || response.code || ''), true);
      setStartEnabled();
      return;
    }
    list = resolveList(response.pokemons);
    if (!list.length) {
      setText('cmStartStatus', '');
      notify(T('customMatch.noPokemon', 'Pokémon indisponibles.'), 'fail');
      setStartEnabled();
      return;
    }
    setText('cmStartStatus', '');
    started = true;
    busy = false;
    index = 0;
    results = [];
    wrongGuesses = [];
    hintsShown = 0;
    clearInterval(timerId);
    timerId = null;
    setBoardVisible(false);
    setHeaderVisible(true);
    showPanel('cmGame');
    renderDots();
    updateScore();
    startRound();
  }

  function finish() {
    finished = true;
    started = false;
    busy = true;
    clearInterval(timerId);
    timerId = null;
    const total = round2(totalScore());
    const foundCount = results.filter(function (result) { return result.found; }).length;
    const bestRound = results.reduce(function (best, result) { return Math.max(best, result.score); }, 0);
    if ($('cmTotal')) $('cmTotal').textContent = formatScore(total);
    if ($('cmFound')) {
      $('cmFound').textContent = T('match.foundOf', '{found}/{count} trouvés')
        .replace('{found}', foundCount)
        .replace('{count}', list.length);
    }
    if ($('cmBestRound')) $('cmBestRound').textContent = formatScore(bestRound);
    setHeaderVisible(false);
    showPanel('cmDone');
    setBoardVisible(true);
    notify(T('match.finished', 'Match terminé'), 'success');
    saveResult(total, foundCount);
    if (typeof PokefeetCloudAutoSave !== 'undefined') PokefeetCloudAutoSave.afterGame('match');
  }

  async function saveResult(total, foundCount) {
    if (typeof PokefeetCloudMatch === 'undefined' || !code) return;
    setText('cmSaveStatus', T('match.saving', 'Envoi des scores…'));
    const response = await PokefeetCloudMatch.savePrivateResult(code, { score: total, found: foundCount });
    if (response.ok) {
      setText('cmSaveStatus', T('match.saved', 'Scores envoyés.'));
      if ($('cmResend')) $('cmResend').hidden = true;
    } else if (response.code === 'match_over') {
      setText('cmSaveStatus', T('customMatch.overSave',
        'Ce match a fermé : votre score ne peut plus être enregistré.'), true);
    } else {
      setText('cmSaveStatus', T('customMatch.saveError', 'Scores non envoyés — réessayez.'), true);
      if ($('cmResend')) $('cmResend').hidden = false;
    }
    await refreshBoard();
  }

  // ── Ouverture d'un match ───────────────────────────────────
  async function openMatch(matchCode) {
    code = matchCode;
    showPanel('cmChoose');
    setText('cmJoinStatus', T('match.loading', 'Chargement…'));
    const response = await PokefeetCloudMatch.getPrivate(code);
    if (!response.ok) {
      const message = response.code === 'network'
        ? ((typeof PokefeetCloud !== 'undefined' && PokefeetCloud.networkError)
          ? PokefeetCloud.networkError()
          : T('match.serverError', 'Serveur injoignable.'))
        : T('customMatch.joinError', 'Match introuvable : vérifiez le code.');
      setText('cmJoinStatus', message, true);
      return;
    }
    current = response;
    if ($('cmBoardCode')) $('cmBoardCode').textContent = code;
    renderBoard(response.entries || []);
    setText('cmBoardStatus', '');
    if (response.ended) {
      showOver();
      return;
    }
    await checkProfile();
    showLobby();
    startCountdown();
  }

  function openCreate() {
    if ($('cmDuration')) {
      const durations = options().durationHours;
      $('cmDuration').max = String(durations.length - 1);
      const position = durations.indexOf(options().defaultDurationHours);
      $('cmDuration').value = String(position >= 0 ? position : 0);
    }
    if ($('cmCount')) $('cmCount').value = String(options().defaultPokemonCount);
    picker = [];
    updateDurationLabel();
    applyMode();
    renderPicker();
    setText('cmCreateStatus', '');
    showPanel('cmCreate');
    updateProfileUi();
  }

  // ── Liaisons ───────────────────────────────────────────────
  function bind() {
    if ($('cmShowCreate')) $('cmShowCreate').addEventListener('click', openCreate);
    if ($('cmShowJoin')) {
      $('cmShowJoin').addEventListener('click', function () {
        if ($('cmJoinForm')) $('cmJoinForm').hidden = false;
        if ($('cmCode')) $('cmCode').focus();
      });
    }
    if ($('cmJoinForm')) {
      $('cmJoinForm').addEventListener('submit', function (event) {
        event.preventDefault();
        joinFromInput();
      });
    }
    if ($('cmCreateBack')) $('cmCreateBack').addEventListener('click', function () { showPanel('cmChoose'); });
    document.querySelectorAll('input[name="cmMode"]').forEach(function (radio) {
      radio.addEventListener('change', applyMode);
    });
    if ($('cmCount')) {
      $('cmCount').addEventListener('input', function () {
        const max = maxCount();
        const value = Number($('cmCount').value);
        if (Number.isFinite(value) && value > max) $('cmCount').value = String(max);
        if (readMode() === 'defined' && picker.length > readCount()) picker = picker.slice(0, readCount());
        renderPicker();
      });
    }
    if ($('cmDuration')) $('cmDuration').addEventListener('input', updateDurationLabel);
    if ($('cmPickAdd')) {
      $('cmPickAdd').addEventListener('click', function () {
        addPicked($('cmPickInput') ? $('cmPickInput').value : '');
      });
    }
    if ($('cmCreateBtn')) $('cmCreateBtn').addEventListener('click', createMatch);
    if ($('cmCreateAccount')) {
      $('cmCreateAccount').addEventListener('click', function () {
        ensureAccount('match');
      });
    }
    // Bouton inactif : le clic est capté par le conteneur, qui donne la raison.
    const createBtn = $('cmCreateBtn');
    if (createBtn && createBtn.parentElement) {
      createBtn.parentElement.addEventListener('click', function () {
        if (!createBtn.disabled) return;
        if (!profileOk && profileIssue === 'missing' && typeof PokefeetOnlineAccount !== 'undefined') {
          ensureAccount('match').then(function (ok) {
            if (!ok) showCreateBlocked(createBlockedReason());
          });
          return;
        }
        showCreateBlocked(createBlockedReason());
      });
    }
    if ($('cmCopyCode')) {
      $('cmCopyCode').addEventListener('click', function () {
        copy(code).then(function () {
          setText('cmCopyStatus', T('daily.copied', 'Copié dans le presse-papier'));
        }, function () {
          setText('cmCopyStatus', T('daily.copyFail', 'Impossible de copier'), true);
        });
      });
    }
    if ($('cmCopyUrl')) {
      $('cmCopyUrl').addEventListener('click', function () {
        copy(matchUrl()).then(function () {
          setText('cmCopyStatus', T('daily.copied', 'Copié dans le presse-papier'));
        }, function () {
          setText('cmCopyStatus', T('daily.copyFail', 'Impossible de copier'), true);
        });
      });
    }
    if ($('cmStart')) $('cmStart').addEventListener('click', start);
    if ($('cmSubmit')) $('cmSubmit').addEventListener('click', submitGuess);
    if ($('cmSkip')) $('cmSkip').addEventListener('click', skipRound);
    if ($('cmRefresh')) $('cmRefresh').addEventListener('click', refreshBoard);
    if ($('cmResend')) {
      $('cmResend').addEventListener('click', function () {
        if ($('cmResend')) $('cmResend').hidden = true;
        saveResult(round2(totalScore()), results.filter(function (result) { return result.found; }).length);
      });
    }
    if (typeof PokefeetAutocomplete !== 'undefined') {
      PokefeetAutocomplete.attach({
        input: $('cmInput'),
        getPokemons: function () { return pokemons; },
        onPick: submitGuess,
        onSubmit: submitGuess
      });
      PokefeetAutocomplete.attach({
        input: $('cmPickInput'),
        getPokemons: function () { return pokemons; },
        onPick: addPicked,
        onSubmit: function () { addPicked($('cmPickInput') ? $('cmPickInput').value : ''); }
      });
    }
  }

  // ── Initialisation ─────────────────────────────────────────
  async function init() {
    if (typeof document === 'undefined' || !$('cmChoose')) return;
    bind();
    // Le choix s'affiche tout de suite : charger la configuration et les
    // Pokémon ne doit pas retarder le premier clic.
    showPanel('cmChoose');
    setBoardVisible(false);
    if (typeof AppConfig !== 'undefined') {
      try { await AppConfig.load(); } catch (e) { /* valeurs par défaut */ }
    }
    try {
      await PokemonVersions.load();
      pokemons = await PokemonFiles.load();
      byIndex = new Map(pokemons.map(function (pokemon) { return [String(pokemon.Index), pokemon]; }));
    } catch (error) {
      console.error('[PrivateMatch] Pokémon illisibles :', error);
    }

    const params = new URLSearchParams(window.location.search);
    const requested = (params.get('code') || '').trim().toUpperCase();
    if (requested) {
      await openMatch(requested);
    } else {
      await checkProfile();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
