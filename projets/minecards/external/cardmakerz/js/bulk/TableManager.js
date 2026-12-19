/* Gestionnaire du tableau de données avec tri, édition et prévisualisation */
class TableManager {
  /* Forme acceptée par l'auto-incrémentation : « SERIE-<serie> / <lettre> » ou
   * « SERIE-<serie> / <lettre><chiffres> » (les chiffres existants sont remplacés). */
  static INDEX_PATTERN = /^SERIE-([^/\s]+)\s*\/\s*([A-Za-z])(\d*)$/;

  constructor(containerElement, onCardSelect = null, onItemsChange = null) {
    this.container = containerElement;
    this.onCardSelect = onCardSelect;
    // Prévient l'application hôte (compteur de cartes, bouton d'export) après
    // un ajout, une duplication ou une suppression de ligne.
    this.onItemsChange = onItemsChange;
    this.items = [];
    this.currentSort = { field: 'index', order: 'asc' };
    this.globalBackground = '';
    // Réordonnancement par glisser-déposer : ligne déplacée et ligne survolée.
    this.dragIndex = null;
    this.dropTarget = null;
  }

  setItems(items, globalBackground = '') {
    this.items = items;
    this.globalBackground = globalBackground || '';
    this.render();
  }

  getItems() {
    return this.items;
  }

  /* --- Gestion des lignes : ajout, duplication, suppression ---------------- */

  /* Nouvelle ligne vierge : tout est vide, sauf le fond qui hérite du Background
   * global de la série (même règle que lors de l'import d'un JSON). */
  createEmptyItem() {
    const item = new CardItem({});
    item.background = this.globalBackground || '';
    return item;
  }

  /* Copie d'un item, utilisée lors de la duplication d'une ligne (voir CardItem.clone). */
  cloneItem(item) {
    return item.clone();
  }

  /* Ajoute une ligne vide à la fin du tableau et place le focus dessus. */
  addRow() {
    this.items.push(this.createEmptyItem());
    this.render();
    this.focusRow(this.items.length - 1);
    this.notifyItemsChanged();
  }

  /* Insère une copie de la ligne `idx` juste après celle-ci, puis place le focus
   * sur la nouvelle ligne (Index présélectionné : il reste à le personnaliser). */
  duplicateRow(idx) {
    const item = this.items[idx];
    if (!item) return;

    this.items.splice(idx + 1, 0, this.cloneItem(item));
    this.render();
    this.focusRow(idx + 1);
    this.notifyItemsChanged();
  }

  /* Supprime la ligne `idx`. S'il ne restait qu'une ligne, le tableau redevient vide. */
  deleteRow(idx) {
    if (!this.items[idx]) return;

    this.items.splice(idx, 1);
    this.render();
    this.notifyItemsChanged();
  }

  /* --- Réordonnancement par glisser-déposer -------------------------------- */

  /* Déplace la ligne `fromIdx` avant ou après la ligne `targetIdx`.
   * `after` vient de la moitié de la ligne cible où le pointeur a été relâché. */
  moveRow(fromIdx, targetIdx, after) {
    if (!this.items[fromIdx] || !this.items[targetIdx]) {
      this.clearDragState();
      return;
    }
    this.clearDragState();
    if (fromIdx === targetIdx) return;

    let insertAt = targetIdx + (after ? 1 : 0);
    const [moved] = this.items.splice(fromIdx, 1);
    // La suppression décale les positions situées après la ligne déplacée.
    if (fromIdx < insertAt) insertAt--;
    this.items.splice(insertAt, 0, moved);

    this.render();
  }

  /* Retire les marqueurs visuels de glisser-déposer et oublie l'état courant. */
  clearDragState() {
    this.dragIndex = null;
    this.dropTarget = null;
    this.container.querySelectorAll('tr.dragging, tr.drop-before, tr.drop-after').forEach((row) => {
      row.classList.remove('dragging', 'drop-before', 'drop-after');
    });
  }

  /* Retire seulement les traits d'insertion (la ligne déplacée reste marquée). */
  clearDropMarkers() {
    this.container.querySelectorAll('tr.drop-before, tr.drop-after').forEach((row) => {
      row.classList.remove('drop-before', 'drop-after');
    });
  }

  /* --- Vérification et auto-incrémentation des index ----------------------- */

  /* Nom anglais d'une carte pour les messages (repli : nom FR, puis index). */
  cardEnglishName(item) {
    return item.nameEN || item.nameFR || item.index || '(sans nom)';
  }

