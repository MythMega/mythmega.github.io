/**
 * Background music settings shared by Collage and Intro/Outro.
 *
 * Only the options are persisted. The music files themselves stay in memory
 * with the tab, like the clips of the Collage list.
 * @module core/music
 */

import { FADE_FALLBACK_BOUNDS, normalizeFade } from './fade.js';
import { clamp } from './timecode.js';

export const MUSIC_VOLUME_DEFAULT = 10;

/** @param {unknown} value @returns {number} volume in percent, 0 to 100 */
export function normalizeVolume(value) {
  const number = Number(value);
  return Number.isFinite(number) ? clamp(number, 0, 100) : MUSIC_VOLUME_DEFAULT;
}

/**
 * @param {unknown} value
 * @param {{ min?: number, max?: number, defaultDuration?: number }} [bounds]
 * @param {Record<string, any> | null} [fallback]
 * @returns {{ loop: boolean, shuffle: boolean, volume: number, fade: { audio: string, video: string, duration: number }, applyIntro: boolean, applyOutro: boolean }}
 */
export function normalizeMusic(value, bounds = FADE_FALLBACK_BOUNDS, fallback = null) {
  const source = value && typeof value === 'object' ? value : {};
  const base = fallback && typeof fallback === 'object' ? fallback : {};
  return {
    loop: typeof source.loop === 'boolean' ? source.loop : base.loop !== false,
    shuffle: typeof source.shuffle === 'boolean' ? source.shuffle : Boolean(base.shuffle),
    volume: normalizeVolume(source.volume ?? base.volume ?? MUSIC_VOLUME_DEFAULT),
    fade: normalizeFade(source.fade, bounds, base.fade),
    applyIntro: typeof source.applyIntro === 'boolean' ? source.applyIntro : base.applyIntro !== false,
    applyOutro: typeof source.applyOutro === 'boolean' ? source.applyOutro : base.applyOutro !== false,
  };
}
