/**
 * AppMenu - Floating right-side menu that replaced the "Info" destination of the bottom bar.
 *
 * The bottom button is a plain toggle; this component owns its open state, closes the panel on an
 * outside click, Escape or a destination click, and keeps `aria-expanded` in sync. Navigation
 * itself stays with `SpaRouter`, because every entry carries `data-nav-target`.
 */

import eventBus, { EVENTS } from '../../utils/EventBus.js';
import i18n from '../../utils/I18n.js';
import { API_ENV_TEST, getApiEnvironment } from '../../utils/ApiEnvironment.js';
import yearlyRecapManager from '../../business/YearlyRecapManager.js';
import trophyManager from '../../business/TrophyManager.js';

export class AppMenu {
  /**
   * @param {ParentNode} [root=document] - Subtree scanned for the menu markup.
   */
  constructor(root = document) {
    this.root = root;
    this.toggle = root.querySelector('[data-app-menu-toggle]');
    this.menu = root.querySelector('[data-app-menu]');
    this.items = this.menu
      ? [...this.menu.querySelectorAll('[data-nav-target]')]
      : [];
    this.recapEntry = this.menu?.querySelector('[data-yearly-recap]') ?? null;
    this.recapLabel = this.menu?.querySelector('[data-yearly-recap-label]') ?? null;
    this.recapDot = this.menu?.querySelector('[data-yearly-recap-dot]') ?? null;
    this.clock = this.menu?.querySelector('[data-app-menu-clock]') ?? null;
    this.clockTime = this.menu?.querySelector('[data-app-menu-clock-time]') ?? null;
    this.clockSeconds = this.menu?.querySelector('[data-app-menu-clock-seconds]') ?? null;
    this.isOpen = false;
    this.isInitialized = false;
  }

