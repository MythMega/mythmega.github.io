import { normalizeSearch } from '../data/dataset.js';
import { createSprite, el } from './dom.js';
import { criterionFullLabel, pokemonName, typeName } from './format.js';

const MAX_RESULTS = 9;
const CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" fill="none" stroke="currentColor" stroke-width="3"/></svg>';

function rankMatch(pokemon, query) {
  if (!query) return 0;
  const french = normalizeSearch(pokemon.fr);
  const english = normalizeSearch(pokemon.en);
  if (french.startsWith(query) || english.startsWith(query)) return 0;
  if (pokemon.search.startsWith(query)) return 1;
  return 2;
}

export function createPicker({ dataset, i18n, onChoose, onRemove }) {
  const typeBox = el('span', { class: 'picker-type' });
  const criterionNode = el('span', { class: 'picker-crit' });
  const target = el('div', { class: 'picker-target' }, typeBox, criterionNode);

  const closeButton = el('button', {
    class: 'icon-btn picker-close',
    type: 'button',
    'aria-label': i18n.t('common.close'),
    html: CLOSE_ICON
  });

  const input = el('input', {
    class: 'picker-input',
    type: 'text',
    inputmode: 'search',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: i18n.t('picker.placeholder'),
    'aria-label': i18n.t('picker.search')
  });

  const errorLine = el('p', { class: 'picker-error', role: 'alert', hidden: true });
  const resultsList = el('div', { class: 'picker-list' });
  const removeButton = el('button', {
    class: 'btn btn--ghost picker-remove',
    type: 'button',
    text: i18n.t('common.remove'),
    hidden: true
  });

  const form = el('form', { class: 'picker-form', autocomplete: 'off' }, input, errorLine, resultsList, removeButton);
  const head = el('div', { class: 'picker-head' }, target, closeButton);
  const panel = el('div', { class: 'modal-panel picker-panel' }, head, form);
  const dialog = el('dialog', { class: 'modal picker' }, panel);
  document.getElementById('overlay-root').append(dialog);

  let current = null;
  let results = [];
  let activeIndex = -1;

  function clearError() {
    errorLine.hidden = true;
    errorLine.textContent = '';
    input.classList.remove('is-error');
  }

  function showError(message) {
    errorLine.textContent = message;
    errorLine.hidden = false;
    input.classList.remove('is-error');
    void input.offsetWidth;
    input.classList.add('is-error');
    input.focus({ preventScroll: true });
  }

  function updateActive() {
    const items = resultsList.querySelectorAll('.picker-item');
    items.forEach((item, index) => {
      item.classList.toggle('is-active', index === activeIndex);
    });
    if (activeIndex >= 0 && items[activeIndex]) {
      items[activeIndex].scrollIntoView({ block: 'nearest' });
    }
  }

  function renderResults() {
    const query = normalizeSearch(input.value);
    const used = current?.usedIds ?? new Set();
    clearError();
    resultsList.replaceChildren();

    // Nobody is filtered out: a wrong pick is the player's mistake to make.
    if (!query) {
      results = [];
      activeIndex = -1;
      resultsList.append(el('p', { class: 'picker-empty', text: i18n.t('picker.hint') }));
      return;
    }

    // Mega forms are only offered where they fit: a Gimmick or Mega row.
    const criterion = current?.criterion;
    const megaAllowed = criterion?.kind === 'gimmick' && (criterion.value === 'any' || criterion.value === 'mega');

    results = dataset.pokemons
      .filter((pokemon) => (megaAllowed || !pokemon.isMega) && pokemon.search.includes(query))
      .map((pokemon) => ({ pokemon, rank: rankMatch(pokemon, query) }))
      .sort((left, right) => left.rank - right.rank || left.pokemon.id - right.pokemon.id)
      .slice(0, MAX_RESULTS)
      .map((entry) => entry.pokemon);

    activeIndex = results.length > 0 ? 0 : -1;

    if (results.length === 0) {
      resultsList.append(el('p', { class: 'picker-empty', text: i18n.t('picker.empty') }));
      return;
    }

    results.forEach((pokemon, index) => {
      const isUsed = used.has(pokemon.lockId ?? pokemon.id);
      const item = el('button', {
        class: `picker-item${isUsed ? ' is-used' : ''}`,
        type: 'button',
        'aria-disabled': isUsed ? 'true' : null
      });

      item.append(createSprite(pokemon, 'picker-sprite'));
      item.append(el('span', { class: 'picker-names' },
        el('span', { class: 'picker-name', text: pokemonName(pokemon, i18n) }),
        el('span', {
          class: 'picker-sub',
          text: `${i18n.lang === 'fr' ? pokemon.en : pokemon.fr} · #${pokemon.dex}`
        })
      ));

      if (isUsed) item.append(el('span', { class: 'picker-used', text: i18n.t('picker.used') }));

      item.addEventListener('mouseenter', () => {
        activeIndex = index;
        updateActive();
      });
      item.addEventListener('click', () => onChoose?.(pokemon));
      resultsList.append(item);
    });

    updateActive();
  }

  function moveActive(step) {
    if (results.length === 0) return;
    activeIndex = (activeIndex + step + results.length) % results.length;
    updateActive();
  }

  function close() {
    current = null;
    results = [];
    activeIndex = -1;
    input.value = '';
    clearError();
    if (dialog.open) dialog.close();
  }

  function open({ index, type, criterion, currentId = null, usedIds = new Set(), canRemove = true }) {
    current = { index, type, criterion, currentId, usedIds };

    typeBox.replaceChildren();
    typeBox.style.setProperty('--type-color', type.color);
    if (type.icon) {
      const icon = el('img', { src: type.icon, alt: '' });
      icon.addEventListener('error', () => icon.remove(), { once: true });
      typeBox.append(icon);
    }
    typeBox.setAttribute('title', typeName(type, i18n));

    criterionNode.textContent = criterionFullLabel(criterion, i18n);
    dialog.setAttribute('aria-label', `${typeName(type, i18n)} · ${criterionFullLabel(criterion, i18n)}`);

    input.value = '';
    input.placeholder = i18n.t('picker.placeholder');
    input.setAttribute('aria-label', i18n.t('picker.search'));
    closeButton.setAttribute('aria-label', i18n.t('common.close'));
    removeButton.textContent = i18n.t('common.remove');
    removeButton.hidden = !currentId || !canRemove;

    if (dialog.open) dialog.close();
    renderResults();
    dialog.showModal();
    input.focus({ preventScroll: true });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (results.length > 0) onChoose?.(results[Math.max(0, activeIndex)]);
  });

  input.addEventListener('input', renderResults);

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === 'Enter') {
      if (results.length === 0) return;
      event.preventDefault();
      onChoose?.(results[Math.max(0, activeIndex)]);
    }
  });

  closeButton.addEventListener('click', close);
  removeButton.addEventListener('click', () => {
    if (current) onRemove?.(current.index);
  });

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });

  return {
    open,
    close,
    showError,
    get index() {
      return current?.index ?? null;
    }
  };
}
