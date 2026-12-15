// Per-view title, description, social tags and language-aware canonical URL.
(() => {
  const App = (window.MCSM ||= {});
  const BASE = 'https://web.jmdev.fr/projets/MCStructManager/';
  const LOCALES = { fr: 'fr_FR', en: 'en_US', es: 'es_ES' };

  const setContent = (selector, value) => {
    const el = document.head.querySelector(selector);
    if (el) el.setAttribute('content', value);
  };
  const setHref = (selector, value) => {
    const el = document.head.querySelector(selector);
    if (el) el.setAttribute('href', value);
  };

  App.Seo = {
    base: BASE,
    canonical(lang = App.I18n.lang) {
      return BASE + (lang === 'fr' ? '' : '?lang=' + lang);
    },
    apply(view = 'home') {
      const t = App.I18n.t;
      const lang = App.I18n.lang;
      const key = view !== 'home' && App.Views && App.Views[view] ? view : 'home';
      const title = t(`seo.${key}.title`);
      const desc = t(`seo.${key}.desc`);
      const url = this.canonical(lang);
      document.title = title;
      setContent('meta[name="description"]', desc);
      setContent('meta[property="og:title"]', title);
      setContent('meta[property="og:description"]', desc);
      setContent('meta[property="og:url"]', url);
      setContent('meta[property="og:locale"]', LOCALES[lang] || LOCALES.fr);
      setContent('meta[name="twitter:title"]', title);
      setContent('meta[name="twitter:description"]', desc);
      setHref('link[rel="canonical"]', url);
      document.documentElement.lang = lang;
    }
  };
})();
