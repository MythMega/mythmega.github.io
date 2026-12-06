/**
 * config/normalize.js - the pure normalisation helpers of the configuration.
 *
 * Reference: `js/utils/config/defaults.js` (the values they complete), `js/utils/ConfigLoader.js` (re-export).
 *
 * Split out of `js/utils/ConfigLoader.js`, which re-exports every name below: the shipped values
 * stay apart from the class that reads `settings/config.json`, so a new default is added in one
 * short file instead of in the middle of the loader, and no importer had to change.
 */

import {
  DEFAULT_CARD_GENERATE_SETTINGS,
  DEFAULT_STILL_SCALE_SETTINGS,
} from './defaults.js';

/**
 * Completes a per-layout layer switch.
 *
 * Earlier saves stored one boolean for both layouts. A boolean therefore applies to every layout,
 * while a missing or malformed entry falls back to the shipped value of that layout.
 *
 * @param {unknown} value - Stored switch, either a per-layout object or a legacy boolean.
 * @param {Record<string, boolean>} fallback - Shipped value per layout.
 * @returns {Record<string, boolean>} A complete switch per layout.
 */
export function normalizeCardGenerateLayerSwitches(value, fallback) {
  const stored = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  return Object.fromEntries(Object.entries(fallback).map(([layout, enabled]) => {
    const candidate = stored ? stored[layout] : value;
    return [layout, typeof candidate === 'boolean' ? candidate : enabled];
  }));
}

/**
 * Builds the complete per-account design from a normalized `cardGenerate` block.
 *
 * The account and the settings screen both need the same plain object: animation values, geometry
 * values and one rarity row keyed by level. Keeping that conversion next to the configuration
 * defaults means a new module field only has to be added here, not in two methods.
 *
 * @param {{animation: {zoom: object, blur: object},
 *   construction: {borderWidth: object, headerHeight: object, bodyHeight: object,
 *   rarities: Array<object>}}} config - Result of `getCardGenerateSettings()`.
 * @returns {{animation: {background: Record<string, boolean>,
 *   underlay: Record<string, boolean>, zoom: number, blur: number},
 *   construction: {borderWidth: number, headerHeight: number, bodyHeight: number,
 *   rarities: Record<string, {color: string, accent: string, symbol: string,
 *   symbolColor: string}>}}} The complete shipped design.
 */
export function buildCardGenerateDefaults(config) {
  const rarities = {};
  config.construction.rarities.forEach((rarity) => {
    rarities[rarity.id] = {
      color: rarity.color,
      accent: rarity.accent,
      symbol: rarity.symbol,
      symbolColor: rarity.symbolColor,
    };
  });
  const stillRange = config.animation.stillScale ?? DEFAULT_STILL_SCALE_SETTINGS;
  const still = () => ({ classic: stillRange.default, fullart: stillRange.default });
  return {
    animation: {
      background: { ...DEFAULT_CARD_GENERATE_SETTINGS.animation.background },
      underlay: { ...DEFAULT_CARD_GENERATE_SETTINGS.animation.underlay },
      // Two zooms, because a preset can zoom its background and its underlay differently. A design
      // written before they were split carries a single `zoom`, read as the background one.
      zoomBackground: config.animation.zoom.default,
      zoomUnderlay:
        (config.animation.zoomUnderlay ?? config.animation.zoom).default,
      still: { background: still(), underlay: still() },
      blur: config.animation.blur.default,
    },
    construction: {
      borderWidth: config.construction.borderWidth.default,
      headerHeight: config.construction.headerHeight.default,
      bodyHeight: config.construction.bodyHeight.default,
      rarities,
    },
  };
}
