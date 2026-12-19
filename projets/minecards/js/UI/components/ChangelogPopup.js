/**
 * ChangelogPopup - "What's new" dialog, shown once per version at startup.
 *
 * Reference: `settings/changelog.json`, `js/business/ChangelogManager.js`.
 *
 * It opens on the notes of the NEWEST release, and its two arrows walk back and forth through the
 * history; the settings screen keeps the whole list, which the "full changelog" button opens. The
 * dialog is built like `SetAnnouncementPopup`: the
 * shared `.modal` styles, appended to `<body>` so it can open over any view, and dismissed by the
 * backdrop, `Escape`, the close cross, `OK` or the "full changelog" button.
 *
 * The decision to show it belongs to the application (`js/app.js`): this component never reads the
 * save, and never writes the "announced" marker.
 */

import i18n from '../../utils/I18n.js';
import { formatChangelogAge } from '../../utils/ChangelogDate.js';
import Modal from './Modal.js';

/** Kinds of note the game can translate; anything else falls back to the label of the file. */
const CHANGELOG_TYPES = ['feature', 'fix', 'hotfix', 'qol', 'info'];

export class ChangelogPopup extends Modal {
  constructor() {
    super('ChangelogPopup');
    /** @type {HTMLButtonElement|null} Close cross. */
    this.closeButton = null;
    /** @type {HTMLButtonElement|null} "Full changelog" button. */
    this.moreButton = null;
    /** @type {HTMLButtonElement|null} "OK" button. */
    this.okButton = null;
    /** @type {HTMLUListElement|null} List of the notes of the announced version. */
    this.notesElement = null;
    /** @type {HTMLElement|null} Folded patch updates of the announced version. */
    this.patchesElement = null;
    /** @type {HTMLParagraphElement|null} Badge above the title. */
    this.badgeElement = null;
    /** @type {HTMLElement|null} Release day and its age, under the title. */
    this.dateElement = null;
    /** @type {HTMLHeadingElement|null} Title (the version). */
    this.titleElement = null;
    /** @type {HTMLParagraphElement|null} Sentence under the title. */
    this.introElement = null;
    /** @type {(() => void)|null} Called when the player asks for the full changelog. */
    this.onOpenChangelog = null;
    /** @type {object[]} Releases the arrows walk through, newest first. */
    this.versions = [];
    /** @type {number} Index of the release on screen in `versions`. */
    this.index = 0;
    /** @type {HTMLButtonElement|null} Arrow to the release before (older). */
    this.prevButton = null;
    /** @type {HTMLButtonElement|null} Arrow to the release after (newer). */
    this.nextButton = null;
    /** @type {HTMLElement|null} Row holding the two arrows, hidden when the history is one release. */
    this.navElement = null;
    /** @type {Promise<void>|null} Resolved when the dialog closes. */
    this.resolved = null;
    /** @type {(() => void)|null} Resolver of `resolved`. */
    this.resolveOpen = null;
    /** @type {boolean} True when the dialog is closing to open the full changelog. */
    this.openFullChangelog = false;
  }

  /**
   * Shows the notes of one version and resolves once the dialog is dismissed.
   *
   * The callback of the "full changelog" button runs AFTER the dialog closed, so the settings
   * screen it opens is not covered by the dialog that asked for it.
   *
   * @param {{id?: number, version: string, title: Record<string, string>, notes: Array<object>}}
   *   version - Release to open (the newest one at startup).
   * @param {object} [options] - Behaviour options.
   * @param {object[]} [options.versions=[]] - The whole history, newest first: the two arrows walk
   *   through it. A single (or missing) history simply hides them.
   * @param {(() => void)|null} [options.onOpenChangelog] - Action of the "full changelog" button.
   * @returns {Promise<void>} Resolves once the dialog closed.
   */
  show(version, { versions = [], onOpenChangelog = null } = {}) {
    if (!version || typeof version.version !== 'string' || version.version === '') {
      return Promise.resolve();
    }

    this.ensureMarkup();
    this.onOpenChangelog = typeof onOpenChangelog === 'function' ? onOpenChangelog : null;
    const history = (Array.isArray(versions) ? versions : []).filter(
      (entry) => entry && typeof entry.version === 'string' && entry.version !== ''
    );
    this.versions = history.length > 0 ? history : [version];
    const start = this.versions.findIndex((entry) => entry.id === version.id);
    this.index = start < 0 ? 0 : start;

    this.render(this.versions[this.index]);
    this.open({ initialFocus: this.okButton });

    if (!this.resolved) {
      this.resolved = new Promise((resolve) => {
        this.resolveOpen = resolve;
      });
    }
    return this.resolved;
  }

