export type ThemeMode = 'system' | 'light' | 'dark';

export interface AppSettings {
  autoUpdate: boolean;
  checkIntervalHours: number;
  notifyMode: 'banner_and_os' | 'banner_only' | string;
  channel: 'stable' | 'beta' | string;
  themeMode?: ThemeMode | string;
  restoreSession?: boolean;
}

export interface SessionState {
  openFiles: string[];
  activeFile: string | null;
}

export interface ShellUpdateInfo {
  available: boolean;
  checkFailed?: boolean;
  currentVersion: string;
  version?: string;
  notes?: string;
  releasePageUrl?: string;
  message: string;
}

export type ShellUpdateBackendState =
  | 'Checking'
  | 'Downloading'
  | 'Installing'
  | 'ReadyToRestart'
  | 'Failed';

export interface ShellUpdateStatusEvent {
  state: ShellUpdateBackendState;
  version?: string;
  progress?: number;
  error?: string;
}

export interface RecentFileEntry {
  path: string;
  name: string;
  format: 'hwp' | 'hwpx' | string;
  lastOpenedAt: string;
  exists: boolean;
}

export interface BootstrapInfo {
  shellVersion: string;
  bundleVersion: string;
  bundleSource: 'builtin' | 'downloaded' | string;
  bundleUrl: string;
  fontsBaseUrl: string;
  initialFiles: string[];
  settings: AppSettings;
  previousVersion: string | null;
  lastCheckedAt: string | null;
  needsHealthCheck?: boolean;
}

export interface MenuActionPayload {
  action: string;
  path?: string;
}

export interface OsOpenFilesPayload {
  paths: string[];
}

export type BundleUpdateBackendState =
  | 'Idle'
  | 'Checking'
  | 'Downloading'
  | 'Verifying'
  | 'Staging'
  | 'ReadyToApply'
  | 'ShellUpgradeRequired'
  | 'Failed';

export interface BundleUpdateStatusEvent {
  state: BundleUpdateBackendState;
  version?: string;
  progress?: number;
  releaseNotes?: string;
  error?: string;
  releasePageUrl?: string;
}

export interface UpdateCheckResult {
  status: string;
  version?: string;
  message?: string;
}

export interface BundleSwitchResult {
  bundleUrl: string;
  bundleVersion: string;
  bundleSource: string;
  previousVersion: string | null;
}
