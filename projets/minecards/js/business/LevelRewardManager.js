/**
 * LevelRewardManager - The one-shot rewards of the player level.
 *
 * Reference: `settings/level_up_reward.json` (the stages and their steps) and
 * `js/UI/components/LevelRewardPopup.js` (the screen).
 *
 * WHAT IT IS
 * A stage is a list of steps. A step names a LEVEL and the rewards that level unlocks. A step is
 * claimable as soon as the player reached its level, and only ONCE per account: a save that already
 * claimed level 10 keeps that claim for good, and missing a step never costs it - a player who comes
 * back at level 30 can claim every step from 1 to 30, one by one.
 *
 * THE FILE
 *   {
 *     "Frames": { ... },                     // slots of the reward pictures, per state and kind
 *     "Stages": [
 *       {
 *         "Background": "…/1.webp",
 *         "Stage_Index": 1,
 *         "Stage_Name": "Overworld Surface",
 *         "Steps": [
 *           { "ID": "levelupreward-1", "Level": 1,
 *             "Icon": "./assets/img/levels/levelicons/1.png",
 *             "Rewards": [{ "Count": 3, "Item": "Sparks" }] }
 *         ]
 *       }
 *     ]
 *   }
 *
 * `Icon` names the picture of a milestone level (`assets/img/levels/levelicons/10.png`); it is drawn
 * inside the shared frame of `assets/img/levels/frame/leveliconframe.png`, and a level without it
 * shows no badge at all.
 *
 * `Frames` (`Claimed` / `Unclaimed`, each with `Items`, `Card`, `Booster`) paints the slot of a
 * reward picture: gold while the reward can be claimed, grey once it is. It is optional: a missing
 * picture simply leaves a slot without its plate.
 *
 * A reward is `{ Count, Item, Data? }`:
 *   - `Sparks`, `Bundle`, `Ender Pearl`, `Golden Pickaxe`, a resource name (`Stone Dust`, `Ultima`…);
 *   - `Booster`, with `Data` either `{ "Serie": "A1" }` or `{ "Selector": "UserChoice" }` (the player
 *     then picks the extension, exactly like the daily reward);
 *   - `Card`, with `Data` either `{ "Selector": "Defined", "Card": "<Index>" }`,
 *     `{ "Selector": "Random", "Serie": "A1", "Rarity": 2 }` or
 *     `{ "Selector": "RandomFromList", "List": ["<Index>", …] }`.
 *
 * STATE (`user_state["levelRewards"]`)
 *   `{ claimed: ["levelupreward-1", …] }` - the ids of the steps already claimed. The level itself
 *   is never stored here: it is derived from the trophies, so a save import brings both the level
 *   and the claims.
 *
 * This module never touches the DOM. Every grant goes through the same helpers as a daily reward or
 * a redeem code, inside ONE transaction, so a failure leaves nothing half-granted.
 */

import { storageRepository, STORES } from '../models/StorageRepository.js';
import { USER_STATE_KEYS } from './AccountManager.js';
import eventBus, { EVENTS } from '../utils/EventBus.js';
import trophyManager from './TrophyManager.js';
import boosterManager from './BoosterManager.js';
import miningManager from './MiningManager.js';
import sparksManager, { SPARKS_SOURCES } from './SparksManager.js';
import enderPearlManager from './EnderPearlManager.js';
import goldenPickaxeManager from './GoldenPickaxeManager.js';
import dateSyncManager from './DateSyncManager.js';
import dailyRewardManager, {
  CARD_REWARD_FALLBACK_TEXTURE,
  DAILY_REWARD_KINDS,
  DailyRewardManager,
} from './DailyRewardManager.js';
import {
  loadRandomCardCatalog,
  randomCardTint,
  resolveRandomCardReward,
} from './RandomCardReward.js';

/** Path of the level reward file, relative to the application root. */
export const LEVEL_REWARDS_PATH = 'settings/level_up_reward.json';

/** Stable error codes, so the popup never parses a message. */
export const LEVEL_REWARD_ERRORS = Object.freeze({
  NO_STEP: 'NO_STEP',
  LOCKED: 'LOCKED',
  ALREADY_CLAIMED: 'ALREADY_CLAIMED',
  SET_REQUIRED: 'SET_REQUIRED',
  NO_SET: 'NO_SET',
  CONTENT_NOT_RELEASED: 'CONTENT_NOT_RELEASED',
});

