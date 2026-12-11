/**
 * ThemeManager - Applies the active theme through `data-theme` attributes.
 *
 * Reference: `.docs/main.md` section 3.F and `.docs/steps/1.md` point 6.
 *
 * The theme is exposed as CSS custom properties declared for
 * `body[data-theme="dark"|"light"|"classic"]` in `css/themes.css`. Dark is the default and is
 * also declared on `:root` so the very first paint (before the inline bootstrap script runs)
 * is already dark. The attribute is duplicated on `<html>` and `<body>`: the inline script
 * runs while `<body>` does not exist yet and must already be able to pick a theme.
 *
 * The available themes come from `settings/themes.json`, which also says whether a theme is read as
 * a dark or a light palette and which condition unlocks it, so adding a theme only requires a new
 * CSS block and a new entry in that file.
 *
 * The preference is mirrored into `localStorage` (`mc_theme`) for the pre-render script; the
 * authoritative value lives in `user_state["settings"].theme` (written by the caller).
 */

import { configLoader } from './ConfigLoader.js';
import eventBus, { EVENTS } from './EventBus.js';
import { storageRepository } from '../models/StorageRepository.js';

/** `user_state` key holding the statistics the unlock conditions are read from. */
const STATS_KEY = 'stats';

/** `localStorage` key mirrored before the first paint (namespaced to avoid cross-project clashes). */
export const THEME_STORAGE_KEY = 'mc_theme';

/**
 * Color of the browser chrome for each theme (mirrors the `--color-bg` of `css/themes.css`).
 *
 * The pre-render bootstrap of `index.html` owns its own copy for the very first paint; this one
 * keeps the meta tag right when the player switches theme without reloading.
 */
const THEME_COLORS = {
  dark: '#0b0e14',
  light: '#eef1f8',
  classic: '#efe3c8',
  day: '#7fc0ea',
  night: '#050b1c',
  nether: '#1b0507',
  end: '#0b0620',
};

/**
 * Scheme of a theme that `settings/themes.json` does not describe (older cache, or a theme added to
 * the CSS alone): the palettes shipped before the catalogue existed.
 */
const THEME_SCHEMES = {
  dark: 'dark',
  light: 'light',
  classic: 'light',
  day: 'light',
  night: 'dark',
  nether: 'dark',
  end: 'dark',
};

/** Themes that draw the decorative layer (clouds, stars or the End galaxy) behind the application. */
const DECORATED_THEMES = new Set(['day', 'night', 'end']);

/** Number of clouds of the day theme. */
const CLOUD_COUNT = 14;

/** Number of stars of the night theme. */
const STAR_COUNT = 220;

/** Number of stars scattered around the galaxy of the End theme. */
const GALAXY_STAR_COUNT = 160;

/** Number of spiral arms of the End galaxy. */
const GALAXY_ARMS = 3;

/** SVG namespace of the galaxy drawn by `renderGalaxy()`. */
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Radius of the drawn galaxy, in the 1000-unit viewBox of its SVG. */
const GALAXY_RADIUS = 470;

/** Radius of the black hole at its centre, in the same units. */
const GALAXY_CORE_RADIUS = 52;

/**
 * Reads the mirrored theme from `localStorage`.
 *
 * @returns {string|null} The stored theme id, or null when absent/unreadable.
 */
export function readMirroredTheme() {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch (error) {
    console.warn('[ThemeManager] localStorage is not readable.', error);
    return null;
  }
}

/**
 * Writes the theme mirror used before the first paint.
 *
 * @param {string} theme - Theme id to mirror.
 * @returns {void}
 */
export function writeMirroredTheme(theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (error) {
    console.warn('[ThemeManager] localStorage is not writable.', error);
  }
}

/**
 * Removes the theme mirror (used by a full reset).
 *
 * @returns {void}
 */
export function clearMirroredTheme() {
  try {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
  } catch (error) {
    console.warn('[ThemeManager] localStorage is not writable.', error);
  }
}

export class ThemeManager {
  constructor() {
    /** @type {string|null} Currently applied theme id. */
    this.theme = null;
    /** @type {string[]} Theme ids declared in `themes.json`. */
    this.availableThemes = [];
    /** @type {Array<object>} Full descriptors of those themes (label, scheme, unlock). */
    this.themeOptions = [];
    /** @type {string|null} Fallback theme id. */
    this.defaultTheme = null;
  }

  /**
   * Loads the theme list and applies the initial theme.
   *
   * Resolution order: mirrored `localStorage` value, then the `config.json` default.
   *
   * @returns {Promise<string>} The theme that has been applied.
   * @throws {Error} When `config.json` cannot be loaded.
   * @throws {RangeError} When the resolved theme is not declared.
   */
  async init() {
    await this.loadAvailableThemes();
    const target = this.normalizeTheme(readMirroredTheme()) || this.defaultTheme;
    return this.applyTheme(target);
  }

