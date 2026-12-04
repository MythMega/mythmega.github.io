/**
 * Parcours de bout en bout des fonctionnalités du jeu.
 *
 * Chaque cas charge une vraie page, joue un scénario dans le DOM (saisie,
 * clics, attentes) puis vérifie le résultat affiché et les données persistées.
 * Aucun serveur applicatif n'est requis : les appels au Worker échouent et les
 * pages doivent dégrader proprement.
 *
 * Les `setup` marquent `window.__e2e…` une seule fois : le harnais rejoue la
 * préparation à chaque tentative, le drapeau évite de rejouer la partie.
 */

const FNV = `const fnv = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); h >>>= 0; } return ('0000000' + (h >>> 0).toString(16)).slice(-8); };`;

const HOME_JOURNEY = {
  name: 'accueil — tous les modes sont accessibles',
  page: '/index.html',
  settle: `!!document.querySelector('a.big-btn')`,
  checks: [
    {
      name: 'le titre de l’accueil est rendu',
      expression: `(() => { const el = document.getElementById('homeTitle'); const text = el ? el.textContent.trim() : ''; return { ok: text.length > 0 && !/undefined|NaN/.test(text), detail: text }; })()`
    },
    {
      name: 'les liens Daily, Weekly, défis et boutique sont présents',
      expression: `(() => { const hrefs = Array.from(document.querySelectorAll('a.big-btn')).map((a) => a.getAttribute('href')); const needed = ['daily.html', 'weekly.html', 'list_challenges.html', 'custom.html', 'shop.html']; const missing = needed.filter((href) => hrefs.indexOf(href) === -1); return { ok: missing.length === 0, detail: missing.length ? 'manquants : ' + missing.join(', ') : hrefs.join(' · ') }; })()`
    },
    {
      name: 'les boutons d’accueil portent le thème personnalisable',
      expression: `document.querySelectorAll('a.big-btn[data-tag="customizables-button"]').length >= 3`
    }
  ]
};

const DAILY_JOURNEY = {
  name: 'daily — erreur puis bonne réponse dans la même manche',
  page: '/daily.html',
  settle: `!!(window.__e2eDaily && !window.__e2eDaily.pending)`,
  setup: `(async () => {
    if (window.__e2eDaily) return;
    const img = document.getElementById('dailyImg');
    const src = img ? img.getAttribute('src') : '';
    if (!src) return;
    const idx = (src.match(/\\/(\\d+)[^/]*$/) || [])[1];
    if (!idx) return;
    if (window.__e2eDailyStarting) return;
    window.__e2eDailyStarting = true;
    const list = await PokemonFiles.load();
    const pokemon = list.find((p) => String(p.Index) === String(Number(idx)));
    if (!pokemon) { window.__e2eDailyStarting = false; return; }
    const input = document.getElementById('dailyInput');
    const wrong = pokemon.NameFR === 'Pikachu' ? 'Bulbizarre' : 'Pikachu';
    input.value = wrong;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('dailySubmit').click();
    await new Promise((r) => setTimeout(r, 700));
    const failed = document.getElementById('dailyFailedAttempts').textContent;
    const hints = document.getElementById('dailyHints').textContent;
    input.value = pokemon.NameFR;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('dailySubmit').click();
    await new Promise((r) => setTimeout(r, 900));
    window.__e2eDaily = {
      answer: pokemon.NameFR,
      failed: failed,
      hints: hints,
      score: document.getElementById('dailyScore').textContent,
      marked: document.querySelectorAll('.round-dot.completed, .round-dot.imperfect').length
    };
  })()`,
  checks: [
    {
      name: 'un nom faux est compté et révèle un indice',
      expression: `(() => { const state = window.__e2eDaily; return { ok: /Pikachu|Bulbizarre/.test(state.failed) && state.hints.trim().length > 0, detail: state.failed.trim() + ' · ' + state.hints.trim().slice(0, 60) }; })()`
    },
    {
      name: 'la bonne réponse marque la manche et crédite des points',
      expression: `(() => { const state = window.__e2eDaily; return { ok: Number(state.score) > 0 && state.marked >= 1, detail: 'score ' + state.score + ' · ' + state.marked + ' point(s) marqué(s)' }; })()`
    },
    {
      name: 'la manche suivante se prépare toute seule',
      expression: `(() => { const input = document.getElementById('dailyInput'); return { ok: !!input && input.disabled === false && document.getElementById('dailyImg').getAttribute('src').length > 0, detail: input ? (input.disabled ? 'saisie bloquée' : 'saisie disponible') : 'saisie absente' }; })()`
    },
    {
      name: 'la manche jouée avec une erreur reste marquée imparfaite',
      expression: `(() => { const dot = document.getElementById('round-dot-0'); const classes = dot ? dot.className : ''; return { ok: /imperfect/.test(classes) && Number(window.__e2eDaily.score) >= 1, detail: 'classes : ' + classes + ' · score ' + window.__e2eDaily.score }; })()`
    }
  ]
};

