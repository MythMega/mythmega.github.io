import { burstConfetti } from './confetti.js';
import { el } from './dom.js';
import { renderBoard } from './grid-view.js';

function toPlacements(ids) {
  const placements = new Map();
  if (!ids) return placements;
  ids.forEach((pokemonId, index) => {
    if (pokemonId != null) placements.set(index, pokemonId);
  });
  return placements;
}

export function createEndScreen({ dataset, i18n, onReplay, onNext, onMenu }) {
  const dialog = el('dialog', { class: 'end-dialog', 'aria-modal': 'true' });
  document.getElementById('overlay-root').append(dialog);

  let state = null;

  dialog.addEventListener('cancel', (event) => event.preventDefault());

  function close() {
    state = null;
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
  }

  function makeButton(key, variant, handler) {
    return el('button', {
      class: `btn${variant ? ` btn--${variant}` : ''}`,
      type: 'button',
      text: i18n.t(key),
      on: {
        click: () => {
          close();
          handler();
        }
      }
    });
  }

  function render({ withConfetti = false } = {}) {
    if (!state) return;
    const { game } = state;
    const isWin = state.type === 'win';
    const isLevel = game.mode === 'level';
    const wasOpen = dialog.open;

    dialog.setAttribute('aria-label', isWin ? i18n.t('end.win') : i18n.t('end.lose'));
    dialog.replaceChildren();
    const stage = el('div', { class: 'end-stage' });
    const panel = el('div', { class: 'end-panel' });

    if (isWin) {
      panel.append(el('div', { class: 'end-stars', 'aria-hidden': 'true', text: '★ ★ ★' }));
      panel.append(el('h2', { class: 'end-title', text: i18n.t('end.win') }));
      if (isLevel) {
        panel.append(el('p', {
          class: 'end-sub',
          text: i18n.t('end.levelCleared', { level: game.level })
        }));
      }
    } else {
      panel.append(
        el('h2', { class: 'end-title end-title--lose', text: i18n.t('end.lose') }),
        el('p', {
          class: 'end-sub',
          text: isLevel ? i18n.t('end.levelFailed', { level: game.level }) : i18n.t('end.dead')
        })
      );

      // Level mode never shows the answer, just the way to try again.
      if (!isLevel) {
        const miniContainer = el('div', { class: 'mini-wrap' });

        const paint = () => {
          miniContainer.replaceChildren(renderBoard({
            grid: game.grid,
            dataset,
            i18n,
            placements: toPlacements(game.getSolution()),
            interactive: false,
            mini: true
          }));
        };

        paint();
        panel.append(miniContainer);
        panel.append(el('button', {
          class: 'btn end-reroll',
          type: 'button',
          text: i18n.t('common.reroll'),
          on: {
            click: () => {
              game.rollSolution();
              paint();
            }
          }
        }));
      }
    }

    let primary;
    if (isWin) {
      primary = isLevel
        ? makeButton('end.next', 'primary', () => onNext?.())
        : makeButton('common.replay', 'primary', () => onReplay?.());
    } else {
      primary = makeButton(isLevel ? 'end.restart' : 'common.replay', 'primary', () => onReplay?.());
    }

    panel.append(el('div', { class: 'end-actions' },
      primary,
      makeButton('common.menu', 'ghost', () => onMenu?.())
    ));
    stage.append(panel);
    dialog.append(stage);

    if (!wasOpen) dialog.showModal();

    const focused = panel.querySelector('.btn--primary');
    if (focused) focused.focus({ preventScroll: true });

    if (withConfetti && isWin) burstConfetti(stage);
  }

  return {
    showWin(game) {
      state = { type: 'win', game };
      render({ withConfetti: true });
    },
    showLose(game) {
      state = { type: 'lose', game };
      render();
    },
    refresh() {
      if (state) render();
    },
    close
  };
}
