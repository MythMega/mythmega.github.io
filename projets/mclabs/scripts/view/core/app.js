// App bootstrap.
(() => {
  const App = (window.MCSM ||= {});
  App.App = {
    async start() {
      try {
        await App.I18n.init();
      } catch (err) {
        const el = document.getElementById('view');
        if (el) el.innerHTML = `<div class="card status is-error">${App.Html.esc(err.message)}</div>`;
        return;
      }
      window.addEventListener('hashchange', () => App.Router.render());
      App.Router.render();
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => App.App.start());
  else App.App.start();
})();