const WEEKLY_JOURNEY = {
  name: 'weekly — manche jouée sur la liste de la semaine',
  page: '/weekly.html',
  settle: `!!(window.__e2eWeekly && !window.__e2eWeekly.pending)`,
  setup: `(async () => {
    if (window.__e2eWeekly) return;
    const img = document.getElementById('weeklyImg');
    const src = img ? img.getAttribute('src') : '';
    if (!src) return;
    const idx = (src.match(/\\/(\\d+)[^/]*$/) || [])[1];
    if (!idx) return;
    if (window.__e2eWeeklyStarting) return;
    window.__e2eWeeklyStarting = true;
    const list = await PokemonFiles.load();
    const pokemon = list.find((p) => String(p.Index) === String(Number(idx)));
    if (!pokemon) { window.__e2eWeeklyStarting = false; return; }
    const input = document.getElementById('weeklyInput');
    input.value = pokemon.NameFR;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('weeklySubmit').click();
    await new Promise((r) => setTimeout(r, 900));
    window.__e2eWeekly = {
      answer: pokemon.NameFR,
      score: document.getElementById('weeklyScore').textContent,
      marked: document.querySelectorAll('.round-dot.completed, .round-dot.imperfect').length,
      dot0: (document.getElementById('round-dot-0') || {}).className || ''
    };
  })()`,
  checks: [
    {
      name: 'la manche répondue est marquée comme réussie dans la jauge',
      expression: `(() => { const state = window.__e2eWeekly; return { ok: /completed/.test(state.dot0), detail: 'classes du point 1 : ' + state.dot0 }; })()`
    },
    {
      name: 'la bonne réponse crédite le score de la semaine',
      expression: `(() => { const state = window.__e2eWeekly; return { ok: Number(state.score) > 0 && state.marked >= 1, detail: 'score ' + state.score + ', ' + state.marked + ' manche(s) marquée(s)' }; })()`
    }
  ]
};

const MARATHON_JOURNEY = {
  name: 'marathon — série, abandon et meilleur score',
  page: '/marathon.html',
  settle: `!!(window.__e2eMarathon && !window.__e2eMarathon.pending)`,
  setup: `(async () => {
    if (window.__e2eMarathon || window.__e2eMarathonStarting) return;
    const input = document.getElementById('guessInput');
    const submit = document.getElementById('submitBtn');
    if (!input || !submit) return;
    // Le setup est rejoué tant que le cas n'est pas prêt : le drapeau est posé
    // avant le moindre await pour qu'une seule tentative attende et soumette.
    window.__e2eMarathonStarting = true;
    try {
      // Le sprite peut être affiché avant que la manche soit jouable (restauration
      // de session, préchargement) : on attend que la saisie et le bouton soient
      // actifs. Sinon le nom soumis ne correspond pas au Pokémon courant.
      const ready = () => !input.disabled && !submit.disabled;
      for (let i = 0; i < 30 && !ready(); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!ready()) return;
      // Le sprite est remplacé 130 ms après le début du round (fondu de
      // PokefeetTransitions) : on attend que l'image affichée soit stable et
      // corresponde à un Pokémon de la liste, au lieu de déduire un index de
      // l'ancienne URL.
      const list = await PokemonFiles.load();
      const fileKey = (url) => String(url || '').split('?')[0].split('/').pop();
      const byFile = new Map();
      list.forEach((entry) => {
        if (entry.Image) byFile.set(fileKey(entry.Image), entry);
      });
      const img = document.getElementById('pokeImg');
      let pokemon = null;
      let previous = null;
      for (let i = 0; i < 25 && !pokemon; i++) {
        await new Promise((r) => setTimeout(r, 200));
        const src = img ? img.getAttribute('src') : '';
        const candidate = byFile.get(fileKey(src));
        if (candidate && src === previous) pokemon = candidate;
        previous = src;
      }
      if (!pokemon) return;
      window.confirm = () => true;
      input.focus();
      input.value = pokemon.NameFR;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      submit.click();
      // La réponse est envoyée : on attend le score plutôt qu'un délai fixe, et
      // on garde les notifications pour le diagnostic.
      let notifications = [];
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 200));
        notifications = Array.from(document.querySelectorAll('.notification')).map((n) => n.textContent.trim());
        if (Number(document.getElementById('score').textContent) > 0) break;
      }
      const streak = document.getElementById('streak').textContent;
      const score = document.getElementById('score').textContent;
      const inputAfter = input.value;
      document.getElementById('abandonBtn').click();
      await new Promise((r) => setTimeout(r, 700));
      window.__e2eMarathon = {
        pending: false,
        answer: pokemon.NameFR,
        streak: streak,
        score: score,
        inputAfter: inputAfter,
        notifications: notifications,
        over: getComputedStyle(document.getElementById('gameOverScreen')).display !== 'none',
        overStats: document.getElementById('gameOverStats').textContent.trim(),
        overName: document.getElementById('gameOverPokeName').textContent.trim(),
        best: document.getElementById('bestScore').textContent.trim()
      };
    } finally {
      window.__e2eMarathonStarting = false;
    }
  })()`,
  checks: [
    {
      name: 'une bonne réponse allonge la série et le score',
      expression: `(() => { const state = window.__e2eMarathon; return { ok: Number(state.streak) >= 1 && Number(state.score) > 0, detail: 'série ' + state.streak + ' · score ' + state.score + ' · saisie « ' + state.inputAfter + ' » · notifications : ' + (state.notifications.join(' | ') || 'aucune') }; })()`
    },
    {
      name: 'l’abandon ouvre l’écran de fin avec le récapitulatif',
      expression: `(() => { const state = window.__e2eMarathon; return { ok: state.over && state.overName === state.answer && /Score/.test(state.overStats) && state.overStats.indexOf(state.score) !== -1, detail: state.overName + ' · ' + state.overStats.slice(0, 90) }; })()`
    },
    {
      name: 'le meilleur score est mis à jour',
      expression: `(() => { const state = window.__e2eMarathon; const score = Number(state.score); const best = Number(state.best); return { ok: score > 0 && best >= score, detail: 'meilleur ' + state.best + ' pour un score de ' + state.score }; })()`
    }
  ]
};

