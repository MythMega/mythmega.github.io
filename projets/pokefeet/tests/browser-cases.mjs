/**
 * Cas de test navigateur « page entière » pour scripts/test-save-load.mjs.
 *
 * Chaque cas charge une vraie page de l'application, éventuellement avec des
 * fichiers de data/ en panne, puis évalue des assertions dans la page.
 *
 * Propriétés reconnues :
 *  - `page`    : chemin de la page à charger (depuis la racine du projet) ;
 *  - `faults`  : fichiers servis en 404 (fichier de données absent) ;
 *  - `corrupt` : fichiers servis en 200 avec un contenu invalide (manifeste cassé) ;
 *  - `cookies` : cookies posés avant la navigation (données de jeu simulées) ;
 *  - `setup`   : expression exécutée une fois la page chargée (ex. ouvrir un onglet) ;
 *  - `settle`  : expression interrogée jusqu'à devenir vraie, ou jusqu'au délai ;
 *  - `checks`  : assertions { name, expression, match? | expect? }. L'expression est
 *                évaluée dans la page ; elle peut renvoyer un booléen ou
 *                { ok, detail }. `match` compare une sous-chaîne, `expect` une
 *                égalité stricte ; sinon la valeur doit être vraie.
 *
 * Chaque cas vérifie en plus automatiquement qu'aucune exception n'est remontée
 * jusqu'au navigateur : les erreurs attrapées par le code restent de simples
 * messages console, elles ne font pas échouer le test.
 *
 * Les parcours de bout en bout (functionalités et éditeur de sauvegarde) vivent
 * dans `tests/features-cases.mjs` et `tests/save-editor-cases.mjs`.
 *
 * Note sur data-files.js : un fichier de data/ manquant est toléré tant qu'un
 * autre fichier du même manifeste se charge (les entrées manquantes sont
 * simplement absentes), mais un manifeste absent ou invalide fait échouer le
 * chargement complet du jeu de données. Les cas ci-dessous couvrent les deux.
 */

import { PWA_CASES } from './pwa-cases.mjs';
import { LEVEL_CASES } from './challenge-level-cases.mjs';
import { SHOP_CASES } from './shop-cases.mjs';
import { WHATS_NEW_CASES } from './whats-new-cases.mjs';
import { CUSTOMIZE_CASES } from './customize-cases.mjs';
import { WALLET_CASES } from './wallet-cases.mjs';
import { MATCH_CASES } from './match-cases.mjs';
import { SETTINGS_CASES } from './settings-cases.mjs';
import { FEATURE_CASES } from './features-cases.mjs';
import { SAVE_EDITOR_CASES } from './save-editor-cases.mjs';

const XP_SCALE_PAGE = {
  name: 'profil — barème d’XP cohérent avec la courbe',
  page: '/profile.html',
  settle: '/Niveau \\d+/.test((document.getElementById("statsLevel") || {}).textContent || "")',
  checks: [
    {
      name: 'le coût du niveau 99 → 100 affiché vient de la courbe',
      expression: '(() => { const shown = document.getElementById("xpLevelCost100").textContent; return { ok: shown === String(PokefeetXP.levelCost(99)), detail: shown + " / attendu " + PokefeetXP.levelCost(99) }; })()'
    },
    {
      name: 'le total cumulé affiché vient de la courbe',
      expression: '(() => { const shown = document.getElementById("xpLevelTotal").textContent; return { ok: shown === String(PokefeetXP.xpToReach(100)), detail: shown + " / attendu " + PokefeetXP.xpToReach(100) }; })()'
    },
    {
      name: 'chaque ligne du barème annonce son vrai palier',
      expression: '(() => { const rows = Array.from(document.querySelectorAll("#xpScaleModal [data-level]")); const bad = rows.filter(r => { const level = Number(r.dataset.level); return r.textContent.indexOf(String(level)) === -1 || r.textContent.indexOf(String(level + 1)) === -1; }); return { ok: rows.length > 0 && bad.length === 0, detail: rows.length + " ligne(s), " + bad.length + " incorrecte(s)" }; })()'
    },
    {
      name: 'le texte d’introduction n’affiche plus de jeton brut',
      expression: '(() => { const el = document.getElementById("xpLevelsDesc"); const text = el ? el.textContent : ""; return { ok: !!el && text.indexOf("{step}") === -1 && text.indexOf("{total}") === -1, detail: text.trim().slice(0, 90) }; })()'
    },
    {
      name: 'le niveau affiché est celui que la courbe déduit de l’XP totale',
      expression: '(async () => { const el = document.getElementById("statsLevel"); const shown = Number((el.textContent.match(/Niveau (\\d+)/) || [])[1]); const expected = PokefeetXP.getLevel(await PokefeetXP.computeTotalXP()); return { ok: shown === expected, detail: "affiché " + shown + " / calculé " + expected }; })()'
    }
  ]
};

