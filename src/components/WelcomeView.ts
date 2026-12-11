import logoUrl from '../assets/logo.svg';
import type { RecentFileEntry } from '../types/ipc';

export interface WelcomeViewCallbacks {
  onOpenFile(): void;
  onNewDocument(): void;
  onOpenRecent(path: string): void;
  onClearRecent(): void;
  onDropPaths(paths: string[]): void;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '방금 전';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}분 전`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.floor(hours / 24);
  if (days === 1) return '어제';
  if (days < 30) return `${days}일 전`;
  return new Date(ts).toLocaleDateString('ko-KR');
}

export class WelcomeView {
  private el: HTMLElement;
  private callbacks: WelcomeViewCallbacks;
  private dropzoneEl!: HTMLElement;
  private recentListEl!: HTMLElement;
  private enginePillEl!: HTMLElement;

  constructor(container: HTMLElement, callbacks: WelcomeViewCallbacks) {
    this.el = container;
    this.callbacks = callbacks;
    this.el.className = 'welcome-view';
    this.el.innerHTML = `
      <div class="welcome-card">
        <div class="welcome-hero">
          <img class="welcome-logo" src="${logoUrl}" alt="Open HWP" width="64" height="64" />
          <div>
            <div class="welcome-title-row">
              <h1 class="welcome-title">Open HWP</h1>
              <span class="engine-pill" data-testid="welcome-engine-pill">Engine: rhwp</span>
            </div>
            <p class="welcome-sub">로컬에서 빠르고 안전하게 HWP · HWPX 문서를 열람하고 편집하세요.</p>
          </div>
        </div>

        <div class="welcome-actions">
          <button type="button" class="btn btn-primary" data-testid="welcome-open-btn">
            파일 열기 <span class="kbd">Ctrl+O</span>
          </button>
          <button type="button" class="btn btn-secondary" data-testid="welcome-new-btn">
            새 문서 만들기 <span class="kbd">Ctrl+N</span>
          </button>
        </div>

        <div class="dropzone" data-testid="welcome-dropzone">
          <span aria-hidden="true">📄</span>
          <span><strong>.hwp / .hwpx</strong> 파일을 여기에 끌어다 놓으세요</span>
        </div>

        <div>
          <div class="recent-header">
            <span>최근 연 파일</span>
            <button type="button" class="recent-clear-btn" data-testid="welcome-clear-recent">목록 비우기</button>
          </div>
          <div class="recent-list" data-testid="welcome-recent-list"></div>
        </div>

        <p class="welcome-copyright" data-testid="welcome-copyright">Copyright. 2026 (주)키텍 Co., Ltd.</p>
      </div>
    `;

    this.enginePillEl = this.el.querySelector('[data-testid="welcome-engine-pill"]') as HTMLElement;
    this.dropzoneEl = this.el.querySelector('[data-testid="welcome-dropzone"]') as HTMLElement;
    this.recentListEl = this.el.querySelector('[data-testid="welcome-recent-list"]') as HTMLElement;

    this.el
      .querySelector('[data-testid="welcome-open-btn"]')
      ?.addEventListener('click', () => this.callbacks.onOpenFile());
    this.el
      .querySelector('[data-testid="welcome-new-btn"]')
      ?.addEventListener('click', () => this.callbacks.onNewDocument());
    this.el
      .querySelector('[data-testid="welcome-clear-recent"]')
      ?.addEventListener('click', () => this.callbacks.onClearRecent());

    this.bindDragAndDrop();
  }

  setDragOver(active: boolean): void {
    this.dropzoneEl.classList.toggle('drag-over', active);
  }

  render(bundleVersion: string, recentFiles: RecentFileEntry[], visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
    this.enginePillEl.textContent = `Engine: rhwp v${bundleVersion}`;

    this.recentListEl.innerHTML = '';
    if (recentFiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'recent-empty';
      empty.textContent = '최근 연 문서가 없습니다. 파일을 열거나 새 문서를 만들어 시작하세요.';
      this.recentListEl.appendChild(empty);
      return;
    }

    for (const entry of recentFiles.slice(0, 10)) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'recent-row';
      if (!entry.exists) row.classList.add('missing');
      row.disabled = !entry.exists;
      row.title = entry.exists ? entry.path : `${entry.path} (파일 없음)`;

      const left = document.createElement('div');
      left.className = 'recent-left';

      const chip = document.createElement('span');
      const fmt = entry.format.toLowerCase() === 'hwp' ? 'hwp' : 'hwpx';
      chip.className = `fmt-chip chip-${fmt}`;
      chip.textContent = fmt.toUpperCase();
      left.appendChild(chip);

      const meta = document.createElement('div');
      meta.className = 'recent-meta';

      const name = document.createElement('div');
      name.className = 'recent-name';
      name.textContent = entry.name;
      meta.appendChild(name);

      const path = document.createElement('div');
      path.className = 'recent-path';
      path.textContent = entry.exists ? entry.path : `${entry.path} (파일 없음)`;
      meta.appendChild(path);

      left.appendChild(meta);
      row.appendChild(left);

      const time = document.createElement('span');
      time.className = 'recent-time';
      time.textContent = formatRelativeTime(entry.lastOpenedAt);
      row.appendChild(time);

      if (entry.exists) {
        row.addEventListener('click', () => this.callbacks.onOpenRecent(entry.path));
      }
      this.recentListEl.appendChild(row);
    }
  }

  private bindDragAndDrop(): void {
    this.dropzoneEl.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      this.setDragOver(true);
    });
    this.dropzoneEl.addEventListener('dragleave', () => {
      this.setDragOver(false);
    });
    this.dropzoneEl.addEventListener('drop', (ev) => {
      ev.preventDefault();
      this.setDragOver(false);
      const files = ev.dataTransfer?.files;
      if (!files || files.length === 0) return;
      const paths: string[] = [];
      for (const f of Array.from(files)) {
        const anyFile = f as File & { path?: string };
        if (anyFile.path && /\.(hwp|hwpx)$/i.test(anyFile.path)) {
          paths.push(anyFile.path);
        }
      }
      if (paths.length > 0) {
        this.callbacks.onDropPaths(paths);
      }
    });
  }
}
