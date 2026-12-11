import type { DocumentTab } from '../types/tab';

export interface TabBarCallbacks {
  onSelect(tabId: string): void;
  onClose(tabId: string): void;
  onNewTab(): void;
}

export class TabBar {
  private el: HTMLElement;
  private listEl: HTMLElement;
  private addBtn: HTMLButtonElement;
  private callbacks: TabBarCallbacks;

  constructor(container: HTMLElement, callbacks: TabBarCallbacks) {
    this.el = container;
    this.callbacks = callbacks;
    this.el.className = 'tab-bar';
    this.el.innerHTML = `
      <div class="tab-list" role="tablist" aria-label="열린 문서 탭"></div>
      <button type="button" class="tab-add" title="새 문서 만들기 (Ctrl+N)" aria-label="새 문서 만들기">+</button>
    `;
    this.listEl = this.el.querySelector('.tab-list') as HTMLElement;
    this.addBtn = this.el.querySelector('.tab-add') as HTMLButtonElement;
    this.addBtn.addEventListener('click', () => this.callbacks.onNewTab());
  }

  render(tabs: DocumentTab[], activeTabId: string | null): void {
    this.listEl.innerHTML = '';

    tabs.forEach((tab, index) => {
      const isActive = tab.id === activeTabId;
      const isSuspended = tab.lifecycle === 'suspended';

      const tabEl = document.createElement('div');
      tabEl.className = 'tab-item';
      if (isActive) tabEl.classList.add('active');
      if (tab.isDirty) tabEl.classList.add('dirty');
      if (isSuspended) tabEl.classList.add('suspended');

      tabEl.setAttribute('role', 'tab');
      tabEl.setAttribute('aria-selected', String(isActive));
      tabEl.setAttribute('tabindex', isActive ? '0' : '-1');
      tabEl.dataset.tabId = tab.id;
      tabEl.title = isSuspended
        ? '메모리 절약 중 · 클릭 시 즉시 복원'
        : tab.filePath || tab.fileName;

      const dot = document.createElement('span');
      dot.className = `tab-fmt-dot fmt-${tab.format}`;
      tabEl.appendChild(dot);

      const nameSpan = document.createElement('span');
      nameSpan.className = 'tab-name';
      nameSpan.textContent = tab.fileName;
      tabEl.appendChild(nameSpan);

      if (isSuspended) {
        const sleepTag = document.createElement('span');
        sleepTag.className = 'tab-sleep-tag';
        sleepTag.textContent = '절전';
        tabEl.appendChild(sleepTag);
      }

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tab-close-btn';
      closeBtn.setAttribute('aria-label', `${tab.fileName} 탭 닫기`);
      closeBtn.title = `${tab.fileName} 닫기 (Ctrl+W)`;

      if (tab.isDirty) {
        const dirtyDot = document.createElement('span');
        dirtyDot.className = 'tab-dirty-dot';
        dirtyDot.title = '저장되지 않은 변경 내용';
        closeBtn.appendChild(dirtyDot);
      }

      const closeGlyph = document.createElement('span');
      closeGlyph.className = 'tab-close-glyph';
      closeGlyph.textContent = '×';
      closeBtn.appendChild(closeGlyph);

      closeBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.callbacks.onClose(tab.id);
      });

      tabEl.addEventListener('click', () => {
        this.callbacks.onSelect(tab.id);
      });

      tabEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          this.callbacks.onSelect(tab.id);
        } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          ev.preventDefault();
          const delta = ev.key === 'ArrowRight' ? 1 : -1;
          const nextIdx = (index + delta + tabs.length) % tabs.length;
          const nextTab = tabs[nextIdx];
          if (nextTab) {
            this.callbacks.onSelect(nextTab.id);
            requestAnimationFrame(() => {
              const target = this.listEl.querySelector<HTMLElement>(
                `[data-tab-id="${nextTab.id}"]`
              );
              target?.focus();
            });
          }
        }
      });

      tabEl.appendChild(closeBtn);
      this.listEl.appendChild(tabEl);
    });
  }
}
