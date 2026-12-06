/**
 * SocialTrophyPopup - the sheet of a trophy a followed player pinned on their card.
 *
 * The friend could only pin a trophy they earned, so their side is settled; ours is read from the
 * local catalogue, with the requirement, our progress bar and a comparison of the two accounts. The
 * body and the medal are drawn by `components/TrophyDetail.js`, the way the trophies page does, so a
 * trophy reads the same in both places.
 *
 * Built on the shared `Modal` base: `Escape`, a backdrop click and the close button dismiss it, the
 * focus enters it and comes back to the tile that opened it, and `Tab` stays inside. The sheet
 * describes one friend and one trophy, so the markup is created per opening and thrown away once
 * the dialog closes.
 */

import i18n from '../../utils/I18n.js';
import { percentLabel } from '../../utils/Percent.js';
import TrophyDetail from './TrophyDetail.js';
import Modal from './Modal.js';

export class SocialTrophyPopup extends Modal {
  /** The markup belongs to the opened friend and trophy, so it is rebuilt on every opening. */
  constructor() {
    super('SocialTrophyPopup');
  }

  /**
   * Opens the sheet of one favourite trophy.
   *
   * @param {object|null|undefined} trophy - Trophy state, as the catalogue of `TrophyManager` holds.
   * @param {object} [options] - Opening options.
   * @param {string} [options.owner=''] - Display name of the friend who pinned it (the anonymous
   *   name when the profile carries none).
   * @returns {void}
   */
  open(trophy, { owner = '' } = {}) {
    if (!trophy || this.isOpen()) return;

    const { dialog } = this.buildShell({
      dialogClassName: 'modal__dialog--wide',
      dataset: { socialTrophyDetail: '' },
      labelledBy: 'social-trophy-detail-title',
    });

    const title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'social-trophy-detail-title';
    title.textContent = TrophyDetail.trophyTitle(trophy);

    const body = document.createElement('div');
    body.className = 'modal__body';
    const ownerLine = document.createElement('p');
    ownerLine.className = 'social__compare-owner';
    ownerLine.textContent = i18n.t('social.favorite.trophy.owner', {
      name: owner !== '' ? owner : i18n.t('profile.anonymous'),
    });
    body.append(ownerLine, TrophyDetail.buildDetailBody(trophy), this.buildComparison(trophy));

    const actions = document.createElement('div');
    actions.className = 'modal__actions';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn btn--primary';
    close.dataset.socialTrophyClose = '';
    close.textContent = i18n.t('social.detail.close');
    actions.appendChild(close);

    dialog.append(title, body, actions);
    close.addEventListener('click', () => this.handleDismiss());
    super.open({ initialFocus: close });
  }

  /**
   * Throws the markup away: it described the friend that was opened.
   *
   * The base has already hidden the overlay and taken it off the stack when this runs.
   *
   * @returns {void}
   */
  handleClose() {
    this.dispose();
  }

  /**
   * Builds the comparison of the two accounts: the friend earned it, the viewer may not have yet.
   *
   * @param {object} trophy - Trophy state of the viewer, from the local catalogue.
   * @returns {HTMLElement} The comparison block.
   */
  buildComparison(trophy) {
    const comparison = document.createElement('section');
    comparison.className = 'social__compare-block';

    const heading = document.createElement('h3');
    heading.className = 'social__favorites-title';
    heading.textContent = i18n.t('social.favorite.trophy.compare');
    comparison.appendChild(heading);

    const rows = document.createElement('dl');
    rows.className = 'card-modal__details';
    rows.appendChild(TrophyDetail.buildDetailRow(
      i18n.t('social.favorite.trophy.friend'),
      i18n.t('trophy.unlocked')
    ));
    rows.appendChild(TrophyDetail.buildDetailRow(
      i18n.t('social.favorite.trophy.you'),
      trophy.unlocked
        ? i18n.t('trophy.unlocked')
        : i18n.t('percent.value', { percent: percentLabel(trophy.progress ?? 0) })
    ));
    comparison.appendChild(rows);
    return comparison;
  }
}

export default SocialTrophyPopup;