const TROPHIES_MANIFEST_FAULT = {
  name: 'profil — manifeste des trophées indisponible',
  page: '/profile.html',
  faults: ['data/trophiesfiles.json'],
  setup: 'document.getElementById("statsTabTrophiesBtn").click()',
  settle: '!!document.querySelector(".trophies-empty")',
  checks: [
    {
      name: 'l’onglet Trophées annonce l’absence de données',
      expression: '(() => { const el = document.querySelector(".trophies-empty"); return { ok: !!el && /Aucun trophée/.test(el.textContent), detail: el ? el.textContent.trim() : "aucun message" }; })()'
    },
    {
      name: 'aucune carte de trophée n’est affichée',
      expression: 'document.querySelectorAll(".trophy-entry").length === 0'
    },
    {
      name: 'la grille ne contient que le message d’état vide',
      expression: '(() => { const grid = document.getElementById("trophiesGrid"); if (!grid) return { ok: false, detail: "grille absente" }; const kids = Array.from(grid.children); return { ok: kids.length === 1 && kids[0].classList.contains("trophies-empty"), detail: kids.length + " enfant(s)" }; })()'
    },
    {
      name: 'le niveau reste affiché sans valeur cassée',
      expression: '(async () => { const level = (document.getElementById("statsLevel") || {}).textContent || ""; const expected = PokefeetXP.getLevel(await PokefeetXP.computeTotalXP()); return { ok: new RegExp("Niveau " + expected + "\\\\b").test(level) && !/NaN|undefined/.test(document.body.innerText), detail: level.trim() }; })()'
    }
  ]
};

const REWARDS_MANIFEST_FAULT = {
  name: 'profil — manifeste des récompenses absent',
  page: '/profile.html',
  faults: ['data/rewardsfiles.json'],
  setup: 'document.getElementById("statsTabRewardsBtn").click()',
  settle: '(() => { const el = document.getElementById("rewardComingSoon"); return !!el && getComputedStyle(el).display !== "none"; })()',
  checks: [
    {
      name: 'l’onglet Récompenses bascule sur son message d’attente',
      expression: '(() => { const el = document.getElementById("rewardComingSoon"); return { ok: !!el && el.textContent.trim().length > 0, detail: el ? el.textContent.trim() : "élément absent" }; })()'
    },
    {
      name: 'la grille de récompenses est masquée',
      expression: '(() => { const el = document.getElementById("rewardsGrid"); if (!el) return { ok: false, detail: "élément absent" }; const cs = getComputedStyle(el); return { ok: cs.display === "none", detail: "inline=" + (el.style.display || "(vide)") + " / calculé=" + cs.display }; })()'
    },
    {
      name: 'aucune carte de récompense n’est construite',
      expression: 'document.querySelectorAll("#rewardsGrid > *").length === 0'
    },
    {
      name: 'les badges du profil restent rendus sans récompenses',
      expression: '(() => { const el = document.getElementById("profileBadges"); return !!el && document.querySelectorAll(".profile-badge-icon").length === 0; })()'
    }
  ]
};

const CHALLENGES_MANIFEST_FAULT = {
  name: 'défis — manifeste des challenges indisponible',
  page: '/list_challenges.html',
  faults: ['data/bonus_challengesfiles.json'],
  settle: '!!document.querySelector(".challenges-empty")',
  checks: [
    {
      name: 'la liste des défis annonce l’absence de données',
      expression: '(() => { const el = document.querySelector(".challenges-empty"); return { ok: !!el && /Aucun défi/.test(el.textContent), detail: el ? el.textContent.trim() : "aucun message" }; })()'
    },
    {
      name: 'aucune carte de défi n’est affichée',
      expression: 'document.querySelectorAll("#challengesList .challenge-card").length === 0'
    },
    {
      name: 'aucun onglet de défi n’est construit',
      expression: 'document.querySelectorAll(".challenge-tab-btn").length === 0'
    }
  ]
};

