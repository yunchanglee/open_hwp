import { RealRhwpAdapter, type RhwpAdapter } from '../adapter/rhwpAdapter';
import type { DocFormat, DocumentTab, TabSnapshot, UnsavedPromptAction } from '../types/tab';

export const MAX_ACTIVE_IFRAMES = 5;

export interface TabIpcBridge {
  readFileBytes(path: string): Promise<Uint8Array>;
  writeFileAtomic(path: string, bytes: Uint8Array): Promise<void>;
  createBlankDocument(format: DocFormat): Promise<Uint8Array>;
  saveFileDialog(defaultName: string, defaultFormat: DocFormat): Promise<string | null>;
  addRecentFile(path: string): Promise<void>;
}

export interface TabManagerOptions {
  hostEl: HTMLElement;
  bundleUrl: string;
  bundleVersion?: string;
  fontsBaseUrl: string;
  ipc: TabIpcBridge;
  adapterFactory?: () => RhwpAdapter;
  mountTimeoutMs?: number;
  onChange?: () => void;
  onDirtyStateChanged?: (hasDirty: boolean) => void;
  onStatusMessage?: (msg: string) => void;
}

interface TabRuntime {
  tab: DocumentTab;
  paneEl: HTMLElement;
  loadingEl: HTMLElement;
  adapter: RhwpAdapter | null;
  unsubDirty: (() => void) | null;
  zoom: number;
}

