// Translation loader and t() lookup.
(() => {
  const App = (window.MCSM ||= {});
  const I18n = {
    langs: ['fr', 'en', 'es'],
    lang: 'fr',
    messages: {},
    async init() {
      const query = (new URLSearchParams(location.search).get('lang') || '').toLowerCase();
      const saved = App.Storage.get('mcsm_lang', null);
      const nav = (navigator.language || 'fr').slice(0, 2).toLowerCase();
      this.lang = [query, saved, nav].find(l => this.langs.includes(l)) || 'fr';
      await this.load(this.lang);
      document.documentElement.lang = this.lang;
    },
    async load(lang) {
      const res = await fetch(`translations/${lang}.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error('Missing translation file: ' + lang);
      this.messages = await res.json();
      this.lang = lang;
    },
    async setLang(lang) {
      if (!this.langs.includes(lang) || lang === this.lang) return;
      await this.load(lang);
      App.Storage.set('mcsm_lang', lang);
      document.documentElement.lang = lang;
      this.updateUrl();
      if (App.Router) App.Router.refresh();
    },
    updateUrl() {
      const url = new URL(location.href);
      if (this.lang === 'fr') url.searchParams.delete('lang');
      else url.searchParams.set('lang', this.lang);
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    },
    t(key, vars) {
      let out = App.I18n.messages[key];
      if (out === undefined) out = key;
      if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
      return out;
    }
  };
  App.I18n = I18n;
})();
