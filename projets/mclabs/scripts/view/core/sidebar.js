// Sidebar menu with tools grouped by folders.
(() => {
  const App = (window.MCSM ||= {});
  App.Sidebar = {
    render() {
      const el = document.getElementById('sidebar');
      if (!el) return;
      const t = App.I18n.t;
      const esc = App.Html.esc;
      const active = App.Router.current;

      const link = id =>
        `<a class="nav-item ${active === id ? 'is-active' : ''}" href="#/${id}">${App.Icons.get(id, 17)}<span>${esc(t(`tool.${id}.name`))}</span></a>`;

      const renderFolder = (node, depth) => {
        const kids = (node.tools || []).map(child => {
          if (child.tools) return renderFolder(child, depth + 1);
          return link(child.id);
        }).join('');
        return `<div class="nav-folder depth-${depth}">
          <div class="nav-folder-label">${App.Icons.get('folder', 15)}<span>${esc(t(node.labelKey))}</span></div>
          <div class="nav-folder-items">${kids}</div>
        </div>`;
      };

      const folders = App.Tools.tree.map(node => renderFolder(node, 0)).join('');

      el.innerHTML = `<a class="brand" href="#/">
          <span class="brand-mark">${App.Icons.get('brand', 22)}</span>
          <span class="brand-name">${esc(t('app.name'))}</span>
        </a>
        <nav class="nav">
          <a class="nav-item nav-home ${active === 'home' ? 'is-active' : ''}" href="#/">${App.Icons.get('home', 17)}<span>${esc(t('nav.home'))}</span></a>
          ${folders}
        </nav>`;
    }
  };
})();
