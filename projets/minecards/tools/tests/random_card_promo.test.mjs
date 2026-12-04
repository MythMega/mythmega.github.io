/**
 * RandomCardPromo tests - a roulette never hands out a promo card.
 *
 * The pool of `RandomCardReward` is built from the extension catalogues only. The tests stub the
 * managers: the booster set offers one regular card, the promo manager offers one promo card, and
 * no shape of reward - an unfiltered list (the "any card printed that way" day), a filter on an
 * extension, or a filter naming a promo group - may reach it.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { installFakeStorage } from './helpers/fake_storage.mjs';
import Card from '../../js/classes/Card.js';
import boosterManager from '../../js/business/BoosterManager.js';
import promoManager from '../../js/business/PromoManager.js';
import {
  loadRandomCardCatalog,
  parseRandomCardSpec,
  resetRandomCardCatalog,
  resolveRandomCardPool,
} from '../../js/business/RandomCardReward.js';

installFakeStorage();

const REGULAR = new Card({
  id: 'SERIE-A1 / R001',
  names: { fr: 'Carte régulière', en: 'Regular card' },
  descriptions: {},
  rarity: 2,
  style: 'classic',
  illustration: 'cards/test.png',
  set: 'A1',
});

const PROMO = new Card({
  id: 'PROMO-A1 / D01',
  names: { fr: 'Carte promo', en: 'Promo card' },
  descriptions: {},
  rarity: 5,
  style: 'classic',
  illustration: 'cards/promo.png',
  set: 'A1-Promo',
});

/**
 * Runs one case with both managers stubbed, then restores them.
 *
 * @param {() => Promise<void>} run - Case body.
 * @returns {() => Promise<void>} The test body.
 */
function withManagers(run) {
  return async () => {
    const originals = {
      listBoosterSets: boosterManager.listBoosterSets,
      getBoosterSet: boosterManager.getBoosterSet,
      listPromoSets: promoManager.listPromoSets,
    };
    boosterManager.listBoosterSets = async () => [{ setId: 'A1', name: 'A1' }];
    boosterManager.getBoosterSet = async () => ({ setId: 'A1', cards: [REGULAR] });
    promoManager.listPromoSets = async () => [
      { setId: 'A1-Promo', parentSetId: 'A1', label: 'Promo A1', cards: [PROMO] },
    ];
    resetRandomCardCatalog();
    try {
      await run();
    } finally {
      boosterManager.listBoosterSets = originals.listBoosterSets;
      boosterManager.getBoosterSet = originals.getBoosterSet;
      promoManager.listPromoSets = originals.listPromoSets;
      resetRandomCardCatalog();
    }
  };
}

test(
  'the catalogue of random cards holds no promo printing',
  withManagers(async () => {
    const rows = await loadRandomCardCatalog();
    assert.deepEqual(rows.map((row) => row.card.uniqueKey), [REGULAR.uniqueKey]);
    assert.equal(rows.some((row) => row.promo === true), false);
  })
);

test(
  'an unfiltered list reward only draws from the extensions',
  withManagers(async () => {
    const spec = parseRandomCardSpec({
      Type: 'RandomCard-List',
      Qte: 1,
      Data: { ListCard: [], DefaultLayout: 'classic' },
    });
    const pool = await resolveRandomCardPool(spec);
    assert.deepEqual(pool.map((card) => card.uniqueKey), [REGULAR.uniqueKey]);
  })
);

test(
  'a filter naming a promo group gets no promo printing',
  withManagers(async () => {
    const spec = parseRandomCardSpec({
      Type: 'RandomCard-Filter',
      Qte: 1,
      Data: { Sets: ['A1-Promo'], Rarities: [5] },
    });
    // The promo group designates its extension, and the spec has no promo criterion at all.
    assert.deepEqual(spec.sets, ['A1']);
    assert.equal('promoOnly' in spec, false);
    const pool = await resolveRandomCardPool(spec);
    // The regular card of A1 is rarity 2, so a rarity-5 filter finds nothing at all: it can never
    // fall back to the promo printing of the same extension.
    assert.deepEqual(pool, []);
  })
);
