// HTML escaping helper and download helpers.
(() => {
  const App = (window.MCSM ||= {});
  const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  App.Html = {
    esc: s => String(s ?? '').replace(/[&<>"']/g, ch => MAP[ch])
  };
  App.Download = {
    bytes(name, bytes, mime = 'application/octet-stream') {
      const blob = new Blob([bytes], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    },
    text(name, text, mime = 'text/plain') {
      this.bytes(name, new TextEncoder().encode(text), mime);
    }
  };
})();
