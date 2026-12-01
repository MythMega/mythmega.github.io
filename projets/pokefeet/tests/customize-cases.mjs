/**
 * Cas de test navigateur de l'onglet « Personnalisations » du profil.
 *
 * L'onglet a quitté les Paramètres pour le profil (v6.0) : les cas vérifient
 * qu'il fonctionne à sa nouvelle place et qu'il ne reste rien de l'ancien
 * onglet dans settings.html.
 *
 *  - profil : le panneau s'ouvre seul, la grille des fonds se remplit quand on
 *    choisit une catégorie, la barre Pokédollars affiche un solde et le
 *    sélecteur fonds/boutons bascule ;
 *  - paramètres : il ne reste que Paramètres, Profil, Données et Développeur,
 *    sans panneau ni popup d'achat de cosmétiques.
 */

/** Panneau ouvert et les autres refermés. */
const ONLY_CUSTOMIZE_VISIBLE =
  "(() => { const p = document.getElementById('statsCustomizePanel'); const others = ['statsDailyPanel', 'statsWeeklyPanel', 'statsMarathonPanel', 'statsTrophiesPanel', 'statsRewardsPanel'].map(id => document.getElementById(id)).filter(Boolean); return { ok: !!p && getComputedStyle(p).display !== 'none' && others.every(o => getComputedStyle(o).display === 'none'), detail: p ? 'panneau ' + getComputedStyle(p).display : 'panneau absent' }; })()";

/** Catégories construites et panneau ouvert. */
const CATEGORIES_READY =
  "(() => { const p = document.getElementById('statsCustomizePanel'); const tabs = document.querySelectorAll('#cosmeticBgSubtabs .cosmetic-subtab-btn'); return !!p && getComputedStyle(p).display !== 'none' && tabs.length > 1; })()";

const PROFILE_CUSTOMIZE_TAB = {
  name: 'profil — onglet Personnalisations avec la grille de cosmétiques',
  page: '/profile.html',
  setup: 'document.getElementById("statsTabCustomizeBtn").click()',
  settle: CATEGORIES_READY,
  checks: [
    {
      name: 'le panneau Personnalisations est le seul visible',
      expression: ONLY_CUSTOMIZE_VISIBLE
    },
    {
      name: 'les catégories et le sélecteur de type sont construits',
      expression:
        "(() => { const cats = Array.from(document.querySelectorAll('#cosmeticBgSubtabs .cosmetic-subtab-btn')).map(b => b.textContent.trim()); const types = document.querySelectorAll('#cosmeticTypeToggle button').length; return { ok: cats.length > 1 && types === 2, detail: cats.join(' / ') + ' — ' + types + ' type(s)' }; })()"
    },
    {
      name: 'choisir une catégorie remplit la grille des fonds',
      expression:
        "(async () => { const btns = document.querySelectorAll('#cosmeticBgSubtabs .cosmetic-subtab-btn'); if (btns.length < 2) return { ok: false, detail: 'une seule catégorie' }; const name = btns[1].textContent.trim(); btns[1].click(); await new Promise(r => setTimeout(r, 400)); const grid = document.querySelectorAll('#cosmeticsBgGrid .cosmetic-btn').length; return { ok: grid > 1, detail: grid + ' cosmétique(s) dans « ' + name + ' »' }; })()"
    },
    {
      name: 'la barre Pokédollars affiche un solde',
      expression:
        "(() => { const el = document.getElementById('dmWalletBalance'); const text = el ? el.textContent.trim() : ''; return { ok: /\\d/.test(text) && /P$/.test(text) && !!document.getElementById('dmWalletSpent'), detail: text }; })()"
    },
    {
      name: 'le basculement fonds / boutons fonctionne',
      expression:
        "(async () => { const btn = document.querySelector('#cosmeticTypeToggle button[data-type=\"Background-Buttons\"]'); btn.click(); await new Promise(r => setTimeout(r, 300)); const content = document.querySelector('.cosmetic-type-content[data-type=\"Background-Buttons\"]'); const grid = document.querySelectorAll('#cosmeticsBtnGrid .cosmetic-btn').length; return { ok: !!content && content.classList.contains('active') && grid > 1, detail: grid + ' bouton(s)' }; })()"
    },
    {
      name: 'la popup d’achat accompagne l’onglet',
      expression: "!!document.getElementById('shopUnlockPopup') && !!document.getElementById('shopUnlockBuy')"
    },
    {
      name: 'l’ancien panneau des Paramètres n’existe plus',
      expression: "document.getElementById('dmPanelCustomize') === null"
    }
  ]
};