// Un fichier de data/cosmetics/ absent n'efface pas le catalogue : seuls les
// cosmétiques de ce fichier disparaissent. La boutique doit le supporter.
const SHOP_BACKGROUND_PART_FAULT = {
  name: 'boutique — fichier de cosmétiques absent (dégradation partielle)',
  page: '/shop.html',
  faults: ['data/cosmetics/bg_shop.json'],
  settle: '(() => { const el = document.getElementById("shopEmpty"); return !!el && getComputedStyle(el).display !== "none"; })()',
  checks: [
    {
      name: 'l’onglet Fonds d’écran annonce qu’il n’y a rien à acheter',
      expression: '(() => { const el = document.getElementById("shopEmpty"); const grid = document.getElementById("shopGrid"); return { ok: !!el && el.textContent.trim().length > 0 && grid.children.length === 0, detail: (el ? el.textContent.trim() : "message absent") + " / " + grid.children.length + " carte(s)" }; })()'
    },
    {
      name: 'les cosmétiques des autres fichiers restent en vente',
      expression: '(async () => { const tab = document.querySelector(".shop-filter[data-filter=\\"Background-Buttons\\"]"); tab.click(); await new Promise(r => setTimeout(r, 500)); const items = document.querySelectorAll("#shopGrid .shop-item"); const vignettes = document.querySelectorAll("#shopGrid .shop-thumb img"); return { ok: items.length > 0 && vignettes.length === items.length, detail: items.length + " article(s), " + vignettes.length + " vignette(s)" }; })()'
    },
    {
      name: 'le catalogue ne contient plus les identifiants du fichier manquant',
      expression: '(async () => { const catalog = await PokefeetWallet.loadCatalog(); const gone = catalog.filter(i => i.ID >= 2000 && i.ID <= 2024).length; const kept = catalog.filter(i => i.ID >= 2100 && i.ID <= 2124).length; return { ok: gone === 0 && kept > 0, detail: gone + " identifiant(s) 2000-2024, " + kept + " identifiant(s) 2100-2124 conservés" }; })()'
    },
    {
      name: 'l’achat d’un cosmétique disparu échoue proprement',
      expression: '(async () => { const result = await PokefeetWallet.buy(2000); return { ok: result && result.ok === false && result.error === "notFound", detail: JSON.stringify(result) }; })()'
    },
    {
      name: 'le solde reste calculé',
      expression: '(async () => { const state = await PokefeetWallet.getState(); return { ok: Number.isFinite(state.balance) && state.balance >= 0, detail: state.balance + " P" }; })()'
    }
  ]
};

// Manifeste invalide : le catalogue entier est illisible, la boutique doit
// afficher son état vide plutôt que de rester blanche.
const SHOP_CATALOG_MANIFEST_CORRUPT = {
  name: 'boutique — manifeste des cosmétiques corrompu',
  page: '/shop.html',
  corrupt: { 'data/cosmeticsfiles.json': '{ "invalide": true }' },
  settle: '(() => { const el = document.getElementById("shopEmpty"); return !!el && getComputedStyle(el).display !== "none"; })()',
  checks: [
    {
      name: 'la boutique annonce qu’aucun cosmétique n’est en vente',
      expression: '(() => { const el = document.getElementById("shopEmpty"); return { ok: !!el && el.textContent.trim().length > 0, detail: el ? el.textContent.trim() : "élément absent" }; })()'
    },
    {
      name: 'aucune carte n’est construite dans la grille',
      expression: 'document.querySelectorAll("#shopGrid .shop-item").length === 0'
    },
    {
      name: 'le catalogue est vide au lieu de faire échouer la page',
      expression: '(async () => { const catalog = await PokefeetWallet.loadCatalog(); return { ok: Array.isArray(catalog) && catalog.length === 0, detail: Array.isArray(catalog) ? catalog.length + " entrée(s)" : "non-tableau" }; })()'
    },
    {
      name: 'le solde reste calculé',
      expression: '(async () => { const state = await PokefeetWallet.getState(); return { ok: Number.isFinite(state.balance) && state.balance >= 0, detail: state.balance + " P" }; })()'
    }
  ]
};

