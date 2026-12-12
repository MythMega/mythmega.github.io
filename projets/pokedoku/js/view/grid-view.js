import { createSprite, el } from './dom.js';
import { criterionLabel, pokemonName, typeName } from './format.js';

export function renderBoard({
  grid,
  dataset,
  i18n,
  placements = new Map(),
  revealed = null,
  onCell = null,
  popIndex = null,
  interactive = true,
  mini = false
}) {
  const { size } = grid;
  const table = el('table', {
    class: `board${size >= 5 ? ' board--dense' : ''}${size >= 7 ? ' board--xl' : ''}${mini ? ' board--mini' : ''}`
  });

  const colgroup = el('colgroup');
  colgroup.append(el('col', { class: 'col-label' }));
  for (let column = 0; column < size; column += 1) colgroup.append(el('col'));
  table.append(colgroup);

  const head = el('thead');
  const headRow = el('tr');
  headRow.append(el('th', { class: 'board-corner', scope: 'col' }));

  grid.types.forEach((type) => {
    const cell = el('th', {
      class: 'type-head',
      scope: 'col',
      title: typeName(type, i18n),
      'aria-label': typeName(type, i18n)
    });
    cell.style.setProperty('--type-color', type.color);

    if (type.icon) {
      const icon = el('img', {
        src: type.icon,
        alt: '',
        decoding: 'async',
        width: 22,
        height: 22
      });
      icon.addEventListener('error', () => icon.remove(), { once: true });
      cell.append(icon);
    }

    cell.append(el('span', { class: 'type-label', text: typeName(type, i18n) }));
    headRow.append(cell);
  });

  head.append(headRow);

  const body = el('tbody');

  for (let row = 0; row < size; row += 1) {
    const rowNode = el('tr');
    const rowCriterion = grid.criteria[row];
    const criterion = criterionLabel(rowCriterion, i18n);
    rowNode.append(el('th', { class: 'crit-head', scope: 'row', text: criterion }));

    for (let column = 0; column < size; column += 1) {
      const index = row * size + column;
      const type = grid.types[column];
      const pokemonId = placements.get(index);
      const pokemon = pokemonId != null ? dataset.byId.get(pokemonId) : null;

      const label = [
        typeName(type, i18n),
        criterion,
        pokemon ? pokemonName(pokemon, i18n) : ''
      ].filter(Boolean).join(' · ');

      const cell = el(interactive ? 'button' : 'div', {
        class: `cell${pokemon ? ' cell--filled' : ''}${revealed?.has(index) ? ' cell--revealed' : ''}${popIndex === index ? ' is-pop' : ''}`,
        ...(interactive ? { type: 'button', 'aria-label': label } : { 'aria-hidden': 'true' })
      });
      cell.style.setProperty('--type-color', type.color);

      if (pokemon) {
        const gimmickSprite = rowCriterion.kind === 'gimmick' && rowCriterion.value !== 'mega'
          ? pokemon.gmax
          : '';
        cell.append(createSprite(pokemon, 'cell-sprite', '', gimmickSprite || null));
      } else if (interactive) {
        cell.append(el('span', { class: 'cell-plus', text: '+', 'aria-hidden': 'true' }));
      }

      if (interactive) cell.addEventListener('click', () => onCell?.(index));

      const slot = el('td', { class: 'cell-slot' }, cell);
      rowNode.append(slot);
    }

    body.append(rowNode);
  }

  table.append(head, body);
  return table;
}