function baseName(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

function detectFormatFromName(name: string): DocFormat {
  return name.toLowerCase().endsWith('.hwp') ? 'hwp' : 'hwpx';
}

export class TabManager {
  private hostEl: HTMLElement;
  private bundleUrl: string;
  private bundleVersion: string;
  private fontsBaseUrl: string;
  private ipc: TabIpcBridge;
  private adapterFactory: () => RhwpAdapter;
  private mountTimeoutMs: number;
  private onChange?: () => void;
  private onDirtyStateChanged?: (hasDirty: boolean) => void;
  private onStatusMessage?: (msg: string) => void;

  private orderedIds: string[] = [];
  private runtimes = new Map<string, TabRuntime>();
  private activeTabId: string | null = null;
  private blankCounter = 0;
  private seqCounter = 0;

  constructor(options: TabManagerOptions) {
    this.hostEl = options.hostEl;
    this.bundleUrl = options.bundleUrl;
    this.bundleVersion = options.bundleVersion ?? '0.9.2';
    this.fontsBaseUrl = options.fontsBaseUrl;
    this.ipc = options.ipc;
    this.adapterFactory = options.adapterFactory ?? (() => new RealRhwpAdapter());
    this.mountTimeoutMs = options.mountTimeoutMs ?? 15000;
    this.onChange = options.onChange;
    this.onDirtyStateChanged = options.onDirtyStateChanged;
    this.onStatusMessage = options.onStatusMessage;
  }

  setBundleUrl(url: string, version?: string): void {
    this.bundleUrl = url;
    if (version) this.bundleVersion = version;
  }

  getTabs(): DocumentTab[] {
    return this.orderedIds
      .map((id) => this.runtimes.get(id)?.tab)
      .filter((t): t is DocumentTab => Boolean(t));
  }

  getActiveTab(): DocumentTab | null {
    if (!this.activeTabId) return null;
    return this.runtimes.get(this.activeTabId)?.tab ?? null;
  }

  getDirtyTabs(): DocumentTab[] {
    return this.getTabs().filter((t) => t.isDirty);
  }

  hasDirtyTabs(): boolean {
    return this.getDirtyTabs().length > 0;
  }

  getMemorySummary(): { activeMounted: number; maxMounted: number; suspended: number } {
    let activeMounted = 0;
    let suspended = 0;
    for (const rt of this.runtimes.values()) {
      if (rt.tab.lifecycle === 'suspended') suspended += 1;
      else if (rt.tab.lifecycle === 'active' || rt.tab.lifecycle === 'background' || rt.tab.lifecycle === 'loading') {
        activeMounted += 1;
      }
    }
    return { activeMounted, maxMounted: MAX_ACTIVE_IFRAMES, suspended };
  }

  async openFiles(paths: string[]): Promise<void> {
    for (const rawPath of paths) {
      const path = rawPath.trim();
      if (!path) continue;
      const existing = this.findTabByPath(path);
      if (existing) {
        await this.activateTab(existing.id);
        continue;
      }
      await this.openSingleFile(path);
    }
  }

  async createBlankTab(format: DocFormat = 'hwpx'): Promise<DocumentTab> {
    this.blankCounter += 1;
    const fileName = `제목 없음 ${this.blankCounter}.${format}`;
    const id = this.nextId();
    const tab: DocumentTab = {
      id,
      filePath: null,
      fileName,
      format,
      isDirty: false,
      lifecycle: 'loading',
      lastAccessedAt: Date.now(),
    };

    const runtime = this.createRuntime(tab);
    this.orderedIds.push(id);
    this.runtimes.set(id, runtime);
    this.setActiveInternal(id);
    this.emitChange();

    try {
      const bytes = await this.ipc.createBlankDocument(format);
      await this.mountAndLoad(runtime, bytes, fileName);
      this.enforceLruLimit();
    } catch (err) {
      tab.lifecycle = 'error';
      tab.errorMessage = err instanceof Error ? err.message : String(err);
      this.showPaneError(runtime, tab.errorMessage);
    }
    this.emitChange();
    return tab;
  }

  async activateTab(tabId: string): Promise<void> {
    const rt = this.runtimes.get(tabId);
    if (!rt) return;

    rt.tab.lastAccessedAt = Date.now();
    this.setActiveInternal(tabId);

    if (rt.tab.lifecycle === 'suspended') {
      rt.tab.lifecycle = 'loading';
      this.showPaneLoading(rt, '문서를 복원하는 중...');
      this.emitChange();
      try {
        const bytes = rt.tab.filePath
          ? await this.ipc.readFileBytes(rt.tab.filePath)
          : await this.ipc.createBlankDocument(rt.tab.format);
        await this.mountAndLoad(rt, bytes, rt.tab.fileName);
        this.enforceLruLimit();
      } catch (err) {
        rt.tab.lifecycle = 'error';
        rt.tab.errorMessage = err instanceof Error ? err.message : String(err);
        this.showPaneError(rt, rt.tab.errorMessage);
      }
    } else if (rt.tab.lifecycle === 'background') {
      rt.tab.lifecycle = 'active';
    }

    this.emitChange();
  }

  async cycleTab(delta: 1 | -1): Promise<void> {
    if (this.orderedIds.length <= 1 || !this.activeTabId) return;
    const idx = this.orderedIds.indexOf(this.activeTabId);
    if (idx === -1) return;
    const nextIdx = (idx + delta + this.orderedIds.length) % this.orderedIds.length;
    await this.activateTab(this.orderedIds[nextIdx]);
  }

  async activateTabByIndex(oneBasedIndex: number): Promise<void> {
    const idx = oneBasedIndex - 1;
    if (idx < 0 || idx >= this.orderedIds.length) return;
    await this.activateTab(this.orderedIds[idx]);
  }

  async activateTabByPath(filePath: string): Promise<boolean> {
    const match = this.getTabs().find((t) => t.filePath === filePath);
    if (!match) return false;
    await this.activateTab(match.id);
    return true;
  }

  async saveTab(tabId: string, saveAs = false): Promise<boolean> {
    const rt = this.runtimes.get(tabId);
    if (!rt) return false;

    if (rt.tab.lifecycle === 'suspended') {
      await this.activateTab(tabId);
    }
    if (!rt.adapter) return false;

    let targetPath = rt.tab.filePath;
    if (!targetPath || saveAs) {
      const picked = await this.ipc.saveFileDialog(rt.tab.fileName, rt.tab.format);
      if (!picked) return false;
      targetPath = picked;
    }

    try {
      const format = detectFormatFromName(targetPath);
      const bytes = await rt.adapter.exportFile(format);
      await this.ipc.writeFileAtomic(targetPath, bytes);
      await rt.adapter.markSaved(baseName(targetPath));

      rt.tab.filePath = targetPath;
      rt.tab.fileName = baseName(targetPath);
      rt.tab.format = format;
      this.setTabDirty(rt, false);
      await this.ipc.addRecentFile(targetPath);
      this.emitChange();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.onStatusMessage?.(`저장 실패: ${msg}`);
      return false;
    }
  }

  async saveAllDirtyTabs(): Promise<boolean> {
    for (const tab of this.getDirtyTabs()) {
      const ok = await this.saveTab(tab.id, false);
      if (!ok) return false;
    }
    return true;
  }

  async printActiveTab(): Promise<void> {
    if (!this.activeTabId) return;
    const rt = this.runtimes.get(this.activeTabId);
    if (!rt?.adapter) return;
    await rt.adapter.print();
  }

  async executeActiveEditCommand(commandId: string): Promise<void> {
    if (!this.activeTabId) return;
    const rt = this.runtimes.get(this.activeTabId);
    if (!rt?.adapter?.executeCommand) return;
    await rt.adapter.executeCommand(commandId);
  }

  async adjustZoom(deltaOrAbsolute: number, isAbsolute = false): Promise<void> {
    if (!this.activeTabId) return;
    const rt = this.runtimes.get(this.activeTabId);
    if (!rt?.adapter) return;
    const next = isAbsolute ? deltaOrAbsolute : rt.zoom + deltaOrAbsolute;
    rt.zoom = Math.min(2.5, Math.max(0.5, Number(next.toFixed(2))));
    await rt.adapter.setZoom(rt.zoom);
  }

  async closeTab(
    tabId: string,
    promptUnsaved?: (tabs: DocumentTab[]) => Promise<UnsavedPromptAction>
  ): Promise<boolean> {
    const rt = this.runtimes.get(tabId);
    if (!rt) return true;

    if (rt.tab.isDirty && promptUnsaved) {
      const choice = await promptUnsaved([rt.tab]);
      if (choice === 'cancel') return false;
      if (choice === 'save') {
        const saved = await this.saveTab(tabId, false);
        if (!saved) return false;
      }
    }

    this.destroyRuntime(rt);
    const idx = this.orderedIds.indexOf(tabId);
    this.orderedIds = this.orderedIds.filter((id) => id !== tabId);
    this.runtimes.delete(tabId);

    if (this.activeTabId === tabId) {
      this.activeTabId = null;
      if (this.orderedIds.length > 0) {
        const nextIdx = Math.min(idx, this.orderedIds.length - 1);
        await this.activateTab(this.orderedIds[nextIdx]);
      }
    }

    this.emitDirtyState();
    this.emitChange();
    return true;
  }

  /** Test/helper hook to mark dirty state directly or inspect adapter */
  markTabDirty(tabId: string, dirty: boolean): void {
    const rt = this.runtimes.get(tabId);
    if (!rt) return;
    this.setTabDirty(rt, dirty);
    this.emitChange();
  }

  createReloadSnapshot(): TabSnapshot {
    return {
      activeTabId: this.activeTabId,
      tabs: this.getTabs().map((t) => ({
        id: t.id,
        filePath: t.filePath,
        fileName: t.fileName,
        format: t.format,
        isActive: t.id === this.activeTabId,
      })),
    };
  }

  /**
   * Reload mounted tabs against a new bundle URL (with 5s ready healthcheck).
   * Throws on mount failure so the caller can trigger rollback.
   */
  async reloadWithBundle(
    newBundleUrl: string,
    timeoutMs = 5000,
    newVersion?: string
  ): Promise<void> {
    const snapshot = this.createReloadSnapshot();
    this.bundleUrl = newBundleUrl;
    if (newVersion) this.bundleVersion = newVersion;
    const prevTimeout = this.mountTimeoutMs;
    this.mountTimeoutMs = timeoutMs;

    try {
      const targets = this.orderedIds
        .map((id) => this.runtimes.get(id))
        .filter((rt): rt is TabRuntime => Boolean(rt));

      if (targets.length === 0) {
        const probePane = document.createElement('div');
        probePane.style.display = 'none';
        this.hostEl.appendChild(probePane);
        const probe = this.adapterFactory();
        try {
          await probe.mount(probePane, newBundleUrl, {
            fontsBaseUrl: this.fontsBaseUrl,
            timeoutMs,
          });
        } finally {
          probe.unmount();
          probePane.remove();
        }
        return;
      }

      for (const rt of targets) {
        if (rt.adapter) {
          rt.unsubDirty?.();
          rt.unsubDirty = null;
          rt.adapter.unmount();
          rt.adapter = null;
        }
      }

      const activeRt = snapshot.activeTabId
        ? this.runtimes.get(snapshot.activeTabId)
        : targets[0];
      if (activeRt) {
        await this.reloadSingleRuntime(activeRt);
      }

      for (const rt of targets) {
        if (rt === activeRt || rt.tab.lifecycle === 'suspended') continue;
        await this.reloadSingleRuntime(rt);
      }
      if (snapshot.activeTabId && this.runtimes.has(snapshot.activeTabId)) {
        this.setActiveInternal(snapshot.activeTabId);
      }
      this.enforceLruLimit();
    } finally {
      this.mountTimeoutMs = prevTimeout;
      this.emitChange();
    }
  }

  enforceLruLimit(): void {
    const mounted = this.orderedIds
      .map((id) => this.runtimes.get(id))
      .filter((rt): rt is TabRuntime => Boolean(rt))
      .filter(
        (rt) =>
          rt.tab.lifecycle === 'active' ||
          rt.tab.lifecycle === 'background' ||
          rt.tab.lifecycle === 'loading'
      );

    if (mounted.length <= MAX_ACTIVE_IFRAMES) return;

    const candidates = mounted
      .filter(
        (rt) =>
          !rt.tab.isDirty &&
          rt.tab.id !== this.activeTabId &&
          rt.tab.lifecycle === 'background'
      )
      .sort((a, b) => a.tab.lastAccessedAt - b.tab.lastAccessedAt);

    let remainingExcess = mounted.length - MAX_ACTIVE_IFRAMES;
    for (const rt of candidates) {
      if (remainingExcess <= 0) break;
      this.suspendRuntime(rt);
      remainingExcess -= 1;
    }

    if (remainingExcess > 0) {
      this.onStatusMessage?.(
        `미저장 문서 보호를 위해 활성 엔진 ${MAX_ACTIVE_IFRAMES + remainingExcess}개를 유지 중입니다.`
      );
    }
  }

  private async reloadSingleRuntime(rt: TabRuntime): Promise<void> {
    rt.tab.lifecycle = 'loading';
    this.showPaneLoading(rt, '새 엔진 적용 중...');
    const bytes = rt.tab.filePath
      ? await this.ipc.readFileBytes(rt.tab.filePath)
      : await this.ipc.createBlankDocument(rt.tab.format);
    await this.mountAndLoad(rt, bytes, rt.tab.fileName);
  }

  private async openSingleFile(filePath: string): Promise<void> {
    const fileName = baseName(filePath);
    const format = detectFormatFromName(fileName);
    const id = this.nextId();
    const tab: DocumentTab = {
      id,
      filePath,
      fileName,
      format,
      isDirty: false,
      lifecycle: 'loading',
      lastAccessedAt: Date.now(),
    };

    const runtime = this.createRuntime(tab);
    this.orderedIds.push(id);
    this.runtimes.set(id, runtime);
    this.setActiveInternal(id);
    this.emitChange();

    try {
      const bytes = await this.ipc.readFileBytes(filePath);
      await this.mountAndLoad(runtime, bytes, fileName);
      await this.ipc.addRecentFile(filePath);
      this.enforceLruLimit();
    } catch (err) {
      tab.lifecycle = 'error';
      tab.errorMessage = err instanceof Error ? err.message : String(err);
      this.showPaneError(runtime, tab.errorMessage);
    }

    this.emitChange();
  }

  private async mountAndLoad(rt: TabRuntime, bytes: Uint8Array, fileName: string): Promise<void> {
    this.showPaneLoading(rt, '문서를 불러오는 중...');
    const adapter = this.adapterFactory();
    adapter.setVersionLabel?.(this.bundleVersion);
    rt.adapter = adapter;

    await adapter.mount(rt.paneEl, this.bundleUrl, {
      fontsBaseUrl: this.fontsBaseUrl,
      timeoutMs: this.mountTimeoutMs,
    });
    await adapter.loadFile(bytes, fileName);

    rt.unsubDirty?.();
    rt.unsubDirty = adapter.onDirtyChange((dirty) => {
      this.setTabDirty(rt, dirty);
      this.emitChange();
    });

    this.hidePaneOverlay(rt);
    rt.tab.lifecycle = rt.tab.id === this.activeTabId ? 'active' : 'background';
    rt.tab.lastAccessedAt = Date.now();
  }

  private suspendRuntime(rt: TabRuntime): void {
    rt.unsubDirty?.();
    rt.unsubDirty = null;
    if (rt.adapter) {
      rt.adapter.unmount();
      rt.adapter = null;
    }
    rt.tab.lifecycle = 'suspended';
  }

  private createRuntime(tab: DocumentTab): TabRuntime {
    const paneEl = document.createElement('div');
    paneEl.className = 'editor-pane';
    paneEl.dataset.tabId = tab.id;

    const loadingEl = document.createElement('div');
    loadingEl.className = 'editor-loading-overlay';
    paneEl.appendChild(loadingEl);
    this.hostEl.appendChild(paneEl);

    return {
      tab,
      paneEl,
      loadingEl,
      adapter: null,
      unsubDirty: null,
      zoom: 1,
    };
  }

  private destroyRuntime(rt: TabRuntime): void {
    rt.unsubDirty?.();
    rt.unsubDirty = null;
    rt.adapter?.unmount();
    rt.adapter = null;
    rt.paneEl.remove();
  }

  private setActiveInternal(tabId: string): void {
    this.activeTabId = tabId;
    for (const [id, rt] of this.runtimes.entries()) {
      const isActive = id === tabId;
      rt.paneEl.classList.toggle('active', isActive);
      if (!isActive && rt.tab.lifecycle === 'active') {
        rt.tab.lifecycle = 'background';
      } else if (isActive && rt.tab.lifecycle === 'background') {
        rt.tab.lifecycle = 'active';
      }
    }
  }

  private setTabDirty(rt: TabRuntime, dirty: boolean): void {
    if (rt.tab.isDirty === dirty) return;
    rt.tab.isDirty = dirty;
    this.emitDirtyState();
  }

  private emitDirtyState(): void {
    this.onDirtyStateChanged?.(this.hasDirtyTabs());
  }

  private emitChange(): void {
    this.onChange?.();
  }

  private showPaneLoading(rt: TabRuntime, message: string): void {
    rt.loadingEl.classList.remove('hidden');
    rt.loadingEl.innerHTML = `<div class="spinner"></div><span>${escapeHtml(message)}</span>`;
  }

  private showPaneError(rt: TabRuntime, message: string): void {
    rt.loadingEl.classList.remove('hidden');
    rt.loadingEl.innerHTML = `<span style="color:var(--oh-danger-text);font-weight:600;">문서를 열 수 없습니다</span><span style="max-width:460px;text-align:center;">${escapeHtml(message)}</span>`;
  }

  private hidePaneOverlay(rt: TabRuntime): void {
    rt.loadingEl.classList.add('hidden');
  }

  private findTabByPath(filePath: string): DocumentTab | undefined {
    return this.getTabs().find((t) => t.filePath === filePath);
  }

  private nextId(): string {
    this.seqCounter += 1;
    return `tab-${this.seqCounter}`;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