  /**
   * Loads the theme ids and the default theme from `config.json`.
   *
   * @returns {Promise<Array<{id: string, labelKey: string}>>} Theme descriptors.
   * @throws {Error} When `config.json` cannot be loaded.
   */
  async loadAvailableThemes() {
    const options = await configLoader.getThemeOptions();
    this.themeOptions = options;
    this.availableThemes = options.map((option) => option.id);
    this.defaultTheme = await configLoader.getDefaultTheme();
    return options;
  }

  /**
   * Applies a theme: sets `data-theme` on `<html>` and `<body>`, refreshes the mirror and
   * emits `THEME_CHANGED`.
   *
   * @param {string} theme - Theme id (e.g. "dark", "light", "classic").
   * @param {object} [options] - Behaviour options.
   * @param {boolean} [options.mirror=true] - Refresh the `localStorage` mirror.
   * @returns {string} The applied theme id.
   * @throws {RangeError} When the theme is not declared in `config.json`.
   */
  applyTheme(theme, { mirror = true } = {}) {
    const requested = this.normalizeTheme(theme);
    if (!requested) {
      throw new RangeError(
        `Unknown theme "${theme}". Available themes: [${this.availableThemes.join(', ')}].`
      );
    }

    const previousTheme = this.theme;
    this.theme = requested;

    document.documentElement.dataset.theme = requested;
    if (document.body) {
      document.body.dataset.theme = requested;
    }

    // The palette block paints the surfaces; the scheme paints the icons that sit on them (white
    // glyphs on a dark theme, black ones on a light theme). `css/themes.css` reads it, so a theme
    // added to `themes.json` alone still gets the right ink.
    const scheme = this.getScheme(requested);
    document.documentElement.dataset.scheme = scheme;
    if (document.body) {
      document.body.dataset.scheme = scheme;
    }
    if (mirror) writeMirroredTheme(requested);
    this.renderScenery(requested);
    const themeColor = document.getElementById('meta-theme-color');
    if (themeColor && THEME_COLORS[requested]) {
      themeColor.setAttribute('content', THEME_COLORS[requested]);
    }

    eventBus.emit(EVENTS.THEME_CHANGED, { theme: requested, previousTheme });
    return requested;
  }

  /**
   * Fills the decorative layer: clouds for `day`, stars for `night`, the galaxy of `end`.
   *
   * The layer is a single fixed element behind the application (`data-theme-scenery` in
   * `index.html`). The other themes own no decoration at all, so the layer is simply emptied: the
   * palettes of `dark`, `light`, `classic` and `nether` are untouched.
   *
   * @param {string} theme - Theme being applied.
   * @returns {void}
   */
  renderScenery(theme) {
    const layer = document.querySelector('[data-theme-scenery]');
    if (!layer) return;
    layer.textContent = '';
    if (!DECORATED_THEMES.has(theme)) return;
    if (theme === 'day') {
      this.renderClouds(layer);
    } else if (theme === 'night') {
      this.renderStars(layer);
    } else {
      this.renderGalaxy(layer);
    }
  }

