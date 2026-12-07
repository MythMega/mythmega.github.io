import fr from './fr.js';
import en from './en.js';

export const LANGUAGES = ['fr', 'en'];
const DICTS = { fr, en };
const STORAGE_KEY = 'pokedoku.lang';

function readStoredLanguage() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return LANGUAGES.includes(stored) ? stored : null;
  } catch (error) {
    return null;
  }
}

export function detectLanguage() {
  try {
    const param = new URLSearchParams(window.location.search).get('lang');
    if (LANGUAGES.includes(param)) return param;
  } catch (error) {
    /* ignore */
  }
  return readStoredLanguage() || 'fr';
}

export function createI18n(initialLanguage = 'fr') {
  let current = LANGUAGES.includes(initialLanguage) ? initialLanguage : 'fr';
  const listeners = new Set();

  function t(key, params) {
    let value = DICTS[current][key];
    if (value == null) value = DICTS.fr[key];
    if (value == null) return key;
    if (params) {
      value = value.replace(/\{(\w+)\}/g, (match, name) => (
        Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
      ));
    }
    return value;
  }

  function apply(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((node) => {
      node.textContent = t(node.dataset.i18n);
    });
    root.querySelectorAll('[data-i18n-aria]').forEach((node) => {
      node.setAttribute('aria-label', t(node.dataset.i18nAria));
    });
    root.querySelectorAll('[data-i18n-title]').forEach((node) => {
      node.setAttribute('title', t(node.dataset.i18nTitle));
    });
    document.documentElement.lang = current;
    document.title = t('meta.title');
    const description = document.querySelector('meta[name="description"]');
    if (description) description.setAttribute('content', t('meta.description'));
  }

  function set(nextLanguage) {
    if (!LANGUAGES.includes(nextLanguage) || nextLanguage === current) return;
    current = nextLanguage;
    try {
      localStorage.setItem(STORAGE_KEY, current);
    } catch (error) {
      /* storage can be blocked */
    }
    try {
      const url = new URL(window.location.href);
      if (current === 'fr') url.searchParams.delete('lang');
      else url.searchParams.set('lang', current);
      window.history.replaceState(null, '', url);
    } catch (error) {
      /* ignore */
    }
    apply(document);
    listeners.forEach((listener) => listener(current));
  }

  return {
    get lang() {
      return current;
    },
    t,
    apply,
    set,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