// Les crédits sont un manifeste « objet » : les traductions se chargent encore,
// mais la liste des membres est absente. Le rendu doit se replier sur son
// message d'état vide au lieu de lever une erreur.
const CREDITS_PART_FAULT = {
  name: 'crédits — fichier de membres absent',
  page: '/credits.html',
  faults: ['data/credits/members.json'],
  settle: '/Aucun crédit/.test((document.getElementById("creditsContent") || {}).textContent || "")',
  checks: [
    {
      name: 'les crédits affichent leur message d’état vide',
      expression: '(() => { const el = document.getElementById("creditsContent"); return { ok: !!el && /Aucun crédit/.test(el.textContent), detail: el ? el.textContent.trim() : "conteneur absent" }; })()'
    },
    {
      name: 'aucune carte de crédit n’est affichée',
      expression: 'document.querySelectorAll(".credit-card").length === 0'
    }
  ]
};

const CREDITS_MANIFEST_CORRUPT = {
  name: 'crédits — manifeste corrompu',
  page: '/credits.html',
  corrupt: { 'data/creditsfiles.json': '{ "invalide": true }' },
  settle: '/Impossible/.test((document.getElementById("creditsContent") || {}).textContent || "")',
  checks: [
    {
      name: 'les crédits annoncent l’échec de chargement',
      expression: '(() => { const el = document.getElementById("creditsContent"); return { ok: !!el && /Impossible/.test(el.textContent), detail: el ? el.textContent.trim() : "conteneur absent" }; })()'
    },
    {
      name: 'aucune carte ni onglet de crédit n’est affiché',
      expression: 'document.querySelectorAll(".credit-card").length === 0 && document.querySelectorAll(".credits-tab-btn").length === 0'
    }
  ]
};

const CHANGELOG_FILE_FAULT = {
  name: 'changelog — fichier absent',
  page: '/changelog.html',
  faults: ['data/changelog.json'],
  settle: '/Impossible/.test((document.getElementById("changelog-loading") || {}).textContent || "")',
  checks: [
    {
      name: 'la page change de message plutôt que de rester bloquée',
      expression: '(() => { const el = document.getElementById("changelog-loading"); const list = document.getElementById("changelog-list"); return { ok: !!el && getComputedStyle(el).display !== "none" && !!list && getComputedStyle(list).display === "none", detail: el ? el.textContent.trim() : "élément absent" }; })()'
    },
    {
      name: 'aucune version n’est affichée',
      expression: 'document.querySelectorAll(".changelog-version-group").length === 0'
    }
  ]
};

const ADMIN_LOCK_CASE = {
  name: 'admin — page verrouillée par mot de passe',
  page: '/admin.html',
  checks: [
    {
      name: 'le verrou est affiché et l’éditeur masqué',
      expression: '(() => { const gate = document.getElementById("adminOverlay"); const app = document.getElementById("adminApp"); return { ok: !!gate && gate.hidden === false && !!app && app.hidden === true, detail: gate && app ? gate.hidden + " / " + app.hidden : "éléments absents" }; })()'
    },
    {
      name: 'aucun module n’est rendu avant le déverrouillage',
      expression: 'document.getElementById("adminModules").children.length === 0'
    },
    {
      name: 'le mot de passe est demandé en clair à Web Crypto',
      expression: 'typeof crypto !== "undefined" && !!crypto.subtle && typeof PokefeetSaveEditor === "object"'
    },
    {
      name: 'un mot de passe faux est refusé',
      expression: '(async () => { const input = document.getElementById("adminPassword"); input.value = "mot-de-passe-faux"; document.getElementById("adminGateBtn").click(); await new Promise(r => setTimeout(r, 700)); const gate = document.getElementById("adminOverlay"); const error = document.getElementById("adminGateError"); return { ok: gate.hidden === false && /incorrect/i.test(error.textContent) && document.getElementById("adminApp").hidden === true, detail: error.textContent.trim() }; })()'
    }
  ]
};

