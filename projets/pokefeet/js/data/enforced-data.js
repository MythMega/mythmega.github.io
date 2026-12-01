// enforced-data.js — listes daily/weekly imposées par data/enforced_data/*.json
//
// Une entrée { Id, Date, FeetList } remplace la liste tirée au sort pour cette
// date : le daily par son jour, le weekly par le lundi de sa semaine. Les Index
// de `FeetList` donnent les manches dans l'ordre. Aucune autre date n'est
// touchée : le tirage déterministe reste la règle, et rien dans l'interface ne
// signale qu'une liste était imposée.
const EnforcedData = (function () {
  const FILES = Object.freeze({
    daily: 'data/enforced_data/daily.json',
    weekly: 'data/enforced_data/weekly.json'
  });
  const lists = { daily: new Map(), weekly: new Map() };
  let loading = null;

  function fill(mode, value) {
    if (!Array.isArray(value)) return;
    value.forEach(function (entry) {
      if (!entry || typeof entry.Date !== 'string' || !Array.isArray(entry.FeetList)) return;
      if (!entry.FeetList.length) return;
      lists[mode].set(entry.Date, entry.FeetList.map(String));
    });
  }

  // Charge les deux fichiers une seule fois. Un fichier absent ou illisible
  // laisse simplement le tirage au sort faire son travail.
  async function load() {
    if (loading) return loading;
    loading = (async function () {
      await Promise.all(['daily', 'weekly'].map(async function (mode) {
        try {
          const response = await fetch(FILES[mode], { cache: 'no-cache' });
          if (!response.ok) return;
          fill(mode, await response.json());
        } catch (error) {
          console.warn('[EnforcedData] ' + FILES[mode] + ' illisible, listes tirées au sort.', error);
        }
      }));
      return lists;
    })();
    return loading;
  }

  // Liste imposée d'une date, ou null quand cette date est tirée au sort.
  function get(mode, dateStr) {
    if (!dateStr) return null;
    const list = lists[mode].get(String(dateStr));
    return list ? list.slice() : null;
  }

  // Liste imposée résolue en objets Pokémon, dans l'ordre imposé. Renvoie null
  // (donc tirage au sort) dès qu'un Index manque : mieux vaut une liste
  // aléatoire qu'une manche sur un Pokémon introuvable.
  function resolve(mode, dateStr, pokemons) {
    const indexes = get(mode, dateStr);
    if (!indexes) return null;
    const byIndex = new Map();
    pokemons.forEach(function (p) { byIndex.set(String(p.Index), p); });
    const list = [];
    for (let i = 0; i < indexes.length; i++) {
      const p = byIndex.get(indexes[i]);
      if (!p) {
        console.warn('[EnforcedData] ' + indexes[i] + ' introuvable, liste tirée au sort.');
        return null;
      }
      list.push(p);
    }
    return list;
  }

  return { load, resolve };
})();
