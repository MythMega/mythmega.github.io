/**
 * Cas de test navigateur des matchs (`match.html` et `weekly-match.html`).
 *
 * La page parle au Worker en ligne pour vérifier le profil ; sans lui, elle
 * affiche simplement le choix « créer / rejoindre » (match privé) ou la porte
 * d'accès au profil (weekly match). Ces cas ne jouent pas de partie : ils
 * vérifient les formulaires, l'absence de relance depuis la page et la fenêtre
 * parfaite de 15 s.
 */
export const MATCH_CASES = [
  {
    name: 'match privé — créer ou rejoindre',
    page: '/match.html',
    settle: '!document.getElementById("cmChoose").hidden',
    checks: [
      {
        name: 'la page propose de créer ou de rejoindre un match',
        expression: '(() => { const create = document.getElementById("cmShowCreate"); const join = document.getElementById("cmShowJoin"); const visible = (el) => !!el && el.offsetParent !== null; return { ok: visible(create) && visible(join), detail: (create ? create.textContent.trim() : "créer absent") + " / " + (join ? join.textContent.trim() : "rejoindre absent") }; })()'
      },
      {
        name: 'aucun panneau de partie n’est ouvert au chargement',
        expression: 'document.getElementById("cmCreate").hidden && document.getElementById("cmLobby").hidden && document.getElementById("cmGame").hidden && document.getElementById("cmDone").hidden && document.getElementById("cmOver").hidden'
      },
      {
        name: 'le scoreboard et le score restent cachés hors partie',
        expression: 'document.getElementById("cmBoardCard").hidden && getComputedStyle(document.getElementById("cmHeaderScore")).display === "none"'
      },
      {
        name: 'aucune relance n’est proposée après le match',
        expression: '(() => { const done = document.getElementById("cmDone"); const text = done ? done.textContent : ""; return { ok: document.getElementById("cmAgain") === null && text.indexOf("Rejouer") === -1, detail: document.getElementById("cmAgain") ? "bouton présent" : text.trim().slice(0, 80) }; })()'
      },
      {
        name: 'la fenêtre parfaite des matchs est de 15 secondes',
        expression: '(async () => { const raw = await (await fetch("settings/config.json")).json(); const page = AppConfig.get().weeklyMatch; return { ok: raw.weeklyMatch.perfectWindowSeconds === 15 && page.perfectWindowSeconds === 15 && page.perfectWindowSeconds < page.roundSeconds, detail: "fichier " + raw.weeklyMatch.perfectWindowSeconds + " s · page " + page.perfectWindowSeconds + " s sur " + page.roundSeconds + " s" }; })()'
      }
    ]
  },
  {
    name: 'match privé — formulaire de création',
    page: '/match.html',
    settle: '!document.getElementById("cmChoose").hidden || !document.getElementById("cmCreate").hidden',
    setup: '(() => { document.getElementById("cmShowCreate").click(); const count = document.getElementById("cmCount"); count.value = "3"; count.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("input[name=\\"cmMode\\"][value=\\"defined\\"]").click(); })()',
    checks: [
      {
        name: 'le panneau de création remplace le choix',
        expression: '!document.getElementById("cmCreate").hidden && document.getElementById("cmChoose").hidden'
      },
      {
        name: 'le curseur a un cran par durée configurée',
        expression: '(() => { const slider = document.getElementById("cmDuration"); const labels = []; for (let i = 0; i <= Number(slider.max); i++) { slider.value = String(i); slider.dispatchEvent(new Event("input", { bubbles: true })); labels.push(document.getElementById("cmDurationLabel").textContent.trim()); } return { ok: slider.max === "7" && labels.length === 8 && labels.every((label) => label.length > 2), detail: labels.join(" | ") }; })()'
      },
      {
        name: 'le mode défini ouvre la liste de Pokémon',
        expression: '(() => { const field = document.getElementById("cmPickField"); const status = document.getElementById("cmPickStatus").textContent; return { ok: !field.hidden && /0\\s*\\/\\s*3/.test(status), detail: status.trim() }; })()'
      },
      {
        name: 'le bouton de création reste utilisable',
        expression: '(() => { const button = document.getElementById("cmCreateBtn"); return { ok: !!button && button.offsetParent !== null, detail: button ? button.textContent.trim() + (button.disabled ? " (désactivé)" : "") : "absent" }; })()'
      }
    ]
  },
  {
    name: 'weekly match — pas de relance et fenêtre parfaite de 15 s',
    page: '/weekly-match.html',
    settle: 'document.getElementById("matchDots").children.length > 0',
    checks: [
      {
        name: 'le bouton Rejouer a disparu de la fin de match',
        expression: '(() => { const done = document.getElementById("matchDone"); const text = done ? done.textContent : ""; return { ok: document.getElementById("matchAgain") === null && text.indexOf("Rejouer") === -1 && text.indexOf("Play again") === -1, detail: document.getElementById("matchAgain") ? "bouton présent" : text.trim().slice(0, 80) }; })()'
      },
      {
        name: 'la fenêtre parfaite du weekly match est de 15 secondes',
        expression: '(() => { const match = AppConfig.get().weeklyMatch; return { ok: match.perfectWindowSeconds === 15 && match.perfectWindowSeconds < match.roundSeconds, detail: match.perfectWindowSeconds + " s sur " + match.roundSeconds + " s" }; })()'
      }
    ]
  },
  {
    name: 'weekly match — relance bloquée quand la semaine est déjà jouée',
    page: '/weekly-match.html',
    // Les espions remplacent le Worker : la page lit la ligne `you` du
    // scoreboard comme après un rechargement, puis retente le lobby.
    setup:
      '(() => { if (!window.__e2eWeekStubs) { window.__e2eWeekStubs = true; PokefeetCloudProfile.getOwn = async function () { return { ok: true, exists: true, pseudo: "Testeur" }; }; PokefeetCloudMatch.leaderboard = async function () { const you = { pseudo: "Testeur", total: 1500, best_round: 150, rounds: 20 }; return { ok: true, entries: [you], you: you }; }; } document.getElementById("matchRefresh").click(); document.getElementById("matchGateRetry").click(); })()',
    settle:
      '(() => { const note = document.getElementById("matchAlreadyPlayed"); const start = document.getElementById("matchStart"); return !!note && !note.hidden && !!start && start.disabled && document.getElementById("matchDots").children.length > 0; })()',
    checks: [
      {
        name: 'le lobby annonce le match déjà joué et désactive le départ',
        expression: '(() => { const note = document.getElementById("matchAlreadyPlayed"); const start = document.getElementById("matchStart"); const intro = document.getElementById("matchIntro"); const lobby = document.getElementById("matchLobby"); const ok = !!note && !note.hidden && /1500/.test(note.textContent) && /20/.test(note.textContent) && !!start && start.disabled && !!intro && intro.hidden && !!lobby && !lobby.hidden; return { ok, detail: (note ? note.textContent.trim() : "note absente") + " · bouton " + (start && start.disabled ? "désactivé" : "actif") }; })()'
      },
      {
        name: 'cliquer sur Commencer ne lance pas de partie',
        expression: '(() => { document.getElementById("matchStart").click(); return { ok: document.getElementById("matchGame").hidden && !document.getElementById("matchLobby").hidden, detail: document.getElementById("matchGame").hidden ? "aucune partie lancée" : "partie lancée" }; })()'
      }
    ]
  },
  {
    name: 'weekly match — un match interrompu reste jouable',
    page: '/weekly-match.html',
    // Ligne `you` incomplète (5 rounds) : la semaine n'est pas terminée, le
    // départ doit rester possible. Le settle attend que le scoreboard soit
    // rendu, donc que `you` ait été lu.
    setup:
      '(() => { if (!window.__e2eWeekPartial) { window.__e2eWeekPartial = true; PokefeetCloudProfile.getOwn = async function () { return { ok: true, exists: true, pseudo: "Testeur" }; }; PokefeetCloudMatch.leaderboard = async function () { const you = { pseudo: "Testeur", total: 300, best_round: 150, rounds: 5 }; return { ok: true, entries: [you], you: you }; }; } document.getElementById("matchRefresh").click(); document.getElementById("matchGateRetry").click(); })()',
    settle:
      '(() => { const start = document.getElementById("matchStart"); const lobby = document.getElementById("matchLobby"); return !!start && !start.disabled && !!lobby && !lobby.hidden && document.querySelectorAll("#matchBoardBody tr").length === 1; })()',
    checks: [
      {
        name: 'un match partiel ne bloque pas le départ ni n’affiche le message',
        expression: '(() => { const note = document.getElementById("matchAlreadyPlayed"); const intro = document.getElementById("matchIntro"); const start = document.getElementById("matchStart"); return { ok: !!note && note.hidden && !!intro && !intro.hidden && !!start && !start.disabled, detail: (note && note.hidden ? "note masquée" : "note affichée") + " · bouton " + (start.disabled ? "désactivé" : "actif") }; })()'
      }
    ]
  },
  {
    name: 'weekly match — config à 30 Pokémon ramenée à 20 rounds',
    page: '/weekly-match.html',
    // Le banc sert une configuration à 30 Pokémon : sans plafond la page
    // afficherait 30 manches et enverrait `count: 30`, que le Worker refuse
    // (`400 invalid_count`).
    corrupt: { 'settings/config.json': '{"weeklyMatch":{"pokemonCount":30}}' },
    setup:
      '(() => { if (!window.__e2eCap) { if (typeof PokefeetAccount === "undefined" || typeof PokefeetCloudMatch === "undefined" || typeof PokefeetCloudProfile === "undefined") return; window.__e2eCap = true; window.__e2eSent = null; const realFetch = window.fetch; window.fetch = async function (url, init) { if (String(url).indexOf("/matches/weekly") !== -1 && init && init.method === "POST") { window.__e2eSent = JSON.parse(init.body); return new Response(JSON.stringify({ week: window.__e2eSent.week, saved: window.__e2eSent.rounds.length }), { status: 201, headers: { "Content-Type": "application/json" } }); } return realFetch.apply(window, arguments); }; PokefeetAccount.get = function () { return "11111111-2222-4333-8444-555555555555"; }; PokefeetCloudProfile.getOwn = async function () { return { ok: true, exists: true, pseudo: "Testeur" }; }; PokefeetCloudMatch.leaderboard = async function () { return { ok: true, entries: [], you: null }; }; } document.getElementById("matchRefresh").click(); document.getElementById("matchGateRetry").click(); })()',
    settle:
      '(() => { const dots = document.querySelectorAll("#matchDots .round-dot").length; const start = document.getElementById("matchStart"); const lobby = document.getElementById("matchLobby"); return AppConfig.get().weeklyMatch.pokemonCount === 30 && dots === 20 && !!start && !start.disabled && !!lobby && !lobby.hidden; })()',
    checks: [
      {
        name: 'le match reste à 20 rounds malgré la config à 30',
        expression: '(() => { const count = AppConfig.get().weeklyMatch.pokemonCount; const dots = document.querySelectorAll("#matchDots .round-dot").length; return { ok: count === 30 && dots === 20, detail: "config " + count + " · " + dots + " manches" }; })()'
      },
      {
        name: 'le count envoyé ne dépasse jamais 20',
        expression: '(async () => { const week = document.getElementById("matchWeek").textContent; const result = await PokefeetCloudMatch.saveRound(week, { index: 0, timeLeft: 10, score: 12.5 }); const sent = window.__e2eSent; return { ok: result.ok === true && !!sent && sent.count === 20 && sent.rounds.length === 1, detail: "count envoyé " + (sent ? sent.count : "aucun") }; })()'
      }
    ]
  }
];
