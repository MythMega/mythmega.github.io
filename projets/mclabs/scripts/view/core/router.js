// Hash router: home or tool id.
(() => {
  const App = (window.MCSM ||= {});
  App.Router = {
    current: 'home',
    parse() {
      const raw = location.hash.replace(/^#\/?/, '').trim();
      return raw || 'home';
    },
    render() {
      const id = this.parse();
      this.current = id === 'home' || App.Views[id] ? id : 'home';
      if (this.current !== 'home') App.Recent.push(this.current);
      this.refresh();
      window.scrollTo(0, 0);
    },
    refresh() {
      if (App.Seo) App.Seo.apply(this.current);
      App.Sidebar.render();
      App.Header.render();
      const el = document.getElementById('view');
      if (!el) return;
      el.innerHTML = '';
      const view = this.current === 'home' ? App.Views.home : App.Views[this.current];
      if (view && view.mount) view.mount(el);
    },
    go(id) {
      const target = '#/' + (id === 'home' ? '' : id);
      if (location.hash === target || (id === 'home' && !location.hash)) this.render();
      else location.hash = target;
    }
  };
})();
