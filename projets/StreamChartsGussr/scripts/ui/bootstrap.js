/**
 * Amorce commune à toutes les pages : réglages, thème, plateforme, langue,
 * pied de page. Chaque page appelle `initSite()` au démarrage.
 */
import { loadSettings } from '../data/settings-store.js';
import { applyTheme, applyPlatform } from './theme.js';
import { initI18n, translateDOM } from './i18n.js';
import { injectFooter } from './footer.js';

export async function initSite() {
  const settings = loadSettings();

  applyTheme(settings.theme);
  applyPlatform(settings.platform);

  try {
    await initI18n(settings.lang);
  } catch {
    try {
      await initI18n(settings.lang === 'fr' ? 'en' : 'fr');
    } catch {
      /* la page reste utilisable en textes par défaut */
    }
  }

  injectFooter();
  translateDOM(document);

  requestAnimationFrame(() => {
    document.documentElement.classList.add('page-ready');
  });

  return settings;
}
