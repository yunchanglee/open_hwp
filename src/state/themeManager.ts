import type { ThemeMode } from '../types/ipc';

export type EffectiveTheme = 'light' | 'dark';

export function normalizeThemeMode(raw?: string): ThemeMode {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'system';
}

export function resolveEffectiveTheme(
  mode: ThemeMode,
  systemPrefersDark: boolean
): EffectiveTheme {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export class ThemeManager {
  private mode: ThemeMode;
  private systemPrefersDark: boolean;
  private mql: MediaQueryList | null = null;
  private mqlListener: ((ev: MediaQueryListEvent) => void) | null = null;
  private onApplied?: (effective: EffectiveTheme, mode: ThemeMode) => void;

  constructor(
    initialMode?: string,
    onApplied?: (effective: EffectiveTheme, mode: ThemeMode) => void
  ) {
    this.mode = normalizeThemeMode(initialMode);
    this.onApplied = onApplied;
    this.mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    this.systemPrefersDark = this.mql?.matches ?? false;
    this.apply();

    if (this.mql) {
      this.mqlListener = (ev: MediaQueryListEvent) => {
        this.systemPrefersDark = ev.matches;
        if (this.mode === 'system') {
          this.apply();
        }
      };
      this.mql.addEventListener('change', this.mqlListener);
    }
  }

  setMode(mode?: string): EffectiveTheme {
    this.mode = normalizeThemeMode(mode);
    return this.apply();
  }

  setOsThemeHint(theme: 'light' | 'dark' | null | undefined): EffectiveTheme {
    if (theme === 'dark' || theme === 'light') {
      this.systemPrefersDark = theme === 'dark';
    }
    return this.apply();
  }

  getMode(): ThemeMode {
    return this.mode;
  }

  getEffectiveTheme(): EffectiveTheme {
    return resolveEffectiveTheme(this.mode, this.systemPrefersDark);
  }

  apply(): EffectiveTheme {
    const effective = this.getEffectiveTheme();
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', effective);
      document.documentElement.dataset.themeMode = this.mode;
      document.documentElement.style.colorScheme = effective;
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('open-hwp:theme-mode', this.mode);
      }
    } catch {
      // Ignore storage failures in restricted contexts
    }
    this.onApplied?.(effective, this.mode);
    return effective;
  }

  dispose(): void {
    if (this.mql && this.mqlListener) {
      this.mql.removeEventListener('change', this.mqlListener);
      this.mqlListener = null;
    }
  }
}
