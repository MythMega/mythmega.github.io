import { STATS } from '../data/criteria.js';

const STAT_LABELS = Object.fromEntries(STATS.map((stat) => [stat.key, stat.label]));
const STAT_FULL_LABELS = Object.fromEntries(STATS.map((stat) => [stat.key, stat.full]));

function buildKeys(prefix) {
  const key = (path) => `${prefix}.${path}`;
  const group = (path, names) => Object.fromEntries(names.map((name) => [name, key(`${path}.${name}`)]));

  return {
    stat: key('stat'),
    total: key('total'),
    weight: key('weight'),
    height: key('height'),
    gen: key('gen'),
    region: group('region', ['any', 'galar', 'hisui', 'paldea']),
    flag: group('flag', ['basic', 'evolved', 'hasEvo', 'noEvo']),
    gimmick: group('gimmick', ['any', 'mega', 'gmax'])
  };
}

const SHORT_KEYS = buildKeys('crit');
const FULL_KEYS = buildKeys('crit.full');

export function typeName(type, i18n) {
  return i18n.t(`type.${type.id}`);
}

export function pokemonName(pokemon, i18n) {
  return i18n.lang === 'en' ? pokemon.en : pokemon.fr;
}

export function formatDecimal(value, lang) {
  return new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'fr-FR', {
    maximumFractionDigits: 1
  }).format(value);
}

function buildLabel(criterion, i18n, keys, statLabels) {
  const op = criterion.op === 'lt' ? '<' : '>';

  switch (criterion.kind) {
    case 'stat':
      return i18n.t(keys.stat, {
        stat: i18n.t(statLabels[criterion.stat]),
        op,
        value: criterion.value
      });
    case 'total':
      return i18n.t(keys.total, { op, value: criterion.value });
    case 'weight':
    case 'height':
      return i18n.t(keys[criterion.kind], {
        op,
        value: formatDecimal(criterion.value, i18n.lang)
      });
    case 'gen':
      return i18n.t(keys.gen, { value: criterion.value });
    case 'region':
      return i18n.t(keys.region[criterion.value] ?? keys.region.any);
    case 'gimmick':
      return i18n.t(keys.gimmick[criterion.value] ?? keys.gimmick.any);
    case 'flag':
      return i18n.t(keys.flag[criterion.flag] ?? keys.flag.basic);
    default:
      return '';
  }
}

export function criterionLabel(criterion, i18n) {
  return buildLabel(criterion, i18n, SHORT_KEYS, STAT_LABELS);
}

export function criterionFullLabel(criterion, i18n) {
  return buildLabel(criterion, i18n, FULL_KEYS, STAT_FULL_LABELS);
}