  /* Signale les index utilisés par plusieurs cartes (y compris les index vides). */
  checkUniqueIndexes() {
    if (!this.items || this.items.length === 0) {
      alert('Aucune carte chargée.');
      return;
    }

    const groups = new Map();
    this.items.forEach((item) => {
      const index = String(item.index || '').trim().toUpperCase();
      if (!groups.has(index)) groups.set(index, []);
      groups.get(index).push(item);
    });

    const duplicates = Array.from(groups.entries()).filter(([, list]) => list.length > 1);
    if (duplicates.length === 0) {
      alert(`Tous les index sont uniques (${this.items.length} carte(s)).`);
      return;
    }

    let message = `${duplicates.length} index en double :\n\n`;
    duplicates.slice(0, 30).forEach(([index, list]) => {
      const label = index || '(index vide)';
      const names = list.map((item) => this.cardEnglishName(item)).join(', ');
      message += `• ${label} — ${list.length} cartes : ${names}\n`;
    });
    if (duplicates.length > 30) message += `\n… et ${duplicates.length - 30} autre(s).\n`;
    alert(message);
  }

  /* Renumérote les index « SERIE-<serie> / <lettre>[chiffres] » en
   * « SERIE-<serie> / <lettre>NNN », avec un compteur de 3 chiffres par lettre
   * (dans l'ordre actuel du tableau). Les lignes d'une autre forme sont
   * signalées par leur nom anglais : l'utilisateur peut les ignorer ou annuler. */
  autoIncrementIndexes() {
    if (!this.items || this.items.length === 0) {
      alert('Aucune carte chargée.');
      return;
    }

    const invalid = this.items.filter((item) => !TableManager.INDEX_PATTERN.test(String(item.index || '').trim()));
    if (invalid.length === this.items.length) {
      alert(
        'Aucun index ne suit la forme « SERIE-<serie> / <lettre> » (ex. : SERIE-A3 / U).\n' +
        'Aucun index n’a été modifié.'
      );
      return;
    }

    if (invalid.length > 0) {
      let message = `${invalid.length} index ne suivent pas la forme « SERIE-<serie> / <lettre> » :\n\n`;
      invalid.slice(0, 30).forEach((item) => {
        message += `• ${item.index || '(index vide)'} — ${this.cardEnglishName(item)}\n`;
      });
      if (invalid.length > 30) message += `\n… et ${invalid.length - 30} autre(s).\n`;
      message += '\nOK : ignorer ces lignes et renuméroter les autres.\nAnnuler : ne rien modifier.';
      if (!confirm(message)) return;
    }

    const counters = new Map();
    this.items.forEach((item) => {
      const match = TableManager.INDEX_PATTERN.exec(String(item.index || '').trim());
      if (!match) return;
      const prefix = `SERIE-${match[1].toUpperCase()} / ${match[2].toUpperCase()}`;
      const next = (counters.get(prefix) || 0) + 1;
      counters.set(prefix, next);
      item.index = `${prefix}${String(next).padStart(3, '0')}`;
    });

    this.render();
  }

  /* Donne le focus à la première cellule d'une ligne (fin de tableau pour un ajout)
   * et signale brièvement la ligne concernée. */
  focusRow(idx) {
    const row = this.container.querySelector(`tr[data-index="${idx}"]`);
    if (!row) return;

    row.classList.add('row-new');

    const input = row.querySelector('input[data-field="index"]');
    if (input) {
      input.focus();
      if (typeof input.select === 'function') input.select();
    }

    if (typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest' });
    }

    setTimeout(() => row.classList.remove('row-new'), 1200);
  }

  /* Signale à l'application hôte que la liste des cartes a changé. */
  notifyItemsChanged() {
    if (this.onItemsChange) this.onItemsChange(this.items.length);
  }

  /* --- Application d'une valeur à toutes les lignes ------------------------ */

