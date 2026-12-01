// profile-icons.js — photos de profil et conditions de déblocage
//
// `data/profile_icons.json` décrit chaque icône et sa condition de déblocage :
//   level     -> le joueur doit avoir atteint ce niveau ;
//   challenge -> le challenge bonus de cet ID doit être terminé ;
//   shop      -> l'icône coûte ce prix en Pokédollars (P), achat dans la Boutique.
// Une icône sans condition est disponible d'entrée de jeu.
const PokefeetProfileIcons = (function () {
  const DATA_URL = 'data/profile_icons.json';
  const COOKIE_SELECTED = 'pk_profile_icon';
  // Icône sans condition de déblocage, utilisée tant qu'aucune autre n'est
  // choisie (ou si le cookie désigne une icône disparue du catalogue).
  const DEFAULT_ID = 'default';

  let icons = null;
  let level = 1;
  let totalXP = 0;
  let completions = {};
  // Noms des challenges bonus (ID -> { fr, en }), chargés à la demande : sans
  // eux, une icône de challenge n'affiche que l'ID dans son indice.
  let challengeNames = null;
  let challengeNamesPending = null;

  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }

  function setCookie(name, value, days) {
    const d = new Date();
    d.setTime(d.getTime() + (days || 3650) * 24 * 60 * 60 * 1000);
    document.cookie = name + '=' + encodeURIComponent(value) + ';expires=' + d.toUTCString() + ';path=/';
  }

  function language() {
    return (typeof Translator !== 'undefined' && Translator.getLanguage) ? Translator.getLanguage() : 'fr';
  }

  async function refreshPlayerState() {
    try {
      totalXP = (typeof PokefeetXP !== 'undefined') ? await PokefeetXP.computeTotalXP() : 0;
      level = (typeof PokefeetXP !== 'undefined') ? PokefeetXP.getLevel(totalXP) : 1;
    } catch (e) {
      console.error('[ProfileIcons] XP illisible :', e);
      totalXP = 0;
      level = 1;
    }
    try {
      completions = (typeof ChallengeStorage !== 'undefined' && ChallengeStorage.getAllCompletions)
        ? await ChallengeStorage.getAllCompletions()
        : {};
    } catch (e) {
      console.error('[ProfileIcons] challenges illisibles :', e);
      completions = {};
    }
  }

  async function load(force) {
    if (icons && !force) return icons;
    const response = await fetch(DATA_URL, { cache: 'no-cache' });
    if (!response.ok) throw new Error('HTTP ' + response.status + ' pour ' + DATA_URL);
    const data = await response.json();
    icons = Array.isArray(data) ? data.filter(function (icon) { return icon && icon.ID; }) : [];
    await refreshPlayerState();
    return icons;
  }

  function all() {
    return icons || [];
  }

  // Charge les noms des challenges bonus depuis `data/bonus_challenges/` (même
  // manifeste que `DataFiles.load('challenges')`, sans dépendre de DataFiles).
  function loadChallengeNames() {
    if (challengeNames) return Promise.resolve(challengeNames);
    if (challengeNamesPending) return challengeNamesPending;
    challengeNamesPending = (async function () {
      const map = {};
      try {
        const files = await fetch('data/bonus_challengesfiles.json', { cache: 'no-cache' })
          .then(function (r) { return r.json(); });
        const lists = await Promise.allSettled(files.map(function (file) {
          return fetch('data/bonus_challenges/' + file, { cache: 'no-cache' })
            .then(function (r) { return r.json(); });
        }));
        lists.forEach(function (result) {
          if (result.status !== 'fulfilled' || !Array.isArray(result.value)) return;
          result.value.forEach(function (challenge) {
            if (!challenge || challenge.ID === undefined) return;
            map[String(challenge.ID)] = { fr: challenge.Name_Fr, en: challenge.Name_En };
          });
        });
      } catch (e) {
        console.error('[ProfileIcons] challenges illisibles :', e);
      }
      challengeNames = map;
      challengeNamesPending = null;
      return challengeNames;
    })();
    return challengeNamesPending;
  }

  // Nom traduit d'un challenge bonus, ou '' tant que les noms ne sont pas chargés.
  function challengeName(id) {
    if (!challengeNames) return '';
    const entry = challengeNames[String(id)];
    if (!entry) return '';
    return language() === 'en'
      ? (entry.en || entry.fr || '')
      : (entry.fr || entry.en || '');
  }

  function byId(id) {
    const key = String(id || '');
    return all().find(function (icon) { return icon.ID === key; }) || null;
  }

  function name(icon) {
    if (!icon) return '';
    if (language() === 'en') return icon.NameEn || icon.NameFR || icon.ID;
    return icon.NameFR || icon.NameEn || icon.ID;
  }

  // Un chemin qui finit par « / » désigne un dossier : le fichier porte alors
  // le nom de l'icône (`./` = racine du site). Chaque icône de défi a ainsi sa
  // propre image tout en gardant le même `path` dans le catalogue.
  function path(icon) {
    const base = icon && icon.path ? icon.path : defaultPath();
    if (!icon || !/\/$/.test(base)) return base;
    return base + icon.ID + '.png';
  }

  // Repli des avatars (icône absente ou image cassée) : l'icône `default` du
  // catalogue, ou le logo du site si le catalogue n'a pas pu être chargé.
  // On passe par `path()` pour que l'icône par défaut suive les mêmes règles
  // (dossier terminé par « / ») que les autres.
  function defaultPath() {
    const icon = byId(DEFAULT_ID);
    return (icon && icon.path) ? path(icon) : './icon.png';
  }

  function isShop(icon) {
    return Boolean(icon) && (icon.UnlockConditions || []).some(function (c) { return String(c.Type) === 'shop'; });
  }

  function shopPrice(icon) {
    const condition = (icon && icon.UnlockConditions || []).find(function (c) { return String(c.Type) === 'shop'; });
    return condition ? Math.max(0, Number(condition.Value) || 0) : 0;
  }

  function isUnlocked(icon) {
    if (!icon) return false;
    // Achetée en boutique : débloquée même si une autre condition manque.
    if (typeof PokefeetWallet !== 'undefined' && PokefeetWallet.isIconPurchased(icon.ID)) return true;
    return (icon.UnlockConditions || []).every(function (condition) {
      return isConditionMet(condition, icon);
    });
  }

  // Condition la plus parlante pour une icône verrouillée : { type, value }.
  function lockReason(icon) {
    const conditions = (icon && icon.UnlockConditions || []);
    if (!conditions.length) return null;
    const condition = conditions.find(function (c) {
      return !isConditionMet(c, icon);
    }) || conditions[0];
    return { type: String(condition.Type), value: condition.Value };
  }

  function isConditionMet(condition, icon) {
    switch (String(condition.Type)) {
      case 'level':
        return level >= (Number(condition.Value) || 0);
      case 'challenge':
        return Object.prototype.hasOwnProperty.call(completions, String(condition.Value));
      case 'shop':
        return typeof PokefeetWallet !== 'undefined' && PokefeetWallet.isIconPurchased(icon.ID);
      default:
        return false;
    }
  }

  function getSelectedId() {
    const stored = getCookie(COOKIE_SELECTED);
    // Avant le chargement du catalogue, on garde la valeur du cookie : un
    // export de sauvegarde ne doit pas perdre la photo choisie.
    if (stored && (!icons || byId(stored))) return stored;
    return DEFAULT_ID;
  }

  function getSelectedIcon() {
    return byId(getSelectedId());
  }

  // Équipe une icône possédée. Renvoie false pour une icône verrouillée.
  function select(id) {
    const icon = byId(id);
    if (!icon || !isUnlocked(icon)) return false;
    setCookie(COOKIE_SELECTED, icon.ID);
    return true;
  }

  // Achats à exporter avec la sauvegarde : [{ id, price }].
  function getPurchases() {
    if (typeof PokefeetWallet === 'undefined' || !PokefeetWallet.getIconPurchases) return [];
    return PokefeetWallet.getIconPurchases();
  }

  async function buy(id) {
    const icon = byId(id);
    if (!icon) return { ok: false, error: 'notFound' };
    if (!isShop(icon)) return { ok: false, error: 'notForSale' };
    if (isUnlocked(icon)) return { ok: false, error: 'owned', icon: icon };
    if (typeof PokefeetWallet === 'undefined' || !PokefeetWallet.buyIcon) {
      return { ok: false, error: 'wallet' };
    }
    const result = await PokefeetWallet.buyIcon(icon.ID, shopPrice(icon));
    return Object.assign({ icon: icon }, result);
  }

  return {
    load: load,
    all: all,
    byId: byId,
    loadChallengeNames: loadChallengeNames,
    challengeName: challengeName,
    name: name,
    path: path,
    isShop: isShop,
    shopPrice: shopPrice,
    isUnlocked: isUnlocked,
    lockReason: lockReason,
    getSelectedId: getSelectedId,
    getSelectedIcon: getSelectedIcon,
    defaultPath: defaultPath,
    getPurchases: getPurchases,
    select: select,
    buy: buy
  };
})();
