/**
 * One FFmpeg pass that joins several sources into a single MP4.
 *
 * Used by the Collage tab (all the clips) and the Intro/Outro tab (intro, clip
 * and outro). Sources are attached together, probed for their size and audio
 * track, normalised by {@link module:features/shared/concat} and rendered.
 * Optional background music is attached and mixed into the audio track.
 * @module features/shared/concat-processor
 */

import { AppError } from '../../core/app-error.js';
import { probeMedia } from '../../core/media-probe.js';
import { buildConcatArgs } from './concat.js';

let counter = 0;

/**
 * @param {object} options
 * @param {import('../../core/ffmpeg-service.js').FFmpegService} options.ffmpeg
 * @param {Array<import('../../core/file-source.js').FileSource>} options.sources in output order
 * @param {number[]} [options.durations] known durations, used when FFmpeg cannot read them
 * @param {boolean[]} [options.includeAudio] per clip: false mutes the original sound of that clip
 * @param {Record<string, any>} options.processing
 * @param {number} [options.fps]
 * @param {{ audio: string, video: string, duration: number } | null} [options.fade]
 * @param {{ sources?: Array<import('../../core/file-source.js').FileSource>, durations?: number[], loop?: boolean, shuffle?: boolean, volume?: number, fade?: object, apply?: boolean[] } | null} [options.music]
 * @param {{ onPhase?: (phase: 'preparing'|'rendering', progress: number, stats?: object) => void }} [options.hooks]
 * @param {{ cancelled?: boolean }} [options.token]
 * @returns {Promise<{ blob: Blob, duration: number }>}
 */
export async function processConcat({
  ffmpeg,
  sources,
  durations = [],
  includeAudio = null,
  processing,
  fps,
  fade = null,
  music = null,
  hooks = {},
  token,
}) {
  if (!sources?.length) throw new AppError('noClips');

  hooks.onPhase?.('preparing', 0.01);
  await ffmpeg.ensureLoaded(token);

  counter += 1;
  const output = `bulkut-join-${Date.now().toString(36)}-${counter}.mp4`;
  const attached = [];
  const attachedMusic = [];

  try {
    for (let index = 0; index < sources.length; index += 1) {
      attached.push(await sources[index].attach(ffmpeg, token));
      hooks.onPhase?.('preparing', 0.01 + ((index + 1) / sources.length) * 0.04);
    }

    // The concat filter needs the real size and audio layout of each input.
    const clips = [];
    for (let index = 0; index < attached.length; index += 1) {
      const info = await probeMedia(ffmpeg, attached[index].path, token);
      if (!info.hasVideo) throw new AppError('noVideoStream');

      const duration = info.duration || Number(durations[index]) || 0;
      if (!(duration > 0)) throw new AppError('duration');

      clips.push({
        hasAudio: info.hasAudio,
        includeAudio: includeAudio ? includeAudio[index] !== false : true,
        duration,
        width: info.width,
        height: info.height,
      });
    }

    // Music tracks are attached once each; looping reuses the same file.
    const tracks = [];
    const musicSources = music?.sources ?? [];
    for (let index = 0; index < musicSources.length; index += 1) {
      let handle = null;
      try {
        handle = await musicSources[index].attach(ffmpeg, token);
        const info = await probeMedia(ffmpeg, handle.path, token);
        const duration = info.duration || Number(music?.durations?.[index]) || 0;
        if (!info.hasAudio || !(duration > 0)) {
          await handle.cleanup();
          continue;
        }
        attachedMusic.push(handle);
        tracks.push({ path: handle.path, duration });
      } catch (error) {
        if (handle) await handle.cleanup().catch(() => {});
        if (token?.cancelled) throw error;
        // An unreadable music file is skipped instead of failing the video.
      }
    }

    const { args, duration } = buildConcatArgs({
      inputs: attached.map((item) => item.path),
      clips,
      output,
      processing,
      fps,
      fade,
      music:
        tracks.length > 0
          ? {
              tracks,
              loop: music.loop !== false,
              shuffle: Boolean(music.shuffle),
              volume: music.volume,
              fade: music.fade,
              apply: Array.isArray(music.apply) ? music.apply : null,
            }
          : null,
    });

    hooks.onPhase?.('rendering', 0.06);
    await ffmpeg.run(args, {
      duration,
      onProgress: (ratio, stats) => hooks.onPhase?.('rendering', 0.06 + ratio * 0.88, stats),
      token,
    });

    // Pulling the file out of the wasm filesystem takes a moment for long videos.
    hooks.onPhase?.('rendering', 0.94);
    const data = await ffmpeg.readFile(output, token);
    const blob = new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)], {
      type: 'video/mp4',
    });

    hooks.onPhase?.('rendering', 1);
    return { blob, duration };
  } finally {
    await ffmpeg.deleteFile(output);
    for (const item of attachedMusic.reverse()) await item.cleanup();
    for (const item of attached.reverse()) await item.cleanup();
  }
}
