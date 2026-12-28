import { createStudio, type RhwpEditor } from '@rhwp/editor';
import type { DocFormat } from '../types/tab';

export interface MountOptions {
  fontsBaseUrl: string;
  timeoutMs: number;
}

export interface RhwpAdapter {
  mount(container: HTMLElement, bundleUrl: string, options: MountOptions): Promise<void>;
  loadFile(bytes: Uint8Array, fileName: string): Promise<void>;
  exportFile(format: DocFormat): Promise<Uint8Array>;
  markSaved(fileName?: string): Promise<void>;
  print(): Promise<void>;
  setZoom(scale: number): Promise<void>;
  executeCommand?(commandId: string): Promise<void>;
  onDirtyChange(cb: (isDirty: boolean) => void): () => void;
  getEngineVersion(): Promise<string>;
  setVersionLabel?(version: string): void;
  unmount(): void;
}

export class RealRhwpAdapter implements RhwpAdapter {
  private editor: RhwpEditor | null = null;
  private container: HTMLElement | null = null;
  private version = 'unknown';
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private messageHandler: ((ev: MessageEvent) => void) | null = null;
  private dirtyCallbacks = new Set<(dirty: boolean) => void>();
  private lastDirty = false;
  private currentScale = 1;

  async mount(container: HTMLElement, bundleUrl: string, options: MountOptions): Promise<void> {
    this.unmount();
    this.container = container;

    const url = new URL(bundleUrl, window.location.href);
    if (options.fontsBaseUrl) {
      const fontsCssUrl = `${options.fontsBaseUrl.replace(/\/+$/, '')}/fallback-fonts.css`;
      url.searchParams.set('fontsCss', fontsCssUrl);
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let bootErrorReject: ((err: Error) => void) | null = null;

    const bootErrorPromise = new Promise<never>((_resolve, reject) => {
      bootErrorReject = reject;
    });

    this.messageHandler = (ev: MessageEvent) => {
      if (!ev.data || typeof ev.data !== 'object' || ev.data.type !== 'open-hwp:error') {
        return;
      }
      const frame = container.querySelector('iframe');
      if (!frame || ev.source !== frame.contentWindow) {
        return;
      }
      const msg = String(ev.data.message || 'Bundle boot failed');
      if (/ResizeObserver loop/i.test(msg)) {
        return;
      }
      bootErrorReject?.(new Error(msg));
    };
    window.addEventListener('message', this.messageHandler);

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new Error(`rhwp engine ready timeout after ${options.timeoutMs}ms`));
      }, options.timeoutMs);
    });

    try {
      const studioPromise = createStudio(container, {
        studioUrl: url.toString(),
        chrome: {
          menu: false,
          toolbar: true,
          statusbar: false,
        },
        handshakeTimeoutMs: options.timeoutMs,
        requestTimeoutMs: Math.max(options.timeoutMs, 20000),
      });

      const editor = await Promise.race([studioPromise, timeoutPromise, bootErrorPromise]);
      if (this.messageHandler) {
        window.removeEventListener('message', this.messageHandler);
        this.messageHandler = null;
      }
      this.editor = editor;
      this.lastDirty = false;
      this.startDirtyMonitor();
    } catch (err) {
      // Ensure any dangling iframe created by createStudio before timeout is cleaned up
      const leftover = container.querySelectorAll('iframe');
      leftover.forEach((frame) => frame.remove());
      this.cleanupListeners();
      throw err;
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  async loadFile(bytes: Uint8Array, fileName: string): Promise<void> {
    if (!this.editor) throw new Error('RhwpAdapter is not mounted');
    const safeCopy = new Uint8Array(bytes);
    await this.editor.loadFile(safeCopy, fileName, {
      skipUnsavedGuard: true,
      suppressDialogs: true,
    });
    this.emitDirty(false);
  }

  async exportFile(format: DocFormat): Promise<Uint8Array> {
    if (!this.editor) throw new Error('RhwpAdapter is not mounted');
    return format === 'hwpx' ? this.editor.exportHwpx() : this.editor.exportHwp();
  }

  async markSaved(fileName?: string): Promise<void> {
    if (!this.editor) return;
    try {
      await this.editor.notifySaved(fileName);
    } catch {
      // Older studio versions may not advertise notify-saved-v1
    }
    this.emitDirty(false);
  }

  async print(): Promise<void> {
    if (!this.editor) throw new Error('RhwpAdapter is not mounted');
    try {
      const res = await this.editor.commands.execute('file:print', undefined, {
        allowDialog: true,
      });
      if (res && res.ok) return;
    } catch {
      // Fallback to iframe window.print()
    }
    this.editor.element.contentWindow?.print();
  }

  async setZoom(scale: number): Promise<void> {
    const prev = this.currentScale;
    const clamped = Math.min(2.5, Math.max(0.5, scale));
    this.currentScale = clamped;
    if (!this.editor) return;
    try {
      const cmdId =
        clamped === 1
          ? 'view:zoom-100'
          : clamped > prev
            ? 'view:zoom-in'
            : 'view:zoom-out';
      const res = await this.editor.commands.execute(cmdId);
      if (res && res.ok) return;
    } catch {
      // Fallback if studio zoom command has different signature
    }
    const iframe = this.editor.element;
    if (iframe) {
      iframe.style.transform = clamped === 1 ? '' : `scale(${clamped})`;
      iframe.style.transformOrigin = 'top left';
      iframe.style.width = clamped === 1 ? '100%' : `${100 / clamped}%`;
      iframe.style.height = clamped === 1 ? '100%' : `${100 / clamped}%`;
    }
  }

  async executeCommand(commandId: string): Promise<void> {
    if (!this.editor) return;
    try {
      await this.editor.commands.execute(commandId, undefined, { allowDialog: true });
    } catch {
      // Ignore if studio command is disabled or unsupported
    }
  }

  getZoom(): number {
    return this.currentScale;
  }

  onDirtyChange(cb: (isDirty: boolean) => void): () => void {
    this.dirtyCallbacks.add(cb);
    return () => {
      this.dirtyCallbacks.delete(cb);
    };
  }

  async getEngineVersion(): Promise<string> {
    return this.version;
  }

  setVersionLabel(version: string): void {
    this.version = version;
  }

  unmount(): void {
    this.cleanupListeners();
    if (this.editor) {
      try {
        this.editor.destroy();
      } catch {
        // Ignore destroy errors during teardown
      }
      this.editor = null;
    }
    if (this.container) {
      this.container.querySelectorAll('iframe').forEach((f) => f.remove());
      this.container = null;
    }
    this.dirtyCallbacks.clear();
  }

  private emitDirty(next: boolean): void {
    if (this.lastDirty === next) return;
    this.lastDirty = next;
    for (const cb of this.dirtyCallbacks) {
      try {
        cb(next);
      } catch {
        // Keep other listeners running
      }
    }
  }

  private startDirtyMonitor(): void {
    if (!this.editor) return;
    try {
      this.editor.onDocumentChanged(() => {
        void this.syncDirtyFromState();
      });
    } catch {
      // document-change-events-v1 might not be advertised
    }

    this.pollTimer = setInterval(() => {
      void this.syncDirtyFromState();
    }, 1000);
  }

  private async syncDirtyFromState(): Promise<void> {
    if (!this.editor) return;
    try {
      const state = await this.editor.getDocumentState();
      this.emitDirty(Boolean(state.dirty));
    } catch {
      // Fallback: capability might be unavailable in older studio builds
    }
  }

  private cleanupListeners(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.messageHandler) {
      window.removeEventListener('message', this.messageHandler);
      this.messageHandler = null;
    }
  }
}

export function createDefaultRhwpAdapter(): RhwpAdapter {
  return new RealRhwpAdapter();
}