  /* Applique `rawValue` à la colonne `field` de toutes les lignes du tableau.
   * Appelée lorsque l'utilisateur valide une case de la ligne « ⇩ toutes ». */
  applyBulkValue(field, rawValue) {
    if (this.items.length === 0) return;

    const isSelectField = field === 'rarity' || field === 'fullArt' || field === 'font' || field === 'animate';
    let appliedText = null; // Valeur réaffichée après re-rendu (champs texte uniquement).

    if (field === 'index') {
      // Même normalisation que l'édition cellule par cellule.
      appliedText = String(rawValue).trim().toUpperCase();
      this.items.forEach(item => { item.index = appliedText; });
    } else if (field === 'font') {
      if (rawValue === '') return; // Option de tête : aucune application.
      const font = FontDef.normalize(rawValue);
      this.items.forEach(item => { item.font = font; });
    } else if (field === 'rarity') {
      if (rawValue === '') return; // Option de tête : aucune application.
      // La liste de masse contient des index internes (0..4), pas des valeurs JSON.
      const rarity = RarityDef.clamp(rawValue);
      this.items.forEach(item => { item.rarity = rarity; });
    } else if (field === 'animate') {
      if (rawValue === '') return; // Option de tête : aucune application.
      const animate = rawValue !== 'freeze';
      this.items.forEach(item => {
        item.animateBackground = animate;
        item.animateUnderlay = animate;
      });
    } else if (field === 'fullArt') {
      if (rawValue === '') return; // Option de tête : aucune application.
      const parsed = CardItem.parseLayout(rawValue);
      // parseLayout('both') renvoie null : la carte est produite dans les deux
      // mises en page (true = Full Art, false = Classique).
      const fullArt = parsed === null ? null : (parsed === CardItem.LAYOUT_FULLART);
      this.items.forEach(item => { item.fullArt = fullArt; });
    } else {
      appliedText = String(rawValue).trim();
      this.items.forEach(item => { item[field] = appliedText; });
    }

    this.render();

    // La case texte conserve la valeur appliquée : elle reflète l'état de la colonne
    // et permet d'enchaîner une correction. Les listes déroulantes, elles, reviennent
    // à leur option neutre (« ⇩ toutes ») : l'action est ponctuelle.
    if (!isSelectField && appliedText !== null) {
      this.restoreBulkInput(field, appliedText);
    }
  }

  /* Rend le focus à la case « ⇩ toutes » d'une colonne après un re-rendu du tableau. */
  restoreBulkInput(field, value) {
    const input = this.container.querySelector(`[data-bulk-field="${field}"]`);
    if (!input) return;

    input.value = value;
    input.focus();

    if (typeof input.setSelectionRange === 'function') {
      try {
        input.setSelectionRange(value.length, value.length);
      } catch (err) {
        // Certains types de champs refusent setSelectionRange : on ignore.
      }
    }
  }

  /* Rang de tri d'une carte selon sa mise en page (true = Full Art, false = Classique,
   * null = les deux). */
  layoutRank(value) {
    if (value === true) return 0;
    if (value === false) return 1;
    return 2;
  }

  sort(field) {
    if (this.currentSort.field === field) {
      this.currentSort.order = this.currentSort.order === 'asc' ? 'desc' : 'asc';
    } else {
      this.currentSort.field = field;
      this.currentSort.order = 'asc';
    }

    const { field: sortField, order } = this.currentSort;
    const modifier = order === 'asc' ? 1 : -1;

    this.items.sort((a, b) => {
      let valA = a[sortField];
      let valB = b[sortField];

      // Colonne « Type » : classement Full Art < Classique < Les deux.
      if (sortField === 'fullArt') {
        return (this.layoutRank(valA) - this.layoutRank(valB)) * modifier;
      }

      if (typeof valA === 'string') {
        return valA.localeCompare(valB, undefined, { numeric: true, sensitivity: 'base' }) * modifier;
      }
      if (typeof valA === 'number') {
        return (valA - valB) * modifier;
      }
      return 0;
    });

    this.render();
  }

  /* Barre d'outils du tableau : compteur de lignes et ajout d'une ligne à la fin. */
  buildToolbarHtml() {
    const count = this.items ? this.items.length : 0;
    return `
      <div class="table-toolbar">
        <span class="table-row-count">${count} ligne(s)</span>
        <div class="table-toolbar-actions">
          <button type="button" class="btn-toolbar-action btn-check-unique" title="Signale les index utilisés par plusieurs cartes">🔍 Vérifier l'unicité des index</button>
          <button type="button" class="btn-toolbar-action btn-auto-index" title="Renumérote les index « SERIE-&lt;serie&gt; / &lt;lettre&gt; » en 001, 002… (un compteur par lettre)">🔢 Auto-incrémenter les index</button>
          <button type="button" class="btn-add-row" title="Ajouter une ligne vide à la fin du tableau">➕ Ajouter une ligne</button>
        </div>
      </div>
    `;
  }

