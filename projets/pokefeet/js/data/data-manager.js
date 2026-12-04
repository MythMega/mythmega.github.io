// data.js
// Gestion stockage : IndexedDB pour pk_daily_result_v2, cookie pour pk_best
const DataManager = (function () {
  const COOKIE_BEST = 'pk_best';
  const COOKIE_BEST_STREAK = 'pk_best_streak';
  const EXPORT_VERSION = 'v3';
  const DB_NAME = 'PokefeetDB';
  const DB_VERSION = 4;
  const STORE_NAME = 'daily_results';
  const WEEKLY_STORE = 'weekly_results';
  const COUNT = 5;
  const WEEKLY_COUNT = 10;
  const basePoints = 10;
  const hintPenalty = 2;
  const maxAttempts = 5;

  // Raccourci de traduction : Translator est chargé sur les pages qui incluent data.js.
  const T = (key, fallback) => (typeof Translator !== 'undefined' ? Translator.get(key, fallback) : fallback);

  // --- IndexedDB helpers ---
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
        if (settled) return; settled = true;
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
        dbInstance.addEventListener('versionchange', () => { dbInstance.close(); dbInstance = null; });
        resolve(dbInstance);
      };
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME,  { keyPath: 'date' });
        }
        if (!db.objectStoreNames.contains(WEEKLY_STORE)) {
          db.createObjectStore(WEEKLY_STORE, { keyPath: 'date' });
        }
      };
    });
  }

  // --- Weekly IndexedDB helpers ---
  async function getAllWeeklyFromDB() {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(WEEKLY_STORE, 'readonly');
      const store = tx.objectStore(WEEKLY_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const obj = {};
        req.result.forEach(item => {
          obj[item.date] = { score: item.score, results: item.results, wrongGuesses: item.wrongGuesses };
        });
        resolve(obj);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function saveWeeklyToDB(weeklyObj) {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(WEEKLY_STORE, 'readwrite');
      const store = tx.objectStore(WEEKLY_STORE);
      const clearReq = store.clear();
      clearReq.onsuccess = () => {
        for (const date in weeklyObj) {
          if (weeklyObj.hasOwnProperty(date)) {
            store.put({ date, ...weeklyObj[date] });
          }
        }
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function updateWeeklyImportedInDex(date, value) {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(WEEKLY_STORE, 'readwrite');
      const store = tx.objectStore(WEEKLY_STORE);
      const req = store.get(date);
      req.onsuccess = () => {
        const entry = req.result;
        if (entry) {
          entry.importedInDex = value;
          store.put(entry).onsuccess = () => resolve();
        } else { resolve(); }
      };
      req.onerror = () => reject(req.error);
    });
  }

  // Update importedInDex for a daily entry
  async function updateImportedInDex(date, value) {
    console.log('[Data] Updating importedInDex for', date, 'to', value);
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
            console.log('[Data] Updated importedInDex for', date);
            resolve();
          };
          putReq.onerror = () => {
            console.error('[Data] Error updating importedInDex:', putReq.error);
            reject(putReq.error);
          };
        } else {
          console.warn('[Data] No entry found for date:', date);
          resolve();
        }
      };
      req.onerror = () => {
        console.error('[Data] Error getting entry for update:', req.error);
        reject(req.error);
      };
    });
  }

  // Get all daily records from IndexedDB as object {date: {...}}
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
          const { score, results } = item;
          obj[date] = { score, results };
        });
        resolve(obj);
      };
      req.onerror = () => reject(req.error);
    });
  }

  // Save daily records to IndexedDB from object {date: {...}}
  async function saveDailyToDB(dailyObj) {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      
      // Clear and rewrite all
      const clearReq = store.clear();
      clearReq.onsuccess = () => {
        for (const date in dailyObj) {
          if (dailyObj.hasOwnProperty(date)) {
            store.put({
              date: date,
              ...dailyObj[date]
            });
          }
        }
      };

      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- cookie helpers (compatible avec le reste du projet) ---
  function setCookie(name, value, days = 3650) {
    const d = new Date();
    d.setTime(d.getTime() + days * 24 * 60 * 60 * 1000);
    document.cookie = `${name}=${encodeURIComponent(value)};expires=${d.toUTCString()};path=/`;
  }
  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }
  function deleteCookie(name) {
    document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  }
  // Lit un cookie numérique : renvoie un entier ou null si absent / invalide
  function getIntCookie(name) {
    const raw = getCookie(name);
    if (raw === null || raw === undefined || raw === '') return null;
    const n = parseInt(raw, 10);
    return Number.isNaN(n) ? null : n;
  }

  // --- Bonus challenges (IndexedDB PokefeetChallengeDB via ChallengeStorage) ---
  async function getAllChallengesForExport() {
    if (typeof ChallengeStorage === 'undefined' || !ChallengeStorage.getAllCompletions) return {};
    try {
      return await ChallengeStorage.getAllCompletions(); // { challengeId: {challengeId, completedAt, fails} }
    } catch (e) {
      console.error('Error reading challenges from IndexedDB:', e);
      return {};
    }
  }

  // Fusionne les challenges du fichier avec ceux déjà présents.
  // - absent en local  -> ajouté
  // - présent des deux côtés -> on garde la meilleure complétion (moins d'échecs, puis la plus ancienne)
  // Retourne la liste des IDs de challenges nouvellement ajoutés.
  async function mergeChallenges(fileChallenges) {
    const added = [];
    if (!fileChallenges || typeof fileChallenges !== 'object') return added;
    if (typeof ChallengeStorage === 'undefined' || !ChallengeStorage.putCompletion) {
      console.warn('ChallengeStorage indisponible : challenges non importés');
      return added;
    }
    const existing = await getAllChallengesForExport();
    for (const key of Object.keys(fileChallenges)) {
      const f = fileChallenges[key];
      if (!f) continue;
      const entry = {
        challengeId: (f.challengeId !== undefined ? f.challengeId : key),
        completedAt: f.completedAt,
        fails: f.fails
      };
      const cur = existing[key] || existing[entry.challengeId];
      if (!cur) {
        await ChallengeStorage.putCompletion(entry);
        added.push(entry.challengeId);
      } else {
        const fFails = Number(entry.fails) || 0;
        const cFails = Number(cur.fails) || 0;
        const fileIsBetter = fFails < cFails ||
          (fFails === cFails && entry.completedAt && cur.completedAt && entry.completedAt < cur.completedAt);
        if (fileIsBetter) await ChallengeStorage.putCompletion(entry);
      }
    }
    return added;
  }

  // Comme à la fin d'un challenge : les Pokémon du challenge sont ajoutés au Dex
  async function markChallengesInDex(challengeIds) {
    if (!challengeIds.length || typeof Dex === 'undefined') return;
    try {
      const all = await DataFiles.load('challenges');
      for (const id of challengeIds) {
        const ch = all.find(c => String(c.ID) === String(id));
        if (!ch || !Array.isArray(ch.FeetList)) continue;
        for (const idx of ch.FeetList) await Dex.markFound(idx);
      }
    } catch (e) {
      console.error('Error updating Dex from imported challenges:', e);
    }
  }

  // --- simple FNV-1a 32-bit hash, returns hex string ---
  function fnv1a32Hex(str) {
    let h = 0x811c9dc5; // FNV offset basis
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
      h >>>= 0;
    }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }

  // --- build export payload (reads from IndexedDB + cookie) ---
  async function buildPayloadObj() {
    let daily = {};
    let weekly = {};
    try {
      daily = await getAllDailyFromDB();
    } catch (e) {
      console.error('Error reading daily from IndexedDB:', e);
      daily = {};
    }
    try {
      weekly = await getAllWeeklyFromDB();
    } catch (e) {
      console.error('Error reading weekly from IndexedDB:', e);
      weekly = {};
    }

    // Marathon : best score + best streak (cookies)
    const best = getIntCookie(COOKIE_BEST);
    const bestStreak = getIntCookie(COOKIE_BEST_STREAK);

    // Challenges bonus complétés
    const challenges = await getAllChallengesForExport();

    // Thèmes achetés à la Poké-Boutique (Pokédollars)
    const purchases = (typeof PokefeetWallet !== 'undefined' && PokefeetWallet.getPurchasedIds)
      ? PokefeetWallet.getPurchasedIds()
      : [];

    // Photo de profil : sélection courante, icônes achetées (identifiant + prix),
    // Pokémon favori (index du Pokédex + forme shiny) et mise en page de la
    // photo (zoom du dresseur et du Pokémon, plan, ancrage) — elle voyage avec
    // le profil.
    const favorite = (typeof PokefeetPokefav !== 'undefined') ? PokefeetPokefav.getSelected() : null;
    const pokefavLayout = (typeof PokefeetPokefav !== 'undefined')
      ? PokefeetPokefav.getStyle()
      : null;
    const profile = (typeof PokefeetProfileIcons !== 'undefined' || favorite || pokefavLayout)
      ? {
          icon: (typeof PokefeetProfileIcons !== 'undefined') ? PokefeetProfileIcons.getSelectedId() : null,
          purchases: (typeof PokefeetProfileIcons !== 'undefined') ? PokefeetProfileIcons.getPurchases() : [],
          pokefav: favorite,
          pokefavLayout: pokefavLayout
        }
      : null;

    // "best" est conservé à la racine pour la compatibilité avec les anciens fichiers/versions
    const account = (typeof PokefeetAccount !== 'undefined')
      ? { uuid: PokefeetAccount.get() }
      : null;
    return { account, daily, weekly, best, marathon: { bestScore: best, bestStreak }, challenges, purchases, profile };
  }

  // --- create export file content (async) ---
  async function createExportText() {
    const payload = await buildPayloadObj();
    const payloadJson = JSON.stringify(payload);
    const hash = fnv1a32Hex(payloadJson);
    const now = new Date();
    const iso = now.toISOString();
    const header = `POKEFEET_SAVE ${EXPORT_VERSION}\nExported: ${iso}\n---DATA---\n`;
    const footer = `\n---HASH---\n${hash}\n`;
    return header + payloadJson + footer;
  }

  // --- trigger download ---
  function downloadText(filename, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // --- parse imported file content ---
  function parseImportText(text) {
    // Expect format: header, ---DATA---, JSON, ---HASH---, hash
    const parts = text.split('---DATA---');
    if (parts.length < 2) return { error: 'Format invalide' };
    const afterData = parts[1];
    const sub = afterData.split('---HASH---');
    if (sub.length < 2) return { error: T('data.missingHash', 'Format invalide (hash manquant)') };
    const jsonStr = sub[0].trim();
    const hashStr = sub[1].trim().split(/\s+/)[0];
    try {
      const payload = JSON.parse(jsonStr);
      return { payload, jsonStr, hashStr };
    } catch (e) {
      return { error: T('data.invalidJson', 'JSON invalide dans le fichier') };
    }
  }

  // --- notifications (réutilise .notification style) ---
  function notify(msg, type = 'info') {
    const container = document.getElementById('notifications');
    if (!container) return;
    if (typeof PokefeetFX !== 'undefined') {
      if (!PokefeetFX.notificationsEnabled()) return;
      PokefeetFX.notificationSound(type);
    }
    const n = document.createElement('div');
    n.className = 'notification';
    n.textContent = msg;
    if (type === 'fail') n.style.background = '#491111';
    if (type === 'hint') n.style.background = '#334155';
    container.appendChild(n);
    setTimeout(() => {
      n.style.opacity = 0;
      try { container.removeChild(n); } catch (e) {}
    }, 2200);
  }

  // --- daily storage helpers (now using IndexedDB) ---
  async function saveDailyCookie(historyObj) {
    try {
      await saveDailyToDB(historyObj);
    } catch (e) {
      console.error('Impossible de sauvegarder l\'historique daily', e);
    }
  }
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

  // --- merge logic for full-file import (writes to IndexedDB + cookie) ---
  async function mergePayloadIntoCookies(payload) {
    // payload: { daily: {...}, best: number|null }
    // Read existing data from IndexedDB
    let existingDaily = {};
    try {
      existingDaily = await getAllDailyFromDB();
    } catch (e) {
      console.error('Error reading from IndexedDB during merge:', e);
      existingDaily = {};
    }

    const fileDaily = payload.daily || {};
    const conflicts = []; // array of {date, fileEntry, cookieEntry}

    // detect conflicts and additions
    Object.keys(fileDaily).forEach(date => {
      const fileEntry = fileDaily[date];
      const cookieEntry = existingDaily[date];
      if (cookieEntry === undefined) {
        // add directly
        existingDaily[date] = fileEntry;
      } else {
        // conflict: both exist
        const same = JSON.stringify(cookieEntry) === JSON.stringify(fileEntry);
        if (!same) {
          conflicts.push({ date, fileEntry, cookieEntry });
        }
      }
    });

    // resolve conflicts with confirm dialogs (one by one)
    for (let i = 0; i < conflicts.length; i++) {
      const c = conflicts[i];
      const msg = T('data.conflictDate', 'Conflit pour la date {date}:\nFichier -> score: {file}\nCookie -> score: {cookie}\n\nCliquer OK pour garder la valeur du FICHIER (écraser), Annuler pour garder la valeur du COOKIE.')
        .replace('{date}', c.date)
        .replace('{file}', c.fileEntry.score)
        .replace('{cookie}', c.cookieEntry.score);
      const keepFile = confirm(msg);
      if (keepFile) {
        existingDaily[c.date] = c.fileEntry;
      } else {
        // keep cookie: do nothing
      }
    }

    // write back to IndexedDB
    try {
      await saveDailyToDB(existingDaily);
    } catch (e) {
      notify(T('data.writeError', "Impossible d'écrire dans IndexedDB"), 'fail');
      return false;
    }

    // Update Dex for newly imported dates
    for (const date of Object.keys(existingDaily)) {
      const entry = existingDaily[date];
      if (!entry.importedInDex) {
        try {
          const pokemons = await DailyToDexImport.reconstructDailyList(date);
          for (const p of pokemons) {
            await Dex.markFound(p.Index);
          }
          entry.importedInDex = true;
        } catch (e) {
          console.error('Error updating Dex for', date, e);
        }
      }
    }
    // Save again with updated importedInDex
    try {
      await saveDailyToDB(existingDaily);
    } catch (e) {
      console.error('Error saving updated importedInDex', e);
    }

    // merge weekly
    const fileWeekly = payload.weekly || {};
    let existingWeekly = {};
    try { existingWeekly = await getAllWeeklyFromDB(); } catch (e) { existingWeekly = {}; }
    Object.keys(fileWeekly).forEach(date => {
      if (existingWeekly[date] === undefined) {
        existingWeekly[date] = fileWeekly[date];
      }
    });
    try { await saveWeeklyToDB(existingWeekly); } catch (e) { console.error('Error saving weekly', e); }

    // Marathon : best score + best streak (cookies). On garde toujours la meilleure valeur.
    // payload.marathon (v2) prioritaire, sinon payload.best (anciens fichiers v1)
    const m = payload.marathon || {};
    const fileBest = (typeof m.bestScore === 'number') ? m.bestScore
                   : ((typeof payload.best === 'number') ? payload.best : null);
    const fileStreak = (typeof m.bestStreak === 'number') ? m.bestStreak : null;
    const existingBest = getIntCookie(COOKIE_BEST);
    const existingStreak = getIntCookie(COOKIE_BEST_STREAK);
    if (fileBest !== null && (existingBest === null || fileBest > existingBest)) {
      setCookie(COOKIE_BEST, String(fileBest), 3650);
    }
    if (fileStreak !== null && (existingStreak === null || fileStreak > existingStreak)) {
      setCookie(COOKIE_BEST_STREAK, String(fileStreak), 3650);
    }

    // Challenges bonus
    try {
      const added = await mergeChallenges(payload.challenges);
      await markChallengesInDex(added);
    } catch (e) {
      console.error('Error merging challenges', e);
      notify(T('data.challengeImportError', "Erreur lors de l'import des challenges"), 'fail');
    }

    // Photos de profil : union des achats, puis sélection si l'icône est bien
    // débloquée sur cet appareil (niveau, challenge ou achat).
    if (payload.profile && typeof PokefeetProfileIcons !== 'undefined') {
      try {
        const iconPurchases = Array.isArray(payload.profile.purchases) ? payload.profile.purchases : [];
        iconPurchases.forEach(function (entry) {
          if (!entry || !entry.id) return;
          if (typeof PokefeetWallet !== 'undefined' && PokefeetWallet.addIconPurchase) {
            PokefeetWallet.addIconPurchase(String(entry.id), Number(entry.price) || 0);
          }
        });
        await PokefeetProfileIcons.load(true);
        const selected = payload.profile.icon;
        if (selected) {
          const icon = PokefeetProfileIcons.byId(selected);
          if (icon && PokefeetProfileIcons.isUnlocked(icon)) PokefeetProfileIcons.select(icon.ID);
        }
      } catch (e) {
        console.error('Error merging profile icon', e);
      }
    }

    // Pokémon favori et mise en page : la sauvegarde importée impose ses choix.
    if (payload.profile && typeof PokefeetPokefav !== 'undefined') {
      const favorite = payload.profile.pokefav;
      if (favorite && favorite.index) PokefeetPokefav.select(favorite.index, Boolean(favorite.shiny));
      // `pokefavLayout` absent (ancien fichier) : le réglage courant est gardé.
      if (payload.profile.pokefavLayout) {
        try {
          PokefeetPokefav.setStyle(payload.profile.pokefavLayout);
        } catch (e) {
          console.error('Error restoring pokefav layout', e);
        }
      }
    }

    // Thèmes achetés à la Poké-Boutique : fusion par union,
    // on ne retire jamais un achat existant lors d'un import.
    if (typeof PokefeetWallet !== 'undefined' && PokefeetWallet.setPurchasedIds) {
      try {
        const existingPurchases = PokefeetWallet.getPurchasedIds();
        const merged = existingPurchases.slice();
        if (Array.isArray(payload.purchases)) {
          payload.purchases.forEach(raw => {
            const id = parseInt(raw, 10);
            if (!Number.isNaN(id) && merged.indexOf(id) === -1) merged.push(id);
          });
        }
        if (merged.length !== existingPurchases.length) PokefeetWallet.setPurchasedIds(merged);
      } catch (e) {
        console.error('Error merging shop purchases', e);
      }
    }

    return true;
  }

  // Une sauvegarde sans UUID est une ancienne sauvegarde : elle rejoint le compte
  // courant. Une sauvegarde qui porte un autre UUID est refusée.
  function checkSaveOwnership(payload) {
    const uuid = payload && payload.account && payload.account.uuid;
    if (!uuid) {
      if (payload && typeof payload === 'object' && typeof PokefeetAccount !== 'undefined') {
        payload.account = { uuid: PokefeetAccount.get() };
      }
      return { ok: true };
    }
    if (typeof PokefeetAccount === 'undefined' || !PokefeetAccount.matches(uuid)) {
      return {
        ok: false,
        code: 'uuid_mismatch',
        error: T('data.uuidMismatch', 'Cette sauvegarde appartient à un autre compte (UUID différent). Copiez l\'identifiant du compte d\'origine depuis les paramètres de cet appareil.')
      };
    }
    return { ok: true };
  }

  // Lit, vérifie et fusionne un texte de sauvegarde. Renvoie { ok } ou { ok: false, error }.
  async function importSaveText(text) {
    const parsed = parseImportText(text);
    if (parsed.error) {
      return { ok: false, error: T('data.invalidFile', 'Fichier invalide : {msg}').replace('{msg}', parsed.error) };
    }
    if (fnv1a32Hex(parsed.jsonStr) !== parsed.hashStr) {
      return { ok: false, error: T('data.fileModified', "Erreur : le fichier a été modifié, c'est vilain de tricher") };
    }
    const ownership = checkSaveOwnership(parsed.payload);
    if (!ownership.ok) return ownership;
    const merged = await mergePayloadIntoCookies(parsed.payload);
    return merged ? { ok: true } : { ok: false, error: T('data.importFailed', 'Import échoué') };
  }

  // --- public handlers for full-file export/import ---
  async function onExportClick() {
    const text = await createExportText();
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0,19);
    const filename = `pokefeet_save_${stamp}.txt`;
    downloadText(filename, text);
    notify(T('data.exportDone', 'Export terminé'), 'success');
  }

  function onFileSelected(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function (e) {
      const txt = String(e.target.result || '');
      const result = await importSaveText(txt);
      if (result.ok) {
        notify(T('data.importDone', 'Import terminé et fusionné'), 'success');
        renderCurrentCookiesPreview();
      } else {
        notify(result.error || T('data.importFailed', 'Import échoué'), 'fail');
      }
    };
    reader.onerror = function () {
      notify(T('data.readError', 'Impossible de lire le fichier'), 'fail');
    };
    reader.readAsText(file, 'utf-8');
  }

  // --- preview current cookies (for debug / user) ---
  async function renderCurrentCookiesPreview() {
    const preview = document.getElementById('dataPreview');
    const payload = await buildPayloadObj();
    const pretty = JSON.stringify(payload, null, 2);
    if (preview) {
      preview.style.display = 'block';
      preview.textContent = pretty;
    }
  }

  // --- parse a pasted Daily text (emoji or :code:) ---
  function normalizeLineToEmoji(line) {
    if (!line) return '';
    // replace colon codes by emoji
    let s = line.replace(/:green_square:/gi, '🟩')
                .replace(/:orange_square:/gi, '🟧')
                .replace(/:red_square:/gi, '🟥')
                .replace(/:green:/gi, '🟩')
                .replace(/:orange:/gi, '🟧')
                .replace(/:red:/gi, '🟥');
    // also accept textual words (green_square etc)
    s = s.replace(/green_square/gi, '🟩')
         .replace(/orange_square/gi, '🟧')
         .replace(/red_square/gi, '🟥');
    return s;
  }

  function parseWeeklyText(text) {
    if (!text || typeof text !== 'string') return { error: T('data.emptyText', 'Texte vide') };
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0 && !/^https?:\/\//i.test(l) && !/^R\d+\s*:/i.test(l));
    if (lines.length < 2) return { error: T('data.invalidFormatRows', "Format invalide : attendu header + lignes d'emoji") };
    const header = lines[0];
    const headerMiniRegex = /(?:Pok[eé]Pied|Pokefeet) Weekly \(mini\)\s*[-—–]\s*(\d{4}-\d{2}-\d{2})\s*[-—–]\s*score\s*(\d+)/i;
    const headerRegex = /(?:Pok[eé]Pied|Pokefeet) Weekly\s*[-—–]\s*(\d{4}-\d{2}-\d{2})\s*[-—–]\s*score\s*(\d+)/i;
    const mMini = header.match(headerMiniRegex);
    const m = mMini || header.match(headerRegex);
    if (!m) return { error: T('data.invalidWeeklyHeader', 'En-tête invalide. Format attendu : "Pokefeet Weekly — YYYY-MM-DD — score N"') };
    const isMini = !!mMini;
    const dateStr = m[1];
    const declaredScore = parseInt(m[2], 10);

    if (isMini) {
      // mini format: one line with WEEKLY_COUNT emojis
      if (lines.length < 2) return { error: T('data.missingEmojiLine', "Format mini invalide : ligne d'emoji manquante") };
      const normalized = normalizeLineToEmoji(lines[1]);
      const chars = [...normalized].filter(c => c === '🟩' || c === '🟧' || c === '🟥');
      if (chars.length !== WEEKLY_COUNT) return { error: T('data.invalidMiniCount', 'Format mini invalide : attendu {expected} emojis, trouvé {found}').replace('{expected}', WEEKLY_COUNT).replace('{found}', chars.length) };
      const results = [];
      for (const c of chars) {
        if (c === '🟥') {
          results.push({ outcome: 'fail', attempts: maxAttempts });
        } else if (c === '🟩') {
          results.push({ outcome: 'win', attempts: 0 });
        } else {
          results.push({ outcome: 'win', attempts: 1 });
        }
      }
      return { date: dateStr, score: declaredScore, declaredScore, scoreMismatch: false, results, isMini: true };
    }

    if (lines.length < WEEKLY_COUNT + 1) return { error: T('data.invalidFormatRowsCount', "Format invalide : attendu header + {count} lignes d'emoji").replace('{count}', WEEKLY_COUNT) };
    const rows = lines.slice(1, 1 + WEEKLY_COUNT);
    if (rows.length < WEEKLY_COUNT) return { error: T('data.missingRows', "Il faut {count} lignes d'emoji après l'en-tête").replace('{count}', WEEKLY_COUNT) };
    const results = [];
    let computedScore = 0;
    for (let i = 0; i < WEEKLY_COUNT; i++) {
      const raw = rows[i];
      const normalized = normalizeLineToEmoji(raw);
      const greens  = (normalized.match(/🟩/g) || []).length;
      const oranges = (normalized.match(/🟧/g) || []).length;
      const reds    = (normalized.match(/🟥/g) || []).length;
      if (greens + oranges + reds !== 5) return { error: T('data.invalidRow', 'Ligne {row} invalide : attendu 5 carrés').replace('{row}', i + 1) };
      if (reds === 5) {
        results.push({ outcome: 'fail', attempts: maxAttempts });
      } else {
        const attempts = oranges;
        results.push({ outcome: 'win', attempts });
        computedScore += Math.max(basePoints - attempts * hintPenalty, 0);
      }
    }
    return { date: dateStr, score: computedScore, declaredScore, scoreMismatch: computedScore !== declaredScore, results };
  }

  function parseDailyText(text) {
    if (!text || typeof text !== 'string') return { error: T('data.emptyText', 'Texte vide') };
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0 && !/^https?:\/\//i.test(l) && !/^R\d+\s*:/i.test(l));
    if (lines.length < 2) return { error: T('data.invalidFormatRows', "Format invalide : attendu header + lignes d'emoji") };

    const header = lines[0];
    const headerMiniRegex = /(?:Pok[eé]Pied|Pokefeet) Daily \(mini\)\s*[-—–]\s*(\d{4}-\d{2}-\d{2})\s*[-—–]\s*score\s*(\d+)/i;
    const headerRegex = /(?:Pok[eé]Pied|Pokefeet) Daily\s*[-—–]\s*(\d{4}-\d{2}-\d{2})\s*[-—–]\s*score\s*(\d+)/i;
    const mMini = header.match(headerMiniRegex);
    const m = mMini || header.match(headerRegex);
    if (!m) return { error: T('data.invalidDailyHeader', 'En-tête invalide. Format attendu : "Pokefeet Daily — YYYY-MM-DD — score N"') };
    const isMini = !!mMini;
    const dateStr = m[1];
    const declaredScore = parseInt(m[2], 10);

    if (isMini) {
      // mini format: one line with COUNT emojis
      if (lines.length < 2) return { error: T('data.missingEmojiLine', "Format mini invalide : ligne d'emoji manquante") };
      const normalized = normalizeLineToEmoji(lines[1]);
      const chars = [...normalized].filter(c => c === '🟩' || c === '🟧' || c === '🟥');
      if (chars.length !== COUNT) return { error: T('data.invalidMiniCount', 'Format mini invalide : attendu {expected} emojis, trouvé {found}').replace('{expected}', COUNT).replace('{found}', chars.length) };
      const results = [];
      for (const c of chars) {
        if (c === '🟥') {
          results.push({ outcome: 'fail', attempts: maxAttempts });
        } else if (c === '🟩') {
          results.push({ outcome: 'win', attempts: 0 });
        } else {
          results.push({ outcome: 'win', attempts: 1 });
        }
      }
      return { date: dateStr, score: declaredScore, declaredScore, scoreMismatch: false, results, isMini: true };
    }

    // classic format: header + 5 emoji lines
    if (lines.length < COUNT + 1) return { error: T('data.invalidDailyFormatRows', "Format invalide : attendu header + 5 lignes d'emoji") };
    const rows = lines.slice(1, 1 + COUNT);
    if (rows.length < COUNT) return { error: T('data.missingRows', "Il faut {count} lignes d'emoji après l'en-tête").replace('{count}', COUNT) };

    const results = [];
    let computedScore = 0;

    for (let i = 0; i < COUNT; i++) {
      const raw = rows[i];
      const normalized = normalizeLineToEmoji(raw);
      const greens = (normalized.match(/🟩/g) || []).length;
      const oranges = (normalized.match(/🟧/g) || []).length;
      const reds = (normalized.match(/🟥/g) || []).length;

      if (greens + oranges + reds !== 5) {
        return { error: T('data.invalidRowDetail', 'Ligne {row} invalide : attendu 5 carrés (ligne : "{line}")').replace('{row}', i + 1).replace('{line}', raw) };
      }

      if (reds === 5) {
        results.push({ outcome: 'fail', attempts: maxAttempts });
      } else {
        const attempts = oranges;
        results.push({ outcome: 'win', attempts });
        const pts = Math.max(basePoints - attempts * hintPenalty, 0);
        computedScore += pts;
      }
    }

    const scoreMismatch = (computedScore !== declaredScore);
    return { date: dateStr, score: computedScore, declaredScore, scoreMismatch, results };
  }

  // --- delete a single daily entry from IndexedDB by date key ---
  async function deleteDailyEntry(date) {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(date);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- import daily from textarea ---
  async function onImportDailyClick() {
    const area = document.getElementById('dailyImportArea');
    const out = document.getElementById('dailyImportResult');
    if (!area) return;
    const txt = area.value.trim();
    if (!txt) {
      out.textContent = T('data.noTextPasted', 'Aucun texte collé.');
      return;
    }

    // Secret command: !DEL:YYYY-MM-DD — delete a specific day from the save
    const delMatch = txt.match(/^!DEL:([\d]{4}-[\d]{2}-[\d]{2})$/);
    if (delMatch) {
      const dateToDelete = delMatch[1];
      try {
        const history = await loadDailyCookie() || {};
        if (!history[dateToDelete]) {
          out.textContent = T('data.entryNotFound', 'Aucune entrée trouvée pour le {date}.').replace('{date}', dateToDelete);
          return;
        }
        await deleteDailyEntry(dateToDelete);
        area.value = '';
        out.textContent = T('data.entryDeleted', 'Entrée du {date} supprimée.').replace('{date}', dateToDelete);
        await renderCurrentCookiesPreview();
      } catch (e) {
        out.textContent = T('data.deleteError', 'Erreur lors de la suppression : {msg}').replace('{msg}', e.message);
      }
      return;
    }

    const parsed = parseDailyText(txt);
    if (parsed.error) {
      out.textContent = parsed.error;
      notify(parsed.error, 'fail');
      return;
    }

    const dateKey = parsed.date;
    // check existing IndexedDB
    const history = await loadDailyCookie() || {};
    if (history[dateKey]) {
      const msg = T('data.dayAlreadySaved', 'Jour {date} déjà en sauvegarde. Import annulé.').replace('{date}', dateKey);
      out.textContent = msg;
      notify(msg, 'fail');
      return;
    }

    // save new entry
    history[dateKey] = {
      score: parsed.score,
      results: parsed.results
    };
    try {
      await saveDailyCookie(history);
      const msg = T('data.dayImported', 'Jour {date} importé (score calculé: {score}{mismatch}).')
        .replace('{date}', dateKey)
        .replace('{score}', parsed.score)
        .replace('{mismatch}', parsed.scoreMismatch ? T('data.scoreMismatch', ' — attention : score déclaré différent') : '');
      out.textContent = msg;
      notify(msg, 'success');
      // clear textarea on success
      area.value = '';
      // update preview
      await renderCurrentCookiesPreview();

      // Update Dex
      try {
        const pokemons = await DailyToDexImport.reconstructDailyList(dateKey);
        for (const p of pokemons) {
          await Dex.markFound(p.Index);
        }
        // Mark as imported
        await updateImportedInDex(dateKey, true);
      } catch (e) {
        console.error('Error updating Dex:', e);
      }
    } catch (e) {
      const err = T('data.saveDailyError', 'Impossible de sauvegarder le daily importé');
      out.textContent = err;
      notify(err, 'fail');
    }
  }

  // --- clear daily textarea ---
  function onClearDailyArea() {
    const area = document.getElementById('dailyImportArea');
    const out = document.getElementById('dailyImportResult');
    if (area) area.value = '';
    if (out) out.textContent = '';
  }

  // --- import weekly from textarea ---
  async function onImportWeeklyClick() {
    const area = document.getElementById('weeklyImportArea');
    const out  = document.getElementById('weeklyImportResult');
    if (!area) return;
    const txt = area.value.trim();
    if (!txt) { out.textContent = T('data.noTextPasted', 'Aucun texte collé.'); return; }
    const parsed = parseWeeklyText(txt);
    if (parsed.error) { out.textContent = parsed.error; notify(parsed.error, 'fail'); return; }
    const dateKey = parsed.date;
    const history = await getAllWeeklyFromDB() || {};
    if (history[dateKey]) {
      const msg = T('data.weekAlreadySaved', 'Semaine {date} déjà en sauvegarde. Import annulé.').replace('{date}', dateKey);
      out.textContent = msg; notify(msg, 'fail'); return;
    }
    history[dateKey] = { score: parsed.score, results: parsed.results };
    try {
      await saveWeeklyToDB(history);
      const msg = T('data.weekImported', 'Semaine {date} importée (score: {score}{mismatch}).')
        .replace('{date}', dateKey)
        .replace('{score}', parsed.score)
        .replace('{mismatch}', parsed.scoreMismatch ? T('data.weekScoreMismatch', ' — score déclaré différent') : '');
      out.textContent = msg; notify(msg, 'success');
      area.value = '';
      await renderCurrentCookiesPreview();
      try {
        const pokemons = await DailyToDexImport.reconstructWeeklyList(dateKey);
        for (const p of pokemons) { await Dex.markFound(p.Index); }
        await updateWeeklyImportedInDex(dateKey, true);
      } catch (e) { console.error('Error updating Dex from weekly import:', e); }
    } catch (e) {
      const err = T('data.saveWeeklyError', 'Impossible de sauvegarder le weekly importé');
      out.textContent = err; notify(err, 'fail');
    }
  }

  // --- clear weekly textarea ---
  function onClearWeeklyArea() {
    const area = document.getElementById('weeklyImportArea');
    const out  = document.getElementById('weeklyImportResult');
    if (area) area.value = '';
    if (out)  out.textContent = '';
  }

  // --- delete best score (pk_best cookie) ---
  function onDeleteBestClick() {
    const confirmed = confirm('Warning: This action is irreversible. Are you sure?');
    if (!confirmed) return;

    const deleteResult = document.getElementById('deleteResult');
    try {
      deleteCookie(COOKIE_BEST);
      deleteCookie(COOKIE_BEST_STREAK);
      notify('Best score & best streak deleted', 'success');
      if (deleteResult) deleteResult.textContent = 'Best score and best streak deleted successfully.';
      // refresh preview
      renderCurrentCookiesPreview();
    } catch (e) {
      notify('Failed to delete best score', 'fail');
      if (deleteResult) deleteResult.textContent = 'Failed to delete best score.';
    }
  }

  // --- delete all daily data (IndexedDB) ---
  async function onDeleteDailyClick() {
    const confirmed = confirm('Warning: This action is irreversible. Are you sure?');
    if (!confirmed) return;

    const deleteResult = document.getElementById('deleteResult');
    try {
      const db = await getDB();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();

      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      notify('All daily data deleted', 'success');
      if (deleteResult) deleteResult.textContent = 'All daily data deleted successfully.';
      // refresh preview
      await renderCurrentCookiesPreview();
    } catch (e) {
      console.error('Error deleting daily data:', e);
      notify('Failed to delete daily data', 'fail');
      if (deleteResult) deleteResult.textContent = 'Failed to delete daily data.';
    }
  }

  // --- init bindings ---
  function init() {
    const exportBtn      = document.getElementById('exportBtn');
    const importFile     = document.getElementById('importFile');
    const previewBtn     = document.getElementById('previewBtn');
    const importDailyBtn = document.getElementById('importDailyBtn');
    const clearDailyBtn  = document.getElementById('clearDailyArea');
    const importWeeklyBtn = document.getElementById('importWeeklyBtn');
    const clearWeeklyBtn  = document.getElementById('clearWeeklyArea');
    const deleteBestBtn  = document.getElementById('deleteBestBtn');
    const deleteDailyBtn = document.getElementById('deleteDailyBtn');

    if (exportBtn) exportBtn.addEventListener('click', onExportClick);
    if (importFile) {
      importFile.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) onFileSelected(f);
        importFile.value = '';
      });
    }
    if (previewBtn)     previewBtn.addEventListener('click', renderCurrentCookiesPreview);
    if (importDailyBtn) importDailyBtn.addEventListener('click', onImportDailyClick);
    if (clearDailyBtn)  clearDailyBtn.addEventListener('click', onClearDailyArea);
    if (importWeeklyBtn) importWeeklyBtn.addEventListener('click', onImportWeeklyClick);
    if (clearWeeklyBtn)  clearWeeklyBtn.addEventListener('click', onClearWeeklyArea);
    if (deleteBestBtn)  deleteBestBtn.addEventListener('click', onDeleteBestClick);
    if (deleteDailyBtn) deleteDailyBtn.addEventListener('click', onDeleteDailyClick);

    const preview = document.getElementById('dataPreview');
    if (preview) preview.style.display = 'none';
  }

  return {
    init,
    createSaveText: createExportText,
    importSaveText,
    buildPayloadObj
  };
})();
