// avatar.js — photo de profil affichée sur la page Profil et sélection
//
// La popup a deux onglets : les icônes possédées (les verrouillées restent
// grisées avec leur condition) et la boutique des icônes, où la valeur de la
// condition `shop` est le prix en Pokédollars.
(function () {
  const T = function (key, fallback) {
    return (typeof Translator !== 'undefined') ? Translator.get(key, fallback) : fallback;
  };
  const $ = function (id) { return document.getElementById(id); };

  let activeTab = 'owned';

  function money(amount) {
    return (typeof PokefeetWallet !== 'undefined')
      ? PokefeetWallet.formatP(amount)
      : amount + '\u00a0P';
  }

  function hint(icon) {
    const reason = PokefeetProfileIcons.lockReason(icon);
    if (!reason) return '';
    switch (reason.type) {
      case 'level':
        return T('avatar.levelHint', 'Niveau {level} requis').replace('{level}', reason.value);
      case 'challenge':
        return T('avatar.challengeHint', 'Challenge {name} à terminer').replace(
          '{name}',
          PokefeetProfileIcons.challengeName(reason.value) || reason.value
        );
      case 'shop':
        return T('avatar.shopHint', 'En vente pour {price}').replace('{price}', money(reason.value));
      default:
        return T('avatar.locked', 'Verrouillée');
    }
  }

  // Une image absente ou cassée retombe sur l'icône `default`, jamais sur le
  // logo du site.
  function withFallback(img) {
    img.onerror = function () { this.onerror = null; this.src = PokefeetProfileIcons.defaultPath(); };
    return img;
  }

  function image(icon) {
    const img = document.createElement('img');
    img.src = PokefeetProfileIcons.path(icon);
    img.alt = PokefeetProfileIcons.name(icon);
    img.loading = 'lazy';
    return withFallback(img);
  }

  function renderBanner() {
    const img = $('profileAvatar');
    if (!img) return;
    const icon = PokefeetProfileIcons.getSelectedIcon();
    if (!icon) return;
    img.src = PokefeetProfileIcons.path(icon);
    img.alt = PokefeetProfileIcons.name(icon);
    img.title = PokefeetProfileIcons.name(icon);
    withFallback(img);
  }

  // Pokémon favori : sprite derrière la photo de profil (voir pokefav.js).
  function renderPokefav() {
    const img = $('profilePokefav');
    if (!img || typeof PokefeetPokefav === 'undefined') return;
    const favorite = PokefeetPokefav.getSelected();
    img.hidden = true;
    if (!favorite) return;
    PokefeetPokefav.load().then(function () {
      const url = PokefeetPokefav.spriteUrl(favorite);
      if (!url) return;
      img.src = url;
      img.alt = PokefeetPokefav.displayName(favorite);
      img.title = img.alt;
      PokefeetPokefav.sizeSprite(img);
      img.hidden = false;
    }).catch(function (error) {
      console.error('[Avatar] sprites du Pokédex illisibles :', error);
    });
  }

  function setStatus(message, color) {
    const status = $('avatarStatus');
    if (!status) return;
    status.textContent = message || '';
    status.style.color = color || 'var(--muted)';
  }

  function ownedItem(icon) {
    const unlocked = PokefeetProfileIcons.isUnlocked(icon);
    const selected = icon.ID === PokefeetProfileIcons.getSelectedId();
    const item = document.createElement(unlocked ? 'button' : 'div');
    if (unlocked) item.type = 'button';
    item.className = 'avatar-item' + (unlocked ? '' : ' locked') + (selected ? ' selected' : '');
    item.appendChild(image(icon));

    const label = document.createElement('span');
    label.className = 'avatar-item-name';
    label.textContent = PokefeetProfileIcons.name(icon);
    item.appendChild(label);

    const meta = document.createElement('span');
    if (!unlocked) {
      meta.className = 'avatar-item-hint';
      meta.textContent = '\ud83d\udd12 ' + hint(icon);
    } else if (selected) {
      meta.className = 'avatar-item-check';
      meta.textContent = '\u2713 ' + T('avatar.equippedShort', 'Équipée');
    }
    if (meta.textContent) item.appendChild(meta);

    if (unlocked) {
      item.title = T('avatar.select', 'Utiliser cette photo de profil');
      item.addEventListener('click', function () {
        if (!PokefeetProfileIcons.select(icon.ID)) return;
        renderBanner();
        renderGrid();
        setStatus(T('avatar.selected', 'Photo de profil mise à jour.'), '#4ade80');
      });
    } else {
      item.title = hint(icon);
    }
    return item;
  }

  function shopItem(icon) {
    const owned = PokefeetProfileIcons.isUnlocked(icon);
    const price = PokefeetProfileIcons.shopPrice(icon);

    const card = document.createElement('div');
    card.className = 'avatar-shop-item' + (owned ? ' owned' : '');
    card.appendChild(image(icon));

    const label = document.createElement('span');
    label.className = 'avatar-item-name';
    label.textContent = PokefeetProfileIcons.name(icon);
    card.appendChild(label);

    const footer = document.createElement('div');
    footer.className = 'avatar-shop-foot';

    if (owned) {
      const state = document.createElement('span');
      state.className = 'avatar-shop-owned';
      state.textContent = '\u2713 ' + T('avatar.ownedTag', 'Obtenue');
      footer.appendChild(state);
      card.appendChild(footer);
      card.addEventListener('click', function () {
        if (!PokefeetProfileIcons.select(icon.ID)) return;
        renderBanner();
        renderGrid();
        setStatus(T('avatar.selected', 'Photo de profil mise à jour.'), '#4ade80');
      });
      card.title = T('avatar.select', 'Utiliser cette photo de profil');
      return card;
    }

    const amount = document.createElement('span');
    amount.className = 'avatar-shop-price';
    amount.textContent = money(price);
    footer.appendChild(amount);

    const buyBtn = document.createElement('button');
    buyBtn.type = 'button';
    buyBtn.className = 'avatar-buy-btn';
    buyBtn.textContent = T('avatar.buy', 'Acheter');
    buyBtn.addEventListener('click', async function (event) {
      event.stopPropagation();
      buyBtn.disabled = true;
      setStatus(T('avatar.buying', 'Achat en cours…'));
      const result = await PokefeetProfileIcons.buy(icon.ID);
      if (!result.ok) {
        buyBtn.disabled = false;
        if (result.error === 'insufficient') {
          const missing = price - (result.state ? result.state.balance : 0);
          setStatus(
            T('avatar.insufficient', 'Solde insuffisant : il manque {missing}')
              .replace('{missing}', money(missing)),
            '#f87171'
          );
        } else {
          setStatus(T('avatar.buyFailed', 'Achat impossible.'), '#f87171');
        }
        return;
      }
      PokefeetProfileIcons.select(icon.ID);
      renderBanner();
      renderGrid();
      setStatus(
        T('avatar.bought', '{name} débloquée et équipée !')
          .replace('{name}', PokefeetProfileIcons.name(icon)),
        '#4ade80'
      );
    });
    footer.appendChild(buyBtn);
    card.appendChild(footer);
    return card;
  }

  function emptyGrid(text) {
    const empty = document.createElement('p');
    empty.className = 'avatar-empty';
    empty.textContent = text;
    return empty;
  }

  // Icône verrouillée par une condition précise (level, challenge, shop).
  function lockedBy(icon, type) {
    if (PokefeetProfileIcons.isUnlocked(icon)) return false;
    const reason = PokefeetProfileIcons.lockReason(icon);
    return !!reason && reason.type === type;
  }

  function renderGrid() {
    const grid = $('avatarGrid');
    if (!grid) return;
    grid.innerHTML = '';

    const icons = PokefeetProfileIcons.all();
    if (!icons.length) {
      grid.appendChild(emptyGrid(T('avatar.empty', 'Aucune photo de profil à afficher.')));
      return;
    }

    let items;
    if (activeTab === 'shop') {
      items = icons.filter(PokefeetProfileIcons.isShop);
    } else if (activeTab === 'level') {
      items = icons.filter(function (icon) { return lockedBy(icon, 'level'); });
    } else if (activeTab === 'challenge') {
      items = icons.filter(function (icon) { return lockedBy(icon, 'challenge'); });
    } else {
      // « Mes icônes » : seulement ce qui est débloqué et équipable, avec le
      // dresseur par défaut en tête.
      items = icons.filter(function (icon) { return PokefeetProfileIcons.isUnlocked(icon); });
      const at = items.findIndex(function (icon) { return icon.ID === 'default'; });
      if (at > 0) items.unshift(items.splice(at, 1)[0]);
    }

    if (!items.length) {
      const text = {
        shop: T('avatar.shopEmpty', 'Aucune photo en vente pour le moment.'),
        level: T('avatar.levelEmpty', 'Aucune icône de niveau à débloquer.'),
        challenge: T('avatar.challengeEmpty', 'Aucune icône de challenge à débloquer.'),
        owned: T('avatar.empty', 'Aucune photo de profil à afficher.')
      };
      grid.appendChild(emptyGrid(text[activeTab] || text.owned));
      return;
    }

    items.forEach(function (icon) {
      grid.appendChild(activeTab === 'shop' ? shopItem(icon) : ownedItem(icon));
    });
  }

  function open() {
    const modal = $('avatarModal');
    if (!modal) return;
    modal.hidden = false;
    setStatus('');
    PokefeetProfileIcons.load(true).then(async function () {
      // Les icônes de challenge affichent le nom du challenge : ses données
      // doivent être là avant la grille (sinon l'indice garde l'ID).
      try { await PokefeetProfileIcons.loadChallengeNames(); } catch (e) { /* ID affiché */ }
      renderBanner();
      renderGrid();
    }).catch(function (error) {
      console.error('[Avatar] catalogue illisible :', error);
      setStatus(T('avatar.loadError', 'Impossible de charger les photos de profil.'), '#f87171');
    });
  }

  function close() {
    const modal = $('avatarModal');
    if (modal) modal.hidden = true;
  }

  // ── Choix du Pokémon favori ────────────────────────────────
  // Seuls les Pokémon déjà rencontrés sont proposés (`count >= 1`), avec leur
  // sprite normal ; l'écusson shiny signale ceux dont la forme chromatique est
  // débloquée, et le clic demande alors laquelle des deux utiliser.
  let pokefavEntries = null;
  let shinyChoiceIndex = null;

  function shinyBadge() {
    const img = document.createElement('img');
    img.className = 'pokefav-shiny-badge';
    img.src = 'img/ui/shiny.png';
    img.alt = T('pokefav.shinyOwned', 'Chromatique débloqué');
    img.title = img.alt;
    return img;
  }

  async function loadPokefavEntries() {
    if (pokefavEntries) return pokefavEntries;
    await PokefeetPokefav.load();
    let dexEntries = [];
    if (typeof Dex !== 'undefined' && Dex.getAllDexEntries) {
      try {
        dexEntries = await Dex.getAllDexEntries();
      } catch (error) {
        console.error('[Avatar] Pokédex illisible :', error);
      }
    }
    pokefavEntries = dexEntries
      .filter(function (entry) {
        const index = String(entry && entry.index);
        return Number(entry && entry.count) >= 1
          && PokefeetPokefav.canPickNormal(entry.count)
          && PokefeetPokefav.spriteUrl({ index: index, shiny: false });
      })
      .sort(function (a, b) { return Number(a.index) - Number(b.index); });
    return pokefavEntries;
  }

  function closeShinyChoice() {
    const modal = $('pokefavShinyModal');
    if (modal) modal.hidden = true;
    shinyChoiceIndex = null;
  }

  function closePokefav() {
    closeShinyChoice();
    const modal = $('pokefavModal');
    if (modal) modal.hidden = true;
  }

  function applyPokefav(index, shiny) {
    PokefeetPokefav.select(index, shiny);
    closePokefav();
    renderPokefav();
  }

  // « Normal ou chromatique ? » seulement si la shiny est débloquée.
  function openShinyChoice(index, count) {
    const modal = $('pokefavShinyModal');
    const row = $('pokefavShinyChoices');
    const title = $('pokefavShinyTitle');
    if (!modal || !row) return;
    shinyChoiceIndex = index;
    if (title) title.textContent = PokefeetPokefav.displayName({ index: index });
    row.innerHTML = '';
    [false, true].forEach(function (shiny) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pokefav-choice-btn';
      const img = document.createElement('img');
      img.src = PokefeetPokefav.spriteUrl({ index: index, shiny: shiny });
      img.alt = '';
      button.appendChild(img);
      const label = document.createElement('span');
      label.textContent = shiny ? T('pokefav.shiny', 'Chromatique') : T('pokefav.normal', 'Normal');
      button.appendChild(label);
      button.addEventListener('click', function () { applyPokefav(index, shiny); });
      row.appendChild(button);
    });
    modal.hidden = false;
  }

  function pickPokefav(index, count) {
    if (!PokefeetPokefav.canPickNormal(count)) return;
    if (PokefeetPokefav.canPickShiny(count)) {
      openShinyChoice(index, count);
      return;
    }
    applyPokefav(index, false);
  }

  // Recherche du sélecteur : accents et casse ignorés, en français comme en
  // anglais (`Bulbizarre` et `Bulbasaur` trouvent le même sprite).
  function normalizeText(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function matchesQuery(entry, query) {
    if (!query) return true;
    const names = PokefeetPokefav.names({ index: String(entry.index) });
    return normalizeText([names.fr, names.en, entry.index].join(' ')).indexOf(query) !== -1;
  }

  async function renderPokefavGrid() {
    const grid = $('pokefavGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const search = $('pokefavSearch');
    const query = normalizeText(search ? search.value : '');
    const entries = (await loadPokefavEntries()).filter(function (entry) {
      return matchesQuery(entry, query);
    });
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'avatar-empty';
      empty.textContent = query
        ? T('pokefav.searchEmpty', 'Aucun Pokémon ne correspond à la recherche.')
        : T('pokefav.empty', 'Aucun Pokémon débloqué pour le moment.');
      grid.appendChild(empty);
      return;
    }
    const selected = PokefeetPokefav.getSelected();
    entries.forEach(function (entry) {
      const index = String(entry.index);
      const count = Number(entry.count) || 0;

      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'avatar-item pokefav-item'
        + (selected && selected.index === index ? ' selected' : '');
      item.title = T('pokefav.pick', 'Choisir ce Pokémon');

      const sprite = document.createElement('img');
      sprite.src = PokefeetPokefav.spriteUrl({ index: index, shiny: false });
      sprite.alt = '';
      sprite.loading = 'lazy';
      item.appendChild(sprite);

      const name = document.createElement('span');
      name.className = 'avatar-item-name';
      name.textContent = PokefeetPokefav.displayName({ index: index });
      if (PokefeetPokefav.canPickShiny(count)) name.appendChild(shinyBadge());
      item.appendChild(name);

      const hint = document.createElement('span');
      hint.className = 'avatar-item-hint';
      hint.textContent = T('pokefav.count', '{count} obtenu(s)')
        .replace('{count}', count);
      item.appendChild(hint);

      item.addEventListener('click', function () { pickPokefav(index, count); });
      grid.appendChild(item);
    });
  }

  function openPokefav() {
    const modal = $('pokefavModal');
    if (!modal) return;
    const search = $('pokefavSearch');
    if (search) search.value = '';
    modal.hidden = false;
    renderPokefavGrid();
  }

  // ── Mise en page de la photo ──────────────────────────────
  // Le crayon de la photo ouvre cette popup. Chaque flèche (et chaque case de
  // zoom) modifie le brouillon `styleDraft`, prévisualisé sur place ; à la
  // fermeture la configuration part vers le reste du front (cookie + événement)
  // et le profil est renvoyé en ligne.
  let styleDraft = null;

  function currentStyle() {
    return styleDraft || PokefeetPokefav.getStyle();
  }

  function axisLabel(axis, value) {
    if (value === null) return T('pokefav.auto', 'Automatique');
    if (axis === 'x') {
      return [
        T('pokefav.alignLeft', 'Aligné à gauche'),
        T('pokefav.slightLeft', 'Un peu à gauche'),
        T('pokefav.center', 'Centré'),
        T('pokefav.slightRight', 'Un peu à droite'),
        T('pokefav.alignRight', 'Aligné à droite')
      ][value + 2];
    }
    return [
      T('pokefav.alignBottom', 'Aligné en bas'),
      T('pokefav.justAboveBottom', 'Juste au-dessus du bas'),
      T('pokefav.center', 'Centré'),
      T('pokefav.slightTop', 'Un peu plus haut'),
      T('pokefav.alignTop', 'Aligné en haut')
    ][value + 2];
  }

  function previewStyle(style) {
    if (typeof PokefeetPokefav === 'undefined') return;
    const sprite = $('pokefavStyleSprite');
    if (sprite && !sprite.hidden) PokefeetPokefav.sizeSprite(sprite, style);
    PokefeetPokefav.sizeIcon($('pokefavStyleIcon'), style);
  }

  function renderStyleState() {
    const style = currentStyle();
    const xValue = $('pokefavStyleXValue');
    const yValue = $('pokefavStyleYValue');
    if (xValue) xValue.textContent = axisLabel('x', style.x);
    if (yValue) yValue.textContent = axisLabel('y', style.y);
    const zoom = $('pokefavStyleZoom');
    if (zoom) zoom.checked = style.zoom;
    const spriteZoom = $('pokefavStyleSpriteZoom');
    if (spriteZoom) spriteZoom.checked = style.spriteZoom;
    document.querySelectorAll('#pokefavStyleModal [data-pokefav-front]').forEach(function (button) {
      const value = button.dataset.pokefavFront;
      const active = value === 'auto'
        ? style.front === null
        : style.front === (value === '1');
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    previewStyle(style);
  }

  function changeStyle(change) {
    styleDraft = Object.assign({}, currentStyle(), change);
    renderStyleState();
  }

  // Depuis « auto », la flèche part du centre (horizontal) ou du bas
  // (vertical) : une seule flèche ne saute jamais d'un bord à l'autre.
  function stepPosition(axis, delta) {
    const style = currentStyle();
    const base = style[axis] === null ? (axis === 'x' ? 0 : -2) : style[axis];
    const change = {};
    change[axis] = Math.max(-2, Math.min(2, base + delta));
    changeStyle(change);
  }

  async function prepareStylePreview() {
    const sprite = $('pokefavStyleSprite');
    const icon = $('pokefavStyleIcon');
    if (!sprite || !icon) return;
    const iconId = (typeof PokefeetProfileIcons !== 'undefined')
      ? PokefeetProfileIcons.getSelectedIcon()
      : null;
    icon.src = (typeof PokefeetProfileIcons !== 'undefined' && PokefeetProfileIcons.path)
      ? PokefeetProfileIcons.path(iconId)
      : './icon.png';
    icon.alt = '';
    sprite.hidden = true;
    if (typeof PokefeetPokefav === 'undefined') return;
    const favorite = PokefeetPokefav.getSelected();
    if (!favorite) return;
    await PokefeetPokefav.load();
    const url = PokefeetPokefav.spriteUrl(favorite);
    if (!url) return;
    sprite.src = url;
    sprite.alt = PokefeetPokefav.displayName(favorite);
    sprite.title = sprite.alt;
    sprite.hidden = false;
    previewStyle(currentStyle());
  }

  function openPokefavStyle() {
    const modal = $('pokefavStyleModal');
    if (!modal || typeof PokefeetPokefav === 'undefined') return;
    styleDraft = PokefeetPokefav.getStyle();
    modal.hidden = false;
    renderStyleState();
    prepareStylePreview();
  }

  // À la fermeture : le cookie est écrit, toutes les piles de la page sont
  // mises à jour, puis le profil part en ligne avec le nouveau réglage.
  function closePokefavStyle() {
    const modal = $('pokefavStyleModal');
    if (modal) modal.hidden = true;
    const style = styleDraft;
    styleDraft = null;
    if (!style || typeof PokefeetPokefav === 'undefined') return;
    PokefeetPokefav.setStyle(style);
    publishProfile();
  }

  // Le bouton « Envoyer mon profil » garde la gestion du pseudo, du statut et
  // des conflits ; hors de la page Profil, l'envoi se fait directement.
  function publishProfile() {
    const button = $('sendProfileBtn');
    if (button) {
      if (!button.disabled) button.click();
      return;
    }
    if (typeof PokefeetCloudProfile === 'undefined') return;
    const stored = document.cookie.match('(^|;)\\s*pk_pseudo\\s*=\\s*([^;]+)');
    const pseudo = stored ? decodeURIComponent(stored.pop()) : '';
    if (!pseudo) return;
    PokefeetCloudProfile.send(pseudo).catch(function (error) {
      console.error('[Avatar] envoi du profil impossible :', error);
    });
  }

  function init() {
    if (typeof PokefeetProfileIcons === 'undefined') return;
    PokefeetProfileIcons.load().then(function () {
      renderBanner();
      renderGrid();
      renderPokefav();
    }).catch(function (error) {
      console.error('[Avatar] catalogue illisible :', error);
    });

    const openBtn = $('changeAvatarBtn');
    if (openBtn) openBtn.addEventListener('click', open);

    const pokefavBtn = $('changePokefavBtn');
    if (pokefavBtn) pokefavBtn.addEventListener('click', openPokefav);

    const pokefavSearch = $('pokefavSearch');
    if (pokefavSearch) {
      pokefavSearch.addEventListener('input', function () { renderPokefavGrid(); });
    }

    const styleBtn = $('pokefavStyleBtn');
    if (styleBtn) {
      styleBtn.title = T('pokefav.styleOpen', 'Placer le Pokémon');
      styleBtn.setAttribute('aria-label', styleBtn.title);
      styleBtn.addEventListener('click', openPokefavStyle);
    }

    const styleModal = $('pokefavStyleModal');
    const styleClose = $('pokefavStyleClose');
    const styleDone = $('pokefavStyleDone');
    if (styleClose) styleClose.addEventListener('click', closePokefavStyle);
    if (styleDone) styleDone.addEventListener('click', closePokefavStyle);
    if (styleModal) {
      styleModal.addEventListener('click', function (event) {
        if (event.target === styleModal) closePokefavStyle();
      });
      styleModal.querySelectorAll('[data-pokefav-x]').forEach(function (button) {
        button.addEventListener('click', function () {
          stepPosition('x', Number(button.dataset.pokefavX));
        });
      });
      styleModal.querySelectorAll('[data-pokefav-y]').forEach(function (button) {
        button.addEventListener('click', function () {
          stepPosition('y', Number(button.dataset.pokefavY));
        });
      });
      styleModal.querySelectorAll('[data-pokefav-front]').forEach(function (button) {
        button.addEventListener('click', function () {
          const value = button.dataset.pokefavFront;
          changeStyle({ front: value === 'auto' ? null : value === '1' });
        });
      });
      styleModal.querySelectorAll('[data-pokefav-reset]').forEach(function (button) {
        button.addEventListener('click', function () {
          const change = {};
          change[button.dataset.pokefavReset] = null;
          changeStyle(change);
        });
      });
    }
    const styleZoom = $('pokefavStyleZoom');
    if (styleZoom) styleZoom.addEventListener('change', function () { changeStyle({ zoom: styleZoom.checked }); });
    const styleSpriteZoom = $('pokefavStyleSpriteZoom');
    if (styleSpriteZoom) {
      styleSpriteZoom.addEventListener('change', function () {
        changeStyle({ spriteZoom: styleSpriteZoom.checked });
      });
    }

    const pokefavModal = $('pokefavModal');
    const pokefavClose = $('pokefavClose');
    const shinyModal = $('pokefavShinyModal');
    const shinyCancel = $('pokefavShinyCancel');
    if (pokefavClose) pokefavClose.addEventListener('click', closePokefav);
    if (shinyCancel) shinyCancel.addEventListener('click', closeShinyChoice);
    if (pokefavModal) {
      pokefavModal.addEventListener('click', function (event) {
        if (event.target === pokefavModal) closePokefav();
      });
    }
    if (shinyModal) {
      shinyModal.addEventListener('click', function (event) {
        if (event.target === shinyModal) closeShinyChoice();
      });
    }

    const modal = $('avatarModal');
    const closeBtn = $('avatarClose');
    if (closeBtn) closeBtn.addEventListener('click', close);
    if (modal) {
      modal.addEventListener('click', function (event) {
        if (event.target === modal) close();
      });
    }

    document.querySelectorAll('#avatarModal [data-avatar-tab]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        activeTab = tab.dataset.avatarTab;
        document.querySelectorAll('#avatarModal [data-avatar-tab]').forEach(function (other) {
          other.classList.toggle('active', other === tab);
        });
        renderGrid();
      });
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (styleModal && !styleModal.hidden) {
        closePokefavStyle();
        return;
      }
      if (shinyModal && !shinyModal.hidden) {
        closeShinyChoice();
        return;
      }
      if (pokefavModal && !pokefavModal.hidden) {
        closePokefav();
        return;
      }
      if (modal && !modal.hidden) close();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