const SETTINGS_WITHOUT_CUSTOMIZE = {
  name: 'paramètres — l’onglet Personnalisations a été retiré',
  page: '/settings.html',
  settle: "document.readyState === 'complete'",
  checks: [
    {
      name: 'les onglets sont Paramètres, Profil, Notes de mise à jour, Données et Développeur',
      expression:
        "(() => { const tabs = Array.from(document.querySelectorAll('.dm-tab-btn')).map(btn => btn.dataset.tab); return { ok: tabs.join(',') === 'params,profile,notes,data,dev', detail: tabs.join(',') }; })()"
    },
    {
      name: 'aucun panneau ni popup de cosmétiques ne subsiste',
      expression:
        "(() => { const left = ['dmPanelCustomize', 'shopUnlockPopup', 'cosmeticsBgGrid', 'cosmeticTypeToggle'].filter(id => document.getElementById(id)); return { ok: left.length === 0, detail: left.length ? 'présent : ' + left.join(', ') : 'nettoyé' }; })()"
    },
    {
      name: 'la page ne contient plus de grille de cosmétiques',
      expression: "document.querySelectorAll('.cosmetic-btn').length === 0"
    }
  ]
};

// Sélecteur d'icônes de la photo de profil : « Mes icônes » ne montre que ce
// qui est débloqué (dresseur par défaut en tête), les onglets niveau et
// challenge ne montrent que les verrouillées dont c'est la condition.
const PROFILE_AVATAR_SELECTOR = {
  name: 'profil — sélecteur d’icônes : débloquées, niveau et challenge',
  page: '/profile.html',
  setup: "document.getElementById('changeAvatarBtn').click()",
  settle:
    "(() => { const modal = document.getElementById('avatarModal'); return !!modal && !modal.hidden && document.querySelectorAll('#avatarGrid .avatar-item').length > 0; })()",
  checks: [
    {
      name: '« Mes icônes » n’affiche que les icônes débloquées',
      expression: `(() => {
        document.querySelector('#avatarModal [data-avatar-tab="owned"]').click();
        const icons = PokefeetProfileIcons.all();
        const unlocked = icons.filter(function (icon) { return PokefeetProfileIcons.isUnlocked(icon); });
        const expected = unlocked.map(function (icon) { return PokefeetProfileIcons.path(icon); });
        const items = Array.from(document.querySelectorAll('#avatarGrid .avatar-item'));
        const paths = items.map(function (item) { const img = item.querySelector('img'); return img ? img.getAttribute('src') : ''; });
        const locked = document.querySelectorAll('#avatarGrid .avatar-item.locked').length;
        const missing = expected.filter(function (path) { return paths.indexOf(path) === -1; }).length;
        const extra = paths.filter(function (path) { return expected.indexOf(path) === -1; }).length;
        return {
          ok: unlocked.length > 1 && items.length === unlocked.length && locked === 0 && missing === 0 && extra === 0,
          detail: items.length + ' affichée(s) / ' + unlocked.length + ' débloquée(s) · ' + locked + ' verrouillée(s) · ' + missing + ' manquante(s) · ' + extra + ' en trop'
        };
      })()`
    },
    {
      name: 'le dresseur par défaut est en tête de « Mes icônes »',
      expression: `(() => {
        const first = document.querySelector('#avatarGrid .avatar-item');
        const defaultIcon = PokefeetProfileIcons.byId('default');
        const img = first ? first.querySelector('img') : null;
        return {
          ok: !!first && !!img && img.getAttribute('src') === PokefeetProfileIcons.path(defaultIcon),
          detail: img ? 'première icône : ' + img.getAttribute('alt') : 'grille vide'
        };
      })()`
    },
    {
      name: 'l’onglet niveau ne montre que les icônes verrouillées par le niveau',
      expression: `(() => {
        document.querySelector('#avatarModal [data-avatar-tab="level"]').click();
        const icons = PokefeetProfileIcons.all();
        const expected = icons.filter(function (icon) {
          const reason = PokefeetProfileIcons.lockReason(icon);
          return !PokefeetProfileIcons.isUnlocked(icon) && !!reason && reason.type === 'level';
        });
        const expectedPaths = expected.map(function (icon) { return PokefeetProfileIcons.path(icon); });
        const items = Array.from(document.querySelectorAll('#avatarGrid .avatar-item'));
        const paths = items.map(function (item) { const img = item.querySelector('img'); return img ? img.getAttribute('src') : ''; });
        const unlockedShown = items.filter(function (item) { return !item.classList.contains('locked') || item.tagName !== 'DIV'; }).length;
        const badHints = items.filter(function (item) {
          const hint = (item.querySelector('.avatar-item-hint') || {}).textContent || '';
          return !/Niveau \\d+ requis/.test(hint);
        }).length;
        const missing = expectedPaths.filter(function (path) { return paths.indexOf(path) === -1; }).length;
        const extra = paths.filter(function (path) { return expectedPaths.indexOf(path) === -1; }).length;
        return {
          ok: expected.length > 0 && items.length === expected.length && unlockedShown === 0 && badHints === 0 && missing === 0 && extra === 0,
          detail: items.length + ' verrouillée(s) niveau / ' + expected.length + ' attendue(s) · ' + unlockedShown + ' ouverte(s) · ' + badHints + ' indice(s) hors niveau · ' + missing + ' manquante(s) · ' + extra + ' en trop'
        };
      })()`
    },
    {
      name: 'l’onglet challenge ne montre que les icônes verrouillées par un challenge, avec son nom',
      expression: `(async () => {
        document.querySelector('#avatarModal [data-avatar-tab="challenge"]').click();
        const icons = PokefeetProfileIcons.all();
        const expected = icons.filter(function (icon) {
          const reason = PokefeetProfileIcons.lockReason(icon);
          return !PokefeetProfileIcons.isUnlocked(icon) && !!reason && reason.type === 'challenge';
        });
        const expectedPaths = expected.map(function (icon) { return PokefeetProfileIcons.path(icon); });
        const read = function () {
          const items = Array.from(document.querySelectorAll('#avatarGrid .avatar-item'));
          return items.map(function (item) {
            const img = item.querySelector('img');
            return {
              item: item,
              src: img ? img.getAttribute('src') : '',
              hint: (item.querySelector('.avatar-item-hint') || {}).textContent || ''
            };
          });
        };
        let shown = read();
        // Les noms des challenges arrivent après le catalogue : on attend qu’ils
        // soient résolus avant de juger les indices.
        for (let tries = 0; tries < 30 && shown.some(function (entry) { return /Challenge \\S+ à terminer/.test(entry.hint); }); tries++) {
          await new Promise(function (resolve) { setTimeout(resolve, 100); });
          shown = read();
        }
        const paths = shown.map(function (entry) { return entry.src; });
        const unlockedShown = shown.filter(function (entry) { return !entry.item.classList.contains('locked') || entry.item.tagName !== 'DIV'; }).length;
        const badHints = shown.filter(function (entry) { return !/Challenge .+ à terminer/.test(entry.hint); }).length;
        const unnamed = shown.filter(function (entry) {
          const icon = expected.find(function (candidate) { return PokefeetProfileIcons.path(candidate) === entry.src; });
          if (!icon) return true;
          const condition = (icon.UnlockConditions || []).find(function (c) { return String(c.Type) === 'challenge'; }) || {};
          const name = PokefeetProfileIcons.challengeName(condition.Value);
          return !name || entry.hint.indexOf(name) === -1;
        }).length;
        const missing = expectedPaths.filter(function (path) { return paths.indexOf(path) === -1; }).length;
        const extra = paths.filter(function (path) { return expectedPaths.indexOf(path) === -1; }).length;
        return {
          ok: expected.length > 0 && shown.length === expected.length && unlockedShown === 0 && badHints === 0 && unnamed === 0 && missing === 0 && extra === 0,
          detail: shown.length + ' verrouillée(s) challenge / ' + expected.length + ' attendue(s) · ' + unlockedShown + ' ouverte(s) · ' + unnamed + ' sans nom · ' + missing + ' manquante(s) · ' + extra + ' en trop' + (shown[0] ? ' · « ' + shown[0].hint + ' »' : '')
        };
      })()`
    }
  ]
};

export const CUSTOMIZE_CASES = [PROFILE_CUSTOMIZE_TAB, PROFILE_AVATAR_SELECTOR, SETTINGS_WITHOUT_CUSTOMIZE];