/** Highest rarity a card filter may name (`CARD_RARITY.MAX`). */
const MAX_RARITY = 6;

/** True for a plain object (not null, not an array). */
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** True for a string holding at least one non-whitespace character. */
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

/** Reads a positive integer written as a number or as a string (`"3"`). */
function readQuantity(value) {
  const quantity = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return Number.isInteger(quantity) && quantity > 0 ? quantity : 0;
}

/** Raised by a refused claim, with a stable `code`. */
export class LevelRewardError extends Error {
  /**
   * @param {string} code - One of `LEVEL_REWARD_ERRORS`.
   * @param {string} message - Technical message (the popup shows a translated one).
   * @param {object} [details] - Extra data the caller may use (`choices`, `level`).
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'LevelRewardError';
    this.code = code;
    this.details = details;
  }
}

export class LevelRewardManager {
  constructor() {
    /** @type {Array<object>} Parsed stages, in declaration order. */
    this.stages = [];
    /** @type {Promise<Array<object>>|null} In-flight file read. */
    this.loadPromise = null;
    /** @type {object|null} Slots of the reward pictures, read from `Frames`. */
    this.frames = null;
  }

  /** Logs with the manager prefix. */
  log(...args) {
    console.info('[LevelRewardManager]', ...args);
  }

  /**
   * Reads and parses `settings/level_up_reward.json` once.
   *
   * @returns {Promise<Array<object>>} The usable stages, in the order of the file.
   * @throws {Error} When the request fails, the status is not 2xx or the payload is not valid JSON.
   */
  async load() {
    if (this.stages.length > 0) return this.stages;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = this.fetchStages()
      .then((stages) => {
        this.stages = stages;
        return stages;
      })
      .catch((error) => {
        this.loadPromise = null;
        throw error;
      });
    const stages = await this.loadPromise;
    this.loadPromise = null;
    return stages;
  }

  /**
   * Fetches and normalizes the file.
   *
   * An entry the game cannot use is dropped with a warning instead of failing the whole file.
   *
   * @returns {Promise<Array<object>>} The stages.
   */
  async fetchStages() {
    let response;
    try {
      response = await fetch(LEVEL_REWARDS_PATH, { cache: 'no-store' });
    } catch (error) {
      throw new Error(`Unable to fetch "${LEVEL_REWARDS_PATH}".`, { cause: error });
    }
    if (!response.ok) {
      throw new Error(`Unable to fetch "${LEVEL_REWARDS_PATH}" (HTTP ${response.status}).`);
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error(`"${LEVEL_REWARDS_PATH}" is not valid JSON.`, { cause: error });
    }

    this.frames = LevelRewardManager.parseFrames(payload?.Frames);

    const declared = Array.isArray(payload?.Stages) ? payload.Stages : [];
    const stages = [];
    const seen = new Set();

    declared.forEach((entry, index) => {
      const stage = LevelRewardManager.parseStage(entry, index);
      if (!stage) return;
      stage.steps = stage.steps.filter((step) => {
        if (seen.has(step.id)) {
          console.warn(`[LevelRewardManager] Step "${step.id}" is declared twice: the second one is ignored.`);
          return false;
        }
        seen.add(step.id);
        return true;
      });
      stages.push(stage);
    });

    return stages;
  }

  /**
   * Normalizes the `Frames` block of the file.
   *
   * @param {unknown} raw - Raw `Frames` value.
   * @returns {{claimed: object, unclaimed: object}} The slots.
   */
  static parseFrames(raw) {
    /**
     * Reads one path.
     *
     * @param {unknown} value - Raw path.
     * @returns {string|null} The trimmed path, or null.
     */
    const read = (value) => (isFilled(value) ? value.trim() : null);
    const source = isRecord(raw) ? raw : {};
    const claimed = isRecord(source.Claimed) ? source.Claimed : {};
    const unclaimed = isRecord(source.Unclaimed) ? source.Unclaimed : {};

    return {
      claimed: {
        items: read(claimed.Items),
        card: read(claimed.Card),
        booster: read(claimed.Booster),
      },
      unclaimed: {
        items: read(unclaimed.Items),
        card: read(unclaimed.Card),
        booster: read(unclaimed.Booster),
      },
    };
  }

  /**
   * Normalizes one stage of the file.
   *
   * @param {unknown} raw - Raw stage.
   * @param {number} index - Position of the stage in the file (0-based).
   * @returns {object|null} The stage, or null when it has neither a name nor a step.
   */
  static parseStage(raw, index) {
    if (!isRecord(raw)) return null;
    const number = Number.isInteger(raw.Stage_Index) && raw.Stage_Index > 0
      ? raw.Stage_Index
      : index + 1;
    const name = isFilled(raw.Stage_Name) ? raw.Stage_Name.trim() : `Stage ${number}`;
    const steps = [];
    const declared = Array.isArray(raw.Steps) ? raw.Steps : [];

    declared.forEach((entry) => {
      const step = LevelRewardManager.parseStep(entry, number);
      if (step) steps.push(step);
    });

    if (name === '' && steps.length === 0) return null;

    return {
      id: `stage-${number}`,
      index: number,
      name,
      background: isFilled(raw.Background) ? raw.Background.trim() : null,
      steps,
    };
  }

  /**
   * Normalizes one step of a stage.
   *
   * @param {unknown} raw - Raw step.
   * @param {number} stageIndex - Index of the stage, used to build a missing id.
   * @returns {object|null} The step, or null when it has no level or no usable reward.
   */
  static parseStep(raw, stageIndex) {
    if (!isRecord(raw)) return null;
    const level = Number.isInteger(raw.Level) && raw.Level > 0 ? raw.Level : 0;
    if (level === 0) return null;

    const id = isFilled(raw.ID) ? raw.ID.trim() : `levelupreward-${stageIndex}-${level}`;
    const declared = Array.isArray(raw.Rewards) ? raw.Rewards : [];
    const rewards = declared
      .map((entry) => LevelRewardManager.parseReward(entry))
      .filter((entry) => entry !== null);
    if (rewards.length === 0) {
      console.warn(`[LevelRewardManager] Step "${id}" has no usable reward: it is ignored.`);
      return null;
    }

    return {
      id,
      level,
      // `Icon` names the picture of a milestone level, relative to the application root.
      icon: isFilled(raw.Icon) ? raw.Icon.trim() : null,
      rewards,
    };
  }

  /**
   * Normalizes one reward of the file.
   *
   * @param {unknown} raw - Raw reward (`{ Count, Item, Data? }`).
   * @returns {object|null} The reward, or null when its item is unknown or its count is invalid.
   */
  static parseReward(raw) {
    if (!isRecord(raw)) return null;
    const type = isFilled(raw.Item) ? raw.Item.trim() : '';
    if (type === '') return null;
    const quantity = readQuantity(raw.Count);
    if (quantity === 0) return null;

    const lower = type.toLowerCase();
    const data = isRecord(raw.Data) ? raw.Data : {};

    if (lower === 'sparks') {
      return { kind: DAILY_REWARD_KINDS.SPARKS, type, quantity };
    }
    if (lower === 'booster') {
      // `Data` names the extension (`{ "Serie": "A1" }`), unless the player has to choose one.
      const setId = isFilled(data.Serie)
        ? data.Serie.trim()
        : isFilled(raw.Data)
          ? raw.Data.trim()
          : null;
      return { kind: DAILY_REWARD_KINDS.BOOSTER, type, quantity, setId };
    }
    if (lower === 'bundle') {
      return { kind: DAILY_REWARD_KINDS.BUNDLE, type, quantity };
    }
    if (lower === 'ender pearl' || lower === 'ender_pearl' || lower === 'enderpearl' || lower === 'pearl') {
      return { kind: DAILY_REWARD_KINDS.PEARL, type, quantity };
    }
    if (
      lower === 'golden pickaxe' ||
      lower === 'golden_pickaxe' ||
      lower === 'goldenpickaxe'
    ) {
      return { kind: DAILY_REWARD_KINDS.GOLDEN_PICKAXE, type, quantity };
    }
    if (lower === 'card') {
      return LevelRewardManager.parseCardReward(raw, type, quantity);
    }

    // Anything else is a resource of the mine (`Stone Dust`, `Ultima`…): its slug is the one the
    // save stores and the one its texture is named after.
    const slug = type
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (slug === '') return null;
    return { kind: DAILY_REWARD_KINDS.RESOURCE, type, quantity, slug };
  }

  /**
   * Normalizes a `Card` reward, with its three selectors.
   *
   * @param {object} raw - Raw reward.
   * @param {string} type - Raw item name (`Card`).
   * @param {number} quantity - Positive count.
   * @returns {object|null} The reward, or null when the selector is unknown or empty.
   */
  static parseCardReward(raw, type, quantity) {
    const data = isRecord(raw.Data) ? raw.Data : {};
    const selector = isFilled(data.Selector)
      ? data.Selector.trim().toLowerCase().replace(/[\s_-]+/g, '')
      : isFilled(data.Card)
        ? 'defined'
        : '';

    if (selector === 'defined') {
      if (!isFilled(data.Card)) return null;
      return {
        kind: DAILY_REWARD_KINDS.CARD,
        type,
        quantity,
        cardId: data.Card.trim(),
      };
    }

    if (selector === 'random') {
      const rarity = Number(data.Rarity);
      return {
        kind: DAILY_REWARD_KINDS.RANDOM_CARD,
        type,
        quantity,
        spec: {
          mode: 'filter',
          list: [],
          layouts: [],
          rarities:
            Number.isInteger(rarity) && rarity >= 1 && rarity <= MAX_RARITY ? [rarity] : [],
          sets: isFilled(data.Serie) ? [data.Serie.trim().toUpperCase()] : [],
          defaultLayout: null,
          maxRarity:
            Number.isInteger(rarity) && rarity >= 1 && rarity <= MAX_RARITY ? rarity : 0,
        },
      };
    }

    if (selector === 'randomfromlist') {
      const list = (Array.isArray(data.List) ? data.List : [data.List])
        .filter(isFilled)
        .map((entry) => entry.trim());
      if (list.length === 0) return null;
      return {
        kind: DAILY_REWARD_KINDS.RANDOM_CARD,
        type,
        quantity,
        randomList: list,
      };
    }

    return null;
  }

  /**
   * Reads and normalizes `user_state["levelRewards"]`.
   *
   * @returns {Promise<{claimed: string[]}>} A state safe to use.
   */
  async readState() {
    return LevelRewardManager.normalizeState(
      await storageRepository.getUserState(USER_STATE_KEYS.LEVEL_REWARDS)
    );
  }

  /**
   * Normalizes a stored state.
   *
   * @param {unknown} raw - Value read from the store.
   * @returns {{claimed: string[]}} The normalized state.
   */
  static normalizeState(raw) {
    const source = isRecord(raw) ? raw : {};
    const claimed = Array.isArray(source.claimed)
      ? [...new Set(source.claimed.filter((value) => isFilled(value)).map((value) => value.trim()))]
      : [];
    return { claimed };
  }

  /**
   * Level of the player, derived from the trophies.
   *
   * @returns {Promise<number>} The level (at least 1).
   */
  async getLevel() {
    const summary = await trophyManager.getSummary();
    return Number.isInteger(summary?.level?.level) && summary.level.level > 0
      ? summary.level.level
      : 1;
  }

  /**
   * Released extensions a booster reward may be spent on.
   *
   * @returns {Promise<Array<{setId: string, name: string}>>} The released sets.
   */
  async getBoosterChoices() {
    return dailyRewardManager.getBoosterChoices();
  }

  /**
   * Resolves the card of a `Defined` reward.
   *
   * @param {string} cardId - `Index` read from the file.
   * @returns {Promise<object|null>} The card, or null when it is unknown or not released yet.
   */
  async resolveCard(cardId) {
    return dailyRewardManager.resolveCard(cardId);
  }

  /**
   * Draws one card of a `RandomFromList` reward.
   *
   * The indexes are resolved against the RELEASED catalogue only, so a step that names a card of a
   * future extension refuses the claim instead of handing out content before its release.
   *
   * @param {string[]} indexes - `Index` values of the file.
   * @returns {Promise<object|null>} The draw, or null when no released printing matches.
   */
  async resolveRandomFromList(indexes) {
    const wanted = new Set(indexes);
    const rows = await loadRandomCardCatalog();
    const keys = [
      ...new Set(rows.filter((row) => wanted.has(row.card.index)).map((row) => row.card.uniqueKey)),
    ];
    if (keys.length === 0) return null;
    return resolveRandomCardReward({
      mode: 'list',
      list: keys,
      layouts: [],
      rarities: [],
      sets: [],
      defaultLayout: null,
      maxRarity: 0,
    });
  }

  /**
   * Describes one reward for the popup: the card behind it and the picture of its tile.
   *
   * @param {object} reward - Normalized reward.
   * @returns {Promise<object>} `{ reward, card, icon, tint, aura, unavailable }`.
   */
  async describeReward(reward) {
    const card =
      reward.kind === DAILY_REWARD_KINDS.CARD ? await this.resolveCard(reward.cardId) : null;
    return {
      reward,
      card,
      icon:
        reward.kind === DAILY_REWARD_KINDS.RANDOM_CARD
          ? CARD_REWARD_FALLBACK_TEXTURE
          : DailyRewardManager.iconOf(reward, card),
      // The same halo as the daily board, on the slot of a level reward (`level-reward.css`).
      tint: reward.kind === DAILY_REWARD_KINDS.RANDOM_CARD ? randomCardTint(reward.spec) : null,
      aura: DailyRewardManager.auraOf(reward),
      unavailable: reward.kind === DAILY_REWARD_KINDS.CARD && !card,
    };
  }

  /**
   * Builds everything the popup and the menu badge need.
   *
   * @returns {Promise<object>} `{ level, stages, claimableCount }`: the stages with their steps,
   *   every step carrying its state (`claimed`, `claimable` or `locked`) and its described rewards.
   */
  async getSnapshot() {
    const [stages, level, state] = await Promise.all([
      this.load(),
      this.getLevel(),
      this.readState(),
    ]);
    const claimed = new Set(state.claimed);
    let claimableCount = 0;

    const describedStages = await Promise.all(
      stages.map(async (stage) => {
        const steps = await Promise.all(
          stage.steps.map(async (step) => {
            const stepState = claimed.has(step.id)
              ? 'claimed'
              : step.level <= level
                ? 'claimable'
                : 'locked';
            if (stepState === 'claimable') claimableCount += 1;
            const entries = await Promise.all(step.rewards.map((reward) => this.describeReward(reward)));
            return { ...step, state: stepState, entries };
          })
        );
        return {
          ...stage,
          steps,
          claimedCount: steps.filter((step) => step.state === 'claimed').length,
        };
      })
    );

    return { level, stages: describedStages, claimableCount, frames: this.frames };
  }

  /**
   * Tells whether at least one reached step is still unclaimed.
   *
   * The badge never resolves a card: it only compares the level with the stored claims, so the boot
   * does not read the whole card catalogue.
   *
   * @param {number|null} [knownLevel=null] - Level already known by the caller (the payload of an
   *   `EXPERIENCE_UPDATED` event), so the badge never re-evaluates the trophies.
   * @returns {Promise<boolean>} True when a reward can be claimed right now.
   */
  async hasClaimable(knownLevel = null) {
    const [stages, level, state] = await Promise.all([
      this.load(),
      Number.isInteger(knownLevel) && knownLevel > 0 ? knownLevel : this.getLevel(),
      this.readState(),
    ]);
    const claimed = new Set(state.claimed);
    return stages.some((stage) =>
      stage.steps.some((step) => step.level <= level && !claimed.has(step.id))
    );
  }

  /**
   * Finds a step by id.
   *
   * @param {Array<object>} stages - Parsed stages.
   * @param {string} stepId - Id of the step.
   * @returns {object|null} The step, or null.
   */
  static findStep(stages, stepId) {
    for (const stage of stages) {
      const step = stage.steps.find((entry) => entry.id === stepId);
      if (step) return step;
    }
    return null;
  }

  /**
   * Turns a reward into the concrete grant of a claim, refusing what cannot be given.
   *
   * @param {object} reward - Normalized reward.
   * @param {string|null} setId - Extension chosen by the player, for a booster.
   * @returns {Promise<object>} The plan.
   * @throws {LevelRewardError} When the content is not available or a booster still needs a set.
   */
  async buildPlan(reward, setId) {
    if (reward.kind === DAILY_REWARD_KINDS.CARD) {
      const card = await this.resolveCard(reward.cardId);
      if (!card) {
        throw new LevelRewardError(
          LEVEL_REWARD_ERRORS.CONTENT_NOT_RELEASED,
          `The card "${reward.cardId}" is unknown or not released yet.`
        );
      }
      return { ...reward, card };
    }

    if (reward.kind === DAILY_REWARD_KINDS.RANDOM_CARD) {
      const draw = reward.randomList
        ? await this.resolveRandomFromList(reward.randomList)
        : await resolveRandomCardReward(reward.spec);
      if (!draw) {
        throw new LevelRewardError(
          LEVEL_REWARD_ERRORS.CONTENT_NOT_RELEASED,
          'No released card matches the random card reward.'
        );
      }
      return {
        ...reward,
        card: draw.winner,
        // The strip the popup spins: the card is already granted when the wheel shows it.
        reel: { cards: draw.cards, winnerIndex: draw.winnerIndex },
      };
    }

    if (reward.kind === DAILY_REWARD_KINDS.BOOSTER) {
      const choices = await this.getBoosterChoices();
      if (choices.length === 0) {
        throw new LevelRewardError(
          LEVEL_REWARD_ERRORS.NO_SET,
          'No extension is released: the booster cannot be given.'
        );
      }

      if (reward.setId) {
        const match = choices.find(
          (choice) => choice.setId.toUpperCase() === reward.setId.toUpperCase()
        );
        if (!match) {
          throw new LevelRewardError(
            LEVEL_REWARD_ERRORS.CONTENT_NOT_RELEASED,
            `"${reward.setId}" is not a released extension.`,
            { choices }
          );
        }
        return { ...reward, setId: match.setId };
      }

      const requested = isFilled(setId) ? setId.trim() : '';
      if (requested === '') {
        if (choices.length > 1) {
          throw new LevelRewardError(
            LEVEL_REWARD_ERRORS.SET_REQUIRED,
            'Several extensions are released: the player has to choose one.',
            { choices }
          );
        }
        return { ...reward, setId: choices[0].setId };
      }
      if (!choices.some((choice) => choice.setId === requested)) {
        throw new LevelRewardError(
          LEVEL_REWARD_ERRORS.NO_SET,
          `"${requested}" is not a released extension.`,
          { choices }
        );
      }
      return { ...reward, setId: requested };
    }

    return { ...reward };
  }

  /**
   * Claims one reached step, granting every reward it declares in one transaction.
   *
   * @param {string} stepId - Id of the step (`levelupreward-N`).
   * @param {object} [options] - Claim options.
   * @param {string|null} [options.setId=null] - Extension chosen for the boosters of the step.
   * @returns {Promise<{stepId: string, level: number, cards: object[], rewards: object[]}>} The
   *   result.
   * @throws {LevelRewardError} When the claim is refused (see `LEVEL_REWARD_ERRORS`).
   * @throws {Error} When the write fails; nothing is written in that case.
   */
  async claim(stepId, { setId = null } = {}) {
    const stages = await this.load();
    const step = LevelRewardManager.findStep(stages, String(stepId ?? '').trim());
    if (!step) {
      throw new LevelRewardError(LEVEL_REWARD_ERRORS.NO_STEP, `The step "${stepId}" is unknown.`);
    }

    const level = await this.getLevel();
    if (step.level > level) {
      throw new LevelRewardError(
        LEVEL_REWARD_ERRORS.LOCKED,
        `Level ${step.level} is required (current level: ${level}).`,
        { level: step.level }
      );
    }

    const state = await this.readState();
    if (state.claimed.includes(step.id)) {
      throw new LevelRewardError(
        LEVEL_REWARD_ERRORS.ALREADY_CLAIMED,
        `The reward of "${step.id}" was already claimed.`
      );
    }

    const plans = [];
    for (const reward of step.rewards) {
      plans.push(await this.buildPlan(reward, setId));
    }

    if (plans.some((plan) => plan.kind === DAILY_REWARD_KINDS.BOOSTER)) {
      // The daily allowance is written by the transaction below: the reset has to happen first
      // (see `DailyRewardManager.claim`).
      await dateSyncManager.ensureDailyReset();
    }

    const grantedCards = [];
    const grantedNewKeys = [];

    await storageRepository.transaction(
      [STORES.USER_STATE, STORES.COLLECTION],
      'readwrite',
      async (context) => {
        // Re-read inside the transaction: two tabs, or a double tap, must not claim twice.
        const current = LevelRewardManager.normalizeState(
          await context.get(STORES.USER_STATE, USER_STATE_KEYS.LEVEL_REWARDS)
        );
        if (current.claimed.includes(step.id)) {
          throw new LevelRewardError(
            LEVEL_REWARD_ERRORS.ALREADY_CLAIMED,
            `The reward of "${step.id}" was already claimed.`
          );
        }

        for (const plan of plans) {
          if (plan.kind === DAILY_REWARD_KINDS.SPARKS) {
            await sparksManager.addSparks(plan.quantity, context, SPARKS_SOURCES.FEATURE);
          } else if (plan.kind === DAILY_REWARD_KINDS.RESOURCE) {
            await miningManager.grantResources({ [plan.slug]: plan.quantity }, context);
          } else if (plan.kind === DAILY_REWARD_KINDS.PEARL) {
            await enderPearlManager.grantPearls(plan.quantity, context);
          } else if (plan.kind === DAILY_REWARD_KINDS.GOLDEN_PICKAXE) {
            await goldenPickaxeManager.grant(plan.quantity, context);
          } else if (plan.kind === DAILY_REWARD_KINDS.BOOSTER) {
            await dateSyncManager.addBonusBoosters(plan.setId, plan.quantity, context);
          } else if (plan.kind === DAILY_REWARD_KINDS.BUNDLE) {
            await miningManager.grantBundles(plan.quantity, context);
          } else {
            const granted = await boosterManager.addCardToCollection(
              [plan.card],
              plan.quantity,
              context
            );
            grantedCards.push(plan.card);
            grantedNewKeys.push(...granted.newKeys);
          }
        }

        await context.put(
          STORES.USER_STATE,
          { claimed: [...current.claimed, step.id] },
          USER_STATE_KEYS.LEVEL_REWARDS
        );
      }
    );

    // Announcements, once the commit is done.
    const kinds = new Set(plans.map((plan) => plan.kind));
    if (kinds.has(DAILY_REWARD_KINDS.SPARKS)) {
      await sparksManager.publishBalance();
    }
    if (kinds.has(DAILY_REWARD_KINDS.RESOURCE) || kinds.has(DAILY_REWARD_KINDS.BUNDLE)) {
      eventBus.emit(EVENTS.MINING_UPDATED, { source: 'levelreward' });
    }
    if (kinds.has(DAILY_REWARD_KINDS.PEARL)) {
      eventBus.emit(EVENTS.PEARLS_UPDATED, { count: await enderPearlManager.getCount() });
    }
    if (kinds.has(DAILY_REWARD_KINDS.GOLDEN_PICKAXE)) {
      eventBus.emit(EVENTS.GOLDEN_PICKAXES_UPDATED, {
        count: await goldenPickaxeManager.getCount(),
      });
    }
    if (kinds.has(DAILY_REWARD_KINDS.BOOSTER)) {
      const sets = [
        ...new Set(
          plans
            .filter((plan) => plan.kind === DAILY_REWARD_KINDS.BOOSTER)
            .map((plan) => plan.setId)
        ),
      ];
      for (const setId of sets) await dateSyncManager.getRemainingBoosters(setId);
      dateSyncManager.emitQuotaUpdated(sets[0] ?? null);
    }
    if (grantedCards.length > 0) {
      eventBus.emit(EVENTS.CARDS_OBTAINED, {
        cards: grantedCards,
        newKeys: grantedNewKeys,
        source: 'levelreward',
      });
    }

    eventBus.emit(EVENTS.LEVEL_REWARDS_UPDATED, { stepId: step.id });
    this.log(`Level reward "${step.id}" claimed (level ${step.level}).`);

    return {
      stepId: step.id,
      level: step.level,
      cards: grantedCards,
      // Strip of the first random draw of the step, for the roulette of the popup.
      reel: plans.find((plan) => plan.reel)?.reel ?? null,
      rewards: plans,
    };
  }

  /** Forgets the in-memory caches (imported save, reset). */
  reset() {
    this.stages = [];
    this.loadPromise = null;
    this.frames = null;
  }
}

/** Shared instance used by the popup and the application bootstrap. */
export const levelRewardManager = new LevelRewardManager();

export default levelRewardManager;