const DEX_JOURNEY = {
  name: 'dex — recherche puis fiche détaillée',
  page: '/dex.html',
  settle: `!!(window.__e2eDex && !window.__e2eDex.pending)`,
  setup: `(async () => {
    if (window.__e2eDex) return;
    const search = document.getElementById('searchInput');
    if (!search || document.querySelectorAll('#dexGrid .dex-entry').length === 0) return;
    if (!sessionStorage.getItem('pk_e2e_dex')) {
      sessionStorage.setItem('pk_e2e_dex', '1');
      await Dex.markFound(1, '2026-04-01T10:00:00.000Z');
      location.reload();
      return;
    }
    window.__e2eDex = { pending: true };
    search.value = 'Bulbizarre';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 500));
    const entries = Array.from(document.querySelectorAll('#dexGrid .dex-entry'));
    const names = entries.map((entry) => entry.textContent);
    const infoButton = entries[0] ? entries[0].querySelector('button') : null;
    if (infoButton) infoButton.click();
    await new Promise((r) => setTimeout(r, 500));
    const popup = document.getElementById('dexPopup');
    const details = document.getElementById('popupDetails');
    window.__e2eDex = {
      count: entries.length,
      matching: names.filter((text) => /Bulbizarre|Bulbasaur/.test(text)).length,
      popup: popup ? popup.style.display !== 'none' : false,
      popupText: details ? details.textContent.trim() : ''
    };
  })()`,
  checks: [
    {
      name: 'la recherche ne garde que les Pokémon correspondants',
      expression: `(() => { const state = window.__e2eDex; return { ok: state.count > 0 && state.count < 10 && state.matching > 0, detail: state.count + ' résultat(s), ' + state.matching + ' correspondance(s)' }; })()`
    },
    {
      name: 'la fiche du Pokémon trouvé s’ouvre avec ses détails',
      expression: `(() => { const state = window.__e2eDex; return { ok: state.popup && /Bulbizarre|Bulbasaur/.test(state.popupText) && /Index/.test(state.popupText), detail: state.popupText.slice(0, 80) }; })()`
    }
  ]
};