  /**
   * Closes the dialog and, when asked, runs the action of the "full changelog" button.
   *
   * @param {object} [options] - Close options.
   * @param {boolean} [options.openChangelog=false] - Opens the full changelog after closing.
   * @returns {void}
   */
  close({ openChangelog = false } = {}) {
    if (!this.isOpen()) return;
    this.openFullChangelog = openChangelog;
    super.close();
  }

  /**
   * Settles the promise of `show()`, then runs the action of the caller when the full changelog
   * was asked for. The callback runs after the dialog is hidden, so the screen it opens is not
   * covered by the dialog that asked for it.
   *
   * @returns {void}
   */
  handleClose() {
    const resolve = this.resolveOpen;
    const callback = this.openFullChangelog ? this.onOpenChangelog : null;
    this.openFullChangelog = false;
    this.resolveOpen = null;
    this.resolved = null;
    this.onOpenChangelog = null;

    if (resolve) resolve();
    if (callback) callback();
  }

  /**
   * Creates the overlay once.
   *
   * `hidden` is toggled rather than the element being removed, so `UiSounds` keeps observing one
   * modal and plays its usual open/close sounds.
   *
   * @returns {void}
   */
  ensureMarkup() {
    if (this.root) return;

    const { dialog } = this.buildShell({
      className: 'changelog-popup',
      dialogClassName: 'changelog-popup__dialog',
      labelledBy: 'changelog-popup-title',
    });

    const closeButton = this.buildCloseButton();

    const badge = document.createElement('p');
    badge.className = 'changelog-popup__badge';

    const title = document.createElement('h2');
    title.className = 'modal__title changelog-popup__title';
    title.id = 'changelog-popup-title';
    // Sliding rewrites this line: without a live region a screen reader would hear nothing when the
    // player presses an arrow, and the version is the whole point of the two buttons.
    title.setAttribute('aria-live', 'polite');
    title.setAttribute('aria-atomic', 'true');

    const date = document.createElement('p');
    date.className = 'changelog-popup__date';
    date.hidden = true;

    const intro = document.createElement('p');
    intro.className = 'changelog-popup__intro';

    const notes = document.createElement('ul');
    notes.className = 'changelog__notes changelog-popup__notes';

    const patches = document.createElement('div');
    patches.className = 'changelog-popup__patches';
    patches.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'modal__actions';

    const moreButton = document.createElement('button');
    moreButton.type = 'button';
    moreButton.className = 'btn btn--ghost';
    moreButton.addEventListener('click', () => this.close({ openChangelog: true }));

    const okButton = document.createElement('button');
    okButton.type = 'button';
    okButton.className = 'btn btn--primary';
    okButton.addEventListener('click', () => this.close());

    actions.append(moreButton, okButton);

    // The slide: ◄ walks back through the releases, ► walks forward. Both are hidden when the file
    // holds a single version, and the one at the end of the walk is disabled.
    const nav = document.createElement('div');
    nav.className = 'changelog-popup__nav';
    const prevButton = this.buildArrow('◄', () => this.slide(1));
    const nextButton = this.buildArrow('►', () => this.slide(-1));
    nav.append(prevButton, nextButton);

    dialog.append(closeButton, badge, title, date, intro, notes, patches, nav, actions);

    this.closeButton = closeButton;
    this.prevButton = prevButton;
    this.nextButton = nextButton;
    this.navElement = nav;
    this.moreButton = moreButton;
    this.okButton = okButton;
    this.notesElement = notes;
    this.patchesElement = patches;
    this.badgeElement = badge;
    this.titleElement = title;
    this.dateElement = date;
    this.introElement = intro;
  }

