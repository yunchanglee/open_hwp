import type { DocumentTab } from '../types/tab';

export interface StatusBarCallbacks {
  onClickEngine(): void;
}

export function truncateMiddle(text: string, maxLen = 64): string {
  if (text.length <= maxLen) return text;
  const keep = Math.max(8, Math.floor((maxLen - 3) / 2));
  return `${text.slice(0, keep)}...${text.slice(text.length - keep)}`;
}

export class StatusBar {
  private el: HTMLElement;
  private leftGroupEl: HTMLElement;
  private memorySummaryEl: HTMLElement;
  private engineBtn: HTMLButtonElement;
  private liveDotEl: HTMLElement;
  private engineLabelEl: HTMLElement;

  constructor(container: HTMLElement, callbacks: StatusBarCallbacks) {
    this.el = container;
    this.el.className = 'status-bar';
    this.el.innerHTML = `
      <div class="status-group" data-testid="status-left"></div>
      <div class="status-group">
        <span class="status-mono" data-testid="status-memory"></span>
        <button type="button" class="engine-status-btn" data-testid="status-engine-btn" title="클릭하여 엔진 상태 및 설정 열기">
          <span class="live-dot"></span>
          <span data-testid="status-engine-label">Engine: rhwp</span>
        </button>
      </div>
    `;

    this.leftGroupEl = this.el.querySelector('[data-testid="status-left"]') as HTMLElement;
    this.memorySummaryEl = this.el.querySelector('[data-testid="status-memory"]') as HTMLElement;
    this.engineBtn = this.el.querySelector('[data-testid="status-engine-btn"]') as HTMLButtonElement;
    this.liveDotEl = this.el.querySelector('.live-dot') as HTMLElement;
    this.engineLabelEl = this.el.querySelector('[data-testid="status-engine-label"]') as HTMLElement;

    this.engineBtn.addEventListener('click', () => callbacks.onClickEngine());
  }

  render(params: {
    activeTab: DocumentTab | null;
    totalTabs: number;
    memory: { activeMounted: number; maxMounted: number; suspended: number };
    bundleVersion: string;
    updatePending?: boolean;
    statusNotice?: string | null;
  }): void {
    const { activeTab, totalTabs, memory, bundleVersion, updatePending, statusNotice } = params;

    this.leftGroupEl.innerHTML = '';
    if (!activeTab) {
      const idle = document.createElement('span');
      idle.className = 'status-mono';
      idle.textContent = statusNotice || '준비됨 · 파일을 열거나 새 문서를 만드세요';
      this.leftGroupEl.appendChild(idle);
    } else {
      const pathSpan = document.createElement('span');
      pathSpan.className = 'status-path';
      const fullPath = activeTab.filePath || `${activeTab.fileName} (저장되지 않은 새 문서)`;
      pathSpan.textContent = truncateMiddle(fullPath, 68);
      pathSpan.title = fullPath;
      this.leftGroupEl.appendChild(pathSpan);

      const chip = document.createElement('span');
      chip.className = `fmt-chip chip-${activeTab.format}`;
      chip.textContent = activeTab.format.toUpperCase();
      this.leftGroupEl.appendChild(chip);

      const dirtySpan = document.createElement('span');
      if (activeTab.isDirty) {
        dirtySpan.className = 'status-dirty';
        dirtySpan.textContent = '● 수정됨';
      } else {
        dirtySpan.className = 'status-clean';
        dirtySpan.textContent = '저장됨';
      }
      this.leftGroupEl.appendChild(dirtySpan);

      if (statusNotice) {
        const notice = document.createElement('span');
        notice.className = 'status-mono';
        notice.textContent = `· ${statusNotice}`;
        this.leftGroupEl.appendChild(notice);
      }
    }

    if (totalTabs >= 2) {
      this.memorySummaryEl.textContent =
        memory.suspended > 0
          ? `활성 ${memory.activeMounted}/${memory.maxMounted} · 절전 ${memory.suspended}`
          : `활성 ${memory.activeMounted}/${memory.maxMounted}`;
      this.memorySummaryEl.classList.remove('hidden');
    } else {
      this.memorySummaryEl.classList.add('hidden');
    }

    this.liveDotEl.classList.toggle('pending', Boolean(updatePending));
    this.engineLabelEl.textContent = `Engine: rhwp v${bundleVersion}`;
  }
}
