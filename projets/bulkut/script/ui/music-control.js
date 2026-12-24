/**
 * Reusable background music panel: playlist, loop, shuffle, volume slider
 * (10% by default), music fade and optional intro/outro switches.
 * @module ui/music-control
 */

import { describeError } from '../core/app-error.js';
import { el, clear } from '../core/dom.js';
import { FADE_FALLBACK_BOUNDS, FADE_MODES } from '../core/fade.js';
import { formatBytes, probeVideoDuration } from '../core/media.js';
import { normalizeVolume } from '../core/music.js';
import { formatDuration } from '../core/timecode.js';
import { probeDurationWithFFmpeg } from '../features/shared/video-file.js';
import { icon } from './icons.js';
import { createSliderField } from './slider-field.js';

let nextTrackId = 1;

/**
 * @param {object} options
 * @param {import('../main.js').AppContext} options.ctx
 * @param {import('../core/i18n.js').I18n} options.i18n
 * @param {{ toasts: { error: (message: string) => void } }} options
 * @param {{ loop: boolean, shuffle: boolean, volume: number, fade: { audio: string, duration: number }, applyIntro: boolean, applyOutro: boolean }} options.music mutable settings (persisted)
 * @param {string} options.id prefix for the field ids
 * @param {{ min?: number, max?: number, step?: number, defaultDuration?: number }} [options.bounds]
 * @param {Array<{ id: number, name: string, size: number, duration: number, source: object }>} options.tracks in-memory tracks owned by the tab
 * @param {boolean} [options.showEdges] show the apply-on-intro/outro checkboxes
 * @param {() => void} [options.onChange]
 * @param {(range: { min: number, max: number }) => void} [options.onInvalid]
 */