const HISTORY_JOURNEY = {
  name: 'historique — jour importé puis onglet weekly',
  page: '/history.html',
  settle: `!!(window.__e2eHistory && !window.__e2eHistory.pending)`,
  setup: `(async () => {
    if (window.__e2eHistory) return;
    if (!document.getElementById('historyList')) return;
    if (!sessionStorage.getItem('pk_e2e_history')) {
      sessionStorage.setItem('pk_e2e_history', '1');
      const open = () => new Promise((resolve, reject) => {
        const request = indexedDB.open('PokefeetDB', 4);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains('daily_results')) database.createObjectStore('daily_results', { keyPath: 'date' });
          if (!database.objectStoreNames.contains('weekly_results')) database.createObjectStore('weekly_results', { keyPath: 'date' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const write = (db, store, value) => new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      const results = [{ outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 1 }, { outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 0 }];
      const db = await open();
      await write(db, 'daily_results', { date: '2026-04-01', score: 48, results });
      await write(db, 'weekly_results', { date: '2026-03-23', score: 48, results });
      db.close();
      location.reload();
      return;
    }
    window.__e2eHistory = { pending: true };
    await new Promise((r) => setTimeout(r, 900));
    window.__e2eHistory = { days: document.getElementById('totalDays').textContent.trim() };
  })()`,
  checks: [
    {
      name: 'le jour enregistré apparaît dans l’historique',
      expression: `(() => { const list = document.getElementById('historyList'); const rows = list ? Array.from(list.children).filter((row) => /48/.test(row.textContent)) : []; return { ok: window.__e2eHistory.days === '1' && rows.length === 1, detail: window.__e2eHistory.days + ' jour(s), ' + rows.length + ' ligne(s) à 48 points' }; })()`
    },
    {
      name: 'le graphique et les statistiques sont dessinés',
      expression: `(() => {
        const canvas = document.getElementById('historyChart');
        const stats = document.getElementById('chartStats');
        if (!canvas || !stats) return { ok: false, detail: 'canvas ou statistiques absents' };
        let painted = 0;
        try {
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) painted++;
        } catch (error) {
          return { ok: false, detail: 'lecture du canvas impossible : ' + error.message };
        }
        return { ok: painted > 500 && /\\d/.test(stats.textContent), detail: painted + ' pixel(s) dessiné(s) · ' + stats.textContent.trim().slice(0, 40) };
      })()`
    },
    {
      name: 'l’onglet Weekly affiche sa propre liste',
      expression: `(async () => { const button = document.getElementById('histTabWeeklyBtn'); button.click(); await new Promise((r) => setTimeout(r, 500)); const panel = document.getElementById('histWeeklyPanel'); const list = document.getElementById('weeklyHistoryList'); const shown = panel && getComputedStyle(panel).display !== 'none'; return { ok: !!shown && !!list && list.children.length > 0, detail: list ? list.children.length + ' ligne(s)' : 'liste absente' }; })()`
    }
  ]
};

const CHALLENGES_JOURNEY = {
  name: 'défis bonus — onglets, cartes et bouton de jeu',
  page: '/list_challenges.html',
  settle: `document.querySelectorAll('#challengesList .challenge-card').length > 0`,
  checks: [
    {
      name: 'les catégories et les cartes sont rendues',
      expression: `(() => { const tabs = document.querySelectorAll('.challenge-tab-btn'); const cards = document.querySelectorAll('#challengesList .challenge-card'); return { ok: tabs.length > 0 && cards.length > 0, detail: tabs.length + ' onglet(s), ' + cards.length + ' carte(s)' }; })()`
    },
    {
      name: 'chaque carte porte un bouton de jeu identifié',
      expression: `(() => { const buttons = Array.from(document.querySelectorAll('#challengesList .btn-view')); const withId = buttons.filter((b) => b.getAttribute('data-challenge-id')); return { ok: buttons.length > 0 && withId.length === buttons.length, detail: withId.length + '/' + buttons.length + ' bouton(s) identifié(s)' }; })()`
    },
    {
      name: 'changer d’onglet filtre la liste',
      expression: `(async () => { const tabs = Array.from(document.querySelectorAll('.challenge-tab-btn')); if (tabs.length < 2) return { ok: false, detail: 'un seul onglet : le filtre ne peut pas être vérifié' }; const before = document.querySelectorAll('#challengesList .challenge-card').length; tabs[1].click(); await new Promise((r) => setTimeout(r, 500)); const after = document.querySelectorAll('#challengesList .challenge-card').length; const active = document.querySelectorAll('.challenge-tab-btn.active').length; return { ok: active === 1 && after !== before, detail: before + ' → ' + after + ' carte(s), ' + active + ' onglet actif' }; })()`
    }
  ]
};

const CUSTOM_CREATE_JOURNEY = {
  name: 'défi custom — sélection de Pokémon et génération d’un code',
  page: '/custom_create.html',
  settle: `!!(window.__e2eCreate && !window.__e2eCreate.pending)`,
  setup: `(async () => {
    if (window.__e2eCreate) return;
    const search = document.getElementById('createSearch');
    if (!search || document.querySelectorAll('#pokemonPicker .custom-pick-item').length === 0) return;
    window.__e2eCreate = { pending: true };
    const pick = async (name) => {
      search.value = name;
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const item = document.querySelector('#pokemonPicker .custom-pick-item');
      if (item) item.click();
      await new Promise((r) => setTimeout(r, 250));
    };
    await pick('Bulbizarre');
    await pick('Salamèche');
    const name = document.getElementById('createName');
    name.value = 'Défi E2E';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 250));
    document.getElementById('generateBtn').click();
    await new Promise((r) => setTimeout(r, 1200));
    const card = document.getElementById('customResultCard');
    window.__e2eCreate = {
      count: document.querySelectorAll('#sequenceList .custom-seq-item').length,
      visible: card ? !card.classList.contains('hidden') : false,
      url: document.getElementById('resultUrl').value
    };
  })()`,
  checks: [
    {
      name: 'les deux Pokémon choisis forment la séquence',
      expression: `(() => { const state = window.__e2eCreate; return { ok: state.count === 2, detail: state.count + ' Pokémon dans la séquence' }; })()`
    },
    {
      name: 'la génération produit une URL de lecture utilisable',
      expression: `(() => { const state = window.__e2eCreate; return { ok: state.visible && /custom_play\\.html\\?code=./.test(state.url), detail: state.url.slice(0, 80) }; })()`
    },
    {
      name: 'le code généré se décode avec le nom du défi',
      expression: `(async () => { const code = new URL(window.__e2eCreate.url).searchParams.get('code'); const data = await CustomChallengeCodec.decode(code); return { ok: !!data && data.name === 'Défi E2E' && data.pokemons.length === 2, detail: data ? data.name + ' · ' + data.pokemons.join(',') : 'décodage impossible' }; })()`
    }
  ]
};

