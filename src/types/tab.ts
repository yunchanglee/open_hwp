export type TabLifecycleState = 'loading' | 'active' | 'background' | 'suspended' | 'error';

export type DocFormat = 'hwp' | 'hwpx';

export interface DocumentTab {
  id: string;
  filePath: string | null;
  fileName: string;
  format: DocFormat;
  isDirty: boolean;
  lifecycle: TabLifecycleState;
  lastAccessedAt: number;
  errorMessage?: string;
}

export interface TabSnapshotItem {
  id: string;
  filePath: string | null;
  fileName: string;
  format: DocFormat;
  isActive: boolean;
}

export interface TabSnapshot {
  activeTabId: string | null;
  tabs: TabSnapshotItem[];
}

export type UnsavedPromptAction = 'save' | 'discard' | 'cancel';
