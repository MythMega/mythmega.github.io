// admin-page.js — page d'administration des sauvegardes
//
// Protégée par mot de passe (SHA-256), elle charge une sauvegarde, expose chaque
// module dans son propre bloc (compte, marathon, daily, weekly, challenges
// bonus, achats, profil), puis retélécharge le fichier re-signé.
(function () {
  'use strict';

  // Même mot de passe que `prediction.html`.
  const PASSWORD_HASH = '19768d6a62452099c450e0e7d1ba4be25597c2669dcab5fea88fe73ae74ca39e';

  const $ = function (id) { return document.getElementById(id); };
  const state = { payload: null, hashOk: null, origin: '', catalog: null };
  const EMPTY_CATALOG = { challenges: [], themes: [], icons: [], pokemons: [], missing: [] };
  // Mise en page par défaut de la photo de profil (`auto` = null).
  const EMPTY_LAYOUT = { zoom: false, spriteZoom: false, front: null, x: null, y: null };

  async function sha256hex(text) {
    const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buffer)).map(function (byte) {
      return byte.toString(16).padStart(2, '0');
    }).join('');
  }

  // --- petits constructeurs de DOM ---
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function moduleCard(title, hint) {
    const card = el('section', 'admin-card admin-module');
    const head = el('div', 'admin-module-head');
    head.appendChild(el('h2', null, title));
    if (hint) head.appendChild(el('span', 'admin-module-hint', hint));
    card.appendChild(head);
    return card;
  }

  function numberField(value, min, max, onChange) {
    const input = el('input', 'admin-input admin-input-num');
    input.type = 'number';
    input.min = String(min);
    input.max = String(max);
    input.value = value === null || value === undefined ? '' : String(value);
    input.addEventListener('input', function () {
      const parsed = Math.trunc(Number(input.value));
      onChange(input.value === '' ? null : (Number.isFinite(parsed) ? parsed : null));
    });
    return input;
  }

  function textField(value, maxLength, onChange) {
    const input = el('input', 'admin-input');
    input.type = 'text';
    if (maxLength) input.maxLength = maxLength;
    input.value = value === null || value === undefined ? '' : String(value);
    input.addEventListener('input', function () { onChange(input.value.trim()); });
    return input;
  }

  function checkboxField(checked, onChange) {
    const input = el('input');
    input.type = 'checkbox';
    input.checked = Boolean(checked);
    input.addEventListener('change', function () { onChange(input.checked); });
    return input;
  }

  // Liste déroulante simple : `options` = [{ value, label }].
  function selectField(options, value, onChange) {
    const select = el('select', 'admin-input');
    options.forEach(function (option) {
      const node = el('option', null, option.label);
      node.value = option.value;
      if (option.value === value) node.selected = true;
      select.appendChild(node);
    });
    select.addEventListener('change', function () { onChange(select.value); });
    return select;
  }

  // Champ de recherche lié à un ID : on tape un nom (français ou anglais), les
  // propositions viennent des catalogues de `data/`, et seul l'ID choisi est
  // écrit dans la sauvegarde. Un ID tapé à la main reste accepté.
  function comboField(entries, placeholder, onPick, initialId) {
    const wrap = el('div', 'admin-combo');
    const input = el('input', 'admin-input');
    input.type = 'search';
    input.autocomplete = 'off';
    input.placeholder = placeholder;
    const list = el('ul', 'admin-suggest');
    list.hidden = true;
    let picked = null;

    function hide() {
      list.hidden = true;
      list.textContent = '';
    }

    function choose(item) {
      picked = item.id;
      input.value = item.label;
      hide();
      if (onPick) onPick(item.id, item);
    }

    function suggest() {
      const items = PokefeetSaveCatalog.search(entries, input.value);
      list.textContent = '';
      list.hidden = !items.length;
      items.forEach(function (item) {
        const option = el('button', 'admin-suggest-item');
        option.type = 'button';
        option.appendChild(el('span', 'admin-suggest-label', item.label));
        option.appendChild(el('span', 'admin-suggest-hint', item.hint || item.id));
        option.addEventListener('click', function () { choose(item); });
        const row = el('li');
        row.appendChild(option);
        list.appendChild(row);
      });
    }

    input.addEventListener('input', function () {
      picked = null;
      suggest();
    });
    input.addEventListener('focus', suggest);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        hide();
        return;
      }
      if (event.key !== 'Enter') return;
      const first = list.querySelector('button');
      if (!first) return;
      event.preventDefault();
      first.click();
    });
    input.addEventListener('blur', function () { setTimeout(hide, 120); });

    if (initialId !== null && initialId !== undefined) {
      const found = PokefeetSaveCatalog.find(entries, initialId);
      picked = found ? found.id : null;
      input.value = found ? found.label : String(initialId);
    }

    wrap.appendChild(input);
    wrap.appendChild(list);

    return {
      node: wrap,
      // ID choisi, ID/nom exact retrouvé dans le catalogue, ou saisie manuelle
      // d'un ID (sans espace). Un nom inconnu ne passe pas.
      id: function () {
        if (picked !== null) return picked;
        const typed = input.value.trim();
        if (!typed) return null;
        if (!entries.length) return typed;
        const known = PokefeetSaveCatalog.find(entries, typed)
          || entries.find(function (item) {
            return PokefeetSaveCatalog.normalize(item.label) === PokefeetSaveCatalog.normalize(typed);
          });
        return known ? known.id : (/\s/.test(typed) ? null : typed);
      }
    };
  }

  function button(label, onClick) {
    const node = el('button', 'admin-btn', label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  function cell(content, className) {
    const td = el('td', className || null);
    if (content instanceof Node) td.appendChild(content);
    else td.textContent = content === null || content === undefined ? '' : String(content);
    return td;
  }

  // Les tableaux défilent horizontalement sur un écran étroit plutôt que de
  // perdre une colonne éditable.
  function tableWrap(table) {
    const wrap = el('div', 'admin-table-wrap');
    wrap.appendChild(table);
    return wrap;
  }

  function tableHead(labels) {
    const row = el('tr');
    labels.forEach(function (label) { row.appendChild(el('th', null, label)); });
    const head = el('thead');
    head.appendChild(row);
    return head;
  }

  function catalogData() {
    return state.catalog || EMPTY_CATALOG;
  }

  function entryLabel(entries, id) {
    const found = PokefeetSaveCatalog.find(entries, id);
    return found ? found.label : null;
  }

  function status(message, tone) {
    const node = $('adminStatus');
    if (!node) return;
    node.textContent = message || '';
    node.dataset.tone = tone || 'info';
  }

  // --- état général ---
  function counts() {
    const payload = state.payload;
    return [
      Object.keys(payload.daily).length + ' daily',
      Object.keys(payload.weekly).length + ' weekly',
      Object.keys(payload.challenges).length + ' challenge(s)',
      payload.purchases.length + ' achat(s)'
    ].join(' · ');
  }

  function describe() {
    const parts = [state.origin + ' chargée', counts()];
    parts.push(state.hashOk ? 'hash valide' : 'hash invalide — re-signé au téléchargement');
    if (!state.payload.account || !state.payload.account.uuid) {
      parts.push('sans UUID : l\u2019import adoptera celui du compte');
    }
    return parts.join(' — ');
  }

  function loadText(text, origin) {
    const parsed = PokefeetSaveEditor.parse(text);
    if (!parsed.ok) {
      status(parsed.error, 'error');
      return false;
    }
    state.payload = parsed.payload;
    state.hashOk = parsed.hashOk;
    state.origin = origin;
    status(describe(), parsed.hashOk ? 'ok' : 'warn');
    render();
    return true;
  }

  function render() {
    const host = $('adminModules');
    host.textContent = '';
    const hasPayload = Boolean(state.payload);
    $('adminActions').hidden = !hasPayload;
    if (!hasPayload) return;

    host.appendChild(accountModule());
    host.appendChild(marathonModule());
    host.appendChild(entriesModule('daily', 'Daily', PokefeetSaveEditor.DAILY_ROUNDS));
    host.appendChild(entriesModule('weekly', 'Weekly', PokefeetSaveEditor.WEEKLY_ROUNDS));
    host.appendChild(challengesModule());
    host.appendChild(purchasesModule());
    host.appendChild(profileModule());
  }

  // --- modules ---
  function accountModule() {
    const account = state.payload.account;
    const card = moduleCard('Compte', account && account.uuid ? 'UUID du fichier' : 'aucun UUID dans ce fichier');
    if (!account) {
      card.appendChild(el('p', 'admin-note',
        'Ancienne sauvegarde : l\u2019import la rattache au compte courant. ' +
        'Vous pouvez inscrire ici l\u2019UUID du compte d\u2019origine.'));
    }
    const row = el('label', 'admin-field');
    row.appendChild(el('span', null, 'UUID'));
    row.appendChild(textField(account ? account.uuid : '', 64, function (value) {
      if (!state.payload.account) state.payload.account = { uuid: null };
      state.payload.account.uuid = value || null;
    }));
    card.appendChild(row);
    return card;
  }

  function marathonModule() {
    const marathon = state.payload.marathon;
    const card = moduleCard('Marathon', 'meilleur score et meilleure série');
    const row = el('div', 'admin-row');
    ['bestScore', 'bestStreak'].forEach(function (key) {
      const label = el('label', 'admin-field');
      label.appendChild(el('span', null, key === 'bestScore' ? 'Meilleur score' : 'Meilleure série'));
      label.appendChild(numberField(marathon[key], 0, 999999, function (value) { marathon[key] = value; }));
      row.appendChild(label);
    });
    card.appendChild(row);
    return card;
  }

  function entriesModule(key, title, rounds) {
    const entries = state.payload[key];
    const card = moduleCard(title, Object.keys(entries).length + ' entrée(s) · ' + rounds + ' cases');

    const table = el('table', 'admin-table');
    table.appendChild(tableHead(['Date', 'Score', 'Résultats (g/y/r)', 'Calculé', '']));
    const body = el('tbody');

    Object.keys(entries).sort().reverse().forEach(function (date) {
      const entry = entries[date];
      const tr = el('tr');
      tr.appendChild(cell(date, 'admin-mono'));

      tr.appendChild(cell(numberField(entry.score, 0, rounds * 10, function (value) {
        entry.score = value === null ? 0 : value;
      })));

      const computed = cell('', 'admin-mono');
      const code = textField(PokefeetSaveEditor.codeFromResults(entry.results), rounds, function (value) {
        entry.results = PokefeetSaveEditor.resultsFromCode(value, rounds);
        computed.textContent = String(PokefeetSaveEditor.scoreFromResults(entry.results));
      });
      tr.appendChild(cell(code));
      computed.textContent = String(PokefeetSaveEditor.scoreFromResults(entry.results));
      tr.appendChild(computed);

      tr.appendChild(cell(button('Supprimer', function () {
        delete entries[date];
        render();
        status(describe(), 'ok');
      }), 'admin-actions-cell'));
      body.appendChild(tr);
    });

    if (!body.children.length) {
      const empty = el('tr');
      const td = el('td', 'admin-note', 'Aucune entrée.');
      td.colSpan = 5;
      empty.appendChild(td);
      body.appendChild(empty);
    }
    table.appendChild(body);
    card.appendChild(tableWrap(table));

    const form = el('div', 'admin-add');
    const dateInput = el('input', 'admin-input');
    dateInput.type = 'date';
    const codeInput = el('input', 'admin-input admin-mono');
    codeInput.type = 'text';
    codeInput.placeholder = rounds === 5 ? 'ggygr' : 'ggygrggygr';
    codeInput.maxLength = rounds;
    const scoreInput = el('input', 'admin-input admin-input-num');
    scoreInput.type = 'number';
    scoreInput.min = '0';
    scoreInput.max = String(rounds * 10);
    scoreInput.placeholder = 'score auto';

    form.appendChild(dateInput);
    form.appendChild(codeInput);
    form.appendChild(scoreInput);
    form.appendChild(button('Ajouter', function () {
      const date = dateInput.value;
      if (!PokefeetSaveEditor.isDate(date)) {
        status('Date invalide : format AAAA-MM-JJ attendu.', 'error');
        return;
      }
      const results = PokefeetSaveEditor.resultsFromCode(codeInput.value, rounds);
      if (results.length !== rounds) {
        status('Il faut ' + rounds + ' résultats (g, y ou r) : ' + results.length + ' fourni(s).', 'error');
        return;
      }
      if (entries[date]) {
        status('Le ' + date + ' est déjà dans la sauvegarde.', 'error');
        return;
      }
      const declared = Math.trunc(Number(scoreInput.value));
      entries[date] = {
        score: scoreInput.value !== '' && Number.isFinite(declared)
          ? Math.max(0, declared)
          : PokefeetSaveEditor.scoreFromResults(results),
        results: results
      };
      render();
      status(describe(), 'ok');
    }));
    card.appendChild(form);
    return card;
  }

  function challengesModule() {
    const challenges = state.payload.challenges;
    const entries = catalogData().challenges;
    const card = moduleCard('Challenges bonus', Object.keys(challenges).length + ' terminé(s)');

    const table = el('table', 'admin-table');
    table.appendChild(tableHead(['Challenge', 'ID', 'Échecs', 'Terminé le', '']));
    const body = el('tbody');

    Object.keys(challenges).forEach(function (key) {
      const entry = challenges[key];
      const title = entryLabel(entries, key);
      const tr = el('tr');
      tr.appendChild(cell(title || '—', title ? null : 'admin-note'));
      tr.appendChild(cell(key, 'admin-mono'));
      tr.appendChild(cell(numberField(entry.fails, 0, 999, function (value) {
        entry.fails = value === null ? 0 : value;
      })));
      tr.appendChild(cell(textField(entry.completedAt, 40, function (value) {
        entry.completedAt = value;
      }), 'admin-mono'));
      tr.appendChild(cell(button('Supprimer', function () {
        delete challenges[key];
        render();
        status(describe(), 'ok');
      }), 'admin-actions-cell'));
      body.appendChild(tr);
    });

    if (!body.children.length) {
      const empty = el('tr');
      const td = el('td', 'admin-note', 'Aucun challenge terminé.');
      td.colSpan = 5;
      empty.appendChild(td);
      body.appendChild(empty);
    }
    table.appendChild(body);
    card.appendChild(tableWrap(table));

    const form = el('div', 'admin-add');
    const failsInput = el('input', 'admin-input admin-input-num');
    failsInput.type = 'number';
    failsInput.min = '0';
    failsInput.value = '0';
    const picker = comboField(entries, 'Rechercher un challenge (nom FR/EN)');
    form.appendChild(picker.node);
    form.appendChild(failsInput);
    form.appendChild(button('Ajouter', function () {
      const picked = picker.id();
      if (picked === null) {
        status('Choisissez un challenge dans les propositions.', 'error');
        return;
      }
      const id = String(picked);
      if (challenges[id]) {
        status('Le challenge ' + id + ' est déjà terminé.', 'error');
        return;
      }
      challenges[id] = {
        challengeId: id,
        completedAt: new Date().toISOString(),
        fails: Math.max(0, Math.trunc(Number(failsInput.value)) || 0)
      };
      render();
      status(describe(), 'ok');
    }));
    card.appendChild(form);
    return card;
  }

  function purchasesModule() {
    const purchases = state.payload.purchases;
    const entries = catalogData().themes;
    const card = moduleCard('Achats boutique', purchases.length + ' thème(s)');

    const list = el('div', 'admin-chips');
    if (!purchases.length) list.appendChild(el('p', 'admin-note', 'Aucun thème acheté.'));
    purchases.forEach(function (id) {
      const name = entryLabel(entries, id);
      const chip = el('span', 'admin-chip', (name ? name + ' · ' : 'ID ') + id + ' ');
      chip.appendChild(button('\u00d7', function () {
        const index = purchases.indexOf(id);
        if (index !== -1) purchases.splice(index, 1);
        render();
        status(describe(), 'ok');
      }));
      list.appendChild(chip);
    });
    card.appendChild(list);

    const form = el('div', 'admin-add');
    const picker = comboField(entries, 'Rechercher un cosmétique (nom ou ID)');
    form.appendChild(picker.node);
    form.appendChild(button('Ajouter', function () {
      const picked = picker.id();
      const id = Math.trunc(Number(picked));
      if (picked === null || !Number.isFinite(id) || id < 0) {
        status('Choisissez un cosmétique dans les propositions.', 'error');
        return;
      }
      if (purchases.indexOf(id) !== -1) {
        status('Le thème ' + id + ' est déjà acheté.', 'error');
        return;
      }
      purchases.push(id);
      render();
      status(describe(), 'ok');
    }));
    card.appendChild(form);
    return card;
  }

  function profileModule() {
    const icons = catalogData().icons;
    const pokemons = catalogData().pokemons;
    const card = moduleCard('Photo de profil', state.payload.profile ? 'icône, Pokémon favori, mise en page, achats' : 'aucun profil');
    if (!state.payload.profile) {
      card.appendChild(el('p', 'admin-note', 'Cette sauvegarde ne contient pas de profil.'));
      card.appendChild(button('Créer un profil', function () {
        state.payload.profile = {
          icon: 'default',
          purchases: [],
          pokefav: null,
          pokefavLayout: Object.assign({}, EMPTY_LAYOUT)
        };
        render();
        status(describe(), 'ok');
      }));
      return card;
    }

    const profile = state.payload.profile;
    const row = el('div', 'admin-row');
    const iconLabel = el('label', 'admin-field');
    iconLabel.appendChild(el('span', null, 'Icône (recherche par nom)'));
    iconLabel.appendChild(comboField(icons, 'Rechercher une photo (nom FR/EN)', function (picked) {
      profile.icon = String(picked);
    }, profile.icon).node);

    const favoriteLabel = el('label', 'admin-field');
    favoriteLabel.appendChild(el('span', null, 'Pokémon favori (recherche par nom)'));
    favoriteLabel.appendChild(comboField(pokemons, 'Rechercher un Pokémon (nom FR/EN)', function (picked) {
      profile.pokefav = {
        index: String(picked),
        shiny: Boolean(profile.pokefav && profile.pokefav.shiny)
      };
    }, profile.pokefav ? profile.pokefav.index : null).node);

    const shinyLabel = el('label', 'admin-field admin-check');
    shinyLabel.appendChild(checkboxField(profile.pokefav && profile.pokefav.shiny, function (checked) {
      if (!profile.pokefav) {
        profile.pokefav = { index: null, shiny: checked };
        return;
      }
      profile.pokefav.shiny = checked;
    }));
    shinyLabel.appendChild(el('span', null, 'Chromatique'));

    // Mise en page de la photo : mêmes valeurs que la popup du profil
    // (`auto` = null) et que les colonnes `avatar_zoom`/`sprite_zoom`/`sprite_*`
    // du Worker.
    const layout = profile.pokefavLayout || EMPTY_LAYOUT;
    const updateLayout = function (change) {
      profile.pokefavLayout = Object.assign({}, profile.pokefavLayout || EMPTY_LAYOUT, change);
    };

    row.appendChild(iconLabel);
    row.appendChild(favoriteLabel);
    row.appendChild(shinyLabel);
    card.appendChild(row);

    const layoutRow = el('div', 'admin-row');

    const frontLabel = el('label', 'admin-field');
    frontLabel.appendChild(el('span', null, 'Plan du sprite'));
    frontLabel.appendChild(selectField([
      { value: 'auto', label: 'Automatique' },
      { value: '0', label: 'Derrière la photo' },
      { value: '1', label: 'Devant la photo' }
    ], layout.front === null ? 'auto' : (layout.front ? '1' : '0'), function (value) {
      updateLayout({ front: value === 'auto' ? null : value === '1' });
    }));

    const xLabel = el('label', 'admin-field');
    xLabel.appendChild(el('span', null, 'Position horizontale'));
    xLabel.appendChild(selectField([
      { value: 'auto', label: 'Automatique' },
      { value: '-2', label: 'Aligné à gauche' },
      { value: '-1', label: 'Un peu à gauche' },
      { value: '0', label: 'Centré' },
      { value: '1', label: 'Un peu à droite' },
      { value: '2', label: 'Aligné à droite' }
    ], layout.x === null ? 'auto' : String(layout.x), function (value) {
      updateLayout({ x: value === 'auto' ? null : Number(value) });
    }));

    const yLabel = el('label', 'admin-field');
    yLabel.appendChild(el('span', null, 'Position verticale'));
    yLabel.appendChild(selectField([
      { value: 'auto', label: 'Automatique' },
      { value: '-2', label: 'Aligné en bas' },
      { value: '-1', label: 'Juste au-dessus du bas' },
      { value: '0', label: 'Centré' },
      { value: '1', label: 'Un peu plus haut' },
      { value: '2', label: 'Aligné en haut' }
    ], layout.y === null ? 'auto' : String(layout.y), function (value) {
      updateLayout({ y: value === 'auto' ? null : Number(value) });
    }));

    layoutRow.appendChild(frontLabel);
    layoutRow.appendChild(xLabel);
    layoutRow.appendChild(yLabel);
    card.appendChild(layoutRow);

    // Zooms, sur leur propre ligne : les trois listes gardent la même ligne de
    // libellés et les deux cases restent alignées.
    const zoomRow = el('div', 'admin-row');

    const trainerZoomLabel = el('label', 'admin-field admin-check');
    trainerZoomLabel.appendChild(checkboxField(layout.zoom, function (checked) {
      updateLayout({ zoom: checked });
    }));
    trainerZoomLabel.appendChild(el('span', null, 'Agrandir le dresseur'));

    const spriteZoomLabel = el('label', 'admin-field admin-check');
    spriteZoomLabel.appendChild(checkboxField(layout.spriteZoom, function (checked) {
      updateLayout({ spriteZoom: checked });
    }));
    spriteZoomLabel.appendChild(el('span', null, 'Agrandir le Pokémon'));

    zoomRow.appendChild(trainerZoomLabel);
    zoomRow.appendChild(spriteZoomLabel);
    card.appendChild(zoomRow);

    const table = el('table', 'admin-table');
    table.appendChild(tableHead(['Photo', 'ID', 'Prix', '']));
    const body = el('tbody');
    profile.purchases.forEach(function (entry, index) {
      const title = entryLabel(icons, entry.id);
      const tr = el('tr');
      tr.appendChild(cell(title || '—', title ? null : 'admin-note'));
      tr.appendChild(cell(entry.id, 'admin-mono'));
      tr.appendChild(cell(numberField(entry.price, 0, 999999, function (value) {
        entry.price = value === null ? 0 : value;
      })));
      tr.appendChild(cell(button('Supprimer', function () {
        profile.purchases.splice(index, 1);
        render();
        status(describe(), 'ok');
      }), 'admin-actions-cell'));
      body.appendChild(tr);
    });
    if (!body.children.length) {
      const empty = el('tr');
      const td = el('td', 'admin-note', 'Aucune icône achetée.');
      td.colSpan = 4;
      empty.appendChild(td);
      body.appendChild(empty);
    }
    table.appendChild(body);
    card.appendChild(tableWrap(table));

    const form = el('div', 'admin-add');
    const priceInput = el('input', 'admin-input admin-input-num');
    priceInput.type = 'number';
    priceInput.min = '0';
    priceInput.placeholder = 'prix';
    const picker = comboField(icons, 'Rechercher une photo (nom FR/EN)', function (_id, item) {
      priceInput.value = item && item.price !== null && item.price !== undefined ? String(item.price) : '';
    });
    form.appendChild(picker.node);
    form.appendChild(priceInput);
    form.appendChild(button('Ajouter', function () {
      const picked = picker.id();
      if (picked === null) {
        status('Choisissez une photo de profil dans les propositions.', 'error');
        return;
      }
      const declared = Math.trunc(Number(priceInput.value));
      profile.purchases.push({
        id: String(picked),
        price: priceInput.value !== '' && Number.isFinite(declared) ? Math.max(0, declared) : 0
      });
      render();
      status(describe(), 'ok');
    }));
    card.appendChild(form);
    return card;
  }

  // --- chargement / téléchargement ---
  function download(text, name) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  function wire() {
    $('adminFile').addEventListener('change', function (event) {
      const file = event.target.files && event.target.files[0];
      event.target.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function (loaded) {
        loadText(String(loaded.target.result || ''), file.name);
      };
      reader.onerror = function () { status('Impossible de lire le fichier.', 'error'); };
      reader.readAsText(file, 'utf-8');
    });

    $('adminLoadPaste').addEventListener('click', function () {
      const text = $('adminPaste').value;
      if (!text.trim()) {
        status('Collez d\u2019abord une sauvegarde.', 'error');
        return;
      }
      if (loadText(text, 'Sauvegarde collée')) $('adminPaste').value = '';
    });

    $('adminDownload').addEventListener('click', function () {
      if (!state.payload) return;
      const text = PokefeetSaveEditor.serialize(state.payload);
      if (text.length > PokefeetSaveEditor.MAX_BYTES) {
        status('Fichier trop lourd : ' + text.length + ' octets pour un plafond de ' +
          PokefeetSaveEditor.MAX_BYTES + '.', 'error');
        return;
      }
      download(text, PokefeetSaveEditor.fileName());
      $('adminDownloadStatus').textContent = 'Téléchargé — ' + text.length + ' octets, hash re-signé.';
    });

    $('adminReset').addEventListener('click', function () {
      state.payload = null;
      state.hashOk = null;
      state.origin = '';
      $('adminDownloadStatus').textContent = '';
      status('Éditeur vidé.', 'info');
      render();
    });
  }

  // Catalogues de référence : la recherche par nom et le lien vers l'ID ne sont
  // possibles qu'une fois `data/` chargé.
  function loadCatalogs() {
    if (typeof PokefeetSaveCatalog === 'undefined') return;
    PokefeetSaveCatalog.load().then(function (data) {
      state.catalog = data;
      const node = $('adminCatalogStatus');
      if (node) {
        if (data.missing.length) {
          node.textContent = 'Catalogues incomplets (' + data.missing.join(', ') +
            ') : saisie par ID seulement.';
          node.dataset.tone = 'warn';
        } else {
          node.textContent = 'Catalogues : ' + data.challenges.length + ' challenges · ' +
            data.themes.length + ' cosmétiques · ' + data.icons.length + ' photos de profil · ' +
            data.pokemons.length + ' Pokémon.';
          node.dataset.tone = 'ok';
        }
      }
      if (state.payload) render();
    });
  }

  function unlock() {
    $('adminOverlay').hidden = true;
    $('adminApp').hidden = false;
    $('adminPassword').value = '';
  }

  function gate() {
    const form = $('adminGateForm');
    const input = $('adminPassword');
    const error = $('adminGateError');
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (!window.crypto || !window.crypto.subtle) {
        error.textContent = 'Web Crypto indisponible : ouvrez la page en HTTPS ou sur 127.0.0.1.';
        return;
      }
      const digest = await sha256hex(input.value);
      if (digest !== PASSWORD_HASH) {
        error.textContent = 'Mot de passe incorrect.';
        input.value = '';
        input.classList.remove('admin-shake');
        void input.offsetWidth;
        input.classList.add('admin-shake');
        return;
      }
      error.textContent = '';
      unlock();
    });
    input.focus();
  }

  function boot() {
    gate();
    wire();
    loadCatalogs();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