const CUSTOM_PLAY_JOURNEY = {
  name: 'défi custom — chargement d’un code et première réponse',
  page: '/custom_play.html',
  settle: `!!(window.__e2ePlay && !window.__e2ePlay.pending)`,
  setup: `(async () => {
    if (window.__e2ePlay) return;
    if (typeof CustomChallengeCodec === 'undefined') return;
    window.__e2ePlay = { pending: true };
    const code = await CustomChallengeCodec.encode({ author: 'E2E', name: 'Défi E2E', random: false, pokemons: ['1', '4'] });
    document.getElementById('codeInput').value = code;
    document.getElementById('loadCodeBtn').click();
    await new Promise((r) => setTimeout(r, 900));
    const infoShown = getComputedStyle(document.getElementById('infoView')).display !== 'none';
    document.getElementById('playBtn').click();
    await new Promise((r) => setTimeout(r, 900));
    // Le nom attendu est déduit du sprite affiché : le test ne peut pas réussir
    // si le jeu présente un autre Pokémon que le premier de la séquence.
    const img = document.getElementById('playImg');
    const src = img ? img.getAttribute('src') || '' : '';
    const idx = (src.match(/\\/(\\d+)[^/]*$/) || [])[1];
    const list = idx ? await PokemonFiles.load() : [];
    const pokemon = list.find((p) => String(p.Index) === String(Number(idx)));
    const progressBefore = document.getElementById('playProgress').textContent.trim();
    const failsBefore = document.getElementById('playFails').textContent.trim();
    if (pokemon) {
      const input = document.getElementById('playInput');
      input.value = pokemon.NameFR;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('playSubmit').click();
      await new Promise((r) => setTimeout(r, 900));
    }
    const imgAfter = document.getElementById('playImg');
    const srcAfter = imgAfter ? imgAfter.getAttribute('src') || '' : '';
    window.__e2ePlay = {
      infoShown: infoShown,
      name: document.getElementById('infoName').textContent.trim(),
      author: document.getElementById('infoAuthor').textContent.trim(),
      gameShown: getComputedStyle(document.getElementById('gameView')).display !== 'none',
      answered: !!pokemon,
      startIndex: idx || null,
      startSrc: src,
      progressBefore: progressBefore,
      failsBefore: failsBefore,
      progressAfter: document.getElementById('playProgress').textContent.trim(),
      failsAfter: document.getElementById('playFails').textContent.trim(),
      nextIndex: (srcAfter.match(/\\/(\\d+)[^/]*$/) || [])[1] || null,
      changed: srcAfter !== src
    };
  })()`,
  checks: [
    {
      name: 'le code chargé affiche les informations du défi',
      expression: `(() => { const state = window.__e2ePlay; return { ok: state.infoShown && state.name === 'Défi E2E' && state.author === 'E2E', detail: state.name + ' / ' + state.author }; })()`
    },
    {
      name: 'la partie démarre sur le premier Pokémon',
      expression: `(() => { const state = window.__e2ePlay; return { ok: state.gameShown && state.progressBefore === '1 / 2' && /:\\s*0$/.test(state.failsBefore) && Number(state.startIndex) === 1 && state.answered, detail: 'progression ' + state.progressBefore + ' · ' + state.failsBefore + ' · Pokémon #' + state.startIndex }; })()`
    },
    {
      name: 'la bonne réponse fait avancer la partie',
      expression: `(() => { const state = window.__e2ePlay; return { ok: state.progressAfter === '2 / 2' && state.failsAfter === state.failsBefore && state.changed && Number(state.nextIndex) === 4, detail: 'progression ' + state.progressBefore + ' → ' + state.progressAfter + ' · ' + state.failsBefore + ' → ' + state.failsAfter + ' · Pokémon #' + state.startIndex + ' → #' + state.nextIndex }; })()`
    }
  ]
};

