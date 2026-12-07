import { el } from './dom.js';

const DISMISS_KEY = 'pokedoku.install.dismissed';
const DISMISS_DAYS = 30;
const CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" fill="none" stroke="currentColor" stroke-width="3"/></svg>';

// Chromium fires beforeinstallprompt once the app is installable; we keep it to ask in our own words.
let captured = null;
let notify = null;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  captured = event;
  notify?.();
});

function dismissedRecently() {
  try {
    return Date.now() - Number(localStorage.getItem(DISMISS_KEY) || 0) < DISMISS_DAYS * 86400000;
  } catch (error) {
    return false;
  }
}

function dismiss() {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch (error) {
    /* storage can be blocked */
  }
}

export function createInstallPrompt({ i18n }) {
  const title = el('span', { class: 'install-title' });
  const sub = el('span', { class: 'install-sub' });
  const cta = el('button', { class: 'btn btn--primary install-cta', type: 'button' });
  const close = el('button', { class: 'icon-btn install-close', type: 'button', html: CLOSE_ICON });
  const banner = el('div', { class: 'install-banner', hidden: true },
    el('p', { class: 'install-text' }, title, sub), cta, close);

  const anchor = document.querySelector('.menu-rule');
  if (anchor) anchor.after(banner);
  else document.querySelector('.screen--menu')?.append(banner);

  function refresh() {
    title.textContent = i18n.t('install.title');
    sub.textContent = i18n.t('install.sub');
    cta.textContent = i18n.t('install.cta');
    close.setAttribute('aria-label', i18n.t('install.close'));
    close.setAttribute('title', i18n.t('install.close'));
  }

  function show() {
    if (captured && !dismissedRecently()) banner.hidden = false;
  }

  async function install() {
    if (!captured) return;
    const event = captured;
    captured = null;
    banner.hidden = true;
    event.prompt();
    const choice = await event.userChoice.catch(() => null);
    if (choice?.outcome !== 'accepted') dismiss();
  }

  cta.addEventListener('click', install);
  close.addEventListener('click', () => {
    banner.hidden = true;
    dismiss();
  });
  window.addEventListener('appinstalled', () => {
    captured = null;
    banner.hidden = true;
  });

  notify = show;
  refresh();
  show();

  return { refresh };
}
