/**
 * Script principal de `settings.html` : thème, langue, URL du backend et
 * gestion du cache.
 */
import { initSite } from './bootstrap.js';
import { saveSettings } from '../data/settings-store.js';
import { applyTheme, currentTheme } from './theme.js';
import { setLang, currentLanguage, t, formatSize } from './i18n.js';
import { countCached, clearCache } from '../data/streamer-repository.js';
import {
  getConfiguredApiBaseUrl,
  setConfiguredApiBaseUrl,
  DEFAULT_API_BASE_URL,
} from '../data/api-config.js';
import { $, $$ } from './dom.js';
import { toast } from './toast.js';

async function main() {
  await initSite();

  /* --- Apparence --------------------------------------------------- */

  const themeButtons = $$('.theme-btn');
  themeButtons.forEach((button) => {
    button.addEventListener('click', () => {
      applyTheme(button.dataset.theme);
      saveSettings({ theme: button.dataset.theme });
      renderThemeButtons();
    });
  });

  /* --- Langue ------------------------------------------------------ */

  const langSelect = $('#langSelect');
  langSelect.value = currentLanguage();
  langSelect.addEventListener('change', async () => {
    const target = langSelect.value;
    if (target !== currentLanguage()) {
      await setLang(target);
      resetClearButton();
      await renderCacheStats();
    }
  });

  /* --- Backend (URL de l'API) -------------------------------------- */

  const apiInput = $('#apiUrlInput');
  apiInput.value = getConfiguredApiBaseUrl();
  apiInput.placeholder = DEFAULT_API_BASE_URL;

  apiInput.addEventListener('change', () => {
    setConfiguredApiBaseUrl(apiInput.value);
    apiInput.value = getConfiguredApiBaseUrl();
    toast(t('settings.apiUrlSaved'), { tone: 'is-good' });
  });

  /* --- Cache ------------------------------------------------------- */

  const clearBtn = $('#clearCacheBtn');
  clearBtn.addEventListener('click', async () => {
    if (!clearBtn.classList.contains('is-confirming')) {
      clearBtn.classList.add('is-confirming');
      clearBtn.textContent = t('settings.clearCacheConfirm');
      return;
    }

    await clearCache();
    resetClearButton();
    toast(t('settings.cacheCleared'), { tone: 'is-good' });
    await renderCacheStats();
  });
  clearBtn.addEventListener('blur', resetClearButton);

  await renderThemeButtons();
  await renderCacheStats();

  /* ---------------------------------------------------------------- */

  function renderThemeButtons() {
    const activeTheme = currentTheme();
    themeButtons.forEach((button) => {
      const active = button.dataset.theme === activeTheme;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function resetClearButton() {
    clearBtn.classList.remove('is-confirming');
    clearBtn.textContent = t('settings.clearCache');
  }

  async function renderCacheStats() {
    const count = await countCached();
    let size = 0;
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      try {
        size = (await navigator.storage.estimate()).usage || 0;
      } catch {
        size = 0;
      }
    }
    $('#cacheStats').textContent = t(
      count === 1 ? 'settings.cacheStats' : 'settings.cacheStatsPlural',
      { count, size: formatSize(size) }
    );
  }
}

main();
