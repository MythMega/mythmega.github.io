/**
 * yearly-recap-intro.js - the opening sequence of the personal Block Recap.
 *
 * The page (`js/yearly-recap.js`) is already drawn behind the overlay: this module only tells one
 * statistic at a time - a picture, the question, then the number climbing from zero - and waits for
 * a click before the next one. It never reads nor writes a counter, so a wrong introduction can only
 * hide itself.
 *
 * The sequence is driven by promises, so a "Passer" press or the Escape key resolves the pending
 * wait, stops the climb and lets the reveal happen at once. `prefers-reduced-motion` and the
 * animation switch of the page are honoured by `animate: false`, which prints every value instead
 * of climbing to it.
 *
 * Clicks: a click during the climb finishes the number at once, a click on a finished step goes to
 * the next one. Enter and Space do the same from the keyboard.
 */

import i18n from './utils/I18n.js';

/** Time the previous step takes to leave, in milliseconds. */
const ENTER_MS = 200;

/** Time the closing title takes to land, in milliseconds. */
const LAND_MS = 640;

/** Pause between the question and the climb, in milliseconds. */
const QUESTION_MS = 240;

/** Duration of the climb from zero to the real value, in milliseconds. */
const COUNT_MS = 700;

/** Time the stage takes to leave, in milliseconds. */
const OUT_MS = 240;

/** Fade of the whole overlay at the end, in milliseconds. */
const REVEAL_MS = 360;

/** Accent of the closing title, and the fallback accent when a step gives none. */
const DEFAULT_ACCENT = '#ffcf6b';

/** The MineCards logo, shown on the closing title. */
const OUTRO_IMAGE = 'assets/icons/icon-192.png';

/**
 * Writes the text of an element, if the page carries it.
 *
 * @param {HTMLElement|null} element - Target element.
 * @param {string} text - Text to write.
 * @returns {void}
 */
function setText(element, text) {
  if (element) element.textContent = text;
}

/**
 * Tells the statistics of one personal recap, one click at a time.
 */
