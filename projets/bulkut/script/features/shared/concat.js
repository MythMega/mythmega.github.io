/**
 * Joining several videos into one.
 *
 * The clips can come from different cameras, so they rarely share a resolution,
 * a frame rate or even an audio track. The filter graph normalises every input
 * (letterboxed scale, constant frame rate, stereo 48 kHz audio) and the concat
 * filter then glues the normalised segments together.
 *
 * Optional background music is mixed into the same audio track, in addition to
 * the original sound. Every clip can also mute its own sound.
 *
 * All functions here are pure so they can be unit tested.
 * @module features/shared/concat
 */

import { buildFadeFilters } from '../../core/fade.js';
import { normalizeVolume } from '../../core/music.js';
import { roundTo } from '../../core/timecode.js';

const FALLBACK_SIZE = { width: 1280, height: 720 };
const MAX_OCCURRENCES = 2000;
const MUSIC_FADE_MODES = ['none', 'in', 'out', 'both'];

/** @param {number} value */
function evenDimension(value) {
  const rounded = Math.max(2, Math.round(Number(value) || 0));
  return Math.max(2, Math.round(rounded / 2) * 2);
}

/**
 * Use the largest clip as the reference, so upscaling never happens unless the
 * user mixes resolutions on purpose.
 * @param {Array<{ width?: number, height?: number }>} clips
 * @param {{ width?: number, height?: number }} [fallback]
 * @returns {{ width: number, height: number }}
 */
export function concatTargetSize(clips, fallback = FALLBACK_SIZE) {
  let best = null;
  for (const clip of clips) {
    const width = Number(clip?.width) || 0;
    const height = Number(clip?.height) || 0;
    if (width < 16 || height < 16) continue;
    if (!best || width * height > best.width * best.height) best = { width, height };
  }

  const size = best ?? {
    width: Number(fallback?.width) || FALLBACK_SIZE.width,
    height: Number(fallback?.height) || FALLBACK_SIZE.height,
  };

  return { width: evenDimension(size.width), height: evenDimension(size.height) };
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * @param {Array<{ hasAudio?: boolean, duration: number }>} clips
 * @returns {number}
 */
export function totalClipsDuration(clips) {
  return roundTo(
    clips.reduce((sum, clip) => sum + Math.max(0, Number(clip?.duration) || 0), 0),
    3,
  );
}

/**
 * Expand a playlist to cover the output duration. Tracks play in list order
 * (shuffled once when requested) and repeat while `loop` is on. The last
 * occurrence is trimmed to the remaining time.
 * @param {Array<{ duration: number }>} tracks
 * @param {number} totalDuration
 * @param {{ loop?: boolean, shuffle?: boolean, random?: () => number }} [options]
 * @returns {Array<{ trackIndex: number, duration: number }>}
 */
export function planMusicOccurrences(
  tracks,
  totalDuration,
  { loop = true, shuffle = false, random = Math.random } = {},
) {
  const total = Number(totalDuration) || 0;
  if (!(total > 0)) return [];

  const order = [];
  (tracks ?? []).forEach((track, index) => {
    if (Number(track?.duration) > 0) order.push(index);
  });
  if (!order.length) return [];

  if (shuffle) {
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(clamp(Number(random()) || 0, 0, 0.999999) * (index + 1));
      [order[index], order[swap]] = [order[swap], order[index]];
    }
  }

  const occurrences = [];
  let remaining = total;
  do {
    for (const trackIndex of order) {
      if (remaining <= 1e-6 || occurrences.length >= MAX_OCCURRENCES) break;
      const length = Math.min(Number(tracks[trackIndex].duration), remaining);
      occurrences.push({ trackIndex, duration: length });
      remaining -= length;
    }
  } while (loop && remaining > 1e-6 && occurrences.length < MAX_OCCURRENCES);

  return occurrences;
}

/**
 * Turn a music request into the plan consumed by the filter graph and args.
 * @param {{ tracks?: Array<{ path: string, duration: number }>, loop?: boolean, shuffle?: boolean, volume?: number, fade?: { audio?: string, duration?: number }, apply?: boolean[] } | null} music
 * @param {number} totalDuration
 * @param {() => number} [random]
 */