const SETTINGS_JOURNEY = {
  name: 'paramètres — animations et export de sauvegarde',
  page: '/settings.html',
  settle: `!!(window.__e2eSettings && !window.__e2eSettings.pending)`,
  setup: `(async () => {
    if (window.__e2eSettings) return;
    const toggle = document.getElementById('animationsToggle');
    if (!toggle || !document.getElementById('exportBtn')) return;
    window.__e2eSettings = { pending: true };
    ${FNV}
    const html = document.documentElement;
    const before = html.classList.contains('no-animations');
    toggle.click();
    await new Promise((r) => setTimeout(r, 300));
    const after = html.classList.contains('no-animations');
    const downloads = [];
    const original = URL.createObjectURL;
    URL.createObjectURL = function (blob) { blob.text().then((text) => downloads.push(text)); return original.call(URL, blob); };
    document.getElementById('exportBtn').click();
    await new Promise((r) => setTimeout(r, 800));
    const text = downloads[0] || '';
    const json = text.indexOf('---DATA---') === -1 ? '' : text.split('---DATA---')[1].split('---HASH---')[0].trim();
    const declared = text.indexOf('---HASH---') === -1 ? '' : text.split('---HASH---')[1].trim().split(/\\s+/)[0];
    window.__e2eSettings = {
      toggled: before !== after,
      header: text.slice(0, 16),
      hashOk: !!json && fnv(json) === declared,
      length: text.length
    };
  })()`,
  checks: [
    {
      name: 'le réglage des animations change l’état de la page',
      expression: `(() => { const state = window.__e2eSettings; return { ok: state.toggled, detail: state.toggled ? 'classe no-animations basculée' : 'aucun effet' }; })()`
    },
    {
      name: 'l’export produit une sauvegarde complète et signée',
      expression: `(() => { const state = window.__e2eSettings; return { ok: state.header.slice(0, 16) === 'POKEFEET_SAVE v3' && state.hashOk && state.length > 100, detail: state.header + ' · ' + state.length + ' octets · hash ' + (state.hashOk ? 'valide' : 'invalide') }; })()`
    }
  ]
};

const DATA_MANAGEMENT_JOURNEY = {
  name: 'gestion des données — import d’un daily puis refus d’un texte invalide',
  page: '/data_management.html',
  settle: `!!(window.__e2eData && !window.__e2eData.pending)`,
  setup: `(async () => {
    if (window.__e2eData) return;
    const area = document.getElementById('dailyImportArea');
    if (!area) return;
    window.__e2eData = { pending: true };
    area.value = 'Pokefeet Daily (mini) — 2026-04-01 — score 48\\n🟩🟩🟧🟩🟩';
    document.getElementById('importDailyBtn').click();
    await new Promise((r) => setTimeout(r, 1200));
    const imported = document.getElementById('dailyImportResult').textContent.trim();
    const preview = document.getElementById('dataPreview').textContent.trim();
    const again = document.getElementById('dailyImportArea');
    again.value = 'texte sans en-tête';
    document.getElementById('importDailyBtn').click();
    await new Promise((r) => setTimeout(r, 600));
    window.__e2eData = {
      imported: imported,
      preview: preview,
      failed: document.getElementById('dailyImportResult').textContent.trim(),
      stored: await DataManager.buildPayloadObj()
    };
  })()`,
  checks: [
    {
      name: 'un daily mini valide est importé avec son score calculé',
      expression: `(() => { const state = window.__e2eData; return { ok: /2026-04-01/.test(state.imported) && /48/.test(state.imported), detail: state.imported }; })()`
    },
    {
      name: 'l’aperçu des données montre le jour importé',
      expression: `(() => { const state = window.__e2eData; const entry = state.stored && state.stored.daily ? state.stored.daily['2026-04-01'] : null; return { ok: !!entry && entry.score === 48 && /2026-04-01/.test(state.preview), detail: entry ? 'score ' + entry.score : 'jour absent' }; })()`
    },
    {
      name: 'un texte invalide est refusé sans rien écraser',
      expression: `(() => { const state = window.__e2eData; const entry = state.stored && state.stored.daily ? state.stored.daily['2026-04-01'] : null; return { ok: state.failed.length > 0 && state.failed !== state.imported && !/import[eé]/i.test(state.failed) && !!entry && entry.score === 48, detail: state.failed + ' · journée toujours à ' + (entry ? entry.score : 'absente') }; })()`
    },
    {
      // cosmetics.js est chargé sans data-files.js sur cette page : le catalogue
      // doit rester vide et le fond de base du CSS rester appliqué.
      name: 'le thème de base est conservé sans data-files.js',
      expression: `(() => { const style = getComputedStyle(document.body); const catalog = typeof Cosmetics !== 'undefined' ? Cosmetics.getAll().length : -1; return { ok: catalog === 0 && /radial-gradient/.test(style.backgroundImage) && style.backgroundColor === 'rgb(6, 12, 24)', detail: 'catalogue ' + catalog + ' · ' + style.backgroundColor }; })()`
    }
  ]
};

