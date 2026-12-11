import type { AppSettings, SessionState } from '../types/ipc';
import type { DocumentTab } from '../types/tab';
import { normalizeThemeMode } from './themeManager';

/**
 * Extract only Clean, file-backed tabs so unsaved/blank drafts are never silently persisted
 * or restored without user review.
 */
export function buildCleanSessionSnapshot(
  tabs: readonly DocumentTab[],
  activeTabId: string | null
): SessionState {
  const seen = new Set<string>();
  const openFiles: string[] = [];
  let activeFile: string | null = null;

  for (const tab of tabs) {
    if (!tab.filePath || tab.isDirty || tab.lifecycle === 'error') continue;
    if (seen.has(tab.filePath)) continue;
    seen.add(tab.filePath);
    openFiles.push(tab.filePath);
    if (tab.id === activeTabId) {
      activeFile = tab.filePath;
    }
  }

  if (!activeFile && openFiles.length > 0) {
    activeFile = openFiles[0];
  }

  return { openFiles, activeFile };
}

export function normalizeAppSettings(raw: AppSettings): Required<AppSettings> {
  return {
    autoUpdate: Boolean(raw.autoUpdate),
    checkIntervalHours: typeof raw.checkIntervalHours === 'number' ? raw.checkIntervalHours : 6,
    notifyMode: raw.notifyMode || 'banner_and_os',
    channel: raw.channel || 'stable',
    themeMode: normalizeThemeMode(raw.themeMode),
    restoreSession: raw.restoreSession ?? true,
  };
}