  /**
   * Draws the galaxy of the End theme: spiral arms, the stars around them, and the black hole.
   *
   * The arms are SVG paths so they can really curve: a conic gradient would draw straight beams,
   * which read as a starburst and not as a vortex. The whole drawing turns as one group (CSS
   * animation of `.theme-scenery__galaxy`), so the arms trail around the dark core.
   *
   * @param {HTMLElement} layer - Decorative layer.
   * @returns {void}
   */
  renderGalaxy(layer) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'theme-scenery__galaxy');
    svg.setAttribute('viewBox', '0 0 1000 1000');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');

    for (let arm = 0; arm < GALAXY_ARMS; arm += 1) {
      this.appendGalaxyArm(svg, arm, false);
      this.appendGalaxyArm(svg, arm, true);
    }

    // The black hole: an opaque core, then the thin ring of light it bends around itself.
    const halo = document.createElementNS(SVG_NS, 'circle');
    halo.setAttribute('class', 'theme-scenery__core-halo');
    halo.setAttribute('cx', '500');
    halo.setAttribute('cy', '500');
    halo.setAttribute('r', String(GALAXY_CORE_RADIUS + 6));
    svg.appendChild(halo);

    const core = document.createElementNS(SVG_NS, 'circle');
    core.setAttribute('class', 'theme-scenery__core');
    core.setAttribute('cx', '500');
    core.setAttribute('cy', '500');
    core.setAttribute('r', String(GALAXY_CORE_RADIUS));
    svg.appendChild(core);

    layer.appendChild(svg);
    this.renderStars(layer, GALAXY_STAR_COUNT);
  }

  /**
   * Adds one spiral arm to the galaxy.
   *
   * The arm is a polyline of the archimedean spiral `r = r0 + k * angle`, which is the shape that
   * reads as a trail of stars around a core. The inner pass is brighter and thinner: it is the
   * part of the arm closest to the black hole, where the light is compressed.
   *
   * @param {SVGElement} svg - Drawing receiving the path.
   * @param {number} arm - Index of the arm.
   * @param {boolean} inner - True for the bright inner pass.
   * @returns {void}
   */
  appendGalaxyArm(svg, arm, inner) {
    const steps = 96;
    const turns = inner ? 1.1 : 1.4;
    const start = (arm / GALAXY_ARMS) * Math.PI * 2;
    const r0 = inner ? GALAXY_CORE_RADIUS + 6 : GALAXY_CORE_RADIUS + 22;
    const r1 = inner ? GALAXY_CORE_RADIUS + 250 : GALAXY_RADIUS;
    const points = [];
    for (let index = 0; index <= steps; index += 1) {
      const t = index / steps;
      const angle = start + t * turns * Math.PI * 2;
      const radius = r0 + t * (r1 - r0);
      points.push(
        `${(500 + Math.cos(angle) * radius).toFixed(1)} ${(500 + Math.sin(angle) * radius).toFixed(1)}`
      );
    }
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', `M${points.join(' L')}`);
    path.setAttribute('class', inner
      ? 'theme-scenery__arm theme-scenery__arm--inner'
      : 'theme-scenery__arm');
    svg.appendChild(path);
  }

  /**
   * Scatters blocky clouds of different sizes across the day sky.
   *
   * @param {HTMLElement} layer - Decorative layer.
   * @returns {void}
   */
  renderClouds(layer) {
    for (let index = 0; index < CLOUD_COUNT; index += 1) {
      const cloud = document.createElement('span');
      cloud.className = 'theme-scenery__cloud';
      const duration = 70 + Math.random() * 80;
      cloud.style.width = `${90 + Math.random() * 180}px`;
      cloud.style.height = `${28 + Math.random() * 38}px`;
      cloud.style.top = `${Math.random() * 82}%`;
      cloud.style.opacity = String(0.6 + Math.random() * 0.2);
      cloud.style.animationDuration = `${duration.toFixed(1)}s`;
      // A negative delay spreads the clouds out immediately instead of leaving the sky empty.
      cloud.style.animationDelay = `${(-Math.random() * duration).toFixed(1)}s`;
      layer.appendChild(cloud);
    }
  }

  /**
   * Scatters the stars of the night sky (and of the galaxy), with their size, glow and twinkle.
   *
   * @param {HTMLElement} layer - Decorative layer.
   * @param {number} [count=STAR_COUNT] - Number of stars to draw.
   * @returns {void}
   */
  renderStars(layer, count = STAR_COUNT) {
    for (let index = 0; index < count; index += 1) {
      const star = document.createElement('span');
      star.className = 'theme-scenery__star';
      const roll = Math.random();
      const size = roll < 0.78 ? 1 : roll < 0.96 ? 2 + Math.random() * 0.8 : 3 + Math.random();
      star.style.left = `${Math.random() * 100}%`;
      star.style.top = `${Math.random() * 100}%`;
      star.style.width = `${size.toFixed(2)}px`;
      star.style.height = star.style.width;
      star.style.setProperty('--star-opacity', (0.35 + Math.random() * 0.65).toFixed(2));
      star.style.animationDuration = `${(2.5 + Math.random() * 4).toFixed(2)}s`;
      star.style.animationDelay = `${(-Math.random() * 6).toFixed(2)}s`;
      layer.appendChild(star);
    }
  }

  /**
   * Normalizes a raw theme value against the available themes.
   *
   * @param {unknown} theme - Candidate theme id (case-insensitive).
   * @returns {string|null} A declared theme id, or null when the value is unusable.
   */
  normalizeTheme(theme) {
    if (typeof theme !== 'string' || theme.trim() === '') return null;
    const normalized = theme.trim().toLowerCase();
    if (this.availableThemes.length === 0) {
      // Theme list not loaded yet (early bootstrap): keep the requested value so the first
      // paint still matches the user preference instead of falling back silently.
      console.warn('[ThemeManager] Theme list not loaded yet, applying the requested value as-is.');
      return normalized;
    }
    return this.availableThemes.includes(normalized) ? normalized : null;
  }

  /**
   * Checks whether a theme is declared in `config.json`.
   *
   * @param {unknown} theme - Candidate theme id.
   * @returns {boolean} True when the theme exists.
   */
  isAvailableTheme(theme) {
    return typeof theme === 'string' && this.availableThemes.includes(theme.trim().toLowerCase());
  }

  /**
   * Currently applied theme id.
   *
   * @returns {string|null} The theme id, or null before `init()`.
   */
  getTheme() {
    return this.theme;
  }

  /**
   * Theme ids declared in `config.json`.
   *
   * @returns {string[]} A copy of the available theme ids.
   */
  getAvailableThemes() {
    return this.availableThemes.slice();
  }

  /**
   * Themes with their i18n label keys, for theme pickers.
   *
   * @returns {Promise<Array<{id: string, labelKey: string, scheme: string,
   *   unlock: object|null}>>} Theme descriptors.
   * @throws {Error} When the catalogue cannot be loaded.
   */
  async getThemeOptions() {
    return configLoader.getThemeOptions();
  }

  /**
   * Scheme of a theme: which ink its icons are drawn in.
   *
   * Read from the descriptor of `settings/themes.json`, then from the shipped map, so a theme that
   * the catalogue does not describe is still painted in one of the two inks.
   *
   * @param {string} theme - Theme id.
   * @returns {'dark'|'light'} The scheme.
   */
  getScheme(theme) {
    const option = this.themeOptions.find((entry) => entry.id === theme);
    if (option) return option.scheme === 'light' ? 'light' : 'dark';
    return THEME_SCHEMES[theme] === 'light' ? 'light' : 'dark';
  }

  /**
   * Number of boosters the account opened, per extension.
   *
   * Read from `stats.boostersOpenedBySet`, the counter `BoosterManager` writes with every pack. A
   * save that cannot be read answers zero, which can only keep a theme locked, never unlock it by
   * accident.
   *
   * @returns {Promise<{bySet: Record<string, number>, total: number}>} The counts.
   */
  async readBoosterCounts() {
    try {
      const stats = await storageRepository.getUserState(STATS_KEY);
      const bySet = {};
      if (stats && typeof stats.boostersOpenedBySet === 'object' && stats.boostersOpenedBySet) {
        Object.entries(stats.boostersOpenedBySet).forEach(([setId, count]) => {
          if (typeof setId === 'string' && setId !== '' && Number.isFinite(count) && count >= 0) {
            bySet[setId] = Math.trunc(count);
          }
        });
      }
      const total = Number.isInteger(stats?.boostersOpened) && stats.boostersOpened > 0
        ? stats.boostersOpened
        : 0;
      return { bySet, total };
    } catch (error) {
      console.warn('[ThemeManager] The statistics could not be read, no theme is unlocked.', error);
      return { bySet: {}, total: 0 };
    }
  }

  /**
   * Tells whether a theme may be applied right now.
   *
   * Used by the boot: a stored preference, or a hand-edited `localStorage` mirror, must not open a
   * theme whose `unlock` condition is not reached.
   *
   * @param {string} theme - Theme id.
   * @returns {Promise<boolean>} True when the theme is declared and unlocked.
   */
  async isThemeAllowed(theme) {
    if (!this.isAvailableTheme(theme)) return false;
    const choices = await this.getThemeChoices();
    const choice = choices.find((entry) => entry.id === theme);
    return choice ? choice.unlocked : false;
  }

  /**
   * Tells whether an unlock condition is satisfied.
   *
   * @param {{type: string, setId: string, count: number}|null} unlock - Condition of the theme.
   * @param {{bySet: Record<string, number>, total: number}} counts - Counts of `readBoosterCounts()`.
   * @returns {boolean} True when the theme may be chosen.
   */
  static isUnlocked(unlock, counts) {
    if (!unlock) return true;
    if (unlock.type !== 'openBoosters') return true;
    const opened = counts?.bySet?.[unlock.setId] ?? 0;
    return opened >= unlock.count;
  }

  /**
   * Themes ready for a picker: each one with its state and its progress toward its condition.
   *
   * @returns {Promise<Array<{id: string, labelKey: string, scheme: string, unlock: object|null,
   *   unlocked: boolean, opened: number, required: number}>>} The choices.
   */
  async getThemeChoices() {
    const options = await this.getThemeOptions();
    const counts = await this.readBoosterCounts();
    return options.map((option) => {
      const opened = option.unlock ? counts.bySet[option.unlock.setId] ?? 0 : 0;
      return {
        ...option,
        unlocked: ThemeManager.isUnlocked(option.unlock, counts),
        opened,
        required: option.unlock ? option.unlock.count : 0,
      };
    });
  }
}

/** Shared instance used by settings views (step 6) and by the app bootstrap. */
export const themeManager = new ThemeManager();

export default themeManager;