export function buildMusicPlan(music, totalDuration, random = Math.random) {
  if (!music) return null;
  const tracks = (music.tracks ?? []).filter((track) => Number(track?.duration) > 0 && track?.path);
  if (!tracks.length) return null;

  const occurrences = planMusicOccurrences(tracks, totalDuration, {
    loop: music.loop !== false,
    shuffle: Boolean(music.shuffle),
    random,
  });
  if (!occurrences.length) return null;

  const mode = MUSIC_FADE_MODES.includes(music.fade?.audio) ? music.fade.audio : 'none';
  const duration = Number(music.fade?.duration) > 0 ? Number(music.fade.duration) : 1;
  return {
    tracks,
    occurrences,
    volume: normalizeVolume(music.volume),
    fade: { audio: mode, video: 'none', duration },
    apply: Array.isArray(music.apply) ? music.apply : null,
  };
}

/**
 * @param {Array<{ hasAudio?: boolean, includeAudio?: boolean, duration: number, width?: number, height?: number }>} clips in output order
 * @param {object} options
 * @param {number} options.width
 * @param {number} options.height
 * @param {number} [options.fps]
 * @param {string} [options.pixelFormat]
 * @param {{ audio: string, video: string, duration: number } | null} [options.fade]
 * @param {number} [options.duration]
 * @param {ReturnType<typeof buildMusicPlan>} [options.music] plan from buildMusicPlan
 * @returns {string}
 */
