(() => {
  try {
    const mode = localStorage.getItem('open-hwp:theme-mode') || 'system';
    const prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const effective =
      mode === 'dark' || (mode === 'system' && prefersDark) ? 'dark' : 'light';
    const root = document.documentElement;
    root.setAttribute('data-theme', effective);
    root.dataset.themeMode = mode;
    root.style.colorScheme = effective;
  } catch {
    // Fallback to default light theme if storage/media query unavailable
  }
})();