  /**
   * Binds the menu and its global listeners.
   *
   * @returns {void}
   */
  init() {
    if (this.isInitialized) return;
    if (!this.toggle || !this.menu) {
      console.warn('[AppMenu] The floating menu is missing from index.html.');
      return;
    }
    this.isInitialized = true;

    this.toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      this.setOpen(!this.isOpen);
    });
    this.items.forEach((item) => {
      item.addEventListener('click', () => this.setOpen(false));
    });
    this.menu.addEventListener('click', (event) => event.stopPropagation());
    document.addEventListener('click', () => this.setOpen(false));
    window.addEventListener('resize', () => {
      if (this.isOpen) this.positionMenu();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.isOpen) {
        this.setOpen(false);
        this.toggle.focus();
      }
    });
    eventBus.on(EVENTS.CLOCK_TICK, (payload) => this.renderClock(payload));
    eventBus.on(EVENTS.VIEW_CHANGED, () => this.setOpen(false));
    this.applyTestTitle();
    // The yearly recap is a seasonal destination: the entry is revealed from the window declared
    // in `settings/config.json`, and its label carries the year the window belongs to.
    void this.syncYearlyRecap();
  }

  /**
   * Marks the menu title when `settings/config.json` runs on the test database (`"env": "test"`).
   *
   * The title is translated through `data-i18n`, so the KEY is swapped instead of the text: a
   * language switch retranslates it and the marker stays.
   *
   * @returns {void}
   */
  applyTestTitle() {
    const title = this.menu?.querySelector('.app-menu__title');
    if (!title || getApiEnvironment() !== API_ENV_TEST) return;
    title.setAttribute('data-i18n', 'menu.title.test');
    title.textContent = i18n.t('menu.title.test');
  }

  /**
   * Reveals the yearly recap entry from the real window or its preview.
   *
   * The page is a static page of its own (`blockyrecap.html`), so the row is an anchor and needs no
   * router destination. The clock falls back to the local one: the menu is built before the trusted
   * clock lands, and a seasonal link is not a reset that has to be guarded. During the preview the
   * label says how many days remain before the data opens; the page itself still has no data then.
   *
   * @returns {Promise<void>} Resolves once the row is in its state (a failed read keeps it hidden).
   */
  async syncYearlyRecap() {
    if (!this.recapEntry) return;
    const { open, preview } = await yearlyRecapManager.getSeasonNow(Date.now());
    const active = open ?? preview;
    this.recapEntry.hidden = !active;
    await updateYearlyRecapBadge(this.recapDot, open);
    if (!active || !this.recapLabel) return;
    this.recapLabel.textContent = open
      ? i18n.t('nav.recap', { year: open.year })
      : i18n.t('nav.recap.preview', { year: preview.year, days: preview.daysLeft });
  }

  /**
   * Opens or closes the panel.
   *
   * @param {boolean} open - Requested state.
   * @returns {void}
   */
  setOpen(open) {
    if (!this.toggle || !this.menu) return;
    this.isOpen = Boolean(open);
    this.menu.hidden = !this.isOpen;
    this.toggle.setAttribute('aria-expanded', String(this.isOpen));
    this.toggle.classList.toggle('is-active', this.isOpen);
    if (this.isOpen) {
      this.positionMenu();
      void this.syncYearlyRecap();
      window.requestAnimationFrame(() => this.items[0]?.focus());
    }
  }

  /**
   * Anchors the panel on the real position of its button.
   *
   * The bottom bar stretches across the whole window, so a fixed `right` would leave the menu at
   * the far edge of a wide screen while its button sits much closer to the centre. The right edge
   * follows the button instead, and the small pointer is moved to the button centre.
   *
   * @returns {void}
   */
  positionMenu() {
    if (!this.toggle || !this.menu) return;
    const button = this.toggle.getBoundingClientRect();
    const viewportGap = 8;
    const menuWidth = this.menu.offsetWidth || 240;
    const right = Math.min(
      Math.max(viewportGap, window.innerWidth - button.right),
      Math.max(viewportGap, window.innerWidth - menuWidth - viewportGap)
    );
    this.menu.style.right = `${right}px`;

    const panel = this.menu.getBoundingClientRect();
    const pointerRight = Math.min(
      panel.width - 18,
      Math.max(18, panel.right - (button.left + button.width / 2) - 6)
    );
    this.menu.style.setProperty('--app-menu-arrow-right', `${pointerRight}px`);
  }

  /**
   * Mirrors the trusted UTC clock of the header in the menu.
   *
   * The menu never runs a timer: it follows the same `CLOCK_TICK` as the header, so both always
   * show the same time. The element is plain text, not a button.
   *
   * @param {{utc?: Date, formatted?: string}|null} payload - `CLOCK_TICK` payload.
   * @returns {void}
   */
  renderClock(payload) {
    if (!this.clock) return;
    const formatted = typeof payload?.formatted === 'string' ? payload.formatted : '';
    const valid = /^\d{2}:\d{2}:\d{2}$/.test(formatted);
    if (this.clockTime) this.clockTime.textContent = valid ? formatted.slice(0, 5) : '--:--';
    if (this.clockSeconds) this.clockSeconds.textContent = valid ? formatted.slice(5) : ':--';
    if (valid && payload.utc instanceof Date) {
      this.clock.setAttribute('datetime', payload.utc.toISOString());
    } else {
      this.clock.removeAttribute('datetime');
    }
  }
}

/**
 * Lights the dot of the yearly recap entry when the open year's trophy is still obtainable.
 *
 * The Blocky Recap trophy of `data/trophies/yearly.json` for the open year is obtainable only
 * while its window is open: the entry leaves the menu right after (from 1 January), so there is no
 * row left for a dot. The function reads the two sources `TrophyManager.buildYearlyTrophies`
 * reads too (the opened years of the save and the yearly catalogue), so the dot can never promise
 * a trophy that does not exist or that the player already earned.
 *
 * @param {HTMLElement|null} dot - The dot element (`[data-yearly-recap-dot]`).
 * @param {{year: number}|null} open - Open window, or null outside the season.
 * @returns {Promise<void>} Resolves once the dot is in its state (a failed read keeps it hidden).
 */
async function updateYearlyRecapBadge(dot, open) {
  if (!dot) return;
  let claimable = false;
  const year = Number.isInteger(open?.year) ? open.year : null;
  if (year !== null) {
    try {
      const [state, catalog] = await Promise.all([
        yearlyRecapManager.readState(),
        trophyManager.loadCatalog(),
      ]);
      const declared = (Array.isArray(catalog?.yearly) ? catalog.yearly : [])
        .some((entry) => Number(entry?.Year) === year);
      claimable = declared && !state.openedYears.includes(year);
    } catch (error) {
      console.warn('[AppMenu] The yearly recap badge could not be checked.', error);
    }
  }
  dot.hidden = !claimable;
}

export default AppMenu;
