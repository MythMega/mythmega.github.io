// autocomplete.js — suggestions de noms de Pokémon pendant une partie
//
// Mêmes règles que l'input du daily et du weekly : la saisie normalisée est
// cherchée dans les noms FR puis EN, 40 suggestions au maximum, flèches pour
// parcourir, Entrée ou clic pour choisir, Échap ou perte de focus pour fermer.
// Le module ne décide pas de la soumission : chaque jeu passe ses rappels.
const PokefeetAutocomplete = (function () {
  'use strict';

  const MAX_ITEMS = 40;

  function normalize(value) {
    return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  /**
   * Attache l'autocomplétion à un input.
   *
   * @param {object} options
   * @param {HTMLInputElement} options.input - Champ à compléter.
   * @param {function(): Array<object>} options.getPokemons - Pokémon disponibles.
   * @param {function(string): void} [options.onPick] - Appelé après un clic ou Entrée sur une suggestion.
   * @param {function(): void} [options.onSubmit] - Appelé sur Entrée sans suggestion active.
   * @returns {{close: function(): void, refresh: function(): void}|null}
   */
  function attach(options) {
    const input = options.input;
    if (!input) return null;
    const wrapper = input.closest('.autocomplete-wrap') || input.parentElement;
    if (!wrapper) return null;

    const dropdown = document.createElement('div');
    dropdown.className = 'autocomplete-dropdown hidden';
    wrapper.appendChild(dropdown);
    let active = -1;

    function items() {
      return dropdown.querySelectorAll('.autocomplete-item');
    }

    function close() {
      dropdown.innerHTML = '';
      dropdown.classList.add('hidden');
      active = -1;
    }

    function move(step) {
      const list = items();
      if (!list.length) return;
      active = (active + step + list.length) % list.length;
      list.forEach(function (item, position) {
        item.classList.toggle('active', position === active);
      });
      if (list[active].scrollIntoView) list[active].scrollIntoView({ block: 'nearest' });
    }

    function choose(item) {
      input.value = item.textContent;
      close();
      if (options.onPick) options.onPick(item.textContent);
    }

    function build() {
      close();
      const needle = normalize(input.value.trim());
      if (!needle) return;
      const pokemons = options.getPokemons() || [];
      let count = 0;
      for (let i = 0; i < pokemons.length && count < MAX_ITEMS; i++) {
        const pokemon = pokemons[i];
        const fr = pokemon.NameFR || '';
        const en = pokemon.NameEN || '';
        let name = null;
        if (fr && normalize(fr).includes(needle)) name = fr;
        else if (en && normalize(en).includes(needle)) name = en;
        if (!name) continue;

        const item = document.createElement('div');
        item.className = 'autocomplete-item';
        item.textContent = name;
        item.addEventListener('mousedown', function (event) {
          event.preventDefault();
          choose(item);
        });
        dropdown.appendChild(item);
        count++;
      }
      dropdown.classList.toggle('hidden', count === 0);
    }

    input.addEventListener('input', build);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        move(1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        move(-1);
        return;
      }
      if (event.key === 'Escape') {
        close();
        return;
      }
      if (event.key !== 'Enter') return;
      const list = items();
      if (active >= 0 && list[active]) {
        event.preventDefault();
        choose(list[active]);
        return;
      }
      if (options.onSubmit) {
        event.preventDefault();
        options.onSubmit();
      }
    });
    input.addEventListener('blur', function () {
      setTimeout(close, 150);
    });

    return { close: close, refresh: build };
  }

  return { attach: attach };
})();
