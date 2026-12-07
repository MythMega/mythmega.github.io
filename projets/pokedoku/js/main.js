import { loadDataset } from './data/dataset.js';
import { loadLevels } from './business/modes.js';
import { loadCriteria } from './data/criteria.js';
import { createI18n, detectLanguage } from '../translation/index.js';
import { createApp } from './view/app.js';
import { el } from './view/dom.js';
import { createInstallPrompt } from './view/install.js';
import { initStarfield } from './view/stars.js';
import { createTheme } from './view/theme.js';

const loader = document.getElementById('loader');

function hideLoader() {
  if (!loader) return;
  loader.classList.add('is-hidden');
  window.setTimeout(() => loader.remove(), 420);
}

function showLoadError(i18n) {
  if (!loader) return;
  loader.classList.remove('is-hidden');
  loader.replaceChildren(
    el('div', { class: 'loader-grid', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i'), el('i')]),
    el('p', { class: 'loader-error', text: i18n.t('error.load') }),
    el('button', {
      class: 'btn btn--primary',
      type: 'button',
      text: i18n.t('common.retry'),
      on: { click: () => window.location.reload() }
    })
  );
}

// The offline cache is filled from what this visit really loaded, so it cannot drift from the files.
async function warmCache(dataset) {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('./sw.js');
    await document.fonts.load('16px "Press Start 2P"');
    const worker = (await navigator.serviceWorker.ready).active;
    if (!worker) return;

    const urls = [
      new URL('index.html', window.location.href).href,
      ...performance.getEntriesByType('resource').map((entry) => entry.name),
      ...dataset.types.map((type) => new URL(type.icon, window.location.href).href)
    ].filter((url) => /^https?:/.test(url));

    worker.postMessage({ cache: [...new Set(urls)] });
  } catch (error) {
    console.warn(error);
  }
}

async function boot() {
  const i18n = createI18n(detectLanguage());
  const theme = createTheme();

  initStarfield(document.getElementById('starfield'));
  i18n.apply(document);

  try {
    const [dataset, levels, criteria] = await Promise.all([
      loadDataset('./dataset/'),
      loadLevels('./settings/levels.json'),
      loadCriteria('./settings/criteria.json')
    ]);
    const app = createApp({ dataset, i18n, theme, levels, criteria });
    app.init();

    const install = createInstallPrompt({ i18n });
    i18n.onChange(() => install.refresh());

    hideLoader();
    warmCache(dataset);
  } catch (error) {
    console.error(error);
    showLoadError(i18n);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
