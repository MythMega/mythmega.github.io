// pokefav.js — Pokémon favori, affiché derrière la photo de profil
//
// Le favori est stocké dans le cookie `pk_pokefav` au format `index:shiny`
// (`25:0` pour un Pikachu normal, `25:1` pour sa forme chromatique). L'index
// est celui du Pokédex (`data/mons/`) ; le sprite vient des propriétés
// `Sprite` et `SpriteShiny` de la fiche, et il est rendu sans interpolation.
const PokefeetPokefav = (function () {
  const COOKIE = 'pk_pokefav';
  // Nombre de rencontres nécessaires avant de pouvoir choisir la forme shiny.
  const SHINY_ENCOUNTERS = 5;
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

  let sprites = null; // Map(index -> { normal, shiny, name })
  let pending = null;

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
              name: entry.NameFR || entry.NameEN || ''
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

  // Taille du sprite : hauteur proportionnelle au fichier source
  // (`pokefavMaxHeight`) et à la part du cercle voulue (`pokefavSpriteScale`),
  // mais jamais sous `pokefavMinScale`, pour que les petits fichiers restent
  // lisibles. Sous `pokefavFrontRatio`, la couche passe devant la photo.
  function sizeSprite(img) {
    img.style.visibility = 'hidden';
    const apply = function () {
      if (!img.naturalHeight) return;
      const settings = profileSettings();
      const base = Math.min(1, img.naturalHeight / settings.maxSpriteHeight);
      const ratio = Math.max(base * settings.spriteScale, settings.minScale);
      img.style.height = (ratio * 100).toFixed(1) + '%';
      const clip = img.closest('.avatar-stack-clip') || img;
      clip.classList.toggle('is-front', base <= settings.frontRatio);
      img.style.visibility = '';
    };
    if (img.complete && img.naturalHeight) apply();
    else img.addEventListener('load', apply);
  }

  // Image du sprite : `.avatar-stack-sprite` l'ancre en bas, à droite pour un
  // grand Pokémon, au centre pour un petit (couche `is-front`).
  function createSprite(favorite) {
    const url = spriteUrl(favorite);
    if (!url) return null;
    const img = document.createElement('img');
    img.className = 'avatar-stack-sprite';
    img.src = url;
    img.alt = displayName(favorite);
    img.loading = 'lazy';
    img.decoding = 'async';
    sizeSprite(img);
    return img;
  }

  // Pile « photo de profil + Pokémon favori » partagée par le profil et la
  // page Amis. Le sprite vit dans une couche aux dimensions du cercle de la
  // photo, qui le rogne et porte l'ordre d'affichage. `iconClass` porte le style
  // propre à la page (taille, bordure).
  function createStack(iconSrc, favorite, iconClass) {
    const stack = document.createElement('div');
    stack.className = 'avatar-stack';

    const sprite = createSprite(favorite);
    if (sprite) {
      const clip = document.createElement('div');
      clip.className = 'avatar-stack-clip';
      clip.appendChild(sprite);
      stack.appendChild(clip);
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
    stack.appendChild(icon);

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
    sizeSprite: sizeSprite,
    createStack: createStack,
    SHINY_ENCOUNTERS: SHINY_ENCOUNTERS
  };
})();
