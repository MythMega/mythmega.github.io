import { createGame } from '../business/game.js';
import { dailySeed, readLastLevel, sizeForLevel, writeLastLevel } from '../business/modes.js';
import { createRng } from '../business/rng.js';
import { el } from './dom.js';
import { createEndScreen } from './end-screen.js';
import { renderBoard } from './grid-view.js';
import { createPicker } from './picker.js';

const MAIN_SIZES = [3, 4, 5, 6];
const EXTRA_SIZES = [7, 8, 9];

export function createApp({ dataset, i18n, theme, levels, criteria }) {
  const menuScreen = document.getElementById('screen-menu');
  const gameScreen = document.getElementById('screen-game');
  const boardContainer = document.getElementById('board-container');
  const modeChip = document.getElementById('game-difficulty');
  const progressNode = document.getElementById('game-progress');
  const levelModeButton = document.getElementById('mode-levels');
  const dailyModeButton = document.getElementById('mode-daily');
  const freeModeButton = document.getElementById('mode-free');
  const levelSub = document.getElementById('mode-levels-sub');
  const dailySub = document.getElementById('mode-daily-sub');
  const sizePicker = document.getElementById('size-picker');
  const sizeList = document.getElementById('size-list');
  const languageToggle = document.getElementById('lang-toggle');
  const themeToggle = document.getElementById('theme-toggle');
  const helpToggle = document.getElementById('help-toggle');
  const helpDialog = document.getElementById('help-dialog');
  const backButton = document.getElementById('game-back');
  const restartButton = document.getElementById('game-restart');

  let game = null;
  let lastPlaced = null;
  let moreButton = null;
  let moreLabel = null;
  let extraSizesOpen = false;
  const extraButtons = [];

  const picker = createPicker({
    dataset,
    i18n,
    onChoose: choosePokemon,
    onRemove: removeCurrent
  });

  const endScreen = createEndScreen({
    dataset,
    i18n,
    onReplay: () => restartCurrent(),
    onNext: () => {
      if (game?.mode === 'level') startLevel(game.level + 1);
      else restartCurrent();
    },
    onMenu: showMenu
  });

  function setScreen(name) {
    menuScreen.hidden = name !== 'menu';
    gameScreen.hidden = name !== 'game';
  }

  function currentLevel() {
    return readLastLevel() + 1;
  }

  function refreshMenu() {
    const today = new Intl.DateTimeFormat(i18n.lang === 'en' ? 'en-GB' : 'fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    }).format(new Date());

    levelSub.textContent = i18n.t('levels.current', { level: currentLevel() });
    dailySub.textContent = `4×4 · ${today}`;
  }

  function refreshControls() {
    languageToggle.querySelectorAll('[data-lang]').forEach((node) => {
      node.classList.toggle('is-active', node.dataset.lang === i18n.lang);
    });
    languageToggle.setAttribute('aria-label', i18n.t('lang.toggle'));
    languageToggle.setAttribute('title', i18n.t('lang.toggle'));
    themeToggle.setAttribute('aria-label', i18n.t('theme.toggle'));
    themeToggle.setAttribute('title', i18n.t('theme.toggle'));

    refreshMenu();
    if (moreButton) moreButton.setAttribute('aria-label', i18n.t(extraSizesOpen ? 'free.less' : 'free.more'));
    if (game) renderGame();
  }

  function chipLabel() {
    const size = `${game.grid.size}×${game.grid.size}`;
    if (game.mode === 'level') return `${i18n.t('chip.levels')} ${game.level} · ${size}`;
    if (game.mode === 'daily') return `${i18n.t('chip.daily')} · ${size}`;
    return `${i18n.t('chip.free')} · ${size}`;
  }

  function renderGame() {
    if (!game) return;

    modeChip.textContent = chipLabel();
    progressNode.textContent = i18n.t('game.progress', {
      done: game.placements.size,
      total: game.grid.size * game.grid.size
    });

    const restartKey = game.mode === 'free' ? 'game.restart' : 'game.retry';
    restartButton.setAttribute('aria-label', i18n.t(restartKey));
    restartButton.setAttribute('title', i18n.t(restartKey));

    boardContainer.replaceChildren(renderBoard({
      grid: game.grid,
      dataset,
      i18n,
      placements: game.placements,
      onCell: openCell,
      popIndex: lastPlaced
    }));
    lastPlaced = null;
  }

  function showMenu() {
    picker.close();
    endScreen.close();
    game = null;
    setScreen('menu');
    hideSizePicker();
    refreshMenu();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function launch(options) {
    endScreen.close();
    picker.close();

    let next;
    try {
      next = createGame({
        dataset,
        size: options.size,
        mode: options.mode,
        level: options.level ?? null,
        criteria,
        rng: createRng(options.seed)
      });
    } catch (error) {
      console.error(error);
      boardContainer.replaceChildren(el('div', { class: 'board-error' },
        el('p', { text: i18n.t('error.load') }),
        el('button', {
          class: 'btn btn--primary',
          type: 'button',
          text: i18n.t('common.retry'),
          on: { click: () => launch(options) }
        })
      ));
      setScreen('game');
      return;
    }

    game = next;
    lastPlaced = null;
    setScreen('game');
    renderGame();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function startLevel(level) {
    const seed = `pokedoku-level-${level}`;
    const size = sizeForLevel(levels, level, createRng(`${seed}:size`));
    launch({ mode: 'level', level, size, seed });
  }

  function startDaily() {
    launch({ mode: 'daily', size: 4, seed: dailySeed() });
  }

  function startFree(size) {
    launch({ mode: 'free', size, seed: `pokedoku-free-${Date.now()}-${Math.random()}` });
  }

  function restartCurrent() {
    if (!game) {
      showMenu();
      return;
    }
    if (game.mode === 'level') startLevel(game.level);
    else if (game.mode === 'daily') startDaily();
    else startFree(game.grid.size);
  }

  function openCell(index) {
    if (!game || game.status !== 'playing') return;

    const column = index % game.grid.size;
    const row = Math.floor(index / game.grid.size);

    picker.open({
      index,
      type: game.grid.types[column],
      criterion: game.grid.criteria[row],
      currentId: game.placements.get(index) ?? null,
      usedIds: new Set(game.placements.values())
    });
  }

  function choosePokemon(pokemon) {
    if (!game) return;
    const index = picker.index;
    if (index == null) return;

    const result = game.place(index, pokemon.id);

    if (!result.ok) {
      picker.showError(i18n.t(`error.${result.reason}`));
      return;
    }

    lastPlaced = index;
    picker.close();
    renderGame();

    if (result.status === 'won') {
      if (game.mode === 'level') {
        writeLastLevel(Math.max(readLastLevel(), game.level));
        refreshMenu();
      }
      endScreen.showWin(game);
    } else if (result.status === 'lost') {
      endScreen.showLose(game);
    }
  }

  function removeCurrent(index) {
    if (!game || index == null) return;
    if (game.remove(index)) {
      picker.close();
      renderGame();
    }
  }

  function setExtraSizes(open) {
    extraSizesOpen = open;
    extraButtons.forEach((button) => {
      button.hidden = !open;
    });
    if (!moreButton) return;
    moreButton.setAttribute('aria-expanded', String(open));
    moreButton.setAttribute('aria-label', i18n.t(open ? 'free.less' : 'free.more'));
    moreLabel.textContent = open ? '-' : '+';
  }

  function hideSizePicker() {
    sizePicker.hidden = true;
    freeModeButton.setAttribute('aria-expanded', 'false');
    freeModeButton.classList.remove('is-open');
    setExtraSizes(false);
  }

  function toggleSizePicker() {
    const open = sizePicker.hidden;
    sizePicker.hidden = !open;
    freeModeButton.setAttribute('aria-expanded', String(open));
    freeModeButton.classList.toggle('is-open', open);
    if (open) sizePicker.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function buildSizeButtons() {
    sizeList.replaceChildren();
    extraButtons.length = 0;

    const addSize = (size) => {
      const preview = el('span', { class: 'diff-grid', 'aria-hidden': 'true' });
      preview.style.gridTemplate = `repeat(${size}, 1fr) / repeat(${size}, 1fr)`;
      for (let index = 0; index < size * size; index += 1) {
        preview.append(el('i', { class: index % (size + 1) === 0 ? 'is-on' : '' }));
      }

      const button = el('button', { class: 'size-btn', type: 'button', dataset: { size } },
        preview,
        el('span', { class: 'size-num', text: `${size}×${size}` })
      );
      button.addEventListener('click', () => startFree(size));
      sizeList.append(button);
      return button;
    };

    MAIN_SIZES.forEach(addSize);

    EXTRA_SIZES.forEach((size) => {
      const button = addSize(size);
      button.hidden = true;
      extraButtons.push(button);
    });

    // 7x7 and up stay hidden until you ask for them.
    moreLabel = el('span', { class: 'size-plus', text: '+' });
    moreButton = el('button', {
      class: 'size-btn size-btn--more',
      type: 'button',
      'aria-expanded': 'false',
      'aria-label': i18n.t('free.more')
    }, moreLabel);
    moreButton.addEventListener('click', () => {
      setExtraSizes(!extraSizesOpen);
      if (extraSizesOpen) extraButtons[0]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    sizeList.append(moreButton);
  }

  function init() {
    buildSizeButtons();
    refreshControls();

    levelModeButton.addEventListener('click', () => startLevel(currentLevel()));
    dailyModeButton.addEventListener('click', startDaily);
    freeModeButton.addEventListener('click', toggleSizePicker);

    backButton.addEventListener('click', showMenu);
    restartButton.addEventListener('click', restartCurrent);

    languageToggle.addEventListener('click', () => {
      i18n.set(i18n.lang === 'fr' ? 'en' : 'fr');
    });

    themeToggle.addEventListener('click', () => theme.toggle());

    helpToggle.addEventListener('click', () => helpDialog.showModal());
    helpDialog.querySelectorAll('[data-close-dialog]').forEach((button) => {
      button.addEventListener('click', () => helpDialog.close());
    });
    helpDialog.addEventListener('click', (event) => {
      if (event.target === helpDialog) helpDialog.close();
    });

    i18n.onChange(() => {
      picker.close();
      refreshControls();
      endScreen.refresh();
    });
  }

  return { init };
}
