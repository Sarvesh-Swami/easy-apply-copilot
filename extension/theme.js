// Theme: light / dark / system. Applied before the page paints to avoid a flash.
(() => {
  const KEY = 'lea_theme';
  const get = () => { try { return localStorage.getItem(KEY) || 'system'; } catch (e) { return 'system'; } };
  const apply = pref => {
    const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.themePref = pref;
  };
  apply(get());
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (get() === 'system') apply('system'); });
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-theme-set]').forEach(b => b.addEventListener('click', () => {
      try { localStorage.setItem(KEY, b.dataset.themeSet); } catch (e) { }
      apply(b.dataset.themeSet);
    }));
  });
})();
