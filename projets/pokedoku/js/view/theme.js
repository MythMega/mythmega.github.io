const STORAGE_KEY = 'pokedoku.theme';

export function createTheme() {
  let current = 'dark';

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'night' || stored === 'dark') current = stored;
  } catch (error) {
    /* storage can be blocked */
  }

  function apply(theme) {
    current = theme === 'night' ? 'night' : 'dark';
    document.documentElement.dataset.theme = current;

    try {
      localStorage.setItem(STORAGE_KEY, current);
    } catch (error) {
      /* ignore */
    }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', current === 'night' ? '#050b1f' : '#141021');
  }

  apply(current);

  return {
    get value() {
      return current;
    },
    toggle() {
      apply(current === 'dark' ? 'night' : 'dark');
    },
    apply
  };
}
