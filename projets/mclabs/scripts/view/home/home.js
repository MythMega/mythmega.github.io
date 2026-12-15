// Home view: the 3 last used tools.
(() => {
  const App = (window.MCSM ||= {});
  App.Views = App.Views || {};
  App.Views.home = {
    mount(el) {
      const t = App.I18n.t;
      const esc = App.Html.esc;
      const recent = App.Recent.list().slice(0, 3);
      const cards = recent.map(id => `
        <a class="tool-card" href="#/${id}">
          <span class="tool-card-icon">${App.Icons.get(id, 22)}</span>
          <span class="tool-card-body">
            <span class="tool-card-path">${esc(App.Tools.path(id))}</span>
            <strong>${esc(App.Tools.name(id))}</strong>
          </span>
          <span class="tool-card-arrow">→</span>
        </a>`).join('');

      el.innerHTML = `<section class="home">
        <div class="home-hero">
          <h2>${esc(t('home.welcome'))}</h2>
          <p>${esc(t('home.subtitle'))}</p>
        </div>
        <div class="section-head">
          <h3>${esc(t('home.recent'))}</h3>
          <span class="muted">${esc(t('home.recentHint'))}</span>
        </div>
        ${recent.length
          ? `<div class="tool-grid">${cards}</div>`
          : `<div class="empty">${esc(t('home.empty'))}</div>`}
      </section>`;
    }
  };
})();