export function buildConcatFilterGraph(
  clips,
  { width, height, fps = 30, pixelFormat = 'yuv420p', fade = null, duration = 0, music = null } = {},
) {
  const clipAudio = clips.map((clip) => Boolean(clip.hasAudio) && clip.includeAudio !== false);
  const plan = music && music.occurrences?.length ? music : null;
  const hasAudio = clipAudio.some(Boolean) || Boolean(plan);
  const chains = [];
  const concatInputs = [];
  const rate = clamp(Math.round(Number(fps) || 30), 1, 120);
  const total = Number(duration) || totalClipsDuration(clips);

  // Music timeline: one normalised, trimmed entry per occurrence, joined then
  // padded to the output length, levelled and optionally faded.
  const musicSegments = clips.map(
    (_, index) => Boolean(plan) && (plan.apply ? plan.apply[index] !== false : true),
  );
  const musicUseCount = musicSegments.filter(Boolean).length;

  if (plan) {
    const base = clips.length;
    const labels = plan.occurrences.map((occurrence, index) => {
      const length = Math.max(0.01, Number(occurrence.duration) || 0).toFixed(3);
      chains.push(
        `[${base + index}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `asetpts=PTS-STARTPTS,atrim=0:${length},asetpts=PTS-STARTPTS[mu${index}]`,
      );
      return `[mu${index}]`;
    });
    const musicFade = buildFadeFilters(plan.fade, total).audio;
    const volume = (normalizeVolume(plan.volume) / 100).toFixed(3);
    chains.push(
      `${labels.join('')}concat=n=${plan.occurrences.length}:v=0:a=1,` +
        `apad,atrim=0:${total.toFixed(3)},asetpts=PTS-STARTPTS,volume=${volume}` +
        `${musicFade ? `,${musicFade}` : ''}[amusic]`,
    );

    if (musicUseCount > 1) {
      const split = musicSegments
        .map((_, index) => index)
        .filter((index) => musicSegments[index])
        .map((_, slot) => `[ams${slot}]`)
        .join('');
      chains.push(`[amusic]asplit=${musicUseCount}${split}`);
    }
  }

  let start = 0;
  let musicSlot = 0;

  clips.forEach((clip, index) => {
    chains.push(
      `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,` +
        `setsar=1,fps=${rate},format=${pixelFormat}[v${index}]`,
    );

    const duration = Math.max(0.01, Number(clip.duration) || 0);
    if (!hasAudio) {
      concatInputs.push(`[v${index}]`);
      start += duration;
      return;
    }

    const durationText = duration.toFixed(3);
    const withMusic = Boolean(plan) && musicSegments[index];
    const original = withMusic ? `ao${index}` : `a${index}`;

    if (clipAudio[index]) {
      // Pad then trim so the audio of every segment has exactly the clip length:
      // the concat filter wants matching streams.
      chains.push(
        `[${index}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `apad,atrim=0:${durationText},asetpts=PTS-STARTPTS[${original}]`,
      );
    } else {
      chains.push(
        `anullsrc=channel_layout=stereo:sample_rate=48000:d=${durationText},asetpts=PTS-STARTPTS[${original}]`,
      );
    }

    if (withMusic) {
      const source = musicUseCount > 1 ? `[ams${musicSlot}]` : '[amusic]';
      chains.push(
        `${source}atrim=${start.toFixed(3)}:${(start + duration).toFixed(3)},asetpts=PTS-STARTPTS[am${index}]`,
      );
      chains.push(`[${original}][am${index}]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a${index}]`);
      musicSlot += 1;
    }

    concatInputs.push(`[v${index}][a${index}]`);
    start += duration;
  });

  const filters = buildFadeFilters(fade, total);
  const videoLabel = filters.video ? 'vcat' : 'vout';
  const audioLabel = hasAudio ? (filters.audio ? 'acat' : 'aout') : '';

  chains.push(
    `${concatInputs.join('')}concat=n=${clips.length}:v=1:a=${hasAudio ? 1 : 0}[${videoLabel}]${
      hasAudio ? `[${audioLabel}]` : ''
    }`,
  );
  if (filters.video) chains.push(`[vcat]${filters.video}[vout]`);
  if (hasAudio && filters.audio) chains.push(`[acat]${filters.audio}[aout]`);

  return chains.join(';');
}

/**
 * @param {object} options
 * @param {string[]} options.inputs clip paths inside ffmpeg.wasm, same order as `clips`
 * @param {Array<{ hasAudio?: boolean, includeAudio?: boolean, duration: number, width?: number, height?: number }>} options.clips
 * @param {string} options.output
 * @param {Record<string, any>} options.processing
 * @param {number} [options.fps]
 * @param {{ audio: string, video: string, duration: number } | null} [options.fade]
 * @param {{ tracks?: Array<{ path: string, duration: number }>, loop?: boolean, shuffle?: boolean, volume?: number, fade?: object, apply?: boolean[] } | null} [options.music]
 * @param {() => number} [options.random] used for shuffle, injectable for tests
 * @returns {{ args: string[], duration: number }}
 */
export function buildConcatArgs({ inputs, clips, output, processing, fps, fade = null, music = null, random = Math.random }) {
  const duration = totalClipsDuration(clips);
  const plan = buildMusicPlan(music, duration, random);
  const hasAudio = clips.some((clip) => clip.hasAudio && clip.includeAudio !== false) || Boolean(plan);
  const { width, height } = concatTargetSize(clips);
  const rate = clamp(Math.round(Number(fps ?? processing?.concatFps) || 30), 1, 120);

  const args = ['-hide_banner'];
  for (const input of inputs) args.push('-i', input);
  if (plan) {
    for (const occurrence of plan.occurrences) {
      args.push('-i', plan.tracks[occurrence.trackIndex].path);
    }
  }

  args.push(
    '-filter_complex',
    buildConcatFilterGraph(clips, {
      width,
      height,
      fps: rate,
      pixelFormat: processing.pixelFormat,
      fade,
      duration,
      music: plan,
    }),
    '-map',
    '[vout]',
  );
  if (hasAudio) args.push('-map', '[aout]');

  args.push(
    '-c:v',
    processing.videoCodec,
    '-preset',
    processing.preset,
    '-crf',
    String(processing.crf),
    '-pix_fmt',
    processing.pixelFormat,
    '-r',
    String(rate),
  );

  if (hasAudio) args.push('-c:a', processing.audioCodec, '-b:a', processing.audioBitrate);

  args.push('-movflags', '+faststart', '-map_metadata', '-1', '-y', output);

  return { args, duration };
}