const PROFILE_TABS_JOURNEY = {
  name: 'profil — onglets daily, weekly et marathon',
  page: '/profile.html',
  settle: `!!(window.__e2eProfile && !window.__e2eProfile.pending)`,
  setup: `(async () => {
    if (window.__e2eProfile) return;
    if (!document.getElementById('statsTabWeeklyBtn')) return;
    window.__e2eProfile = { pending: true };
    const shown = (id) => { const el = document.getElementById(id); return !!el && getComputedStyle(el).display !== 'none'; };
    document.getElementById('statsTabWeeklyBtn').click();
    await new Promise((r) => setTimeout(r, 400));
    const weekly = { panel: shown('statsWeeklyPanel'), daily: shown('statsDailyPanel') };
    document.getElementById('statsTabMarathonBtn').click();
    await new Promise((r) => setTimeout(r, 400));
    const marathon = { panel: shown('statsMarathonPanel'), text: document.getElementById('statsMarathonPanel').textContent.trim() };
    document.getElementById('statsTabDailyBtn').click();
    await new Promise((r) => setTimeout(r, 350));
    window.__e2eProfile = { weekly: weekly, marathon: marathon, dailyBack: shown('statsDailyPanel') };
  })()`,
  checks: [
    {
      name: 'l’onglet Weekly remplace le panneau Daily',
      expression: `(() => { const state = window.__e2eProfile; return { ok: state.weekly.panel && !state.weekly.daily, detail: 'weekly ' + state.weekly.panel + ' / daily ' + state.weekly.daily }; })()`
    },
    {
      name: 'l’onglet Marathon affiche ses statistiques',
      expression: `(() => { const state = window.__e2eProfile; return { ok: state.marathon.panel && /\\d/.test(state.marathon.text), detail: state.marathon.text.slice(0, 70) }; })()`
    },
    {
      name: 'le retour à l’onglet Daily fonctionne',
      expression: `window.__e2eProfile.dailyBack === true`
    }
  ]
};

const FRIENDS_JOURNEY = {
  name: 'amis — état hors ligne expliqué',
  page: '/amis.html',
  settle: `!!(window.__e2eFriends && !window.__e2eFriends.pending)`,
  setup: `(async () => {
    if (window.__e2eFriends) return;
    const gate = document.getElementById('friendsGate');
    if (!gate) return;
    window.__e2eFriends = { pending: true };
    await new Promise((r) => setTimeout(r, 2500));
    window.__e2eFriends = {
      gateShown: getComputedStyle(gate).display !== 'none',
      gateText: (document.getElementById('friendsGateStatus') || gate).textContent.trim(),
      mainShown: getComputedStyle(document.getElementById('friendsMain')).display !== 'none',
      gridCount: document.getElementById('friendsGrid') ? document.getElementById('friendsGrid').children.length : -1
    };
  })()`,
  checks: [
    {
      name: 'sans serveur, la page explique pourquoi les amis sont indisponibles',
      expression: `(() => { const state = window.__e2eFriends; return { ok: state.gateShown && state.gateText.length > 0, detail: state.gateText.slice(0, 110) }; })()`
    },
    {
      name: 'la liste des amis reste vide et le panneau principal est masqué',
      expression: `(() => { const state = window.__e2eFriends; return { ok: state.mainShown === false && state.gridCount === 0, detail: 'principal ' + state.mainShown + ' · ' + state.gridCount + ' ami(s) affiché(s)' }; })()`
    }
  ]
};