  /* Seconde ligne d'en-tête : une valeur saisie dans l'une de ces cases est appliquée
   * à toutes les lignes du tableau. Les listes déroulantes (Rareté, Type) proposent en
   * tête l'option neutre « ⇩ toutes » : la choisir n'applique rien. */
  buildBulkRowHtml() {
    const bulkInput = (field, extraClass, title) => `
      <input type="text" class="cell-input bulk-input ${extraClass}" data-bulk-field="${field}" placeholder="⇩ toutes" title="${title}">
    `;

    return `
      <tr class="bulk-apply-row">
        <th class="col-drag"></th>
        <th>
          ${bulkInput('index', 'index-input', 'Appliquer cet Index à toutes les lignes')}
        </th>
        <th>
          <div class="media-cell">
            ${bulkInput('underlay', 'url-input', 'Appliquer cette URL d’underlay à toutes les lignes')}
          </div>
        </th>
        <th>
          <div class="media-cell">
            ${bulkInput('background', 'url-input', 'Appliquer cette URL de fond à toutes les lignes')}
          </div>
        </th>
        <th>${bulkInput('nameFR', '', 'Appliquer ce nom FR à toutes les lignes')}</th>
        <th>${bulkInput('nameEN', '', 'Appliquer ce nom EN à toutes les lignes')}</th>
        <th>
          <textarea class="cell-textarea bulk-input" data-bulk-field="descFR" rows="2" placeholder="⇩ toutes" title="Appliquer cette description FR à toutes les lignes"></textarea>
        </th>
        <th>
          <textarea class="cell-textarea bulk-input" data-bulk-field="descEN" rows="2" placeholder="⇩ toutes" title="Appliquer cette description EN à toutes les lignes"></textarea>
        </th>
        <th>
          <select class="rarity-select bulk-input" data-bulk-field="rarity" title="Appliquer cette rareté à toutes les lignes">
            <option value="">⇩ toutes</option>
            ${RarityDef.RARITIES.map(r => `<option value="${r.value}">${r.symbol} ${r.label}</option>`).join('')}
          </select>
        </th>
        <th>
          <select class="layout-select bulk-input" data-bulk-field="fullArt" title="Appliquer ce type de carte à toutes les lignes">
            <option value="">⇩ toutes</option>
            <option value="both">Les deux</option>
            <option value="fullart">Full Art</option>
            <option value="classic">Classique</option>
          </select>
        </th>
        <th>
          <select class="animate-select bulk-input" data-bulk-field="animate" title="Appliquer l'animation des calques à toutes les lignes">
            <option value="">⇩ toutes</option>
            <option value="animate">Animer les deux</option>
            <option value="freeze">Ne pas animer</option>
          </select>
        </th>
        <th>
          <select class="font-select bulk-input" data-bulk-field="font" title="Appliquer cette police à toutes les lignes">
            <option value="">⇩ toutes</option>
            ${FontDef.FONTS.map(f => `<option value="${f.key}">${f.label}</option>`).join('')}
          </select>
        </th>
        <th class="col-actions"></th>
      </tr>
    `;
  }

