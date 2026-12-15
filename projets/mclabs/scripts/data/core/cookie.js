// Cookie helpers and recent tools list.
(() => {
  const App = (window.MCSM ||= {});

  App.Cookie = {
    get(name) {
      const prefix = name + '=';
      for (const part of document.cookie.split('; ')) {
        if (part.startsWith(prefix)) return decodeURIComponent(part.slice(prefix.length));
      }
      return null;
    },
    set(name, value, days = 365) {
      const expires = new Date(Date.now() + days * 864e5).toUTCString();
      document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
    }
  };

  App.Recent = {
    KEY: 'mcsm_recent',
    list() {
      try {
        const arr = JSON.parse(App.Cookie.get(this.KEY) || '[]');
        if (!Array.isArray(arr)) return [];
        return arr.filter(id => !App.Tools || App.Tools.exists(id));
      } catch {
        return [];
      }
    },
    push(id) {
      const list = [id, ...this.list().filter(x => x !== id)].slice(0, 5);
      App.Cookie.set(this.KEY, JSON.stringify(list));
    }
  };
})();
