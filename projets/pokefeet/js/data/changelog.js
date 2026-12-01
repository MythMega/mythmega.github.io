// changelog.js — lecture et mise en forme communes du changelog
//
// `data/changelog.json` est lu par trois écrans : la page changelog.html, la
// popup « nouveautés » et l'onglet « Notes de mise à jour » des Paramètres.
// Ils partagent ici l'URL, le tri (date décroissante puis version), le badge de
// version, la classe de Type et le texte traduit. Chacun garde son propre rendu.
const PokefeetChangelog = (function () {
  const URL = './data/changelog.json';

  // Le fichier est un tableau d'entrées ; une réponse absente ou illisible est
  // signalée à l'appelant, qui décide quoi afficher.
  async function load() {
    const response = await fetch(URL);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const entries = await response.json();
    if (!Array.isArray(entries)) throw new Error('tableau attendu dans ' + URL);
    return entries;
  }

  function dateValue(date) {
    const parts = String(date || '').split('/');
    if (parts.length !== 3) return 0;
    return Date.UTC(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
  }

  function versionRank(version) {
    const v = version || {};
    const stage = String(v.Stage || 'Release').toLowerCase();
    const base = (Number(v.Major) || 0) * 1000000 + (Number(v.Minor) || 0) * 1000 + (Number(v.Patch) || 0);
    if (stage === 'beta') return -2000000000 + base;
    if (stage === 'alpha') return -3000000000 + base;
    return base;
  }

  // Date décroissante, puis version décroissante (Release > Beta > Alpha).
  function sort(entries) {
    return entries.slice().sort(function (a, b) {
      const byDate = dateValue(b.Date) - dateValue(a.Date);
      if (byDate !== 0) return byDate;
      return versionRank(b.Version) - versionRank(a.Version);
    });
  }

  function newest(entries) {
    return sort(entries)[0] || null;
  }

  function language() {
    if (typeof Translator !== 'undefined' && typeof Translator.getLanguage === 'function') {
      const lang = Translator.getLanguage();
      if (lang === 'fr' || lang === 'en') return lang;
    }
    return document.documentElement.lang === 'en' ? 'en' : 'fr';
  }

  function translatedItem(item) {
    const key = language() === 'en' ? 'Translation_EN' : 'Translation_FR';
    return item[key] || item.Translation_EN || item.Translation_FR || '';
  }

  // « Feature » -> « type-feature », « Quality Of Life » -> « type-quality-of-life ».
  function typeClass(type) {
    return 'type-' + String(type || '').toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
  }

  function badgeFor(version) {
    const v = version || {};
    const stage = String(v.Stage || 'Release').toLowerCase();
    if (stage === 'beta') return { className: 'beta', label: 'Beta ' + v.Major + '.' + v.Minor };
    if (stage === 'alpha') return { className: 'alpha', label: 'Alpha ' + v.Major + '.' + v.Minor };
    return { className: 'release', label: 'v' + v.Major + '.' + v.Minor + '.' + v.Patch };
  }

  return {
    load: load,
    sort: sort,
    newest: newest,
    language: language,
    translatedItem: translatedItem,
    typeClass: typeClass,
    badgeFor: badgeFor
  };
})();