  /**
   * Builds one arrow of the slide.
   *
   * @param {string} chevron - Glyph of the arrow.
   * @param {() => void} onClick - Action on a click.
   * @returns {HTMLButtonElement} The button; `render()` writes its label.
   */
  buildArrow(chevron, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'changelog-popup__arrow';
    button.textContent = chevron;
    button.addEventListener('click', onClick);
    return button;
  }

  /**
   * Moves one release back or forth and repaints the dialog.
   *
   * The history is newest first, so `+1` is the release BEFORE the one on screen: that is what the
   * ◄ arrow promises, and ► is its mirror. Nothing happens past either end, where the arrow is
   * disabled.
   *
   * @param {number} step - Offset in `versions`.
   * @returns {void}
   */
  slide(step) {
    const index = this.index + step;
    if (index < 0 || index >= this.versions.length) return;

    this.index = index;
    this.render(this.versions[index]);
    this.notesElement.scrollTop = 0;
    // A disabled arrow cannot keep the focus: hand it to the one that still works.
    if (this.versions.length > 1) {
      if (this.prevButton.disabled) this.nextButton.focus();
      else if (this.nextButton.disabled) this.prevButton.focus();
    }
  }

  /**
   * Enables the arrows that can still move, and hides both when the history holds one release.
   *
   * @returns {void}
   */
  syncNavigation() {
    if (!this.navElement || !this.prevButton || !this.nextButton) return;
    // The whole row goes away with a single release: hiding the two buttons alone would leave an
    // empty band (its margin) between the notes and the actions.
    const many = this.versions.length > 1;
    this.navElement.hidden = !many;
    this.prevButton.disabled = this.index >= this.versions.length - 1;
    this.nextButton.disabled = this.index <= 0;
  }

  /**
   * Writes one version into the dialog.
   *
   * The labels are rewritten on every opening: the interface language may have changed since the
   * last time, and the notes themselves are picked per language with a fallback chain.
   *
   * @param {{version: string, date: string|null, title: Record<string, string>,
   *   notes: Array<object>}} version - Version to announce.
   * @returns {void}
   */
  render(version) {
    if (!this.root) return;

    const title =
      version.title?.[i18n.getLang()] ??
      version.title?.[i18n.defaultLang] ??
      Object.values(version.title ?? {})[0] ??
      '';
    this.badgeElement.textContent = i18n.t('changelogpopup.badge');
    this.titleElement.textContent = i18n.t('changelogpopup.title', { version: version.version });
    if (title !== '') this.titleElement.textContent += ` · ${title}`;

    const date = typeof version.date === 'string' ? version.date : '';
    this.dateElement.textContent =
      date === ''
        ? ''
        : `${i18n.formatUtcDay(date, 'short')} · ${formatChangelogAge(
            date,
            (key, params) => i18n.t(key, params)
          )}`;
    this.dateElement.hidden = date === '';

    this.introElement.textContent = i18n.t('changelogpopup.intro');
    this.moreButton.textContent = i18n.t('changelogpopup.more');
    this.okButton.textContent = i18n.t('changelogpopup.close');
    this.closeButton.setAttribute('aria-label', i18n.t('changelogpopup.dismiss'));
    this.prevButton?.setAttribute('aria-label', i18n.t('changelogpopup.prev'));
    this.nextButton?.setAttribute('aria-label', i18n.t('changelogpopup.next'));
    this.syncNavigation();

    const notes = Array.isArray(version.notes) ? version.notes : [];
    this.notesElement.hidden = notes.length === 0;
    this.notesElement.replaceChildren(...notes.map((note) => this.buildNote(note)));

    const patches = Array.isArray(version.patches) ? version.patches : [];
    if (this.patchesElement) {
      this.patchesElement.hidden = patches.length === 0;
      this.patchesElement.replaceChildren(
        ...patches.map((patch) => this.buildPatch(version, patch))
      );
    }
  }