const ADMIN_CATALOG_CASE = {
  name: 'admin — recherche par nom liée aux ID',
  page: '/admin.html',
  setup: 'window.__catalog = null; PokefeetSaveCatalog.load().then(function (data) { window.__catalog = data; });',
  settle: '!!window.__catalog',
  checks: [
    {
      name: 'les catalogues challenges, cosmétiques, photos et Pokémon sont chargés',
      expression: '(() => { const d = window.__catalog; const counts = d ? [d.challenges.length, d.themes.length, d.icons.length, d.pokemons.length] : []; return { ok: !!d && counts.every(n => n > 0) && d.missing.length === 0, detail: counts.join(" / ") + " · manquants : " + (d ? d.missing.join(", ") : "?") }; })()'
    },
    {
      name: 'un challenge se trouve par son nom français',
      expression: '(() => { const hits = PokefeetSaveCatalog.search(window.__catalog.challenges, "Quizz Venimeux", 5); return { ok: hits.length > 0 && String(hits[0].id) === "6", detail: JSON.stringify(hits.slice(0, 2)) }; })()'
    },
    {
      name: 'le même challenge se trouve par son nom anglais',
      expression: '(() => { const hits = PokefeetSaveCatalog.search(window.__catalog.challenges, "Poisonous Quizz", 5); return { ok: hits.length > 0 && String(hits[0].id) === "6", detail: JSON.stringify(hits.slice(0, 2)) }; })()'
    },
    {
      name: 'un cosmétique se trouve sans accent et garde son ID',
      expression: '(() => { const hit = PokefeetSaveCatalog.search(window.__catalog.themes, "aurore boreale", 3)[0]; return { ok: !!hit && Number(hit.id) === 2000, detail: JSON.stringify(hit) }; })()'
    },
    {
      name: 'une photo de profil se trouve par son nom anglais avec son prix',
      expression: '(() => { const hit = PokefeetSaveCatalog.search(window.__catalog.icons, "Super Scout", 3)[0]; return { ok: !!hit && hit.id === "shop-scout-1" && hit.price === 25, detail: JSON.stringify(hit) }; })()'
    },
    {
      name: 'un Pokémon se trouve par son nom et renvoie l’index du dex',
      expression: '(() => { const fr = PokefeetSaveCatalog.search(window.__catalog.pokemons, "Bulbizarre", 3)[0]; const en = PokefeetSaveCatalog.search(window.__catalog.pokemons, "Bulbasaur", 3)[0]; return { ok: !!fr && !!en && fr.id === "1" && en.id === "1", detail: JSON.stringify([fr, en]) }; })()'
    },
    {
      name: 'un ID saisi retrouve la même entrée',
      expression: '(() => { const icon = PokefeetSaveCatalog.find(window.__catalog.icons, "shop-scout-1"); const theme = PokefeetSaveCatalog.find(window.__catalog.themes, 2000); return { ok: !!icon && icon.label === "Retro Bug Catcher" && !!theme && theme.label === "Aurore boréale", detail: (icon ? icon.label : "?") + " / " + (theme ? theme.label : "?") }; })()'
    }
  ]
};