// Placement du sprite du favori et recherche du sélecteur, sur la page Profil.
// Le Worker est injoignable : l'envoi du profil doit échouer proprement, sans
// empêcher l'enregistrement local de la mise en page.
const POKEFAV_STYLE_JOURNEY = {
  name: 'profil — placement du sprite et recherche FR/EN du favori',
  page: '/profile.html',
  cookies: { pk_pokefav: '1:0' },
  settle: `!!(window.__e2ePokefav && !window.__e2ePokefav.pending)`,
  setup: `(async () => {
    if (window.__e2ePokefav) return;
    const button = document.getElementById('pokefavStyleBtn');
    const modal = document.getElementById('pokefavStyleModal');
    if (!button || !modal) return;
    window.__e2ePokefav = { pending: true };

    // 1. Placement : une flèche à droite, une flèche vers le haut.
    let broadcast = null;
    document.addEventListener('pokefav:style', (event) => { broadcast = event.detail; }, { once: true });
    button.click();
    await new Promise((r) => setTimeout(r, 300));
    modal.querySelector('[data-pokefav-x="1"]').click();
    modal.querySelector('[data-pokefav-y="1"]').click();
    document.getElementById('pokefavStyleZoom').click();
    document.getElementById('pokefavStyleSpriteZoom').click();
    const previewZoom = document.getElementById('pokefavStyleIcon').style.transform;
    const preview = {
      x: document.getElementById('pokefavStyleXValue').textContent.trim(),
      y: document.getElementById('pokefavStyleYValue').textContent.trim()
    };
    document.getElementById('pokefavStyleDone').click();
    await new Promise((r) => setTimeout(r, 400));
    const stored = document.cookie.split('; ').find((part) => part.startsWith('pk_pokefav_layout=')) || '';
    const saved = decodeURIComponent(stored.slice('pk_pokefav_layout='.length));
    const pageZoom = document.getElementById('profileAvatar').style.transform;

    // 2. Recherche : trois sprites disponibles dans le Pokédex.
    await new Promise((resolve) => {
      const req = indexedDB.open('PokefeetDexDB', 4);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('dex_entries')) {
          db.createObjectStore('dex_entries', { keyPath: 'index' });
        }
      };
      req.onerror = () => resolve();
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('dex_entries', 'readwrite');
        [{ index: '1', count: 3 }, { index: '4', count: 2 }, { index: '7', count: 1 }]
          .forEach((row) => tx.objectStore('dex_entries').put(row));
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      };
    });
    document.getElementById('changePokefavBtn').click();
    await new Promise((r) => setTimeout(r, 1200));
    const grid = document.getElementById('pokefavGrid');
    const search = document.getElementById('pokefavSearch');
    const total = grid ? grid.children.length : -1;
    const filter = (value) => {
      search.value = value;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    };
    filter('bulbasaur');
    await new Promise((r) => setTimeout(r, 250));
    const english = { count: grid.children.length, text: grid.textContent };
    filter('salamèche');
    await new Promise((r) => setTimeout(r, 250));
    const french = { count: grid.children.length, text: grid.textContent };
    filter('zzz');
    await new Promise((r) => setTimeout(r, 250));
    const none = { count: grid.children.length, text: grid.textContent };

    window.__e2ePokefav = {
      preview: preview,
      saved: saved,
      broadcast: broadcast,
      zoom: { preview: previewZoom, page: pageZoom },
      total: total,
      english: english,
      french: french,
      none: none
    };
  })()`,
  checks: [
    {
      name: 'les flèches annoncent la nouvelle position',
      expression: `(() => { const state = window.__e2ePokefav; return { ok: /droite/.test(state.preview.x) && /haut|au-dessus/.test(state.preview.y), detail: state.preview.x + ' · ' + state.preview.y }; })()`
    },
    {
      name: 'la fermeture enregistre la mise en page et la diffuse au front',
      expression: `(() => { const state = window.__e2ePokefav; const event = state.broadcast || {}; return { ok: state.saved === '1|auto|1|-1|1' && event.x === 1 && event.y === -1 && event.zoom === true && event.spriteZoom === true, detail: 'cookie ' + state.saved + ' · événement ' + JSON.stringify(event) }; })()`
    },
    {
      name: 'le zoom agrandit la photo du dresseur',
      expression: `(() => { const state = window.__e2ePokefav; const zoom = state.zoom || {}; return { ok: zoom.preview === 'scale(1.35)' && zoom.page === 'scale(1.35)', detail: 'aperçu ' + zoom.preview + ' · profil ' + zoom.page }; })()`
    },
    {
      name: 'le sélecteur liste tous les sprites disponibles',
      expression: `(() => { const state = window.__e2ePokefav; return { ok: state.total === 3, detail: state.total + ' sprite(s)' }; })()`
    },
    {
      name: 'la recherche trouve par nom anglais',
      expression: `(() => { const state = window.__e2ePokefav; return { ok: state.english.count === 1 && /Bulbizarre|Bulbasaur/i.test(state.english.text), detail: state.english.count + ' · ' + state.english.text.trim().slice(0, 80) }; })()`
    },
    {
      name: 'la recherche trouve par nom français, accents compris',
      expression: `(() => { const state = window.__e2ePokefav; return { ok: state.french.count === 1 && /Salam/i.test(state.french.text), detail: state.french.count + ' · ' + state.french.text.trim().slice(0, 80) }; })()`
    },
    {
      name: 'une recherche sans résultat affiche le message dédié',
      expression: `(() => { const state = window.__e2ePokefav; return { ok: state.none.count === 1 && /Aucun Pokémon/i.test(state.none.text), detail: state.none.text.trim().slice(0, 80) }; })()`
    }
  ]
};

export const FEATURE_CASES = [
  HOME_JOURNEY,
  DAILY_JOURNEY,
  WEEKLY_JOURNEY,
  MARATHON_JOURNEY,
  DEX_JOURNEY,
  HISTORY_JOURNEY,
  CHALLENGES_JOURNEY,
  CUSTOM_CREATE_JOURNEY,
  CUSTOM_PLAY_JOURNEY,
  SETTINGS_JOURNEY,
  DATA_MANAGEMENT_JOURNEY,
  PROFILE_TABS_JOURNEY,
  POKEFAV_STYLE_JOURNEY,
  FRIENDS_JOURNEY
];