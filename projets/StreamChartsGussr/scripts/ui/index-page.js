/**
 * Script principal de `index.html` : choix de la plateforme (Twitch / Steam),
 * saisie du pseudo ou du SteamID, choix du mode, lancement de la partie.
 */
import { initSite } from './bootstrap.js';
import { saveSettings } from '../data/settings-store.js';
import { countCached } from '../data/streamer-repository.js';
import { t } from './i18n.js';
import { applyPlatform } from './theme.js';
import { $, $$ } from './dom.js';
import { shake, play } from './animations.js';
import { toast } from './toast.js';

async function main() {
  const settings = await initSite();

  const input = $('#streamerInput');
  const label = $('#streamerLabel');
  const replayBtn = $('#replayBtn');
  const playBtn = $('#playBtn');
  const platformBtns = $$('.platform-btn');
  const modeCards = $$('.mode-card');
  const difficultySection = $('#difficultySection');
  const difficultyCards = $$('.difficulty-card');
  const cacheInfo = $('#cacheInfo');

  let selectedPlatform = settings.platform === 'steam' ? 'steam' : 'twitch';
  let selectedMode = settings.lastMode || 'classic';
  let selectedDifficulty = settings.difficulty || 'medium';

  renderPlatformSelection();
  applyPlatformLabels();
  renderModeSelection();
  renderDifficultySelection();
  updateDifficultyVisibility();
  updateReplayButton();
  applyPlatform(selectedPlatform);

  platformBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.platform === 'steam' ? 'steam' : 'twitch';
      if (next === selectedPlatform) return;
      selectedPlatform = next;
      saveSettings({ platform: selectedPlatform });
      applyPlatform(selectedPlatform);
      renderPlatformSelection();
      applyPlatformLabels();
      updateReplayButton();
      play(input.closest('.input-row'), 'anim-glow');
    });
  });

  modeCards.forEach((card) => {
    card.addEventListener('click', () => {
      selectedMode = card.dataset.mode;
      renderModeSelection();
      updateDifficultyVisibility();
    });
  });

  difficultyCards.forEach((card) => {
    card.addEventListener('click', () => {
      selectedDifficulty = card.dataset.difficulty;
      renderDifficultySelection();
    });
  });

  replayBtn.addEventListener('click', () => {
    if (!settings.lastStreamer) return;
    input.value = settings.lastStreamer;
    play(input.closest('.input-row'), 'anim-glow');
    input.focus();
  });

  playBtn.addEventListener('click', startGame);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') startGame();
  });

  window.addEventListener('app:langchange', () => {
    applyPlatformLabels();
    updateReplayButton();
  });

  const cachedCount = await countCached();
  if (cachedCount > 0) {
    cacheInfo.hidden = false;
    cacheInfo.textContent = t(
      cachedCount === 1 ? 'index.cacheInfo' : 'index.cacheInfoPlural',
      { count: cachedCount }
    );
  }

  /* --- Toggle données étendues ------------------------------- */

  const extendedToggle = $('#extendedToggle');
  extendedToggle.checked = settings.extendedData;

  extendedToggle.addEventListener('change', () => {
    saveSettings({ extendedData: extendedToggle.checked });
    toast(
      extendedToggle.checked
        ? t('index.extendedDataEnabled')
        : t('index.extendedDataDisabled'),
      { tone: 'is-info' }
    );
  });

  /* ------------------------------------------------------------------ */

  function renderPlatformSelection() {
    platformBtns.forEach((btn) => {
      const active = btn.dataset.platform === selectedPlatform;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function applyPlatformLabels() {
    const labelKey = selectedPlatform === 'steam' ? 'index.steamIdLabel' : 'index.pseudoLabel';
    const placeholderKey =
      selectedPlatform === 'steam' ? 'index.steamIdPlaceholder' : 'index.pseudoPlaceholder';
    label.dataset.i18n = labelKey;
    label.textContent = t(labelKey);
    input.dataset.i18nPlaceholder = placeholderKey;
    input.placeholder = t(placeholderKey);
    input.setAttribute('inputmode', selectedPlatform === 'steam' ? 'numeric' : 'text');
  }

  function updateReplayButton() {
    const lastPlatform = settings.lastPlatform || 'twitch';
    const show = Boolean(settings.lastStreamer) && lastPlatform === selectedPlatform;
    replayBtn.hidden = !show;
    if (show) {
      replayBtn.textContent = t('index.replayButton', { name: settings.lastStreamer });
    }
  }

  function renderModeSelection() {
    modeCards.forEach((card) => {
      const active = card.dataset.mode === selectedMode;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', String(active));
    });
  }

  function renderDifficultySelection() {
    difficultyCards.forEach((card) => {
      const active = card.dataset.difficulty === selectedDifficulty;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', String(active));
    });
  }

  function updateDifficultyVisibility() {
    const show = selectedMode === 'top';
    difficultySection.hidden = !show;
  }

  function startGame() {
    const name = input.value.trim();
    if (!name) {
      shake(input);
      input.focus();
      return;
    }

    saveSettings({
      lastStreamer: name,
      lastPlatform: selectedPlatform,
      platform: selectedPlatform,
      lastMode: selectedMode,
      difficulty: selectedDifficulty,
    });
    const params = new URLSearchParams({
      mode: selectedMode,
      platform: selectedPlatform,
      streamer: name,
    });
    if (selectedMode === 'top') {
      params.set('difficulty', selectedDifficulty);
    }
    location.href = `game.html?${params.toString()}`;
  }
}

main();
