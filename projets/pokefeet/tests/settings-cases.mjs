/**
 * Cas de test navigateur des Paramètres : onglet « Notes de mise à jour » et
 * synchro du pseudo entre l'onglet Profil et l'envoi de la sauvegarde.
 *
 *  - notes : l'onglet est le seul panneau visible, reprend toutes les entrées de
 *    `data/changelog.json` dans l'ordre du module partagé
 *    (`PokefeetChangelog.sort`, date décroissante), avec badge, date, titre et
 *    lignes traduites ;
 *  - notes indisponibles : un `changelog.json` absent affiche le message
 *    d'erreur au lieu de rester sur « Chargement des notes… » ;
 *  - pseudo : sauvegarder ou effacer le pseudo de l'onglet Profil met à jour le
 *    champ « Pseudo du compte en ligne » de l'onglet Données, et l'envoi utilise
 *    bien le pseudo affiché. Les espions sont posés une seule fois par le
 *    `setup` : aucun appel réseau et aucune dépendance à l'ordre des
 *    vérifications.
 */

const NOTES_TAB = {
  name: 'paramètres — onglet Notes de mise à jour',
  page: '/settings.html',
  setup: "document.querySelector('.dm-tab-btn[data-tab=\"notes\"]').click()",
  settle:
    "document.querySelectorAll('#changelogNotes .changelog-version-group').length > 0",
  checks: [
    {
      name: 'l’onglet Notes est le seul panneau visible',
      expression:
        "(() => { const panel = document.getElementById('dmPanelNotes'); const shown = !!panel && panel.classList.contains('active') && getComputedStyle(panel).display !== 'none'; const others = Array.from(document.querySelectorAll('.dm-panel')).filter(p => p !== panel && (p.classList.contains('active') || getComputedStyle(p).display !== 'none')).map(p => p.id); return { ok: shown && others.length === 0, detail: (shown ? 'onglet actif' : 'onglet inactif') + (others.length ? ' · ouverts : ' + others.join(', ') : '') }; })()"
    },
    {
      name: 'chaque entrée du changelog a son groupe et ses lignes',
      expression:
        "(async () => { const data = await (await fetch('data/changelog.json')).json(); const groups = document.querySelectorAll('#changelogNotes .changelog-version-group'); const items = document.querySelectorAll('#changelogNotes .changelog-item'); const expected = data.reduce((sum, entry) => sum + (entry.Changelog || []).length, 0); return { ok: groups.length === data.length && items.length === expected && expected > 0, detail: groups.length + '/' + data.length + ' version(s) · ' + items.length + '/' + expected + ' ligne(s)' }; })()"
    },
    {
      name: 'les versions suivent l’ordre du module (la plus récente en tête)',
      expression:
        "(async () => { const sorted = PokefeetChangelog.sort(await (await fetch('data/changelog.json')).json()); const newest = sorted[0]; const group = document.querySelector('#changelogNotes .changelog-version-group'); const badge = (group.querySelector('.version-badge') || {}).textContent || ''; const date = (group.querySelector('.changelog-date') || {}).textContent || ''; const title = (group.querySelector('.changelog-title') || {}).textContent || ''; const dates = Array.from(document.querySelectorAll('#changelogNotes .changelog-date')).map(el => el.textContent); const inOrder = dates.join('|') === sorted.map(entry => entry.Date).join('|'); return { ok: badge === PokefeetChangelog.badgeFor(newest.Version).label && date === newest.Date && title === newest.Title && inOrder, detail: badge + ' · ' + date + ' · ' + title + (inOrder ? ' · ordre respecté' : ' · ordre différent') }; })()"
    },
    {
      name: 'les lignes affichées sont traduites et jamais vides',
      expression:
        "(async () => { const sorted = PokefeetChangelog.sort(await (await fetch('data/changelog.json')).json()); const text = document.getElementById('changelogNotes').textContent; const expected = (sorted[0].Changelog || []).map(item => PokefeetChangelog.translatedItem(item)); const missing = expected.filter(line => text.indexOf(line) === -1); const empty = Array.from(document.querySelectorAll('#changelogNotes .changelog-item')).filter(li => !li.textContent.trim()).length; const raw = /\{\w+\}|undefined|NaN/.test(text); return { ok: expected.length > 0 && missing.length === 0 && empty === 0 && !raw, detail: missing.length ? 'manque : ' + missing[0] : empty + ' ligne(s) vide(s) · ' + (raw ? 'jeton brut affiché' : 'texte propre') }; })()"
    }
  ]
};

const NOTES_UNAVAILABLE = {
  name: 'paramètres — notes de mise à jour indisponibles',
  page: '/settings.html',
  faults: ['data/changelog.json'],
  setup: "document.querySelector('.dm-tab-btn[data-tab=\"notes\"]').click()",
  settle:
    "(() => { const host = document.getElementById('changelogNotes'); return !!host && host.textContent.indexOf('Chargement des notes') === -1; })()",
  checks: [
    {
      name: 'l’onglet annonce l’échec au lieu de charger indéfiniment',
      expression:
        "(() => { const host = document.getElementById('changelogNotes'); const text = host.textContent.trim(); return { ok: /Impossible de charger les notes/.test(text) && host.querySelectorAll('.changelog-version-group').length === 0, detail: text.slice(0, 90) }; })()"
    }
  ]
};

