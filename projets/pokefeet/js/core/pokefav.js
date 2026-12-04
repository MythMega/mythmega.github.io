// pokefav.js — Pokémon favori, affiché derrière la photo de profil
//
// Le favori est stocké dans le cookie `pk_pokefav` au format `index:shiny`
// (`25:0` pour un Pikachu normal, `25:1` pour sa forme chromatique). L'index
// est celui du Pokédex (`data/mons/`) ; le sprite vient des propriétés
// `Sprite` et `SpriteShiny` de la fiche, et il est rendu sans interpolation.
//
// La mise en page de la photo de profil vit dans le cookie
// `pk_pokefav_layout`, au format `zoom|front|x|y|spriteZoom` : `zoom` agrandit
// le dresseur, `spriteZoom` le Pokémon. Chaque valeur `auto` garde la règle
// historique ; une valeur entière vient de la popup de mise en page du profil
// (-2 … 2, voir `profile.html`).
const PokefeetPokefav = (function () {
  const COOKIE = 'pk_pokefav';
  const LAYOUT_COOKIE = 'pk_pokefav_layout';
  // Nombre de rencontres nécessaires avant de pouvoir choisir la forme shiny.
  const SHINY_ENCOUNTERS = 5;
  // Agrandissement de la photo du dresseur (`avatar_zoom`) ou du sprite du
  // Pokémon (`sprite_zoom`) quand leur zoom est activé.
  const ZOOM_SCALE = 1.35;
  // Événement émis quand la mise en page change : le reste du front (autres
  // piles de la page) se met à jour par `setStyle`.
  const STYLE_EVENT = 'pokefav:style';
  // Plancher de hauteur (part du cercle) : sans lui, les petits fichiers
  // Réglages de l'image de profil (settings/config.json) : hauteur du plus
  // grand fichier source, part du cercle qu'il occupe, plancher de lisibilité
  // des petits sprites, seuil de passage devant la photo et largeur du cercle.
  const PROFILE_DEFAULTS = {
    maxSpriteHeight: 80,
    spriteScale: 0.7,
    minScale: 0.45,
    frontRatio: 0.5,
    ringWidth: 80
  };

  function profileSettings() {
    const cfg = (typeof AppConfig !== 'undefined' && AppConfig.get) ? AppConfig.get() : {};
    const pick = function (value, fallback) {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    };
    return {
      maxSpriteHeight: pick(cfg.pokefavMaxHeight, PROFILE_DEFAULTS.maxSpriteHeight),
      spriteScale: pick(cfg.pokefavSpriteScale, PROFILE_DEFAULTS.spriteScale),
      minScale: pick(cfg.pokefavMinScale, PROFILE_DEFAULTS.minScale),
      frontRatio: pick(cfg.pokefavFrontRatio, PROFILE_DEFAULTS.frontRatio),
      ringWidth: pick(cfg.profileRingWidth, PROFILE_DEFAULTS.ringWidth)
    };
  }

  // La CSS lit la largeur du cercle dans `--avatar-ring`.
  function applyRingWidth() {
    document.documentElement.style.setProperty('--avatar-ring', profileSettings().ringWidth + '%');
  }

  let sprites = null; // Map(index -> { normal, shiny, name, nameFR, nameEN })
  let pending = null;
  // Dernière mise en page demandée pour chaque sprite : un chargement tardif
  // applique toujours la plus récente, jamais celle de l'appel précédent.
  const spriteLayouts = new WeakMap();

  function getCookie(name) {
    const v = document.cookie.match('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)');
    return v ? decodeURIComponent(v.pop()) : null;
  }

  function setCookie(name, value) {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 10);
    document.cookie = name + '=' + encodeURIComponent(value) +
      ';expires=' + d.toUTCString() + ';path=/;SameSite=Lax';
  }

  // Charge (une fois) les sprites de tous les fichiers de `data/mons/`.
  async function load() {
    if (sprites) return sprites;
    if (pending) return pending;
    pending = (async function () {
      if (typeof AppConfig !== 'undefined' && AppConfig.load) {
        try { await AppConfig.load(); } catch (e) { /* valeurs par défaut */ }
      }
      applyRingWidth();
      const map = new Map();
      if (typeof PokemonFiles !== 'undefined') {
        try {
          const raw = await PokemonFiles.loadRaw();
          raw.forEach(function (entry) {
            if (!entry || entry.Index === undefined || entry.Index === null) return;
            map.set(String(entry.Index), {
              normal: entry.Sprite || '',
              shiny: entry.SpriteShiny || entry.Sprite || '',
              name: entry.NameFR || entry.NameEN || '',
              nameFR: entry.NameFR || '',
              nameEN: entry.NameEN || ''
            });
          });
        } catch (error) {
          console.error('[Pokefav] sprites illisibles :', error);
        }
      }
      sprites = map;
      pending = null;
      return sprites;
    })();
    return pending;
  }

  // { index, shiny } ou null. La valeur du cookie est gardée même avant le
  // chargement des sprites : un export de sauvegarde ne doit pas la perdre.
  function getSelected() {
    const raw = getCookie(COOKIE);
    if (!raw) return null;
    const parts = raw.split(':');
    const index = String(parts[0] || '').trim();
    if (!index) return null;
    return { index: index, shiny: parts[1] === '1' };
  }

  function select(index, shiny) {
    const key = String(index || '').trim();
    if (!key) return false;
    setCookie(COOKIE, key + ':' + (shiny ? '1' : '0'));
    return true;
  }

  // Retire le favori : plus aucun sprite n'est affiché sur le profil.
  function clear() {
    document.cookie = COOKIE + '=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/';
  }

  function isSelected(index, shiny) {
    const selected = getSelected();
    return Boolean(selected)
      && selected.index === String(index)
      && selected.shiny === Boolean(shiny);
  }

  // Un Pokémon rencontré au moins une fois peut être choisi en normal, sa
  // forme shiny après `SHINY_ENCOUNTERS` rencontres.
  function canPickNormal(encounters) {
    return Number(encounters) >= 1;
  }

  function canPickShiny(encounters) {
    return Number(encounters) >= SHINY_ENCOUNTERS;
  }

  // URL du sprite du favori, ou '' quand il n'y en a pas.
  function spriteUrl(favorite) {
    if (!favorite || !sprites) return '';
    const entry = sprites.get(String(favorite.index));
    if (!entry) return '';
    return favorite.shiny ? entry.shiny : entry.normal;
  }

  function displayName(favorite) {
    if (!favorite || !sprites) return '';
    const entry = sprites.get(String(favorite.index));
    return entry ? entry.name : '';
  }

  // Noms français et anglais du même sprite : la recherche du sélecteur
  // accepte les deux langues.
  function names(favorite) {
    if (!favorite || !sprites) return { fr: '', en: '' };
    const entry = sprites.get(String(favorite.index));
    return entry ? { fr: entry.nameFR, en: entry.nameEN } : { fr: '', en: '' };
  }

  // Nettoie une mise en page : `zoom` agrandit le dresseur, `spriteZoom` le
  // Pokémon ; `front` vaut true, false ou null (auto) ; `x`/`y` valent -2 … 2 ou
  // null (auto).
  function normalizeStyle(style) {
    const source = style || {};
    const flag = function (value) {
      return value === true || value === 1 || value === '1';
    };
    const front = source.front;
    const readPosition = function (value) {
      if (value === undefined || value === null || value === '' || value === 'auto') return null;
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= -2 && parsed <= 2 ? parsed : null;
    };
    return {
      zoom: flag(source.zoom),
      spriteZoom: flag(source.spriteZoom),
      front: front === true || front === 1 || front === '1'
        ? true
        : (front === false || front === 0 || front === '0' ? false : null),
      x: readPosition(source.x),
      y: readPosition(source.y)
    };
  }

  function styleToCookie(style) {
    const normalized = normalizeStyle(style);
    return [
      normalized.zoom ? '1' : '0',
      normalized.front === null ? 'auto' : (normalized.front ? '1' : '0'),
      normalized.x === null ? 'auto' : String(normalized.x),
      normalized.y === null ? 'auto' : String(normalized.y),
      normalized.spriteZoom ? '1' : '0'
    ].join('|');
  }

  // Mise en page choisie sur cet appareil (`zoom|front|x|y|spriteZoom`). Un
  // cookie écrit avant le zoom du Pokémon n'a que quatre champs : son zoom
  // reste celui du dresseur et le sprite démarre sans agrandissement.
  function getStyle() {
    const raw = getCookie(LAYOUT_COOKIE);
    if (!raw) return normalizeStyle({});
    const parts = raw.split('|');
    return normalizeStyle({
      zoom: parts[0],
      front: parts[1],
      x: parts[2],
      y: parts[3],
      spriteZoom: parts[4]
    });
  }

  // Mise en page publiée par un autre joueur (`GET /friends`).
  function styleFromStats(stats) {
    const row = stats || {};
    return normalizeStyle({
      zoom: row.avatar_zoom,
      spriteZoom: row.sprite_zoom,
      front: row.sprite_front,
      x: row.sprite_x_pos,
      y: row.sprite_y_pos
    });
  }

  // Enregistre la mise en page, l'applique à toutes les piles de la page et
  // prévient le reste du front.
  function setStyle(style) {
    const normalized = normalizeStyle(style);
    setCookie(LAYOUT_COOKIE, styleToCookie(normalized));
    document.querySelectorAll('.avatar-stack-sprite').forEach(function (img) {
      sizeSprite(img, normalized);
    });
    document.querySelectorAll('.avatar-stack-icon').forEach(function (img) {
      sizeIcon(img, normalized);
    });
    document.dispatchEvent(new CustomEvent(STYLE_EVENT, { detail: normalized }));
    return normalized;
  }

  // Ancre le sprite dans le cercle : -2 = bord gauche/bas, 0 = centre, 2 =
  // bord droit/haut. `auto` garde le placement historique (centré en bas pour
  // un petit sprite, en bas à droite pour un grand).
  function placeSprite(img, layout, front) {
    const x = layout.x === null ? (front ? 0 : 2) : layout.x;
    const y = layout.y === null ? -2 : layout.y;
    const left = (x + 2) * 25;
    const top = (y + 2) * 25;
    img.style.left = left + '%';
    img.style.top = top + '%';
    img.style.right = 'auto';
    img.style.bottom = 'auto';
    img.style.marginInline = '0';
    img.style.marginBlock = '0';
    img.style.transform = 'translate(-' + left + '%, -' + top + '%)';
  }

  function applyLayout(img, layout) {
    if (!img.naturalHeight) return;
    const settings = profileSettings();
    const base = Math.min(1, img.naturalHeight / settings.maxSpriteHeight);
    const ratio = Math.max(base * settings.spriteScale, settings.minScale) *
      (layout.spriteZoom ? ZOOM_SCALE : 1);
    img.style.height = (ratio * 100).toFixed(1) + '%';
    const clip = img.closest('.avatar-stack-clip');
    const front = layout.front === null ? base <= settings.frontRatio : layout.front;
    if (clip) clip.classList.toggle('is-front', front);
    placeSprite(img, layout, front);
  }

  // Taille et placement du sprite : hauteur proportionnelle au fichier source
  // (`pokefavMaxHeight`) et à la part du cercle voulue (`pokefavSpriteScale`),
  // jamais sous `pokefavMinScale` pour que les petits fichiers restent
  // lisibles, puis agrandissement optionnel (`sprite_zoom`). Sous
  // `pokefavFrontRatio`, la couche passe devant la photo tant que
  // `sprite_front` reste automatique.
  function sizeSprite(img, style) {
    if (!img) return;
    const layout = normalizeStyle(style || getStyle());
    spriteLayouts.set(img, layout);
    img.style.visibility = 'hidden';
    const apply = function () {
      applyLayout(img, spriteLayouts.get(img) || layout);
      img.style.visibility = '';
    };
    if (img.complete && img.naturalHeight) apply();
    else {
      img.addEventListener('load', apply);
      img.addEventListener('error', function () { img.style.visibility = ''; });
    }
  }

  // Photo du dresseur : `avatar_zoom` l'agrandit, la couche
  // `.avatar-stack-icon-clip` la rogne au cercle de la photo.
  function sizeIcon(img, style) {
    if (!img) return;
    const layout = normalizeStyle(style || getStyle());
    img.style.transform = layout.zoom ? 'scale(' + ZOOM_SCALE + ')' : '';
  }

  // Image du sprite : `.avatar-stack-sprite` est ancrée par `sizeSprite`.
  function createSprite(favorite) {
    const url = spriteUrl(favorite);
    if (!url) return null;
    const img = document.createElement('img');
    img.className = 'avatar-stack-sprite';
    img.src = url;
    img.alt = displayName(favorite);
    img.loading = 'lazy';
    img.decoding = 'async';
    return img;
  }

  // Pile « photo de profil + Pokémon favori » partagée par le profil et la
  // page Amis. Le sprite vit dans une couche aux dimensions du cercle de la
  // photo, qui le rogne et porte l'ordre d'affichage. `iconClass` porte le style
  // propre à la page (taille, bordure), `style` la mise en page d'un ami
  // (celle du profil local par défaut).
  function createStack(iconSrc, favorite, iconClass, style) {
    const stack = document.createElement('div');
    stack.className = 'avatar-stack';
    const layout = normalizeStyle(style === undefined ? getStyle() : style);

    const sprite = createSprite(favorite);
    if (sprite) {
      const clip = document.createElement('div');
      clip.className = 'avatar-stack-clip';
      clip.appendChild(sprite);
      stack.appendChild(clip);
      // Après insertion : `sizeSprite` retrouve la couche et son `is-front`.
      sizeSprite(sprite, layout);
    }

    const icon = document.createElement('img');
    icon.className = 'avatar-stack-icon' + (iconClass ? ' ' + iconClass : '');
    icon.src = iconSrc;
    icon.alt = '';
    icon.loading = 'lazy';
    icon.decoding = 'async';
    icon.onerror = function () {
      this.onerror = null;
      this.src = (typeof PokefeetProfileIcons !== 'undefined') ? PokefeetProfileIcons.defaultPath() : './icon.png';
    };
    // La photo vit dans une couche au cercle de la pile : son zoom est rogné au
    // bord au lieu de déborder sur la page.
    const iconClip = document.createElement('div');
    iconClip.className = 'avatar-stack-icon-clip';
    iconClip.appendChild(icon);
    stack.appendChild(iconClip);
    sizeIcon(icon, layout);

    return stack;
  }

  return {
    load: load,
    getSelected: getSelected,
    select: select,
    clear: clear,
    isSelected: isSelected,
    canPickNormal: canPickNormal,
    canPickShiny: canPickShiny,
    spriteUrl: spriteUrl,
    displayName: displayName,
    names: names,
    getStyle: getStyle,
    setStyle: setStyle,
    styleFromStats: styleFromStats,
    sizeSprite: sizeSprite,
    sizeIcon: sizeIcon,
    createStack: createStack,
    SHINY_ENCOUNTERS: SHINY_ENCOUNTERS
  };
})();