export function createMusicControl({
  ctx,
  i18n,
  toasts,
  music,
  id,
  bounds = FADE_FALLBACK_BOUNDS,
  tracks,
  showEdges = false,
  onChange,
  onInvalid,
}) {
  const min = Number.isFinite(Number(bounds.min)) ? Number(bounds.min) : FADE_FALLBACK_BOUNDS.min;
  const max = Number.isFinite(Number(bounds.max)) ? Number(bounds.max) : FADE_FALLBACK_BOUNDS.max;
  const step = Number.isFinite(Number(bounds.step)) ? Number(bounds.step) : FADE_FALLBACK_BOUNDS.step;

  const root = el('section', { class: 'fade-control music-control', 'data-music-control': id });

  root.append(
    el('p', { class: 'field-label', 'data-i18n': 'music.title' }),
    el('p', { class: 'field-hint', 'data-i18n': 'music.hint' }),
  );

  // ------------------------------------------------------------------ playlist

  const input = el('input', {
    type: 'file',
    class: 'visually-hidden',
    accept: 'audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.wma,.aif,.aiff,.mka',
    multiple: true,
    tabindex: '-1',
    'aria-hidden': 'true',
  });
  const addButton = el(
    'button',
    { type: 'button', class: 'btn btn-secondary btn-compact' },
    el('span', {
      class: 'btn-icon',
      'aria-hidden': 'true',
      html: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    }),
    el('span', { 'data-i18n': 'music.add', text: i18n.t('music.add') }),
  );
  addButton.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    await addFiles(files);
  });

  const list = el('ul', { class: 'music-tracks', hidden: true });
  const empty = el('p', { class: 'field-hint', 'data-i18n': 'music.empty', text: i18n.t('music.empty') });
  let disabled = false;

  /** @param {File} file */
  async function addFile(file) {
    let source = null;
    try {
      source = await ctx.createSource(file, {});
      let duration = await probeVideoDuration(await source.getFile());
      let hasAudio = duration > 0;
      if (!duration || !hasAudio) {
        const info = await probeDurationWithFFmpeg(ctx.ffmpeg, source);
        duration = info.duration;
        hasAudio = info.hasAudio;
      }
      if (!hasAudio || !(duration > 0)) {
        await source.remove();
        toasts.error(i18n.t('errors.noAudioFile', { name: file.name }));
        return;
      }
      tracks.push({ id: nextTrackId++, name: file.name, size: file.size, duration, source });
      onChange?.();
    } catch (error) {
      await source?.remove().catch(() => {});
      toasts.error(describeError(error, i18n));
    }
  }

  /** @param {File[]} files */
  async function addFiles(files) {
    for (const file of files) await addFile(file);
    renderTracks();
  }

  /** @param {object} track */
  function removeTrack(track) {
    const index = tracks.indexOf(track);
    if (index >= 0) tracks.splice(index, 1);
    track.source?.remove().catch(() => {});
    renderTracks();
    onChange?.();
  }

  function renderTracks() {
    clear(list);
    for (const track of tracks) {
      const remove = el(
        'button',
        {
          type: 'button',
          class: 'icon-btn is-danger',
          title: i18n.t('common.remove'),
          'aria-label': i18n.t('common.remove'),
        },
        el('span', { html: icon('trash', 15) }),
      );
      remove.disabled = disabled;
      remove.addEventListener('click', () => removeTrack(track));
      list.append(
        el(
          'li',
          { class: 'music-track' },
          el('span', { class: 'music-track-name', text: track.name, title: `${track.name} · ${formatBytes(track.size)}` }),
          el('span', { class: 'music-track-duration', text: formatDuration(track.duration) }),
          remove,
        ),
      );
    }
    list.hidden = tracks.length === 0;
    empty.hidden = tracks.length > 0;
  }

  root.append(addButton, input, list, empty);

  // ------------------------------------------------------------------ switches

  /** @param {string} field */
  function checkbox(field) {
    const boxId = `${id}-${field}`;
    const box = el('input', { type: 'checkbox', id: boxId });
    box.checked = Boolean(music[field]);
    box.addEventListener('change', () => {
      music[field] = box.checked;
      onChange?.();
    });
    const label = el(
      'label',
      { class: 'check-row', for: boxId },
      box,
      el('span', { 'data-i18n': `music.${field}` }),
    );
    return { label, box };
  }

  const loop = checkbox('loop');
  const shuffle = checkbox('shuffle');
  root.append(loop.label, shuffle.label);

  const applyIntro = showEdges ? checkbox('applyIntro') : null;
  const applyOutro = showEdges ? checkbox('applyOutro') : null;
  if (applyIntro) root.append(applyIntro.label);
  if (applyOutro) root.append(applyOutro.label);

  // ------------------------------------------------------------------ volume

  const volume = createSliderField({
    id: `${id}-music-volume`,
    labelKey: 'music.volume',
    hintKey: 'music.volumeHint',
    min: 0,
    max: 100,
    step: 1,
    value: normalizeVolume(music.volume),
    unit: '%',
    decimals: 0,
    onInput: (value) => {
      music.volume = normalizeVolume(value);
      onChange?.();
    },
    onCommit: (value) => {
      music.volume = normalizeVolume(value);
      onChange?.();
    },
    onInvalid,
  });
  root.append(volume.element);

  // ------------------------------------------------------------------ fade

  const fadeSelect = el('select', {
    class: 'select-input fade-select',
    id: `${id}-music-fade`,
    'data-i18n-aria-label': 'music.fade',
  });
  const fadeLabel = el('label', { class: 'fade-label', for: `${id}-music-fade`, 'data-i18n': 'music.fade' });
  function paintFade() {
    fadeSelect.replaceChildren(
      ...FADE_MODES.map((mode) =>
        el('option', { value: mode, text: i18n.t(`fade.modes.${mode}`), selected: mode === music.fade.audio }),
      ),
    );
    fadeSelect.value = music.fade.audio;
  }
  paintFade();
  fadeSelect.addEventListener('change', () => {
    music.fade.audio = FADE_MODES.includes(fadeSelect.value) ? fadeSelect.value : 'none';
    onChange?.();
  });
  root.append(el('div', { class: 'fade-row' }, fadeLabel, fadeSelect));

  const fadeDuration = createSliderField({
    id: `${id}-music-fade-duration`,
    labelKey: 'music.fadeDuration',
    hintKey: 'music.fadeDurationHint',
    min,
    max,
    step,
    value: music.fade.duration,
    unit: 's',
    decimals: 1,
    onInput: (value) => {
      music.fade.duration = value;
      onChange?.();
    },
    onCommit: (value) => {
      music.fade.duration = value;
      onChange?.();
    },
    onInvalid,
  });
  root.append(fadeDuration.element);

  function setDisabled(value) {
    disabled = Boolean(value);
    addButton.disabled = disabled;
    input.disabled = disabled;
    loop.box.disabled = disabled;
    shuffle.box.disabled = disabled;
    if (applyIntro) applyIntro.box.disabled = disabled;
    if (applyOutro) applyOutro.box.disabled = disabled;
    volume.setDisabled(disabled);
    fadeSelect.disabled = disabled;
    fadeDuration.setDisabled(disabled);
    root.classList.toggle('is-disabled', disabled);
    renderTracks();
  }

  renderTracks();

  return {
    element: root,
    getTracks: () => tracks,
    setDisabled,
    refresh() {
      i18n.apply(root);
      loop.box.checked = Boolean(music.loop);
      shuffle.box.checked = Boolean(music.shuffle);
      if (applyIntro) applyIntro.box.checked = Boolean(music.applyIntro);
      if (applyOutro) applyOutro.box.checked = Boolean(music.applyOutro);
      volume.setValue(normalizeVolume(music.volume));
      fadeDuration.setValue(music.fade.duration);
      paintFade();
      renderTracks();
    },
  };
}
