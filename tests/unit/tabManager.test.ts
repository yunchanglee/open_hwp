import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RhwpAdapter } from '../../src/adapter/rhwpAdapter';
import { MAX_ACTIVE_IFRAMES, TabManager, type TabIpcBridge } from '../../src/state/tabManager';
import type { DocFormat } from '../../src/types/tab';

class MockAdapter implements RhwpAdapter {
  mounted = false;
  unmounted = false;
  loadedFiles: Array<{ fileName: string; bytes: Uint8Array }> = [];
  dirtyCb: ((dirty: boolean) => void) | null = null;
  zoomScale = 1;
  savedCount = 0;
  printedCount = 0;

  async mount(container: HTMLElement): Promise<void> {
    this.mounted = true;
    const marker = document.createElement('div');
    marker.className = 'mock-iframe';
    container.appendChild(marker);
  }

  async loadFile(bytes: Uint8Array, fileName: string): Promise<void> {
    this.loadedFiles.push({ bytes, fileName });
  }

  async exportFile(format: DocFormat): Promise<Uint8Array> {
    return new TextEncoder().encode(`exported:${format}`);
  }

  async markSaved(): Promise<void> {
    this.savedCount += 1;
  }

  async print(): Promise<void> {
    this.printedCount += 1;
  }

  async setZoom(scale: number): Promise<void> {
    this.zoomScale = scale;
  }

  onDirtyChange(cb: (isDirty: boolean) => void): () => void {
    this.dirtyCb = cb;
    return () => {
      this.dirtyCb = null;
    };
  }

  async getEngineVersion(): Promise<string> {
    return '0.9.2';
  }

  unmount(): void {
    this.unmounted = true;
    this.mounted = false;
  }
}

describe('TabManager', () => {
  let hostEl: HTMLElement;
  let ipc: TabIpcBridge;
  let adapters: MockAdapter[];
  let manager: TabManager;

  beforeEach(() => {
    document.body.innerHTML = '<div id="host"></div>';
    hostEl = document.getElementById('host')!;
    adapters = [];

    ipc = {
      readFileBytes: vi.fn(async (path: string) => new TextEncoder().encode(`content:${path}`)),
      writeFileAtomic: vi.fn(async () => {}),
      createBlankDocument: vi.fn(async () => new Uint8Array([1, 2, 3, 4])),
      saveFileDialog: vi.fn(async (name: string) => `/saved/${name}`),
      addRecentFile: vi.fn(async () => {}),
    };

    manager = new TabManager({
      hostEl,
      bundleUrl: 'http://127.0.0.1:9999/tok/bundle/index.html',
      fontsBaseUrl: 'http://127.0.0.1:9999/tok/fonts',
      ipc,
      adapterFactory: () => {
        const a = new MockAdapter();
        adapters.push(a);
        return a;
      },
    });
  });

  it('reactivates an already open file instead of duplicating tabs', async () => {
    await manager.openFiles(['/docs/a.hwp', '/docs/b.hwpx']);
    expect(manager.getTabs()).toHaveLength(2);
    expect(manager.getActiveTab()?.filePath).toBe('/docs/b.hwpx');

    await manager.openFiles(['/docs/a.hwp']);
    expect(manager.getTabs()).toHaveLength(2);
    expect(manager.getActiveTab()?.filePath).toBe('/docs/a.hwp');
  });

  it('creates blank HWPX documents with sequential titles', async () => {
    const t1 = await manager.createBlankTab('hwpx');
    const t2 = await manager.createBlankTab('hwpx');
    expect(t1.fileName).toBe('제목 없음 1.hwpx');
    expect(t2.fileName).toBe('제목 없음 2.hwpx');
    expect(t1.filePath).toBeNull();
    expect(ipc.createBlankDocument).toHaveBeenCalledTimes(2);
  });

  it('enforces LRU limit of 5 mounted iframes and suspends oldest clean tabs', async () => {
    const paths = Array.from({ length: 7 }, (_, i) => `/docs/file_${i + 1}.hwpx`);
    await manager.openFiles(paths);

    const tabs = manager.getTabs();
    expect(tabs).toHaveLength(7);

    const suspended = tabs.filter((t) => t.lifecycle === 'suspended');
    const mounted = tabs.filter((t) => t.lifecycle === 'active' || t.lifecycle === 'background');
    expect(suspended).toHaveLength(2);
    expect(mounted).toHaveLength(MAX_ACTIVE_IFRAMES);
    expect(suspended.map((t) => t.filePath)).toEqual(['/docs/file_1.hwpx', '/docs/file_2.hwpx']);

    // Re-activating a suspended tab reloads it from disk and suspends the next oldest clean tab
    await manager.activateTab(tabs[0].id);
    const updated = manager.getTabs();
    expect(updated[0].lifecycle).toBe('active');
    expect(updated.filter((t) => t.lifecycle === 'suspended')).toHaveLength(2);
  });

  it('never unloads dirty tabs even when exceeding 5 mounted tabs', async () => {
    for (let i = 1; i <= 6; i += 1) {
      await manager.openFiles([`/docs/dirty_${i}.hwp`]);
      const active = manager.getActiveTab()!;
      manager.markTabDirty(active.id, true);
    }

    await manager.openFiles(['/docs/clean_7.hwp']);

    const tabs = manager.getTabs();
    expect(tabs).toHaveLength(7);
    const dirtySuspended = tabs.filter((t) => t.isDirty && t.lifecycle === 'suspended');
    expect(dirtySuspended).toHaveLength(0);
    expect(tabs.filter((t) => t.isDirty)).toHaveLength(6);
  });

  it('prompts on closing dirty tab and saves when user chooses save', async () => {
    await manager.openFiles(['/docs/report.hwp']);
    const tab = manager.getActiveTab()!;
    manager.markTabDirty(tab.id, true);

    const cancelled = await manager.closeTab(tab.id, async () => 'cancel');
    expect(cancelled).toBe(false);
    expect(manager.getTabs()).toHaveLength(1);

    const savedAndClosed = await manager.closeTab(tab.id, async () => 'save');
    expect(savedAndClosed).toBe(true);
    expect(ipc.writeFileAtomic).toHaveBeenCalledTimes(1);
    const [savedPath, savedBytes] = vi.mocked(ipc.writeFileAtomic).mock.calls[0];
    expect(savedPath).toBe('/docs/report.hwp');
    expect(new TextDecoder().decode(savedBytes)).toBe('exported:hwp');
    expect(manager.getTabs()).toHaveLength(0);
  });
});
