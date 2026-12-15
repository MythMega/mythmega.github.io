// Top bar: current tool name and language picker.
(() => {
  const App = (window.MCSM ||= {});
  App.Header = {
    render() {
      const el = document.getElementById('topbar');
      if (!el) return;
      const t = App.I18n.t;
      const esc = App.Html.esc;
      const cur = App.Router.current;
      const title = cur === 'home' ? t('nav.home') : App.Tools.name(cur);
      const crumb = cur === 'home' ? t('app.tagline') : App.Tools.path(cur);
      const options = App.I18n.langs.map(lang =>
        `<option value="${lang}" ${lang === App.I18n.lang ? 'selected' : ''}>${esc(t(`lang.${lang}`))}</option>`).join('');

      el.innerHTML = `<div class="topbar-title">
          <span class="crumb">${esc(crumb)}</span>
          <h1>${esc(title)}</h1>
        </div>
        <label class="lang-picker">
          <span class="sr-only">${esc(t('lang.label'))}</span>
          <select id="lang-select" aria-label="${esc(t('lang.label'))}">${options}</select>
        </label>`;
      el.querySelector('#lang-select').addEventListener('change', e => {
        App.I18n.setLang(e.target.value);
      });
    }
  };
})();
