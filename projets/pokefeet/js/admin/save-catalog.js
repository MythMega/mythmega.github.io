// save-catalog.js — catalogues de référence de l'éditeur de sauvegardes
//
// La page admin ne fait pas deviner les identifiants : elle lit les vrais noms
// dans `data/` et propose une recherche par nom français ou anglais. Chaque
// proposition porte l'ID écrit dans la sauvegarde (challenge bonus, cosmétique
// de la boutique, photo de profil, Pokémon favori).
const PokefeetSaveCatalog = (function () {
  const SOURCES = [
    { name: 'challenges', manifest: 'data/bonus_challengesfiles.json', dir: 'data/bonus_challenges/' },
    { name: 'cosmétiques', manifest: 'data/cosmeticsfiles.json', dir: 'data/cosmetics/' },
    { name: 'photos de profil', url: 'data/profile_icons.json' },
    { name: 'Pokémon', url: 'data/mons/pokemons.json' }
  ];
  const LIMIT = 8;

  let loading = null;

  // Recherche insensible à la casse et aux accents : « pokemon rouge » trouve
  // « 1G - Pokémon Rouge ».
  function normalize(value) {
    return String(value === null || value === undefined ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function item(id, label, hint) {
    return {
      id: String(id),
      label: label || String(id),
      hint: hint || '',
      search: normalize([label, hint, id].join(' '))
    };
  }

  function find(entries, id) {
    const key = String(id === null || id === undefined ? '' : id);
    return entries.find(function (entry) { return entry.id === key; }) || null;
  }

  // Propositions pour une saisie : le début du nom passe avant une simple
  // occurrence, puis l'ordre du catalogue est conservé.
  function search(entries, query, limit) {
    const max = limit || LIMIT;
    const q = normalize(query);
    if (!q) return entries.slice(0, max);
    const hits = [];
    entries.forEach(function (entry, index) {
      const at = entry.search.indexOf(q);
      if (at === -1) return;
      const start = normalize(entry.label).indexOf(q) === 0 ? 0 : 2;
      hits.push({ entry: entry, start: start, at: at, index: index });
    });
    hits.sort(function (a, b) { return a.start - b.start || a.at - b.at || a.index - b.index; });
    return hits.slice(0, max).map(function (hit) { return hit.entry; });
  }

  async function readJson(url) {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error('HTTP ' + response.status + ' pour ' + url);
    return response.json();
  }

  // Catalogue à fichier unique, ou manifeste + fichiers : un fichier cassé
  // n'empêche pas les autres de fournir leurs entrées.
  async function readSet(source) {
    if (source.url) return readJson(source.url);
    const files = await readJson(source.manifest);
    if (!Array.isArray(files)) throw new Error('manifeste invalide : ' + source.manifest);
    const results = await Promise.allSettled(files.map(function (file) {
      return readJson(source.dir + file);
    }));
    const list = [];
    results.forEach(function (result) {
      if (result.status === 'fulfilled' && Array.isArray(result.value)) {
        list.push.apply(list, result.value);
      }
    });
    return list;
  }

  function challengeEntries(list) {
    return list.filter(function (c) { return c && c.ID !== undefined; }).map(function (c) {
      const fr = c.Name_Fr || c.Name_En || '';
      const en = c.Name_En || c.Name_Fr || '';
      return item(c.ID, fr || en, [en !== fr ? en : '', c.Tab].filter(Boolean).join(' · '));
    });
  }

  function themeEntries(list) {
    return list.filter(function (c) { return c && c.ID !== undefined; }).map(function (c) {
      const type = c.Type === 'Background-Buttons' ? 'Bouton' : 'Fond';
      return item(c.ID, c.Name, [type, c.Cat, 'ID ' + c.ID].filter(Boolean).join(' · '));
    });
  }

  function iconEntries(list) {
    return list.filter(function (icon) { return icon && icon.ID; }).map(function (icon) {
      const fr = icon.NameFR || icon.NameEn || icon.ID;
      const en = icon.NameEn || icon.NameFR || icon.ID;
      const shop = (icon.UnlockConditions || []).find(function (condition) {
        return String(condition.Type) === 'shop';
      });
      const price = shop ? Math.max(0, Number(shop.Value) || 0) : null;
      const entry = item(icon.ID, fr, [en !== fr ? en : '', icon.ID, price === null ? '' : price + ' P']
        .filter(Boolean).join(' · '));
      entry.price = price;
      return entry;
    });
  }

  function pokemonEntries(list) {
    return list.filter(function (p) { return p && p.Index !== undefined; }).map(function (p) {
      const fr = p.NameFR || p.NameEN || p.Index;
      const en = p.NameEN || p.NameFR || p.Index;
      return item(p.Index, fr, [en !== fr ? en : '', 'N° ' + p.Index].filter(Boolean).join(' · '));
    });
  }

  function load() {
    if (loading) return loading;
    loading = Promise.allSettled(SOURCES.map(readSet)).then(function (results) {
      const data = { challenges: [], themes: [], icons: [], pokemons: [], missing: [] };
      const keys = ['challenges', 'themes', 'icons', 'pokemons'];
      const mappers = [challengeEntries, themeEntries, iconEntries, pokemonEntries];
      results.forEach(function (result, index) {
        if (result.status === 'fulfilled' && Array.isArray(result.value)) {
          data[keys[index]] = mappers[index](result.value);
          return;
        }
        console.error('[SaveCatalog] ' + SOURCES[index].name + ' illisible :', result.reason);
        data.missing.push(SOURCES[index].name);
      });
      return data;
    });
    loading.catch(function () { loading = null; });
    return loading;
  }

  return {
    load: load,
    search: search,
    find: find,
    normalize: normalize
  };
})();
