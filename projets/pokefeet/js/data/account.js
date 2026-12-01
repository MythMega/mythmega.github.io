// account.js — identité locale du compte
//
// L'UUID identifie le compte de façon stable : il est écrit dans chaque fichier de
// sauvegarde, il garde l'accès au compte en ligne et il empêche d'importer la
// sauvegarde d'un autre compte. Le cookie est créé au chargement de la page, ce
// qui couvre la création du compte comme son ouverture sur un appareil déjà connu.
const PokefeetAccount = (function () {
  const COOKIE_UUID = 'pk_account_uuid';
  const COOKIE_DAYS = 3650;
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  function setCookie(name, value, days) {
    const d = new Date();
    d.setTime(d.getTime() + days * 24 * 60 * 60 * 1000);
    document.cookie = name + '=' + encodeURIComponent(value) + ';expires=' + d.toUTCString() + ';path=/';
  }

  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }

  // UUID v4 : `crypto.randomUUID` n'existe qu'en contexte sécurisé, d'où le repli
  // sur `getRandomValues` puis sur `Math.random`.
  function generate() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.prototype.map.call(bytes, function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) +
      '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  // UUID du compte, créé au premier besoin.
  function get() {
    const stored = getCookie(COOKIE_UUID);
    if (stored && UUID_PATTERN.test(stored)) return stored;
    return reroll();
  }

  // Nouvel UUID : l'ancien compte en ligne n'est plus joignable avec celui-ci.
  function reroll() {
    const uuid = generate();
    setCookie(COOKIE_UUID, uuid, COOKIE_DAYS);
    return uuid;
  }

  function isValid(value) {
    return typeof value === 'string' && UUID_PATTERN.test(value);
  }

  // Vrai quand `candidate` est l'UUID du compte courant.
  function matches(candidate) {
    if (!isValid(candidate)) return false;
    return candidate.toLowerCase() === get().toLowerCase();
  }

  return {
    get: get,
    reroll: reroll,
    matches: matches,
    isValid: isValid,
    COOKIE_UUID: COOKIE_UUID
  };
})();

// Un compte sans UUID en reçoit un dès l'ouverture du jeu.
PokefeetAccount.get();