  /**
   * Builds one folded patch update of the announced version.
   *
   * @param {{version: string}} version - Owning version.
   * @param {{index: number, date: string|null, changes: Array<{important: boolean,
   *   text: Record<string, string>}>}} patch - Patch update.
   * @returns {HTMLElement} The nested `<details>`, closed by default.
   */
  buildPatch(version, patch) {
    const block = document.createElement('details');
    block.className = 'changelog__patch';
    const summary = document.createElement('summary');
    summary.className = 'changelog__summary changelog__summary--patch';
    summary.textContent = `${version.version} Patch #${patch.index}`;
    const date = typeof patch.date === 'string' ? patch.date : '';
    if (date !== '') {
      const meta = document.createElement('span');
      meta.className = 'changelog__date';
      meta.textContent = `${i18n.formatUtcDay(date, 'short')} · ${formatChangelogAge(
        date,
        (key, params) => i18n.t(key, params)
      )}`;
      summary.append(meta);
    }
    block.append(summary);
    const lang = i18n.getLang();
    const list = document.createElement('ul');
    list.className = 'changelog__notes changelog__notes--patch';
    (Array.isArray(patch.changes) ? patch.changes : []).forEach((change) => {
      const item = document.createElement('li');
      item.className = 'changelog__note';
      item.dataset.type = 'patch';
      if (change.important) {
        item.classList.add('is-important');
        const star = document.createElement('span');
        star.className = 'changelog__star';
        star.setAttribute('role', 'img');
        star.setAttribute('aria-label', i18n.t('settings.changelog.important'));
        star.textContent = '★';
        item.appendChild(star);
      }
      const text = document.createElement('p');
      text.className = 'changelog__text';
      text.textContent =
        change.text?.[lang] ??
        change.text?.[i18n.defaultLang] ??
        Object.values(change.text ?? {})[0] ??
        '';
      item.appendChild(text);
      list.appendChild(item);
    });
    block.append(list);
    return block;
  }

  /**
   * Builds one note: its kind and its text in the card... interface language.
   *
   * The classes are the ones of the changelog of the settings screen, so the popup and the full
   * page read the same (and an important note keeps its star).
   *
   * @param {{type: string, label: string, important: boolean, text: Record<string, string>}} note -
   *   Note to draw.
   * @returns {HTMLElement} The list item.
   */
  buildNote(note) {
    const item = document.createElement('li');
    item.className = 'changelog__note';
    item.dataset.type = note.type;

    const badge = document.createElement('span');
    badge.className = 'changelog__badge';
    badge.textContent = CHANGELOG_TYPES.includes(note.type)
      ? i18n.t(`settings.changelog.type.${note.type}`)
      : note.label;

    if (note.important) {
      item.classList.add('is-important');
      const star = document.createElement('span');
      star.className = 'changelog__star';
      star.setAttribute('role', 'img');
      star.setAttribute('aria-label', i18n.t('settings.changelog.important'));
      star.textContent = '★';
      badge.append(star);
    }

    const lang = i18n.getLang();
    const text = document.createElement('p');
    text.className = 'changelog__text';
    text.textContent =
      note.text?.[lang] ??
      note.text?.[i18n.defaultLang] ??
      Object.values(note.text ?? {})[0] ??
      '';

    item.append(badge, text);
    return item;
  }
}

/** Shared instance used by the application bootstrap. */
export const changelogPopup = new ChangelogPopup();

export default changelogPopup;
