// changelog-notes.js — onglet « Notes de mise à jour » des Paramètres
//
// Toutes les versions de `data/changelog.json`, triées et mises en forme par
// `js/data/changelog.js` (le même module que la page changelog.html et la popup
// « nouveautés »). Seul le rendu, propre à cet onglet, reste ici.
(function () {
  'use strict';

  function T(key, fallback) {
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  }

  function entryNode(entry) {
    const badge = PokefeetChangelog.badgeFor(entry.Version);

    const group = document.createElement('div');
    group.className = 'changelog-version-group';

    const head = document.createElement('div');
    head.className = 'changelog-version-header';
    const badgeEl = document.createElement('span');
    badgeEl.className = 'version-badge ' + badge.className;
    badgeEl.textContent = badge.label;
    const dateEl = document.createElement('span');
    dateEl.className = 'changelog-date';
    dateEl.textContent = entry.Date || '';
    head.append(badgeEl, dateEl);
    group.appendChild(head);

    const title = document.createElement('h4');
    title.className = 'changelog-title';
    title.textContent = entry.Title || '';
    group.appendChild(title);

    const items = document.createElement('ul');
    items.className = 'changelog-items';
    (entry.Changelog || []).forEach(function (item) {
      const line = document.createElement('li');
      line.className = 'changelog-item ' + PokefeetChangelog.typeClass(item.Type) + ' severity-' + item.Severity;
      line.textContent = PokefeetChangelog.translatedItem(item);
      items.appendChild(line);
    });
    group.appendChild(items);

    return group;
  }

  async function render() {
    const host = document.getElementById('changelogNotes');
    if (!host || typeof PokefeetChangelog === 'undefined') return;
    try {
      const entries = PokefeetChangelog.sort(await PokefeetChangelog.load());
      host.textContent = '';
      if (!entries.length) {
        host.textContent = T('dataManagement.notesEmpty', 'Aucune note de mise à jour pour le moment.');
        return;
      }
      entries.forEach(function (entry) { host.appendChild(entryNode(entry)); });
    } catch (error) {
      console.error('[ChangelogNotes] changelog illisible :', error);
      host.textContent = T('dataManagement.notesError', 'Impossible de charger les notes de mise à jour.');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', render, { once: true });
  } else {
    render();
  }
})();
