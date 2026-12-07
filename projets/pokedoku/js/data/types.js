export const TYPE_IDS = {
  Plante: 'grass',
  Poison: 'poison',
  Feu: 'fire',
  Vol: 'flying',
  Eau: 'water',
  Insecte: 'bug',
  Normal: 'normal',
  Électrik: 'electric',
  Sol: 'ground',
  Fée: 'fairy',
  Combat: 'fighting',
  Psy: 'psychic',
  Roche: 'rock',
  Acier: 'steel',
  Glace: 'ice',
  Spectre: 'ghost',
  Dragon: 'dragon',
  Ténèbres: 'dark'
};

export const TYPE_ORDER = Object.values(TYPE_IDS);

export const TYPE_FR = Object.fromEntries(
  Object.entries(TYPE_IDS).map(([fr, id]) => [id, fr])
);

export const TYPE_COLORS = {
  grass: '#7ac74c',
  poison: '#b563ce',
  fire: '#f08030',
  flying: '#a890f0',
  water: '#5b8ff0',
  bug: '#a8b820',
  normal: '#a8a878',
  electric: '#f7d02c',
  ground: '#e0c068',
  fairy: '#ee99ac',
  fighting: '#c03028',
  psychic: '#f85888',
  rock: '#b8a038',
  steel: '#b8b8d0',
  ice: '#98d8d8',
  ghost: '#705898',
  dragon: '#7038f8',
  dark: '#705848'
};
