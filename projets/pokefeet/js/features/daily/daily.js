// daily.js
// Mode "Daily" : 5 Pokémon identiques pour tout le monde chaque jour (seed = date)
// Dépend de pokemon.js (classe Pokemon + matchesName)

const Daily = (function () {
  // config
  const COUNT = 5;
  const maxAttempts = 5; // 0..4 attempts allowed, 5th fail = complete fail
  const PASSWORD_HASH = '19768d6a62452099c450e0e7d1ba4be25597c2669dcab5fea88fe73ae74ca39e';
  const sha256hex = async (str) => {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  };

  // state
  let pokemons = [];
  let dailyList = []; // array of Pokemon objects (5)
  let index = 0; // current position 0..4
  let attempts = 0; // attempts for current pokemon (0 = first try)
  let score = 0;
  let results = []; // for each of 5: { outcome: 'win'|'fail', attempts: n }
  let wrongGuessesPerSlot = [];
  let busy = false; // verrou pendant les transitions de round

  // DOM
  const img = () => document.getElementById('dailyImg');
  const input = () => document.getElementById('dailyInput');
  const hintsList = document.getElementById('dailyHints');
  const revealDiv = document.getElementById('dailyReveal');
  const dGen = document.getElementById('dGen');
  const dIdx = document.getElementById('dIndex');
  const dT1 = document.getElementById('dT1');
  const dT2 = document.getElementById('dT2');
  const scoreEl = document.getElementById('dailyScore');
  const dropdown = document.getElementById('namesDropdown');
  let dropdownActive = -1;
  const notif = document.getElementById('notifications');
  const afterDone = document.getElementById('afterDone');
  const shareArea = document.getElementById('shareTextArea');
  const failedEl = document.getElementById('dailyFailedAttempts');
  const attemptGaugeEl = document.getElementById('attemptGauge');
  const gaugeFillEl = attemptGaugeEl ? attemptGaugeEl.querySelector('.gauge-fill') : null;
  const gaugeLabelEl = attemptGaugeEl ? attemptGaugeEl.querySelector('.gauge-label') : null;

  // cookie helpers
  function setCookie(name, value, days = 3650) {
    const d = new Date();
    d.setTime(d.getTime() + days * 24 * 60 * 60 * 1000);
    document.cookie = `${name}=${encodeURIComponent(value)};expires=${d.toUTCString()};path=/`;
  }
  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }

  // deterministic RNG from seed (Mulberry32)
  function mulberry32(a) {
    return function() {
      let t = a += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // Get the date from URL parameter or use provided date or today
  let overrideDate = null;
  let sessionDate = null; // date captured at the start of the daily session (prevents midnight rollover)
  function getDateFromURL() {
    const params = new URLSearchParams(window.location.search);
    const dateParam = params.get('date');
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      // Check if the date is not after today
      const today = new Date();
      const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      if (dateParam > todayStr) {
        // Show error and prevent playing future dailies
        const futureMsg = Translator.get('daily.futureDaily', 'Impossible de jouer un daily du futur');
        alert(futureMsg);
        window.location.href = window.location.pathname;
        return null;
      }
      return dateParam;
    }
    return null;
  }
  
  // seed based on date YYYY-MM-DD
  function dateSeedStr(d = new Date()) {
    // If we have an override date (from URL), use it
    if (overrideDate) {
      return overrideDate;
    }
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function stringToSeed(s) {
    // simple hash to 32-bit int
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(31, h) + s.charCodeAt(i) | 0;
    }
    return h >>> 0;
  }

  // shuffle deterministic
  function shuffleArrayWithSeed(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // UI helpers
  function showNotification(message, type = 'info') {
    if (typeof PokefeetFX !== 'undefined') {
      if (!PokefeetFX.notificationsEnabled()) return;
      PokefeetFX.notificationSound(type);
    }
    const n = document.createElement('div');
    n.className = 'notification';
    n.textContent = message;
    if (type === 'fail') n.style.background = '#491111';
    if (type === 'hint') n.style.background = '#334155';
    notif.appendChild(n);
    setTimeout(() => {
      n.style.opacity = 0;
      try { notif.removeChild(n); } catch (e) {}
    }, 1600);
  }

  function closeDropdown() {
    dropdown.innerHTML = '';
    dropdown.classList.add('hidden');
    dropdownActive = -1;
  }

  function navigateDropdown(dir) {
    const items = dropdown.querySelectorAll('.autocomplete-item');
    if (!items.length) return;
    items[dropdownActive]?.classList.remove('active');
    dropdownActive = (dropdownActive + dir + items.length) % items.length;
    items[dropdownActive].classList.add('active');
    items[dropdownActive].scrollIntoView({ block: 'nearest' });
  }

  function updateProgressUI() {
    for (let i = 0; i < COUNT; i++) {
      const dot = document.getElementById('round-dot-' + i);
      if (!dot) continue;
      dot.classList.remove('completed', 'imperfect', 'active', 'failed');
      if (i < index) {
        const res = results[i];
        if (res && res.outcome === 'win') {
          dot.classList.add(res.attempts === 0 ? 'completed' : 'imperfect');
        } else {
          dot.classList.add('failed');
        }
      } else if (i === index && index < COUNT) {
        dot.classList.add('active');
      }
    }
    scoreEl.textContent = score;
  }

  function clearHints() {
    hintsList.innerHTML = '';
  }

  function addHint(text) {
    const li = document.createElement('li');
    li.textContent = text;
    hintsList.appendChild(li);
  }

  function addHintHTML(html) {
    const li = document.createElement('li');
    li.innerHTML = html;
    hintsList.appendChild(li);
  }

  // --- Rechargement automatique des images ---
  // GitHub sert parfois les images en échec de chargement (blanc/inexistant) :
  // au lieu de forcer le joueur à rafraîchir, on retente le chargement 1 s plus tard.
  const MAX_IMG_RETRIES = 10;        // tentatives de renvoi après le premier échec
  const IMG_RETRY_DELAY_MS = 1000;  // délai avant de retenter (en millisecondes)
  let imgRetryCount = 0;
  let imgRetryTimer = null;

  function loadImageWithRetry(el, src) {
    if (!el) return;
    src = src || '';
    // chaque nouvelle image réinitialise le compteur et le timer en attente
    imgRetryCount = 0;
    if (imgRetryTimer) { clearTimeout(imgRetryTimer); imgRetryTimer = null; }
    el.onerror = null;
    el.onabort = null;
    el.src = src;
    if (!src) return; // pas de src → rien à retenter
    const retryHandler = function () {
      // garde-fou : on ne boucle jamais indéfiniment
      if (imgRetryCount >= MAX_IMG_RETRIES) { el.onerror = null; el.onabort = null; return; }
      imgRetryCount++;
      const srcToRetry = src;
      imgRetryTimer = setTimeout(function () {
        imgRetryTimer = null;
        // l'image affichée a changé entre-temps (nouveau round) → on n'écrase pas
        if (el.getAttribute('src') !== srcToRetry) return;
        el.src = srcToRetry; // recharge la même image
      }, IMG_RETRY_DELAY_MS);
    };
    el.onerror = retryHandler;
    el.onabort = retryHandler;
  }

  // --- Popup de révélation (Pokémon non trouvé) ---
  // Retente le chargement d'une image de la popup sans état partagé entre les deux images.
  function loadPopupImage(el, src) {
    if (!el) return;
    el.onerror = null;
    if (!src) { el.removeAttribute('src'); return; }
    let tries = 0;
    el.src = src;
    el.onerror = function () {
      if (tries >= MAX_IMG_RETRIES) { el.onerror = null; return; }
      tries++;
      const srcToRetry = src;
      setTimeout(function () {
        if (el.getAttribute('src') !== srcToRetry) return;
        el.src = srcToRetry;
      }, IMG_RETRY_DELAY_MS);
    };
  }

  function getDisplayName(p) {
    const lang = typeof Translator !== 'undefined' ? Translator.getLanguage() : 'fr';
    return (lang === 'fr' ? (p.NameFR || p.NameEN) : (p.NameEN || p.NameFR)) || '?';
  }

  // Indices affichés dans la popup : mêmes informations que le panneau latéral.
  function buildHintsHtml(p) {
    const t1 = p.Type1 || '';
    const t2 = p.Type2 || '';
    const typeBadge = (t) => `<span class="type-badge t-${t.toLowerCase()}">${Translator.get('types.' + t.toLowerCase(), t)}</span>`;
    let typeHint = `${Translator.get('daily.types', 'Type(s)')} : ${t1 ? typeBadge(t1) : 'N/A'}`;
    if (t2) typeHint += ` ${typeBadge(t2)}`;
    return [
      typeHint,
      `${Translator.get('daily.index', 'Index')} : ${p.Index} (${Translator.get('daily.generation', 'Génération')} ${p.Generation})`,
      `${Translator.get('daily.eggGroups', "Groupes d'oeuf")} : ${p.getEggGroupsDisplay()}`,
      `${Translator.get('daily.category', 'Catégorie')} : ${p.getCategoryDisplay()}`
    ];
  }

  function renderFailPopupHints(p) {
    const hintsEl = document.getElementById('dailyFailHints');
    if (!hintsEl) return;
    hintsEl.innerHTML = '';
    buildHintsHtml(p).forEach(line => {
      const li = document.createElement('li');
      li.innerHTML = line;
      hintsEl.appendChild(li);
    });
  }

  // Instant où la popup a été affichée : empêche qu'une touche Entrée déjà enfoncée
  // (celle qui vient de valider l'essai fatal) ne referme la popup instantanément.
  let failPopupShownAt = 0;
  // true quand la popup est ouverte depuis une image du résumé (simple consultation) :
  // on n'y annonce aucune défaite et le bouton se contente de fermer.
  let failPopupInfoOnly = false;

  // Affiche quel Pokémon c'était (full sprite + image du pied).
  // options.infoOnly : consultation depuis le résumé de fin (pas de « La réponse était »).
  function showFailPopup(p, options) {
    if (!p) return;
    const popup = document.getElementById('dailyFailPopup');
    if (!popup) return;
    const infoOnly = !!(options && options.infoOnly);
    failPopupInfoOnly = infoOnly;
    const titleEl = document.getElementById('dailyFailTitle');
    if (titleEl) titleEl.classList.toggle('hidden', infoOnly);
    popup.setAttribute('aria-labelledby', infoOnly ? 'dailyFailName' : 'dailyFailTitle');
    const name = getDisplayName(p);
    const nameEl = document.getElementById('dailyFailName');
    if (nameEl) nameEl.textContent = name;
    const fullImg = document.getElementById('dailyFailFullImg');
    const footImg = document.getElementById('dailyFailFootImg');
    if (fullImg) fullImg.alt = name;
    if (footImg) footImg.alt = name;
    loadPopupImage(fullImg, p.FullImage || p.Image || '');
    loadPopupImage(footImg, p.Image || p.FullImage || '');
    renderFailPopupHints(p);
    popup.classList.remove('hidden');
    failPopupShownAt = Date.now();
    // Focus différé : focaliser immédiatement ferait activer le bouton par la touche
    // Entrée en cours de traitement, ce qui fermerait la popup sans que le joueur la lise.
    const btn = document.getElementById('dailyFailConfirm');
    if (btn) {
      // En consultation, le bouton ferme simplement la popup.
      btn.setAttribute('data-i18n', infoOnly ? 'common.close' : 'daily.continue');
      btn.textContent = infoOnly
        ? Translator.get('common.close', 'Fermer')
        : Translator.get('daily.continue', 'Continuer');
    }
    if (btn) setTimeout(() => {
      if (!popup.classList.contains('hidden')) btn.focus();
    }, 80);
  }

  function hideFailPopup() {
    const popup = document.getElementById('dailyFailPopup');
    if (popup) popup.classList.add('hidden');
    failPopupInfoOnly = false;
  }

  function showReveal(p) {
    if (!p) return;
    revealDiv.classList.remove('hidden');
    dGen.textContent = p.Generation;
    dIdx.textContent = p.Index;
    dT1.textContent = p.Type1;
    dT2.textContent = p.getDisplayType2();
    const el = img();
    if (typeof PokefeetTransitions !== 'undefined') {
      PokefeetTransitions.swapImage(el, () => loadImageWithRetry(el, p.FullImage));
    } else {
      loadImageWithRetry(el, p.FullImage);
    }
  }

  function hideReveal() {
    revealDiv.classList.add('hidden');
    dGen.textContent = '';
    dIdx.textContent = '';
    dT1.textContent = '';
    dT2.textContent = '';
  }

  function showImage(src) {
    const el = img();
    if (!el) return;
    if (typeof PokefeetTransitions !== 'undefined') {
      PokefeetTransitions.swapImage(el, () => loadImageWithRetry(el, src));
    } else {
      loadImageWithRetry(el, src);
    }
  }

  function updateDailyFailedDisplay() {
    if (!failedEl) return;
    const arr = wrongGuessesPerSlot[index] || [];
    if (!arr || arr.length === 0) {
      failedEl.classList.add('hidden');
      failedEl.textContent = '';
      return;
    }
    failedEl.classList.remove('hidden');
    failedEl.textContent = Translator.get('daily.failed', 'Échecs') + ' : ' + arr.join(', ');
  }

  function updateAttemptGauge() {
    if (!gaugeFillEl || !gaugeLabelEl) return;
    // points for the NEXT correct answer given current attempts
    const pts = pointsForAttempt(attempts);
    const pct = Math.round((pts / basePoints) * 100);
    gaugeFillEl.style.height = pct + '%';
    gaugeLabelEl.textContent = (pts > 0) ? ('+' + pts) : '+0';
  }

  function hideAttemptGauge() {
    if (!attemptGaugeEl) return;
    attemptGaugeEl.style.display = 'none';
  }

  function hideGameplayElements() {
    const toHide = [
      document.querySelector('.image-gauge-row'),
      document.querySelector('.info-below'),
      document.querySelector('.guess-area'),
      document.getElementById('hints')
    ];
    toHide.forEach(el => { if (el) el.style.display = 'none'; });
  }

  function clearDailyFailedDisplay() {
    if (!failedEl) return;
    failedEl.classList.add('hidden');
    failedEl.textContent = '';
  }

  // scoring: points for attempt (same as main game)
  const basePoints = 10;
  const hintPenalty = 2;
  function pointsForAttempt(a) {
    return Math.max(basePoints - a * hintPenalty, 0);
  }

  // stocke l'objet history complet dans le cookie
  // --- IndexedDB helpers (mirror from data.js) ---
  const DB_NAME = 'PokefeetDB';
  const DB_VERSION = 4;
  const STORE_NAME = 'daily_results';
  const WEEKLY_STORE = 'weekly_results';
  let dbInstance = null;
  let idbTimedOut = false;

  function getDB() {
    return new Promise((resolve, reject) => {
      if (idbTimedOut) { reject(new Error('IDB unavailable')); return; }
      if (dbInstance) {
        resolve(dbInstance);
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        idbTimedOut = true;
        console.warn('[PokefeetDB] indexedDB.open() timed out — running without DB.');
        reject(new Error('IDB open timeout'));
      }, 5000);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onerror = () => { if (settled) return; settled = true; clearTimeout(timer); reject(req.error); };
      req.onblocked = () => {
        if (settled) return; settled = true; clearTimeout(timer);
        console.warn('[PokefeetDB] Upgrade blocked — please close other Pokefeet tabs and reload.');
        reject(new Error('IDB upgrade blocked'));
      };
      req.onsuccess = () => {
        if (settled) return; settled = true; clearTimeout(timer);
        dbInstance = req.result;
        dbInstance.addEventListener('versionchange', () => {
          dbInstance.close();
          dbInstance = null;
        });
        resolve(dbInstance);
      };
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'date' });
        }
        if (!db.objectStoreNames.contains(WEEKLY_STORE)) {
          db.createObjectStore(WEEKLY_STORE, { keyPath: 'date' });
        }
      };
    });
  }

  async function getAllDailyFromDB() {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const arr = req.result;
        const obj = {};
        arr.forEach(item => {
          const date = item.date;
          const { score, results, wrongGuesses } = item;
          obj[date] = { score, results, wrongGuesses };
        });
        resolve(obj);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function saveDailyToDB(dailyObj) {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      
      const clearReq = store.clear();
      clearReq.onsuccess = () => {
        for (const date in dailyObj) {
          if (dailyObj.hasOwnProperty(date)) {
            store.put({
              date: date,
              importedInDex: false, // default to false
              ...dailyObj[date]
            });
          }
        }
      };

      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function saveDailyCookie(historyObj) {
    try {
      await saveDailyToDB(historyObj);
    } catch (e) {
      console.error('Impossible de sauvegarder l\'historique daily', e);
    }
  }

  // renvoie l'objet history (map date -> { score, results }) ou null
  async function loadDailyCookie() {
    try {
      const data = await getAllDailyFromDB();
      if (data && typeof data === 'object' && !Array.isArray(data)) return data;
      return null;
    } catch (e) {
      console.error('Error loading daily from IndexedDB:', e);
      return null;
    }
  }
  // helper pour sauvegarder le résultat du jour dans l'historique
  async function saveResultForToday(payload) {
    const dateKey = payload.date;
    const history = await loadDailyCookie() || {};
    history[dateKey] = {
      score: payload.score,
      results: payload.results,
      wrongGuesses: payload.wrongGuesses || []
    };
    await saveDailyCookie(history);
    // Mark as imported since we just updated Dex
    try {
      await updateImportedInDex(dateKey, true);
    } catch (e) {
      console.error('[Daily] Could not update importedInDex:', e);
    }
  }

  // Update importedInDex for a daily entry
  async function updateImportedInDex(date, value) {
    console.log('[Daily] Updating importedInDex for', date, 'to', value);
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(date);
      req.onsuccess = () => {
        const entry = req.result;
        if (entry) {
          entry.importedInDex = value;
          const putReq = store.put(entry);
          putReq.onsuccess = () => {
            console.log('[Daily] Updated importedInDex for', date);
            resolve();
          };
          putReq.onerror = () => {
            console.error('[Daily] Error updating importedInDex:', putReq.error);
            reject(putReq.error);
          };
        } else {
          console.warn('[Daily] No entry found for date:', date);
          resolve();
        }
      };
      req.onerror = () => {
        console.error('[Daily] Error getting entry for update:', req.error);
        reject(req.error);
      };
    });
  }

  // build wrong guesses text section for share
  function buildWrongGuessesText(wrongGuesses) {
    if (!wrongGuesses || !wrongGuesses.length) return '';
    const lines = [];
    for (let i = 0; i < wrongGuesses.length; i++) {
      const guesses = wrongGuesses[i];
      if (guesses && guesses.length > 0) {
        const formatted = guesses.map(g => `||${g}||`).join(' ');
        lines.push(`R${i + 1} : ${formatted}`);
      }
    }
    return lines.join('\n');
  }

  // build emoji share text
  function buildShareText(resArr, dateStr, totalScore) {
    // emojis: green square = 🟩, orange = 🟧, red = 🟥
    // pour une victoire : on remplace un 🟩 par 🟧 pour chaque essai raté (attempts)
    // pour un échec : 5 rouges

    const lines = resArr.map(r => {
      if (r.outcome === 'fail') return '🟥🟥🟥🟥🟥';

      // r.outcome === 'win'
      // r.attempts représente le nombre d'essais ratés avant la réussite (0 = succès immédiat)
      const failures = Math.max(0, Math.min(5, r.attempts)); // clamp 0..5 par sécurité
      const oranges = '🟧'.repeat(failures);
      const greens = '🟩'.repeat(5 - failures);
      return oranges + greens;
    });

    const header = `Pokefeet Daily — ${dateStr} — score ${totalScore}\n`;
    return header + lines.join('\n');
  }

  // build minified emoji share text (one emoji per round, space-separated)
  function buildShareTextMini(resArr, dateStr, totalScore) {
    const emojiLine = resArr.map(r => {
      if (!r || r.outcome === 'fail') return '🟥';
      return r.attempts === 0 ? '🟩' : '🟧';
    }).join(' ');
    return `Pokefeet Daily (mini) — ${dateStr} — score ${totalScore}\n${emojiLine}`;
  }

  // Liste imposée par data/enforced_data/daily.json pour cette date, ou null
  // quand cette date est tirée au sort.
  function enforcedListFor(dateStr) {
    if (typeof EnforcedData === 'undefined') return null;
    return EnforcedData.resolve('daily', dateStr, pokemons);
  }

  // Recreate deterministic daily list for a given date (used when already played)
  function getDailyListForDate(dateStr) {
    const enforced = enforcedListFor(dateStr);
    if (enforced) return enforced;
    const available = PokemonVersions.getAvailablePokemons(pokemons, dateStr);
    const _avVer = PokemonVersions.getAvailableVersions(dateStr);
    const _vNames = (PokemonVersions.getData() || []).filter(v => _avVer.has(v.pokefeet_data_version)).map(v => v.Update_Name);
    console.log(`[Daily chargé – ${dateStr}] Pool : ${available.length} Pokémon | Versions autorisées : ${_vNames.join(', ')}`);
    const seed = stringToSeed(dateStr);
    const rng = mulberry32(seed);
    const shuffled = shuffleArrayWithSeed(available, rng);
    const list = shuffled.slice(0, Math.min(COUNT, shuffled.length));
    let cursor = 0;
    while (list.length < COUNT) {
      list.push(shuffled[cursor % shuffled.length]);
      cursor++;
    }
    return list;
  }

  function renderFullImages(list) {
    const container = document.getElementById('dailyFullImages');
    if (!container) return;
    container.innerHTML = '';
    list.forEach(p => {
      // Chaque sprite du résumé est un bouton : il rouvre la popup d'infos du Pokémon.
      const btnEl = document.createElement('button');
      btnEl.type = 'button';
      btnEl.className = 'daily-full-img-btn';
      const name = p.NameFR || p.NameEN || '';
      btnEl.setAttribute('aria-label',
        Translator.get('daily.viewPokemonInfo', 'Voir les infos de {name}').replace('{name}', name));
      const imgEl = document.createElement('img');
      imgEl.src = p.FullImage || p.Image || '';
      imgEl.alt = name;
      btnEl.appendChild(imgEl);
      btnEl.addEventListener('click', () => showFailPopup(p, { infoOnly: true }));
      container.appendChild(btnEl);
    });
  }

  // Check which pokemons are new (never found before)
  async function checkNewPokemons() {
    const newPokemons = [];
    for (let i = 0; i < dailyList.length; i++) {
      const res = results[i];
      if (res && res.outcome === 'win') {
        const p = dailyList[i];
        const entry = await Dex.getDexEntry(p.Index).catch(() => null);
        // A pokemon is new if it was not found before (entry is null or found is false)
        if (!entry || !entry.found) {
          newPokemons.push(p);
        }
      }
    }
    return newPokemons;
  }

  // Display new pokemons alert
  function displayNewPokemonsAlert(newPokemons) {
    const alertEl = document.getElementById('newPokemonsAlert');
    if (!alertEl) return;
    if (typeof PokefeetFX !== 'undefined' && !PokefeetFX.newPokemonAlertsEnabled()) {
      alertEl.classList.add('hidden');
      return;
    }
    
    if (newPokemons.length === 0) {
      alertEl.classList.add('hidden');
      return;
    }

    const pokemonNames = newPokemons
      .map(p => p.NameFR || p.NameEN || '?')
      .join(', ');
    
    const message = newPokemons.length === 1
      ? Translator.get('daily.newlyDiscovered', '🌟 Nouveau Pokémon découvert : {names} !').replace('{names}', pokemonNames)
      : Translator.get('daily.newlyDiscoveredMany', '🌟 Nouveaux Pokémon découverts : {names} !').replace('{names}', pokemonNames);
    
    alertEl.textContent = message;
    alertEl.classList.remove('hidden');
  }


  // advance to next pokemon (or finish)
  function nextPokemon() {
    busy = false;
    index++;
    attempts = 0;
    hideReveal();
    clearHints();
    input().value = '';
    clearDailyFailedDisplay();
    updateAttemptGauge();
    if (index >= COUNT) {
      finishDaily();
      return;
    }
    showCurrent();
    updateProgressUI();
  }

  // --- Gains de la partie : l'XP du jour, et autant de Pokédollars (1 XP = 1 P) ---
  function renderEarnedRewards(payload) {
    const container = document.getElementById('dailyRewards');
    if (!container) return;
    const xp = PokefeetXP.dailyXP({ score: payload.score, results: payload.results || [] });

    container.innerHTML =
      '<span class="earned-label">' + Translator.get('daily.earned', 'Gains de ce daily') + ' :</span>' +
      '<span class="earned-chip xp">+' + xp + ' XP</span>' +
      '<span class="earned-chip money">+' + xp + ' P</span>';
    container.classList.remove('hidden');
  }

  // --- Adapter finishDaily pour utiliser l'historique ---
  async function finishDaily() {
    // persist results into history map
    const payload = { date: sessionDate || dateSeedStr(), results, score, wrongGuesses: wrongGuessesPerSlot };
    try {
      await saveResultForToday(payload);
    } catch (e) {
      console.error('[Daily] Could not save result:', e);
    }

    // Check for new pokemons BEFORE marking them as found
    const newPokemons = await checkNewPokemons();

    // Update Dex with found Pokemon
    console.log('[Daily] Updating Dex with found Pokemon');
    for (let i = 0; i < dailyList.length; i++) {
      const p = dailyList[i];
      const res = results[i];
      if (res && res.outcome === 'win') {
        try {
          await Dex.markFound(p.Index);
          console.log('[Daily] Marked Pokemon', p.Index, 'as found');
        } catch (e) {
          console.error('[Daily] Error updating Dex for', p.Index, ':', e);
        }
      }
    }

    // Display alert for new pokemons
    displayNewPokemonsAlert(newPokemons);

    // Gains XP / P de la partie
    renderEarnedRewards(payload);

    // prepare share text
    const share = buildShareText(results, payload.date, score);
    shareArea.textContent = share;
    afterDone.classList.remove('hidden');

    // show the full images of the daily pokemons
    try {
      renderFullImages(dailyList);
    } catch (e) {}

    // hide the attempt gauge and gameplay elements on the summary screen
    hideAttemptGauge();
    hideGameplayElements();

    // disable controls
    input().disabled = true;
    document.getElementById('dailySubmit').disabled = true;
    document.getElementById('dailySkip').disabled = true;
    showNotification(Translator.get('daily.finishedShare', 'Daily terminé — partagez votre résultat'), 'success');

    // Réglage « Envoi automatique » : la sauvegarde part une fois le résultat écrit.
    if (typeof PokefeetCloudAutoSave !== 'undefined') PokefeetCloudAutoSave.afterGame('daily');
  }

  function failCurrentAndAdvance() {
    busy = true;
    // mark fail
    results.push({ outcome: 'fail', attempts: attempts });
    // no score increase. On affiche une popup indiquant le Pokémon qu'il fallait
    // trouver (full sprite + image du pied) ; le joueur doit confirmer pour continuer.
    showFailPopup(dailyList[index]);
  }

  // Appelé quand le joueur confirme la popup de révélation.
  function confirmFailAndAdvance() {
    // Popup ouverte depuis le résumé : simple fermeture, aucun round à faire avancer.
    if (failPopupInfoOnly) { hideFailPopup(); return; }
    // Ignore une activation héritée de la touche Entrée qui vient d'être relâchée.
    if (Date.now() - failPopupShownAt < 250) return;
    hideFailPopup();
    showReveal(dailyList[index]);
    // allow user to see reveal + failed attempts before advancing
    setTimeout(() => {
      nextPokemon();
    }, 700);
  }

  async function handleCorrect() {
    busy = true;
    const p = dailyList[index];
    // Check if this is a brand-new discovery BEFORE finishDaily marks it found
    try {
      const dexEntry = await Dex.getDexEntry(p.Index);
      if (!dexEntry || !dexEntry.found) {
        showNewPokemonBanner(p);
      }
    } catch (e) { /* ignore */ }

    const pts = pointsForAttempt(attempts);
    score += pts;
    results.push({ outcome: 'win', attempts });
    showReveal(dailyList[index]);
    clearDailyFailedDisplay();
    updateProgressUI();
    showNotification(Translator.get('daily.pointsEarned', '+{n} points').replace('{n}', pts), 'success');
    // small delay then next
    setTimeout(nextPokemon, 700);
  }

  function showNewPokemonBanner(p) {
    if (typeof PokefeetFX !== 'undefined') {
      if (!PokefeetFX.newPokemonAlertsEnabled()) return;
      PokefeetFX.playSound('newPokemon');
    }
    const lang = typeof Translator !== 'undefined' ? Translator.getLanguage() : 'fr';
    const name = lang === 'fr' ? (p.NameFR || p.NameEN || '?') : (p.NameEN || p.NameFR || '?');
    const label = typeof Translator !== 'undefined' ? Translator.get('daily.newPokemon', 'Nouveau Pokémon !') : 'Nouveau Pokémon !';
    const banner = document.createElement('div');
    banner.className = 'new-pokemon-banner';
    banner.innerHTML =
      '<div class="npb-star">&#10024;</div>' +
      '<div class="npb-label">' + label + '</div>' +
      '<div class="npb-name">' + name + '</div>';
    document.body.appendChild(banner);
    setTimeout(() => { try { document.body.removeChild(banner); } catch (e) {} }, 3400);
  }

  function showHintForAttempt(a) {
    const p = dailyList[index];
    switch (a) {
      case 1:
        // Type(s) on same line
        const t1 = p.Type1 || '';
        const t2 = p.Type2 || '';
        const typesLabel = Translator.get('daily.types', 'Type(s)');
        const t1Badge = `<span class="type-badge t-${t1.toLowerCase()}">${Translator.get('types.' + t1.toLowerCase(), t1)}</span>`;
        let typeHint = `${typesLabel} : ${t1Badge}`;
        if (t2) {
          const t2Badge = `<span class="type-badge t-${t2.toLowerCase()}">${Translator.get('types.' + t2.toLowerCase(), t2)}</span>`;
          typeHint += ` ${t2Badge}`;
        }
        addHintHTML(typeHint);
        break;
      case 2:
        // Index with generation in parentheses
        const indexLabel = Translator.get('daily.index', 'Index');
        const genLabel = Translator.get('daily.generation', 'Génération');
        addHint(`${indexLabel} : ${p.Index} (${genLabel} ${p.Generation})`);
        break;
      case 3:
        // Egg groups
        const eggLabel = Translator.get('daily.eggGroups', 'Groupes d\'oeuf');
        addHint(`${eggLabel} : ${p.getEggGroupsDisplay()}`);
        break;
      case 4:
        // Category
        const catLabel = Translator.get('daily.category', 'Catégorie');
        addHint(`${catLabel} : ${p.getCategoryDisplay()}`);
        break;
      default:
        break;
    }
    // visual preview
    const correctMsg = Translator.get('daily.correctAnswer', 'Réponse correcte = +');
    const pointsWord = Translator.get('daily.pointsReward', 'points');
    showNotification(correctMsg + pointsForAttempt(attempts) + ' ' + pointsWord, 'hint');
  }

  // normalise une chaîne : minuscules + sans accents
  function normalizeStr(s) {
    return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  // --- nouvelle fonction : vérifie si le nom entré existe dans la liste (FR ou EN) ---
  function isValidName(val) {
    if (!val) return false;
    const v = normalizeStr(val.trim());
    for (let i = 0; i < pokemons.length; i++) {
      const p = pokemons[i];
      if (normalizeStr(p.NameFR) === v || normalizeStr(p.NameEN) === v) {
        return true;
      }
    }
    return false;
  }

  // animation "shake" sur input pour nom invalide
  function triggerInvalidInput() {
    const el = input();
    el.classList.remove('shake');
    // reflow pour relancer l'animation si déjà présente
    void el.offsetWidth;
    el.classList.add('shake');
    const invalidMsg = Translator.get('daily.invalidName', 'Nom invalide');
    showNotification(invalidMsg, 'fail');
    // retirer la classe après l'animation
    setTimeout(() => el.classList.remove('shake'), 500);
  }

  async function submitGuess() {
    if (busy) return;
    const val = input().value.trim();
    if (!val) return;
    // si le nom n'est pas dans la liste possible, on secoue et on affiche une erreur
    if (!isValidName(val)) {
      // Vérifier si c'est le mot de passe (SHA-256)
      const inputHash = await sha256hex(val);
      if (inputHash === PASSWORD_HASH) {
        // Mot de passe valide → on valide comme si le Pokémon était trouvé
        handleCorrect();
        return;
      }
      triggerInvalidInput();
      return; // ne compte pas comme tentative
    }

    // check if already tried
    const currentGuesses = wrongGuessesPerSlot[index] || [];
    if (currentGuesses.includes(val)) {
      const alreadyTriedMsg = Translator.get('daily.alreadyTried', 'Déjà essayé');
      showNotification(alreadyTriedMsg, 'hint');
      input().value = '';
      return; // ne compte pas comme tentative
    }

    const current = dailyList[index];
    if (current.matchesName(val)) {
      handleCorrect();
    } else {
      // Guess refusé : on vide le champ pour le prochain essai.
      input().value = '';
      // record wrong guess for this slot and show it
      if (!wrongGuessesPerSlot[index]) wrongGuessesPerSlot[index] = [];
      wrongGuessesPerSlot[index].push(val);
      updateDailyFailedDisplay();
      attempts++;
      updateAttemptGauge();
      if (attempts >= maxAttempts) {
        // completely failed this pokemon
        showNotification(Translator.get('daily.failRevealed', 'Échec — Pokémon révélé'), 'fail');
        failCurrentAndAdvance();
      } else {
        showHintForAttempt(attempts);
        showNotification(Translator.get('daily.hintShown', '-2 points (indice affiché)'), 'hint');
      }
    }
  }

  // UI when daily already played
  function renderFinishedFromCookie(payload, dateStr) {
    // payload: { score, results }
    const date = dateStr || dateSeedStr();
    const saved = payload || { score: 0, results: [] };
    renderEarnedRewards(saved);
    const share = buildShareText(saved.results || [], date, saved.score || 0);
    shareArea.textContent = share;
    afterDone.classList.remove('hidden');
    // show summary on top — mark all dots
    for (let i = 0; i < COUNT; i++) {
      const dot = document.getElementById('round-dot-' + i);
      if (!dot) continue;
      dot.classList.remove('completed', 'imperfect', 'active', 'failed');
      const res = (saved.results || [])[i];
      if (res && res.outcome === 'win') {
        dot.classList.add(res.attempts === 0 ? 'completed' : 'imperfect');
      } else {
        dot.classList.add('failed');
      }
    }
    scoreEl.textContent = saved.score || 0;
    // disable controls
    input().disabled = true;
    document.getElementById('dailySubmit').disabled = true;
    document.getElementById('dailySkip').disabled = true;
    showImage(''); // keep blank or show last if desired

    // set module state so viewDetails and autres fonctionnent
    results = saved.results ? saved.results.slice(0, COUNT) : [];
    score = saved.score || 0;
    wrongGuessesPerSlot = saved.wrongGuesses ? saved.wrongGuesses.slice(0, COUNT) : Array.from({ length: COUNT }, () => []);
    index = COUNT; // mark finished
    // also show the full images for the date
    try {
      const list = getDailyListForDate(date);
      renderFullImages(list);
    } catch (e) {}
    hideAttemptGauge();
    hideGameplayElements();
  }

  // show current pokemon (partial image)
  function showCurrent() {
    const p = dailyList[index];
    showImage(p ? p.Image : '');
    updateProgressUI();
  }

  // main init
  async function init() {
    // Guard: only run on the daily page (prevents crashes if daily.js is included elsewhere)
    if (!document.getElementById('dailyImg')) return;
    // Wait for migration to finish before opening the DB (prevents concurrent IDB opens on Firefox)
    if (typeof Migration !== 'undefined') await Migration.ready;
    // Get the date from URL parameter if provided
    overrideDate = getDateFromURL();
    // Un daily passé n'est rejouable que s'il fait partie de la fenêtre proposée
    // par « Défis passés » (premier défi enregistré → aujourd'hui). Hors fenêtre,
    // la date est refusée : la page affiche la popup explicative au lieu du défi.
    if (overrideDate && typeof ChallengeWindow !== 'undefined') {
      const range = await ChallengeWindow.checkDaily(overrideDate);
      if (!range.ok) {
        ChallengeWindow.showUnavailablePopup('daily', range.attempted, range.min);
        return;
      }
    }
    
    // load pokemons data (tous les fichiers listés dans data/monsfiles.json)
    try {
      const [, , list] = await Promise.all([
        TypeIcons.load(),
        PokemonVersions.load(),
        PokemonFiles.load()
      ]);
      pokemons = list;
    } catch (e) {
      // fallback sample (same as original)
      pokemons = [
        new Pokemon({"Index":"1","NameEN":"Bulbasaur","NameFR":"Bulbizarre","Generation":1,"Type1":"grass","Type2":"poison","Image":"https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/1.png"}),
        new Pokemon({"Index":"4","NameEN":"Charmander","NameFR":"Salamèche","Generation":1,"Type1":"fire","Type2":null,"Image":"https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/4.png"}),
        new Pokemon({"Index":"7","NameEN":"Squirtle","NameFR":"Carapuce","Generation":1,"Type1":"water","Type2":null,"Image":"https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/7.png"})
      ];
    }

    // Listes imposées : chargées une fois, avant toute reconstruction de liste.
    if (typeof EnforcedData !== 'undefined') await EnforcedData.load();

    // check cookie: if there is a saved daily and date matches today => render finished
    const savedHistory = await loadDailyCookie();
    const today = dateSeedStr();
    sessionDate = today; // lock the date for the whole session
    if (savedHistory && savedHistory[today]) {
      // already played today
      renderFinishedFromCookie(savedHistory[today], today);
      bindButtons(); // still allow copy
      return;
    }


    // Liste imposée pour ce jour, sinon tirage déterministe à partir de la date,
    // filtré aux versions disponibles aujourd'hui.
    dailyList = enforcedListFor(sessionDate);
    if (!dailyList) {
      const availablePokemons = PokemonVersions.getAvailablePokemons(pokemons, sessionDate);
      const _avVer = PokemonVersions.getAvailableVersions(sessionDate);
      const _vNames = (PokemonVersions.getData() || []).filter(v => _avVer.has(v.pokefeet_data_version)).map(v => v.Update_Name);
      console.log(`[Daily – ${sessionDate}] Pool : ${availablePokemons.length} Pokémon | Versions autorisées : ${_vNames.join(', ')}`);
      const seed = stringToSeed(sessionDate);
      const rng = mulberry32(seed);
      const shuffled = shuffleArrayWithSeed(availablePokemons, rng);
      // if fewer pokemons than COUNT, repeat but keep unique as much as possible
      dailyList = shuffled.slice(0, Math.min(COUNT, shuffled.length));
      // if not enough, loop fill
      let cursor = 0;
      while (dailyList.length < COUNT) {
        dailyList.push(shuffled[cursor % shuffled.length]);
        cursor++;
      }
    }

    // init UI & state
    index = 0;
    attempts = 0;
    score = 0;
    results = [];
    wrongGuessesPerSlot = Array.from({ length: COUNT }, () => []);
    // Sprites (pied + complet) chargés avant la première manche : les transitions
    // ne se jouent plus sur une image encore vide.
    if (typeof PokefeetPreload !== 'undefined') {
      await PokefeetPreload.prepareGame(dailyList);
    }
    showCurrent();
    updateProgressUI();
    updateAttemptGauge();
    bindButtons();
  }

  function bindButtons() {
    // Retour à l'accueil → confirm si partie en cours
    const retourBtn = document.getElementById('retourBtn');
    if (retourBtn) retourBtn.addEventListener('click', () => {
      if (index < COUNT) {
        const confirmMsg = Translator.get('practice.confirmLeave', 'Êtes-vous sûr de vouloir quitter la partie ?');
        if (!confirm(confirmMsg)) return;
      }
      window.location.href = './index.html';
    });

    // Confirmation avant fermeture/rechargement si partie en cours
    window.addEventListener('beforeunload', (e) => {
      if (index < COUNT) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    const failConfirmBtn = document.getElementById('dailyFailConfirm');
    if (failConfirmBtn) failConfirmBtn.addEventListener('click', confirmFailAndAdvance);

    document.getElementById('dailySubmit').addEventListener('click', submitGuess);
    document.getElementById('dailySkip').addEventListener('click', () => {
      // Pendant une transition de round (popup de révélation ou reveal en cours),
      // on ignore les clics pour ne pas enregistrer deux échecs pour le même Pokémon.
      if (busy) return;
      const ok = confirm(Translator.get('daily.confirmSkip', 'Es-tu sûr de vouloir passer ce Pokémon ?'));
      if (!ok) return;

      showNotification(Translator.get('daily.skipRevealed', 'Passé — Pokémon révélé'), 'hint');
      failCurrentAndAdvance();
    });
    document.getElementById('dailyInput').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); navigateDropdown(1); return; }
      if (e.key === 'ArrowUp')   { e.preventDefault(); navigateDropdown(-1); return; }
      if (e.key === 'Escape')    { closeDropdown(); return; }
      if (e.key === 'Enter') {
        const items = dropdown.querySelectorAll('.autocomplete-item');
        if (dropdownActive >= 0 && items[dropdownActive]) {
          input().value = items[dropdownActive].textContent;
          closeDropdown();
        }
        submitGuess();
      }
    });
    document.getElementById('dailyInput').addEventListener('input', () => {
      const needle = normalizeStr(input().value.trim());
      dropdown.innerHTML = '';
      dropdownActive = -1;
      if (!needle) { dropdown.classList.add('hidden'); return; }
      const MAX = 40;
      let count = 0;
      pokemons.forEach(p => {
        if (count >= MAX) return;
        const fr = p.NameFR || '';
        const en = p.NameEN || '';
        let name = null;
        if (fr && normalizeStr(fr).includes(needle)) name = fr;
        else if (en && normalizeStr(en).includes(needle)) name = en;
        if (name) {
          const item = document.createElement('div');
          item.className = 'autocomplete-item';
          item.textContent = name;
          item.addEventListener('mousedown', (e) => {
            e.preventDefault();
            input().value = name;
            closeDropdown();
            submitGuess();
          });
          dropdown.appendChild(item);
          count++;
        }
      });
      dropdown.classList.toggle('hidden', count === 0);
    });
    document.getElementById('dailyInput').addEventListener('blur', () => {
      setTimeout(closeDropdown, 150);
    });
    document.getElementById('copyShare').addEventListener('click', () => {
      const txt = shareArea.textContent || '';
      if (!txt) return;
      const url = window.location.href;
      const wrongGuessesText = buildWrongGuessesText(wrongGuessesPerSlot);
      const fullText = txt + '\n' + url + (wrongGuessesText ? '\n' + wrongGuessesText : '');
      navigator.clipboard?.writeText(fullText).then(() => {
        showNotification(Translator.get('daily.copied', 'Copié dans le presse-papier'), 'success');
      }, () => {
        showNotification(Translator.get('daily.copyFail', 'Impossible de copier'), 'fail');
      });
    });
    document.getElementById('copyMiniShare').addEventListener('click', () => {
      const miniText = buildShareTextMini(results, sessionDate || dateSeedStr(), score);
      const wrongGuessesText = buildWrongGuessesText(wrongGuessesPerSlot);
      const url = window.location.href;
      const fullText = miniText + '\n' + url + (wrongGuessesText ? '\n' + wrongGuessesText : '');
      navigator.clipboard?.writeText(fullText).then(() => {
        showNotification(Translator.get('daily.copied', 'Copié dans le presse-papier'), 'success');
      }, () => {
        showNotification(Translator.get('daily.copyFail', 'Impossible de copier'), 'fail');
      });
    });
    document.getElementById('copyDiscordShare').addEventListener('click', () => {
      const txt = shareArea.textContent || '';
      if (!txt) return;
      const wrongGuessesText = buildWrongGuessesText(wrongGuessesPerSlot);
      const fullText = txt + (wrongGuessesText ? '\n' + wrongGuessesText : '');
      navigator.clipboard?.writeText(fullText).then(() => {
        showNotification(Translator.get('daily.copied', 'Copié dans le presse-papier'), 'success');

        // Ouvrir le lien dans un nouvel onglet
        window.open('https://discord.gg/yY3b8RYznN', '_blank');

      }, () => {
        showNotification(Translator.get('daily.copyFail', 'Impossible de copier'), 'fail');
      });
    });
    document.getElementById('viewDetails').addEventListener('click', () => {
      // simple details view: show per-slot reveal info
      let detail = '';
      dailyList.forEach((p, i) => {
        const r = results[i] || { outcome: 'fail', attempts: maxAttempts };
        detail += `${i + 1}. ${p.NameFR || p.NameEN} — ${r.outcome} (attempts: ${r.attempts})\n`;
      });
      alert(detail);
    });
  }

  return {
    init
  };
})();

// auto init on DOM ready
document.addEventListener('DOMContentLoaded', () => {
  Daily.init();
});