  render() {
    const toolbar = this.buildToolbarHtml();

    if (!this.items || this.items.length === 0) {
      this.container.innerHTML = `
        ${toolbar}
        <div class="empty-table">Aucune carte chargée. Importez un JSON ci-dessus ou ajoutez une ligne.</div>
      `;
      this.bindEvents();
      return;
    }

    const sortIndicator = (field) => {
      if (this.currentSort.field !== field) return '<span class="sort-icon">⇅</span>';
      return this.currentSort.order === 'asc' ? '<span class="sort-icon active">▲</span>' : '<span class="sort-icon active">▼</span>';
    };

    let html = `
      ${toolbar}
      <table class="bulk-table">
        <thead>
          <tr>
            <th class="col-drag" title="Glisser la poignée d'une ligne pour la déplacer"></th>
            <th data-sort="index">Index (Série) ${sortIndicator('index')}</th>
            <th>Underlay</th>
            <th>Fond</th>
            <th data-sort="nameFR">Nom (FR) ${sortIndicator('nameFR')}</th>
            <th data-sort="nameEN">Nom (EN) ${sortIndicator('nameEN')}</th>
            <th data-sort="descFR">Description (FR) ${sortIndicator('descFR')}</th>
            <th data-sort="descEN">Description (EN) ${sortIndicator('descEN')}</th>
            <th data-sort="rarity">Rareté ${sortIndicator('rarity')}</th>
            <th data-sort="fullArt">Type ${sortIndicator('fullArt')}</th>
            <th>Animation</th>
            <th data-sort="font">Police ${sortIndicator('font')}</th>
            <th>Actions</th>
          </tr>
          ${this.buildBulkRowHtml()}
        </thead>
        <tbody>
    `;

    this.items.forEach((item, idx) => {
      // Signalé lorsque le fond provient du Background global de la série et non de l'item.
      const isGlobalBackground = !!this.globalBackground && item.background === this.globalBackground;
      html += `
        <tr data-index="${idx}">
          <td class="col-drag">
            <span class="drag-handle" draggable="true" title="Glisser pour réordonner" aria-label="Réordonner la ligne">⠿</span>
          </td>
          <td class="col-index">
            <input type="text" class="cell-input index-input" data-idx="${idx}" data-field="index" value="${this.escapeHtml(item.index)}">
          </td>
          <td class="col-media">
            <div class="media-cell">
              ${item.underlay ? `<img src="${this.escapeHtml(item.underlay)}" alt="underlay" class="table-thumbnail pixel-render" loading="lazy">` : '<span class="no-thumb">-</span>'}
              <input type="text" class="cell-input url-input" data-idx="${idx}" data-field="underlay" value="${this.escapeHtml(item.underlay)}" placeholder="URL underlay…" title="${this.escapeHtml(item.underlay)}">
            </div>
          </td>
          <td class="col-media">
            <div class="media-cell">
              ${item.background ? `<img src="${this.escapeHtml(item.background)}" alt="fond" class="table-thumbnail" loading="lazy">` : '<span class="no-thumb">-</span>'}
              <input type="text" class="cell-input url-input ${isGlobalBackground ? 'inherited' : ''}" data-idx="${idx}" data-field="background" value="${this.escapeHtml(item.background)}" placeholder="URL fond…" title="${isGlobalBackground ? 'Fond hérité de la série' : this.escapeHtml(item.background)}">
            </div>
          </td>
          <td>
            <input type="text" class="cell-input" data-idx="${idx}" data-field="nameFR" value="${this.escapeHtml(item.nameFR)}">
          </td>
          <td>
            <input type="text" class="cell-input" data-idx="${idx}" data-field="nameEN" value="${this.escapeHtml(item.nameEN)}">
          </td>
          <td>
            <textarea class="cell-textarea" data-idx="${idx}" data-field="descFR" rows="2">${this.escapeHtml(item.descFR)}</textarea>
          </td>
          <td>
            <textarea class="cell-textarea" data-idx="${idx}" data-field="descEN" rows="2">${this.escapeHtml(item.descEN)}</textarea>
          </td>
          <td class="col-rarity">
            <select class="rarity-select" data-idx="${idx}">
              ${RarityDef.RARITIES.map(r => `
                <option value="${r.value}" ${item.rarity === r.value ? 'selected' : ''}>
                  ${r.symbol} ${r.label}
                </option>
              `).join('')}
            </select>
          </td>
          <td class="col-layout">
            <select class="layout-select" data-idx="${idx}" title="Mise en page exportée">
              <option value="both" ${item.fullArt === null ? 'selected' : ''}>Les deux</option>
              <option value="fullart" ${item.fullArt === true ? 'selected' : ''}>Full Art</option>
              <option value="classic" ${item.fullArt === false ? 'selected' : ''}>Classique</option>
            </select>
          </td>
          <td class="col-animate">
            <div class="animate-cell">
              <label title="Animer l'image de fond de la carte construite par le jeu">
                <input type="checkbox" class="animate-toggle" data-idx="${idx}" data-field="animateBackground" ${item.animateBackground ? 'checked' : ''}>
                <span>Fond</span>
              </label>
              <label title="Animer l'underlay de la carte construite par le jeu">
                <input type="checkbox" class="animate-toggle" data-idx="${idx}" data-field="animateUnderlay" ${item.animateUnderlay ? 'checked' : ''}>
                <span>Underlay</span>
              </label>
            </div>
          </td>
          <td class="col-font">
            <select class="font-select" data-idx="${idx}" title="Police de caractères de la carte">
              ${FontDef.FONTS.map(f => `
                <option value="${f.key}" ${item.font === f.key ? 'selected' : ''}>
                  ${f.label}
                </option>
              `).join('')}
            </select>
          </td>
          <td class="col-actions">
            <div class="row-actions">
              <button type="button" class="btn-row-action btn-preview-card" data-idx="${idx}" title="Voir l'aperçu">👁 Aperçu</button>
              <button type="button" class="btn-row-action btn-duplicate-row" data-idx="${idx}" title="Dupliquer cette ligne juste après">⧉</button>
              <button type="button" class="btn-row-action btn-delete-row" data-idx="${idx}" title="Supprimer cette ligne">🗑</button>
            </div>
          </td>
        </tr>
      `;
    });

    html += `
        </tbody>
      </table>
    `;

    this.container.innerHTML = html;
    this.bindEvents();
  }

  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  bindEvents() {
    // Tri par colonne
    this.container.querySelectorAll('th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const field = th.getAttribute('data-sort');
        this.sort(field);
      });
    });

    // Modification champs texte (les cases de la ligne « ⇩ toutes » n'ont pas de data-idx
    // et sont donc ignorées ici ; elles sont traitées plus bas).
    this.container.querySelectorAll('.cell-input[data-idx], .cell-textarea[data-idx]').forEach(input => {
      input.addEventListener('change', (e) => {
        const idx = parseInt(e.target.getAttribute('data-idx'), 10);
        const field = e.target.getAttribute('data-field');
        if (this.items[idx]) {
          let val = e.target.value.trim();
          if (field === 'index') {
            val = val.toUpperCase();
            e.target.value = val;
          }
          this.items[idx][field] = val;

          // Met à jour la miniature et l'indicateur de fond hérité sans re-rendre tout le tableau.
          if (field === 'underlay' || field === 'background') {
            this.refreshMediaCell(e.target);
          }
        }
      });
    });

    // Modification Rareté (les valeurs de la liste sont des index internes 0..4)
    this.container.querySelectorAll('.rarity-select[data-idx]').forEach(select => {
      select.addEventListener('change', (e) => {
        const idx = parseInt(e.target.getAttribute('data-idx'), 10);
        if (this.items[idx]) {
          this.items[idx].rarity = RarityDef.clamp(e.target.value);
        }
      });
    });

    // Modification du type de carte (Full Art / Classique / Les deux)
    this.container.querySelectorAll('.layout-select[data-idx]').forEach(select => {
      select.addEventListener('change', (e) => {
        const idx = parseInt(e.target.getAttribute('data-idx'), 10);
        if (this.items[idx]) {
          // parseLayout('both') renvoie null : la carte est alors produite dans les deux
          // mises en page. On conserve un vrai booléen (true = Full Art, false = Classique).
          const parsed = CardItem.parseLayout(e.target.value);
          this.items[idx].fullArt = parsed === null ? null : (parsed === CardItem.LAYOUT_FULLART);
        }
      });
    });

    // Animation des calques : deux cases indépendantes par carte (fond et underlay).
    this.container.querySelectorAll('.animate-toggle[data-idx]').forEach(input => {
      input.addEventListener('change', (e) => {
        const idx = parseInt(e.target.getAttribute('data-idx'), 10);
        const field = e.target.getAttribute('data-field');
        if (this.items[idx]) this.items[idx][field] = e.target.checked;
      });
    });

    // Modification de la police de caractères
    this.container.querySelectorAll('.font-select[data-idx]').forEach(select => {
      select.addEventListener('change', (e) => {
        const idx = parseInt(e.target.getAttribute('data-idx'), 10);
        if (this.items[idx]) {
          this.items[idx].font = FontDef.normalize(e.target.value);
        }
      });
    });

    // Bouton de prévisualisation
    this.container.querySelectorAll('.btn-preview-card').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(e.currentTarget.getAttribute('data-idx'), 10);
        if (this.items[idx] && this.onCardSelect) {
          this.onCardSelect(this.items[idx]);
        }
      });
    });

    // Application d'une valeur à toutes les lignes (ligne « ⇩ toutes »).
    // Le change est déclenché à la validation (Entrée) ou à la sortie du champ.
    this.container.querySelectorAll('[data-bulk-field]').forEach(input => {
      input.addEventListener('change', (e) => {
        this.applyBulkValue(e.target.getAttribute('data-bulk-field'), e.target.value);
      });
    });

    // Ajout d'une ligne vide à la fin du tableau.
    const addButton = this.container.querySelector('.btn-add-row');
    if (addButton) {
      addButton.addEventListener('click', () => this.addRow());
    }

    // Vérification de l'unicité des index.
    const checkUniqueButton = this.container.querySelector('.btn-check-unique');
    if (checkUniqueButton) {
      checkUniqueButton.addEventListener('click', () => this.checkUniqueIndexes());
    }

    // Auto-incrémentation des index (SERIE-<serie> / <lettre>NNN).
    const autoIndexButton = this.container.querySelector('.btn-auto-index');
    if (autoIndexButton) {
      autoIndexButton.addEventListener('click', () => this.autoIncrementIndexes());
    }

    // Réordonnancement : la poignée est le seul élément « draggable » de la ligne,
    // pour ne pas gêner la sélection de texte dans les champs.
    this.container.querySelectorAll('.drag-handle').forEach(handle => {
      handle.addEventListener('dragstart', (e) => {
        const row = handle.closest('tr[data-index]');
        if (!row) return;
        this.dragIndex = parseInt(row.getAttribute('data-index'), 10);
        row.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(this.dragIndex));
          try {
            e.dataTransfer.setDragImage(row, 20, 20);
          } catch (err) {
            // Certains navigateurs refusent l'image de glisser : on continue sans.
          }
        }
      });
      handle.addEventListener('dragend', () => this.clearDragState());
    });

    this.container.querySelectorAll('tbody tr[data-index]').forEach(row => {
      row.addEventListener('dragover', (e) => {
        if (this.dragIndex === null) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

        const targetIdx = parseInt(row.getAttribute('data-index'), 10);
        if (targetIdx === this.dragIndex) {
          this.dropTarget = null;
          this.clearDropMarkers();
          return;
        }

        const rect = row.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        this.dropTarget = { idx: targetIdx, after };
        this.clearDropMarkers();
        row.classList.add(after ? 'drop-after' : 'drop-before');
      });

      row.addEventListener('drop', (e) => {
        if (this.dragIndex === null) return;
        e.preventDefault();
        const targetIdx = parseInt(row.getAttribute('data-index'), 10);
        const after = this.dropTarget && this.dropTarget.idx === targetIdx
          ? this.dropTarget.after
          : false;
        this.moveRow(this.dragIndex, targetIdx, after);
      });
    });

    // Duplication d'une ligne, juste après celle-ci.
    this.container.querySelectorAll('.btn-duplicate-row').forEach(btn => {
      btn.addEventListener('click', (e) => {
        this.duplicateRow(parseInt(e.currentTarget.getAttribute('data-idx'), 10));
      });
    });

    // Suppression d'une ligne.
    this.container.querySelectorAll('.btn-delete-row').forEach(btn => {
      btn.addEventListener('click', (e) => {
        this.deleteRow(parseInt(e.currentTarget.getAttribute('data-idx'), 10));
      });
    });
  }

  /* Met à jour la miniature d'une cellule « Underlay » ou « Fond » après édition de l'URL. */
  refreshMediaCell(inputElement) {
    const cell = inputElement.closest('.media-cell');
    if (!cell) return;

    const url = inputElement.value.trim();
    inputElement.title = url;

    if (inputElement.getAttribute('data-field') === 'background') {
      const isGlobalBackground = !!this.globalBackground && url === this.globalBackground;
      inputElement.classList.toggle('inherited', isGlobalBackground);
      inputElement.title = isGlobalBackground ? 'Fond hérité de la série' : url;
    }

    let img = cell.querySelector('img.table-thumbnail');
    const thumbClass = inputElement.getAttribute('data-field') === 'underlay'
      ? 'table-thumbnail pixel-render'
      : 'table-thumbnail';

    if (!url) {
      if (img) img.remove();
      if (!cell.querySelector('.no-thumb')) {
        const span = document.createElement('span');
        span.className = 'no-thumb';
        span.textContent = '-';
        cell.insertBefore(span, inputElement);
      }
      return;
    }

    const noThumb = cell.querySelector('.no-thumb');
    if (noThumb) noThumb.remove();

    if (!img) {
      img = document.createElement('img');
      img.alt = inputElement.getAttribute('data-field');
      img.loading = 'lazy';
      cell.insertBefore(img, inputElement);
    }
    img.className = thumbClass;
    img.src = url;
  }
}
