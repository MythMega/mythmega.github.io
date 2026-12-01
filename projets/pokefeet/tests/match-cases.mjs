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
  }
];