// Import réel, dans le client, d'une sauvegarde dont les identifiants viennent
// des catalogues : challenge, thème acheté, photo de profil payante, Pokémon
// favori. Ce que la page admin produit doit se retrouver dans les cookies et
// IndexedDB que le jeu lit ensuite.
const SAVE_ROUNDTRIP_CASE = {
  name: 'sauvegarde — import réel des ID choisis dans les catalogues',
  page: '/settings.html',
  checks: [
    {
      name: 'la sauvegarde importée écrit challenge, achats, photo, Pokémon et marathon',
      expression: `(async () => {
        const fnv = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); h >>>= 0; } return ('0000000' + (h >>> 0).toString(16)).slice(-8); };
        const results = [{ outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 1 }, { outcome: 'fail', attempts: 5 }, { outcome: 'win', attempts: 0 }, { outcome: 'win', attempts: 2 }];
        const payload = {
          account: { uuid: PokefeetAccount.get() },
          daily: { '2026-04-01': { score: 36, results: results } },
          weekly: { '2026-03-23': { score: 36, results: results } },
          best: 321,
          marathon: { bestScore: 321, bestStreak: 11 },
          challenges: { '6': { challengeId: '6', completedAt: '2026-04-02T09:00:00.000Z', fails: 1 } },
          purchases: [2000],
          profile: {
            icon: 'shop-scout-1',
            purchases: [{ id: 'shop-scout-1', price: 25 }],
            pokefav: { index: '25', shiny: true },
            pokefavLayout: { zoom: true, spriteZoom: true, front: false, x: 2, y: -1 }
          }
        };
        const json = JSON.stringify(payload);
        const text = 'POKEFEET_SAVE v3\\nExported: 2026-04-03T00:00:00.000Z\\n---DATA---\\n' + json + '\\n---HASH---\\n' + fnv(json) + '\\n';
        const imported = await DataManager.importSaveText(text);
        const after = await DataManager.buildPayloadObj();
        const completions = await ChallengeStorage.getAllCompletions();
        const cookie = (name) => { const found = document.cookie.split('; ').find((part) => part.startsWith(name + '=')); return found ? decodeURIComponent(found.slice(name.length + 1)) : ''; };
        const shopPurchases = cookie('pk_shop_purchases');
        const iconPurchases = cookie('pk_profile_icon_purchases');
        const checks = {
          imported: imported && imported.ok === true,
          challenge: !!completions['6'],
          shop: shopPurchases.split(',').indexOf('2000') !== -1,
          iconPurchase: iconPurchases.indexOf('shop-scout-1:25') !== -1,
          icon: cookie('pk_profile_icon') === 'shop-scout-1',
          favorite: cookie('pk_pokefav') === '25:1',
          layout: cookie('pk_pokefav_layout') === '1|0|2|-1|1',
          daily: !!after.daily['2026-04-01'] && after.daily['2026-04-01'].score === 36,
          weekly: !!after.weekly['2026-03-23'] && after.weekly['2026-03-23'].score === 36,
          marathon: !!after.marathon && after.marathon.bestScore === 321 && after.marathon.bestStreak === 11,
          purchases: Array.isArray(after.purchases) && after.purchases.indexOf(2000) !== -1,
          profile: !!after.profile && after.profile.icon === 'shop-scout-1' &&
            after.profile.purchases.some((entry) => entry.id === 'shop-scout-1') &&
            !!after.profile.pokefav && after.profile.pokefav.index === '25' && after.profile.pokefav.shiny === true,
          layoutRoundTrip: !!after.profile && !!after.profile.pokefavLayout &&
            after.profile.pokefavLayout.zoom === true &&
            after.profile.pokefavLayout.spriteZoom === true &&
            after.profile.pokefavLayout.front === false &&
            after.profile.pokefavLayout.x === 2 &&
            after.profile.pokefavLayout.y === -1
        };
        const bad = Object.keys(checks).filter((key) => !checks[key]);
        return { ok: bad.length === 0, detail: bad.length ? bad.join(', ') + ' · ' + JSON.stringify(checks) : 'toutes les données sont persistées' };
      })()`
    }
  ]
};

export const BROWSER_CASES = [
  ADMIN_LOCK_CASE,
  ADMIN_CATALOG_CASE,
  SAVE_ROUNDTRIP_CASE,
  XP_SCALE_PAGE,
  TROPHIES_MANIFEST_FAULT,
  REWARDS_MANIFEST_FAULT,
  CHALLENGES_MANIFEST_FAULT,
  SHOP_BACKGROUND_PART_FAULT,
  SHOP_CATALOG_MANIFEST_CORRUPT,
  CREDITS_PART_FAULT,
  CREDITS_MANIFEST_CORRUPT,
  CHANGELOG_FILE_FAULT,
  ...PWA_CASES,
  ...LEVEL_CASES,
  ...SHOP_CASES,
  ...WHATS_NEW_CASES,
  ...CUSTOMIZE_CASES,
  ...WALLET_CASES,
  ...MATCH_CASES,
  ...SETTINGS_CASES,
  ...FEATURE_CASES,
  ...SAVE_EDITOR_CASES
];
