import { createGame } from '../business/game.js';
import {
  clearDaily, dailySeed, readCustomConfig, readDaily, readLastLevel, sizeForLevel, writeCustomConfig,
  writeDaily, writeLastLevel
} from '../business/modes.js';
import { FAMILIES } from '../data/criteria.js';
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
  const familyList = document.getElementById('family-list');
  const nuzlockToggle = document.getElementById('nuzlock-toggle');
  const languageToggle = document.getElementById('lang-toggle');
  const themeToggle = document.getElementById('theme-toggle');
  const helpToggle = document.getElementById('help-toggle');
  const helpDialog = document.getElementById('help-dialog');
  const backButton = document.getElementById('game-back');
  const restartButton = document.getElementById('game-restart');
  const abandonButton = document.getElementById('game-abandon');

  let game = null;
  let lastPlaced = null;
  let moreButton = null;
  let moreLabel = null;
  let allButton = null;
  let extraSizesOpen = false;
  const extraButtons = [];
  const familyButtons = [];
  const setup = readCustomConfig(FAMILIES);
  const activeFamilies = new Set(setup.families);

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
    familyButtons.forEach(({ family, button }) => {
      button.textContent = i18n.t(`family.${family}`);
    });
    if (allButton) {
      allButton.textContent = i18n.t('custom.all');
      allButton.setAttribute('title', i18n.t('custom.allHint'));
      allButton.setAttribute('aria-label', i18n.t('custom.allHint'));
    }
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

    refreshAbandonButton();

    boardContainer.replaceChildren(renderBoard({
      grid: game.grid,
      dataset,
      i18n,
      placements: game.placements,
      revealed: game.revealed,
      interactive: game.status === 'playing',
      onCell: openCell,
      popIndex: lastPlaced
    }));
    lastPlaced = null;
  }

  function showMenu() {
    picker.close();
    endScreen.close();
    abandonButton.hidden = true;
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
        variants: options.variants ?? criteria,
        nuzlock: options.nuzlock,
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

    // The daily of the day comes back where it was left.
    if (options.mode === 'daily') {
      const saved = readDaily();
      if (saved) next.restore(saved.placements, saved.revealed);
    }

    game = next;
    lastPlaced = null;
    setScreen('game');
    renderGame();
    window.scrollTo({ top: 0, behavior: 'auto' });

    // A daily given up stays on the board, with its TERMINER button.
    if (game.status === 'won') endScreen.showWin(game);
    else if (game.status === 'lost' && game.revealed.size === 0) endScreen.showLose(game);
  }

  function startLevel(level) {
    const seed = `pokedoku-level-${level}`;
    const size = sizeForLevel(levels, level, createRng(`${seed}:size`));
    launch({ mode: 'level', level, size, seed });
  }

  function startDaily() {
    launch({ mode: 'daily', size: 4, seed: dailySeed() });
  }

  // Only the families the player kept on can fall.
  function customCriteria() {
    return Object.fromEntries(FAMILIES.map((family) => [
      family,
      activeFamilies.has(family) ? criteria[family] : []
    ]));
  }

  function startFree(size) {
    launch({
      mode: 'free',
      size,
      seed: `pokedoku-free-${Date.now()}-${Math.random()}`,
      variants: customCriteria(),
      nuzlock: nuzlockToggle.checked
    });
  }

  function saveCustom() {
    writeCustomConfig(activeFamilies, nuzlockToggle.checked);
  }

  // No way out of a level; a free or daily run can end with the grid filled in.
  function refreshAbandonButton() {
    const given = Boolean(game) && game.revealed.size > 0;
    const show = Boolean(game) && game.mode !== 'level' && (game.status === 'playing' || given);
    abandonButton.hidden = !show;
    if (show) abandonButton.textContent = i18n.t(given ? 'game.finish' : 'game.abandon');

    // A daily given up is over for the day, so no new grid until tomorrow.
    restartButton.hidden = Boolean(game) && given && game.mode === 'daily';
  }

  function useAbandonButton() {
    if (!game) return;

    if (game.revealed.size > 0) {
      endScreen.showLose(game);
      return;
    }

    if (!game.abandon()) return;
    if (game.mode === 'daily') writeDaily([...game.placements], [...game.revealed]);
    picker.close();
    renderGame();
  }

  function restartCurrent() {
    if (!game) {
      showMenu();
      return;
    }
    if (game.mode === 'level') startLevel(game.level);
    else if (game.mode === 'daily') {
      clearDaily();
      startDaily();
    } else startFree(game.grid.size);
  }

  function openCell(index) {
    if (!game || game.status !== 'playing') return;
    // A locked Pokémon never goes back, so a filled cell has nothing left to offer.
    if (game.placements.has(index) && game.nuzlock) return;

    const column = index % game.grid.size;
    const row = Math.floor(index / game.grid.size);

    picker.open({
      index,
      type: game.grid.types[column],
      criterion: game.grid.criteria[row],
      currentId: game.placements.get(index) ?? null,
      usedIds: new Set([...game.placements.values()].map((id) => dataset.byId.get(id)?.lockId ?? id)),
      canRemove: !game.nuzlock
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
    if (game.mode === 'daily') writeDaily([...game.placements]);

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

  function syncFamilyButtons() {
    familyButtons.forEach(({ family, button }) => {
      const active = activeFamilies.has(family);
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function buildFamilies() {
    // One click brings every family back.
    allButton = el('button', {
      class: 'family-btn family-btn--all',
      type: 'button',
      text: i18n.t('custom.all'),
      title: i18n.t('custom.allHint'),
      'aria-label': i18n.t('custom.allHint')
    });
    allButton.addEventListener('click', () => {
      FAMILIES.forEach((family) => activeFamilies.add(family));
      syncFamilyButtons();
      saveCustom();
    });
    familyList.append(allButton);

    FAMILIES.forEach((family) => {
      const active = activeFamilies.has(family);
      const button = el('button', {
        class: `family-btn${active ? ' is-active' : ''}`,
        type: 'button',
        'aria-pressed': String(active),
        text: i18n.t(`family.${family}`)
      });

      button.addEventListener('click', () => {
        const turnOff = activeFamilies.has(family);
        // One family has to stay on, or no criterion could fall.
        if (turnOff && activeFamilies.size === 1) return;

        if (turnOff) activeFamilies.delete(family);
        else activeFamilies.add(family);
        syncFamilyButtons();
        saveCustom();
      });

      familyList.append(button);
      familyButtons.push({ family, button });
    });
  }

  function init() {
    buildSizeButtons();
    buildFamilies();
    nuzlockToggle.checked = setup.nuzlock;
    nuzlockToggle.addEventListener('change', saveCustom);
    refreshControls();

    levelModeButton.addEventListener('click', () => startLevel(currentLevel()));
    dailyModeButton.addEventListener('click', startDaily);
    freeModeButton.addEventListener('click', toggleSizePicker);

    backButton.addEventListener('click', showMenu);
    restartButton.addEventListener('click', restartCurrent);
    abandonButton.addEventListener('click', useAbandonButton);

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