export class RecapIntro {
  /**
   * @param {HTMLElement|null} root - The overlay element (`[data-recap-intro]`).
   * @param {{format?: (value: number) => string}} [options] - Number formatter of the page.
   */
  constructor(root, { format = (value) => String(value) } = {}) {
    this.root = root ?? null;
    this.format = format;
    this.playing = false;
    this.skipped = false;
    this.animate = true;
    this.stepReady = false;
    this.fastForward = false;
    this.year = null;
    this.timers = new Set();
    this.waiters = new Set();
    this.nextResolve = null;
    this.frame = 0;

    this.stage = this.root?.querySelector('[data-recap-intro-stage]') ?? null;
    this.question = this.root?.querySelector('[data-recap-intro-question]') ?? null;
    this.value = this.root?.querySelector('[data-recap-intro-value]') ?? null;
    this.label = this.root?.querySelector('[data-recap-intro-label]') ?? null;
    this.next = this.root?.querySelector('[data-recap-intro-next]') ?? null;
    this.image = this.root?.querySelector('[data-recap-intro-image]') ?? null;
    this.progress = this.root?.querySelector('[data-recap-intro-progress]') ?? null;
    this.skipButton = this.root?.querySelector('[data-recap-intro-skip]') ?? null;

    if (this.image) {
      this.image.addEventListener('error', () => {
        this.image.hidden = true;
      });
    }

    this.handleKey = (event) => {
      if (event.key === 'Escape') {
        this.skip();
        return;
      }
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault();
        this.advance();
      }
    };
    this.handleClick = (event) => {
      if (event.target instanceof Element && event.target.closest('[data-recap-intro-skip]')) return;
      this.advance();
    };
    this.skipButton?.addEventListener('click', (event) => {
      event.stopPropagation();
      this.skip();
    });
  }

  /**
   * Plays the introduction.
   *
   * @param {Array<{question: string, label?: string, labelText?: string, value: number,
   *   image?: string, invert?: boolean, accent?: string}>} steps - Statistics, in order. `question`
   *   and `label` are translation keys, `labelText` a ready-made label that wins over `label`,
   *   `value` a plain number, `image` a path relative to the project, `invert` flips a dark icon,
   *   `accent` a CSS colour.
   * @param {{year?: number|null, animate?: boolean}} [options] - Closing year, and whether the
   *   values climb from zero.
   * @returns {Promise<void>} Resolves once the page is revealed (or when nothing can play).
   */
  async play(steps, { year = null, animate = true } = {}) {
    const list = Array.isArray(steps)
      ? steps.filter((step) => step && typeof step.question === 'string')
      : [];
    if (!this.root || this.playing || list.length === 0) return;

    this.playing = true;
    this.skipped = false;
    this.animate = animate !== false;
    this.year = Number.isInteger(year) ? year : null;

    this.root.hidden = false;
    // The overlay is the whole surface of the sequence: it takes the focus, so a keyboard reader
    // starts inside the dialog instead of on the page behind it.
    this.root.focus({ preventScroll: true });
    document.body.classList.add('recap-intro-open');
    document.addEventListener('keydown', this.handleKey);
    this.root.addEventListener('click', this.handleClick);

    // One frame at opacity 0, so the fade of `.is-open` is visible instead of skipped.
    await this.waitFrame();
    this.root.classList.add('is-open');
    await this.waitFrame();

    for (let index = 0; index < list.length; index += 1) {
      if (this.skipped) break;
      await this.showStep(list[index], index, list.length);
      if (this.skipped) break;
      await this.waitForNext();
      if (this.skipped) break;
      await this.hideStep();
    }
    if (!this.skipped) {
      await this.showOutro();
      if (!this.skipped) await this.waitForNext();
    }
    await this.hide();

    this.playing = false;
  }

  /**
   * Shows one statistic, makes it land, and counts to its value.
   *
   * @param {{question: string, label?: string, value: number, image?: string, accent?: string}} step
   *   - The statistic.
   * @param {number} index - Position of the step, from 0.
   * @param {number} total - Number of steps.
   * @returns {Promise<void>} Resolves once the value is on screen and the click is expected.
   */
  async showStep(step, index, total) {
    this.stepReady = false;
    this.fastForward = false;
    this.stage?.classList.remove('is-in', 'is-ready', 'is-out', 'is-outro', 'is-burst');
    this.root?.style.setProperty('--intro-accent', step.accent || DEFAULT_ACCENT);
    setText(this.question, i18n.t(step.question));
    setText(this.label, step.labelText || (step.label ? i18n.t(step.label) : ''));
    setText(this.value, this.format(0));
    setText(this.next, i18n.t('recap.intro.next'));
    this.setImage(step);
    if (this.progress) this.progress.style.width = `${Math.round(((index + 1) / total) * 100)}%`;

    // One frame at the hidden state, then the impact.
    await this.wait(ENTER_MS);
    if (this.skipped) return;
    this.stage?.classList.add('is-in', 'is-burst');
    await this.wait(QUESTION_MS);
    if (this.skipped) return;

    if (this.animate) await this.countTo(step.value);
    else setText(this.value, this.format(step.value));
    if (this.skipped) return;

    this.stage?.classList.remove('is-burst');
    this.stepReady = true;
    this.stage?.classList.add('is-ready');
  }

  /**
   * Lets one finished step leave, with a short push forward.
   *
   * @returns {Promise<void>} Resolves once the stage is empty again.
   */
  async hideStep() {
    this.stepReady = false;
    this.stage?.classList.remove('is-ready');
    this.stage?.classList.add('is-out');
    await this.wait(OUT_MS);
    this.stage?.classList.remove('is-in', 'is-out');
  }

  /**
   * Closes the sequence on the year of the recap.
   *
   * @returns {Promise<void>} Resolves once the closing title is on screen.
   */
  async showOutro() {
    this.stepReady = false;
    this.fastForward = false;
    this.stage?.classList.remove('is-in', 'is-ready', 'is-out', 'is-burst');
    this.root?.style.setProperty('--intro-accent', DEFAULT_ACCENT);
    setText(this.question, '');
    setText(this.label, i18n.t('recap.intro.outro'));
    setText(this.value, this.year === null ? '' : String(this.year));
    setText(this.next, i18n.t('recap.intro.reveal'));
    this.setImage({ image: OUTRO_IMAGE });
    if (this.progress) this.progress.style.width = '100%';
    await this.wait(ENTER_MS);
    if (this.skipped) return;
    this.stage?.classList.add('is-in', 'is-outro', 'is-burst');
    await this.wait(LAND_MS);
    this.stage?.classList.remove('is-burst');
    this.stepReady = true;
    this.stage?.classList.add('is-ready');
  }

  /**
   * Writes the picture of one step, or clears it.
   *
   * @param {{image?: string, invert?: boolean}|null} step - The step, or null to clear.
   * @returns {void}
   */
  setImage(step) {
    if (!this.image) return;
    const path = typeof step?.image === 'string' ? step.image : '';
    this.image.classList.toggle('is-inverted', step?.invert === true);
    if (path === '') {
      this.image.hidden = true;
      this.image.removeAttribute('src');
      return;
    }
    const source = i18n.resolveImagePath(path);
    if (this.image.getAttribute('src') !== source) this.image.src = source;
    this.image.hidden = false;
  }

  /**
   * Fades the overlay out and releases the page.
   *
   * @returns {Promise<void>} Resolves once the overlay is hidden.
   */
  async hide() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.root?.classList.remove('is-open');
    await this.wait(REVEAL_MS);
    if (this.root) this.root.hidden = true;
    this.stage?.classList.remove('is-in', 'is-out', 'is-outro', 'is-ready', 'is-burst');
    if (this.progress) this.progress.style.width = '0%';
    document.body.classList.remove('recap-intro-open');
    document.removeEventListener('keydown', this.handleKey);
    this.root?.removeEventListener('click', this.handleClick);
  }

  /**
   * Goes to the end of the sequence at once.
   *
   * @returns {void}
   */
  skip() {
    if (!this.playing) return;
    this.skipped = true;
    // The climb is not cancelled: its next frame writes the final value and resolves, so the step
    // waiting on it always ends. Cancelling here would leave that promise pending, and the page
    // would stay behind the overlay.
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    for (const resolve of this.waiters) resolve();
    this.waiters.clear();
    this.releaseNext();
  }

  /**
   * Answers a click or a key press: finishes the number, or moves to the next step.
   *
   * @returns {void}
   */
  advance() {
    if (!this.playing || this.skipped) return;
    // Mid-climb, the first click lands the number at once; the next one turns the page.
    if (!this.stepReady) {
      this.fastForward = true;
      return;
    }
    this.releaseNext();
  }

  /**
   * Resolves the wait between two steps, if the sequence is waiting on one.
   *
   * @returns {void}
   */
  releaseNext() {
    const resolve = this.nextResolve;
    this.nextResolve = null;
    resolve?.();
  }

  /**
   * Waits for a click (or Enter, Space, Escape).
   *
   * @returns {Promise<void>} Resolves when the reader asks for the next step.
   */
  waitForNext() {
    if (this.skipped) return Promise.resolve();
    return new Promise((resolve) => {
      this.nextResolve = resolve;
    });
  }

  /**
   * Climbs from zero to one value.
   *
   * @param {number} target - Value to reach.
   * @returns {Promise<void>} Resolves when the value is reached (or fast-forwarded).
   */
  countTo(target) {
    const end = Math.max(0, Math.trunc(Number(target) || 0));
    const start = performance.now();
    return new Promise((resolve) => {
      const tick = (now) => {
        if (this.skipped || this.fastForward) {
          setText(this.value, this.format(end));
          resolve();
          return;
        }
        const progress = Math.min(1, (now - start) / COUNT_MS);
        const eased = 1 - (1 - progress) ** 3;
        setText(this.value, this.format(Math.round(end * eased)));
        if (progress < 1) {
          this.frame = requestAnimationFrame(tick);
          return;
        }
        this.frame = 0;
        resolve();
      };
      this.frame = requestAnimationFrame(tick);
    });
  }

  /**
   * Waits one animation frame.
   *
   * @returns {Promise<void>} Resolves on the next frame.
   */
  waitFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  /**
   * Waits one delay, or returns at once when the sequence was skipped.
   *
   * @param {number} delay - Delay in milliseconds.
   * @returns {Promise<void>} Resolves after the delay (or on skip).
   */
  wait(delay) {
    if (this.skipped) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        this.waiters.delete(resolve);
        resolve();
      }, delay);
      this.timers.add(timer);
      this.waiters.add(resolve);
    });
  }
}

export default RecapIntro;