/** Champ du profil, champ d'envoi et cookie doivent porter le même pseudo. */
const pseudoState =
  "(expected) => { const profile = document.getElementById('pseudoInput'); const cloud = document.getElementById('cloudPseudo'); const saved = document.cookie.match(/(?:^|;\\s*)pk_pseudo=([^;]+)/); const cookie = saved ? decodeURIComponent(saved[1]) : null; return { ok: !!profile && !!cloud && profile.value === expected && cloud.value === expected && cookie === expected, detail: 'profil « ' + (profile ? profile.value : 'absent') + ' » · envoi « ' + (cloud ? cloud.value : 'absent') + ' » · cookie « ' + cookie + ' »' }; }";

const PSEUDO_SYNC = {
  name: 'paramètres — le pseudo du Profil alimente l’envoi de la sauvegarde',
  page: '/settings.html',
  // Espions posés une seule fois, puis pseudo saisi dans l'onglet Profil : le
  // settle attend que le champ d'envoi de l'onglet Données ait suivi.
  setup:
    "(() => { if (typeof PokefeetCloud !== 'undefined' && typeof PokefeetCloudProfile !== 'undefined' && !window.__pkSpies) { const spies = { pushed: [], profiles: [] }; PokefeetCloud.push = async function (pseudo) { spies.pushed.push(pseudo); return { ok: true, pseudo: pseudo, savedAt: new Date().toISOString() }; }; PokefeetCloudProfile.send = async function (pseudo) { spies.profiles.push(pseudo); return { ok: true, pseudo: pseudo, updated_at: new Date().toISOString(), level: 3 }; }; window.__pkSpies = spies; } document.querySelector('.dm-tab-btn[data-tab=\"profile\"]').click(); const input = document.getElementById('pseudoInput'); if (!input) return; input.value = 'PseudoSync01'; document.getElementById('savePseudoBtn').click(); })()",
  settle:
    "(() => { const cloud = document.getElementById('cloudPseudo'); return !!cloud && cloud.value === 'PseudoSync01'; })()",
  checks: [
    {
      name: 'sauvegarder le pseudo de l’onglet Profil remplit le champ d’envoi',
      expression: '(' + pseudoState + ")('PseudoSync01')"
    },
    {
      name: 'l’envoi de la sauvegarde utilise le pseudo affiché',
      expression:
        "(async () => { if (!window.__pkSpies) return { ok: false, detail: 'espions absents' }; document.querySelector('.dm-tab-btn[data-tab=\"data\"]').click(); document.getElementById('cloudPushBtn').click(); await new Promise(r => setTimeout(r, 500)); const spies = window.__pkSpies; const status = document.getElementById('cloudStatus').textContent; return { ok: spies.pushed.length === 1 && spies.pushed[0] === 'PseudoSync01' && spies.profiles[0] === 'PseudoSync01' && status.indexOf('PseudoSync01') !== -1, detail: 'sauvegarde « ' + spies.pushed.join(', ') + ' » · profil « ' + spies.profiles.join(', ') + ' » · ' + status.trim() }; })()"
    },
    {
      name: 'un nouveau pseudo est pris en compte pour l’envoi suivant',
      expression:
        "(async () => { if (!window.__pkSpies) return { ok: false, detail: 'espions absents' }; document.querySelector('.dm-tab-btn[data-tab=\"profile\"]').click(); const input = document.getElementById('pseudoInput'); input.value = 'PseudoSync02'; document.getElementById('savePseudoBtn').click(); await new Promise(r => setTimeout(r, 100)); const state = (" +
        pseudoState +
        ")('PseudoSync02'); document.querySelector('.dm-tab-btn[data-tab=\"data\"]').click(); document.getElementById('cloudPushBtn').click(); await new Promise(r => setTimeout(r, 500)); const pushed = window.__pkSpies.pushed; return { ok: state.ok && pushed.length === 2 && pushed[1] === 'PseudoSync02', detail: state.detail + ' · dernier envoi « ' + pushed[pushed.length - 1] + ' »' }; })()"
    },
    {
      name: 'effacer le pseudo vide aussi le champ d’envoi et bloque l’envoi',
      expression:
        "(async () => { if (!window.__pkSpies) return { ok: false, detail: 'espions absents' }; document.querySelector('.dm-tab-btn[data-tab=\"profile\"]').click(); document.getElementById('clearPseudoBtn').click(); await new Promise(r => setTimeout(r, 100)); const profile = document.getElementById('pseudoInput').value; const cloud = document.getElementById('cloudPseudo').value; const saved = document.cookie.match(/(?:^|;\\s*)pk_pseudo=([^;]+)/); const before = window.__pkSpies.pushed.length; document.querySelector('.dm-tab-btn[data-tab=\"data\"]').click(); document.getElementById('cloudPushBtn').click(); await new Promise(r => setTimeout(r, 200)); const status = document.getElementById('cloudStatus').textContent; return { ok: profile === '' && cloud === '' && !saved && window.__pkSpies.pushed.length === before && /pseudo/i.test(status), detail: 'profil « ' + profile + ' » · envoi « ' + cloud + ' » · ' + status.trim() }; })()"
    }
  ]
};

export const SETTINGS_CASES = [NOTES_TAB, NOTES_UNAVAILABLE, PSEUDO_SYNC];
