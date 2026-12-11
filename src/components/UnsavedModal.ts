import type { DocumentTab, UnsavedPromptAction } from '../types/tab';
import { attachModalFocusTrap } from '../utils/modalFocus';

export class UnsavedModal {
  private backdropEl: HTMLElement;
  private resolver: ((action: UnsavedPromptAction) => void) | null = null;
  private detachTrap: (() => void) | null = null;
  private previousFocusEl: HTMLElement | null = null;

  constructor() {
    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'modal-backdrop hidden';
    this.backdropEl.dataset.testid = 'unsaved-modal-backdrop';
    document.body.appendChild(this.backdropEl);

    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && this.resolver) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        this.finish('cancel');
      }
    });
  }

  prompt(tabs: DocumentTab[], isAppQuit = false): Promise<UnsavedPromptAction> {
    if (this.resolver) {
      this.finish('cancel');
    }

    this.previousFocusEl = document.activeElement as HTMLElement | null;

    const discardLabel = isAppQuit ? '저장하지 않고 종료' : '저장 안 함';
    const saveLabel = isAppQuit
      ? '모두 저장 후 종료'
      : tabs.length > 1
        ? '모두 저장'
        : '저장';
    const desc = isAppQuit
      ? '앱을 종료하기 전에 아래 문서의 변경 내용을 저장하시겠습니까?'
      : `'${tabs[0]?.fileName ?? '문서'}'의 변경 내용을 저장하시겠습니까?`;

    const listItems = tabs
      .map(
        (t) =>
          `<div class="confirm-item"><span class="tab-dirty-dot"></span><strong>${escapeHtml(t.fileName)}</strong></div>`
      )
      .join('');

    this.backdropEl.innerHTML = `
      <div class="modal-card confirm-modal" role="dialog" aria-modal="true" aria-labelledby="unsaved-modal-title">
        <h3 id="unsaved-modal-title" class="confirm-title">저장하지 않은 변경 내용이 있습니다</h3>
        <p class="confirm-desc">${desc}</p>
        <div class="confirm-list">${listItems}</div>
        <div class="confirm-actions">
          <button type="button" class="btn btn-danger-outline" data-testid="unsaved-discard">${discardLabel}</button>
          <div class="confirm-actions-right">
            <button type="button" class="btn btn-secondary" data-testid="unsaved-cancel">취소</button>
            <button type="button" class="btn btn-primary" data-testid="unsaved-save">${saveLabel}</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(this.backdropEl);
    this.backdropEl.classList.remove('hidden');

    const dialog = this.backdropEl.querySelector('[role="dialog"]') as HTMLElement;
    this.detachTrap?.();
    this.detachTrap = attachModalFocusTrap(dialog);

    const saveBtn = this.backdropEl.querySelector('[data-testid="unsaved-save"]') as HTMLButtonElement;
    const cancelBtn = this.backdropEl.querySelector('[data-testid="unsaved-cancel"]') as HTMLButtonElement;
    const discardBtn = this.backdropEl.querySelector('[data-testid="unsaved-discard"]') as HTMLButtonElement;

    saveBtn.focus();

    return new Promise<UnsavedPromptAction>((resolve) => {
      this.resolver = resolve;
      saveBtn.addEventListener('click', () => this.finish('save'));
      cancelBtn.addEventListener('click', () => this.finish('cancel'));
      discardBtn.addEventListener('click', () => this.finish('discard'));
    });
  }

  private finish(action: UnsavedPromptAction): void {
    this.detachTrap?.();
    this.detachTrap = null;
    this.backdropEl.classList.add('hidden');
    const prev = this.previousFocusEl;
    this.previousFocusEl = null;
    const res = this.resolver;
    this.resolver = null;
    if (prev && prev.isConnected) prev.focus();
    res?.(action);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
