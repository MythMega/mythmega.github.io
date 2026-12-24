/**
 * Configuration loading.
 *
 * - `settings/config.json` holds app-level configuration (paths, limits, codecs).
 * - `settings/default.json` holds the default processing values.
 * - User changes made in the UI are persisted in localStorage and merged on top.
 * @module core/settings
 */

import { normalizeBitrateChoice, normalizeConvertFormat } from './convert.js';
import { normalizeFade } from './fade.js';
import { sanitizeSuffix } from './media.js';
import { normalizeMusic } from './music.js';
import { normalizeOutputFormat } from './output-format.js';

const CONFIG_PATH = 'settings/config.json';

const PROCESSING_FALLBACKS = {
  maxFileSizeMb: 2048,
  previewDuration: 60,
  videoCodec: 'libx264',
  preset: 'veryfast',
  crf: 23,
  pixelFormat: 'yuv420p',
  audioCodec: 'aac',
  audioBitrate: '128k',
  maxSegments: 400,
  reverseWarningSeconds: 120,
  concatFps: 30,
};

/** @param {string} path @returns {Promise<any>} */
async function fetchJson(path) {
  const response = await fetch(new URL(path, document.baseURI), { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status} while loading ${path}`);
  return response.json();
}

/** @param {string} key */
function readStoredJson(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Deep merge `override` onto `base` (arrays are replaced, not concatenated).
 * @param {any} base
 * @param {any} override
 */
export function deepMerge(base, override) {
  if (Array.isArray(base) || Array.isArray(override)) {
    return Array.isArray(override) ? override.slice() : Array.isArray(base) ? base.slice() : override;
  }
  if (!isPlainObject(base)) return override === undefined ? base : override;
  const result = { ...base };
  if (isPlainObject(override)) {
    for (const [key, value] of Object.entries(override)) {
      result[key] = key in base ? deepMerge(base[key], value) : value;
    }
  }
  return result;
}

/** @param {number} value @param {number} fallback */
function numberOr(value, fallback) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

const INTROOUTRO_AUTOCUT_KEYS = ['thresholdDb', 'preCut', 'postCut', 'minClipDuration'];
const INTROOUTRO_AUTOCUT_DEFAULTS = { thresholdDb: -30, preCut: 0.15, postCut: 0.2, minClipDuration: 0.25 };

/**
 * Intro/Outro autocut toggle and its four parameters, clamped to config bounds.
 * @param {unknown} input
 * @param {unknown} defaults
 * @param {Record<string, { min?: number, max?: number }>} fields
 */
function normalizeIntroOutroAutocut(input, defaults, fields) {
  const base = { enabled: false, ...INTROOUTRO_AUTOCUT_DEFAULTS, ...(isPlainObject(defaults) ? defaults : {}) };
  const source = isPlainObject(input) ? input : {};
  const result = { enabled: typeof source.enabled === 'boolean' ? source.enabled : Boolean(base.enabled) };
  for (const key of INTROOUTRO_AUTOCUT_KEYS) {
    const fallback = numberOr(base[key], INTROOUTRO_AUTOCUT_DEFAULTS[key]);
    const value = numberOr(source[key], fallback);
    const min = numberOr(fields?.[key]?.min, value);
    const max = numberOr(fields?.[key]?.max, value);
    result[key] = Math.min(max, Math.max(min, value));
  }
  return result;
}

/**
 * Clamp numeric params to the ranges declared in config.json.
 * @param {Record<string, any>} params
 * @param {Record<string, any>} config
 * @param {Record<string, any>} defaults
 */
function normalizeParams(params, config, defaults) {
  const fields = config.autocut?.fields ?? {};
  const autocut = { ...defaults.autocut, ...(isPlainObject(params.autocut) ? params.autocut : {}) };

  for (const [key, field] of Object.entries(fields)) {
    const fallback = numberOr(defaults.autocut?.[key], 0);
    const value = numberOr(autocut[key], fallback);
    const min = numberOr(field?.min, value);
    const max = numberOr(field?.max, value);
    autocut[key] = Math.min(max, Math.max(min, value));
  }
  autocut.minSilence = Math.max(0.1, numberOr(autocut.minSilence, numberOr(defaults.autocut?.minSilence, 0.5)));
  autocut.suffix = sanitizeSuffix(autocut.suffix ?? defaults.autocut?.suffix ?? '');
  autocut.output = normalizeOutputFormat(autocut.output ?? defaults.autocut?.output);

  const fadeBounds = config.fade ?? {};
  autocut.fade = normalizeFade(autocut.fade, fadeBounds, defaults.autocut?.fade);

  const simple = (key) => {
    const value = {
      ...defaults[key],
      ...(isPlainObject(params[key]) ? params[key] : {}),
    };
    value.suffix = sanitizeSuffix(value.suffix ?? defaults[key]?.suffix ?? '');
    value.fade = normalizeFade(value.fade, fadeBounds, defaults[key]?.fade);
    if (key === 'collage' || key === 'introoutro') {
      value.music = normalizeMusic(value.music, fadeBounds, defaults[key]?.music);
    }
    return value;
  };

  const convert = {
    ...defaults.convert,
    ...(isPlainObject(params.convert) ? params.convert : {}),
  };
  convert.suffix = sanitizeSuffix(convert.suffix ?? defaults.convert?.suffix ?? '');
  convert.format = normalizeConvertFormat(convert.format ?? defaults.convert?.format);
  convert.videoBitrate = normalizeBitrateChoice(convert.videoBitrate ?? defaults.convert?.videoBitrate);
  convert.audioBitrate = normalizeBitrateChoice(convert.audioBitrate ?? defaults.convert?.audioBitrate);

  const introoutro = simple('introoutro');
  introoutro.autocut = normalizeIntroOutroAutocut(
    isPlainObject(params.introoutro) ? params.introoutro.autocut : null,
    defaults.introoutro?.autocut,
    config.autocut?.fields ?? {},
  );

  return {
    autocut,
    fastcut: simple('fastcut'),
    reverse: simple('reverse'),
    collage: simple('collage'),
    introoutro,
    splitter: simple('splitter'),
    convert,
  };
}

/**
 * @typedef {object} Settings
 * @property {Record<string, any>} config
 * @property {Record<string, any>} defaults
 * @property {Record<string, any>} params live, mutable parameters
 * @property {Record<string, any>} processing normalized processing options
 * @property {{ params: string, lang: string, autoEstimate: string, presets: string }} storageKeys
 */

/**
 * Load everything the app needs before rendering.
 * @returns {Promise<Settings>}
 */
export async function loadSettings() {
  const config = await fetchJson(CONFIG_PATH);
  const defaultsPath = config.assets?.settingsDefaults || 'settings/default.json';
  const defaults = await fetchJson(defaultsPath);

  const prefix = config.app?.storagePrefix || 'bulkut';
  const storageKeys = {
    params: `${prefix}.params`,
    lang: `${prefix}.lang`,
    autoEstimate: `${prefix}.autoEstimate`,
    presets: `${prefix}.presets`,
  };
  const stored = readStoredJson(storageKeys.params);
  const params = normalizeParams(deepMerge(defaults, stored ?? {}), config, defaults);

  return {
    config,
    defaults,
    params,
    processing: { ...PROCESSING_FALLBACKS, ...(config.processing ?? {}) },
    storageKeys,
  };
}

/** Persist the current parameters (best effort). @param {Settings} settings */
export function saveParams(settings) {
  try {
    localStorage.setItem(settings.storageKeys.params, JSON.stringify(settings.params));
  } catch {
    /* Storage can be unavailable (private mode, file://). */
  }
}
