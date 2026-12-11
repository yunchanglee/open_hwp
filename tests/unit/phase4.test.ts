// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCleanSessionSnapshot, normalizeAppSettings } from '../../src/state/sessionHelper';
import { resolveEffectiveTheme, ThemeManager } from '../../src/state/themeManager';
import type { DocumentTab } from '../../src/types/tab';

function makeTab(overrides: Partial<DocumentTab>): DocumentTab {
  return {
    id: 'tab-1',
    filePath: '/docs/a.hwpx',
    fileName: 'a.hwpx',
    format: 'hwpx',
    isDirty: false,
    lifecycle: 'active',
    lastAccessedAt: Date.now(),
    ...overrides,
  };
}

describe('Phase 4 Session & Theme Helpers', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    delete document.documentElement.dataset.themeMode;
  });

  it('buildCleanSessionSnapshot includes only clean file-backed tabs and preserves active clean path', () => {
    const tabs: DocumentTab[] = [
      makeTab({ id: 't1', filePath: '/docs/clean1.hwpx', isDirty: false }),
      makeTab({ id: 't2', filePath: null, fileName: '제목 없음 1.hwpx', isDirty: true }),
      makeTab({ id: 't3', filePath: '/docs/dirty.hwp', isDirty: true }),
      makeTab({ id: 't4', filePath: '/docs/clean2.hwpx', isDirty: false }),
      makeTab({ id: 't5', filePath: '/docs/clean1.hwpx', isDirty: false }),
      makeTab({ id: 't6', filePath: '/docs/corrupt.hwp', isDirty: false, lifecycle: 'error' }),
    ];

    const snap = buildCleanSessionSnapshot(tabs, 't4');
    expect(snap.openFiles).toEqual(['/docs/clean1.hwpx', '/docs/clean2.hwpx']);
    expect(snap.activeFile).toBe('/docs/clean2.hwpx');

    const fallbackSnap = buildCleanSessionSnapshot(tabs, 't3');
    expect(fallbackSnap.openFiles).toEqual(['/docs/clean1.hwpx', '/docs/clean2.hwpx']);
    expect(fallbackSnap.activeFile).toBe('/docs/clean1.hwpx');
  });

  it('normalizeAppSettings fills themeMode and restoreSession defaults for legacy configs', () => {
    const normalized = normalizeAppSettings({
      autoUpdate: false,
      checkIntervalHours: 12,
      notifyMode: 'banner_only',
      channel: 'beta',
    });
    expect(normalized.themeMode).toBe('system');
    expect(normalized.restoreSession).toBe(true);
  });

  it('ThemeManager syncs OS prefers-color-scheme and manual overrides', () => {
    const listeners: Array<(ev: MediaQueryListEvent) => void> = [];
    const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      addEventListener: (_: string, cb: (ev: MediaQueryListEvent) => void) => {
        listeners.push(cb);
      },
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', matchMediaMock);

    const mgr = new ThemeManager('system');
    expect(resolveEffectiveTheme('system', true)).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    listeners.forEach((cb) => cb({ matches: false } as MediaQueryListEvent));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    mgr.setMode('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    mgr.setOsThemeHint('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    mgr.setMode('system');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    mgr.dispose();
    vi.unstubAllGlobals();
  });
});
