import type { UpdateBannerViewState } from '../components/UpdateBanner';
import type { BundleSwitchResult, BundleUpdateStatusEvent } from '../types/ipc';

export type UpdateControllerPhase =
  | 'Idle'
  | 'Checking'
  | 'Downloading'
  | 'Verifying'
  | 'WaitingDirty'
  | 'CountdownApply'
  | 'Reloading'
  | 'Applied'
  | 'RolledBack'
  | 'ShellUpgradeRequired'
  | 'Failed';

export interface UpdateControllerDeps {
  hasDirtyTabs(): boolean;
  saveAllDirtyTabs(): Promise<boolean>;
  switchToStagedBundle(version: string): Promise<BundleSwitchResult>;
  markBundleVerified?(): Promise<void>;
  rollbackBundle(failedVersion?: string): Promise<BundleSwitchResult>;
  resetToBuiltinBundle(): Promise<BundleSwitchResult>;
  reloadTabsWithBundle(bundleUrl: string, timeoutMs: number, newVersion?: string): Promise<void>;
  onBannerChange(view: UpdateBannerViewState): void;
  onBundleSwitched(result: BundleSwitchResult): void;
  onNotifyOs?(title: string, body: string): Promise<void>;
  countdownSeconds?: number;
  healthCheckTimeoutMs?: number;
  appliedAutoHideMs?: number;
}

export class UpdateController {
  private deps: UpdateControllerDeps;
  private phase: UpdateControllerPhase = 'Idle';
  private stagedVersion: string | null = null;
  private deferredVersion: string | null = null;
  private releaseNotes: string | undefined;
  private secondsLeft = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private autoHideTimer: ReturnType<typeof setTimeout> | null = null;
  private countdownSeconds: number;
  private healthCheckTimeoutMs: number;
  private appliedAutoHideMs: number;

  constructor(deps: UpdateControllerDeps) {
    this.deps = deps;
    this.countdownSeconds = deps.countdownSeconds ?? 5;
    this.healthCheckTimeoutMs = deps.healthCheckTimeoutMs ?? 15000;
    this.appliedAutoHideMs = deps.appliedAutoHideMs ?? 5000;
  }

  getPhase(): UpdateControllerPhase {
    return this.phase;
  }

  isPendingApply(): boolean {
    return (
      this.phase === 'WaitingDirty' ||
      this.phase === 'CountdownApply' ||
      this.deferredVersion !== null
    );
  }

  async verifyStartupBundle(bundleVersion: string, bundleUrl: string): Promise<void> {
    try {
      await this.deps.reloadTabsWithBundle(bundleUrl, this.healthCheckTimeoutMs, bundleVersion);
      await this.deps.markBundleVerified?.();
    } catch {
      await this.performAutoRollback(bundleVersion);
    }
  }

  handleBackendEvent(ev: BundleUpdateStatusEvent): void {
    const isApplyingOrWaiting =
      this.phase === 'WaitingDirty' ||
      this.phase === 'CountdownApply' ||
      this.phase === 'Reloading';

    switch (ev.state) {
      case 'Idle':
        if (isApplyingOrWaiting) return;
        if (this.phase === 'Checking' || this.phase === 'Downloading' || this.phase === 'Verifying') {
          this.phase = 'Idle';
          this.deps.onBannerChange({ kind: 'hidden' });
        }
        break;
      case 'Checking':
        if (isApplyingOrWaiting) return;
        this.phase = 'Checking';
        break;
      case 'Downloading':
        this.clearTimers();
        this.phase = 'Downloading';
        this.stagedVersion = ev.version ?? null;
        this.deps.onBannerChange({
          kind: 'downloading',
          version: ev.version || '',
          progress: ev.progress ?? 0,
        });
        break;
      case 'Verifying':
      case 'Staging':
        this.clearTimers();
        this.phase = 'Verifying';
        this.stagedVersion = ev.version ?? this.stagedVersion;
        this.deps.onBannerChange({
          kind: 'verifying',
          version: this.stagedVersion || '',
        });
        break;
      case 'ReadyToApply':
        this.stagedVersion = ev.version ?? this.stagedVersion;
        this.deferredVersion = null;
        this.releaseNotes = ev.releaseNotes;
        if (!this.stagedVersion) return;
        this.enterReadyState(this.stagedVersion);
        break;
      case 'ShellUpgradeRequired':
        this.clearTimers();
        this.phase = 'ShellUpgradeRequired';
        this.deps.onBannerChange({
          kind: 'shell-upgrade',
          version: ev.version || '',
          releasePageUrl: ev.releasePageUrl || 'https://github.com/edwardkim/rhwp/releases',
        });
        break;
      case 'Failed':
        this.clearTimers();
        this.phase = 'Failed';
        this.deps.onBannerChange({
          kind: 'failed',
          message: ev.error || '알 수 없는 오류가 발생했습니다.',
        });
        break;
    }
  }

  onDirtyStateChanged(hasDirty: boolean): void {
    if (!this.stagedVersion) return;
    if (this.phase === 'WaitingDirty' && !hasDirty) {
      this.startCountdown(this.stagedVersion);
    } else if (this.phase === 'CountdownApply' && hasDirty) {
      this.stopCountdown();
      this.phase = 'WaitingDirty';
      this.deps.onBannerChange({ kind: 'waiting-dirty', version: this.stagedVersion });
    }
  }

  async applyNow(): Promise<void> {
    if (!this.stagedVersion) return;
    const version = this.stagedVersion;
    this.clearTimers();
    this.phase = 'Reloading';

    try {
      const switched = await this.deps.switchToStagedBundle(version);
      await this.deps.reloadTabsWithBundle(
        switched.bundleUrl,
        this.healthCheckTimeoutMs,
        switched.bundleVersion
      );
      await this.deps.markBundleVerified?.();
      this.deps.onBundleSwitched(switched);
      this.stagedVersion = null;
      this.deferredVersion = null;
      this.phase = 'Applied';
      this.deps.onBannerChange({
        kind: 'applied',
        version: switched.bundleVersion,
        releaseNotes: this.releaseNotes,
      });
      void this.deps.onNotifyOs?.(
        'Open HWP 엔진 업데이트 완료',
        `rhwp v${switched.bundleVersion} 엔진이 적용되었습니다.`
      );
      this.autoHideTimer = setTimeout(() => {
        if (this.phase === 'Applied') {
          this.dismissBanner();
        }
      }, this.appliedAutoHideMs);
    } catch {
      await this.performAutoRollback(version);
    }
  }

  async saveAllAndApply(): Promise<void> {
    const saved = await this.deps.saveAllDirtyTabs();
    if (!saved) return;
    if (!this.deps.hasDirtyTabs()) {
      await this.applyNow();
    }
  }

  dismissLater(): void {
    this.clearTimers();
    this.deferredVersion = this.stagedVersion;
    this.stagedVersion = null;
    this.phase = 'Idle';
    this.deps.onBannerChange({ kind: 'hidden' });
  }

  dismissBanner(): void {
    this.clearTimers();
    if (this.phase !== 'WaitingDirty' && this.phase !== 'CountdownApply') {
      this.phase = 'Idle';
    }
    this.deps.onBannerChange({ kind: 'hidden' });
  }

  async manualRollback(currentDownloadedVersion?: string): Promise<BundleSwitchResult> {
    this.clearTimers();
    this.deferredVersion = null;
    const res = await this.deps.rollbackBundle(currentDownloadedVersion);
    await this.deps.reloadTabsWithBundle(
      res.bundleUrl,
      this.healthCheckTimeoutMs,
      res.bundleVersion
    );
    await this.deps.markBundleVerified?.();
    this.deps.onBundleSwitched(res);
    this.phase = 'Idle';
    this.deps.onBannerChange({ kind: 'hidden' });
    return res;
  }

  async resetToBuiltin(): Promise<BundleSwitchResult> {
    this.clearTimers();
    this.deferredVersion = null;
    const res = await this.deps.resetToBuiltinBundle();
    await this.deps.reloadTabsWithBundle(
      res.bundleUrl,
      this.healthCheckTimeoutMs,
      res.bundleVersion
    );
    await this.deps.markBundleVerified?.();
    this.deps.onBundleSwitched(res);
    this.phase = 'Idle';
    this.deps.onBannerChange({ kind: 'hidden' });
    return res;
  }

  dispose(): void {
    this.clearTimers();
  }

  private enterReadyState(version: string): void {
    if (this.deps.hasDirtyTabs()) {
      this.stopCountdown();
      this.phase = 'WaitingDirty';
      this.deps.onBannerChange({ kind: 'waiting-dirty', version });
      void this.deps.onNotifyOs?.(
        'Open HWP 업데이트 준비 완료',
        `rhwp v${version} 업데이트가 준비되었습니다. 미저장 문서를 저장하면 적용됩니다.`
      );
    } else {
      this.startCountdown(version);
      void this.deps.onNotifyOs?.(
        'Open HWP 업데이트 준비 완료',
        `rhwp v${version} 업데이트를 잠시 후 자동으로 적용합니다.`
      );
    }
  }

  private startCountdown(version: string): void {
    this.stopCountdown();
    this.phase = 'CountdownApply';
    this.secondsLeft = this.countdownSeconds;
    this.deps.onBannerChange({
      kind: 'countdown',
      version,
      secondsLeft: this.secondsLeft,
    });

    this.countdownTimer = setInterval(() => {
      if (this.phase !== 'CountdownApply') {
        this.stopCountdown();
        return;
      }
      this.secondsLeft -= 1;
      if (this.secondsLeft <= 0) {
        this.stopCountdown();
        void this.applyNow();
      } else {
        this.deps.onBannerChange({
          kind: 'countdown',
          version,
          secondsLeft: this.secondsLeft,
        });
      }
    }, 1000);
  }

  private async performAutoRollback(failedVersion: string): Promise<void> {
    this.clearTimers();
    this.deferredVersion = null;
    try {
      const fb = await this.deps.rollbackBundle(failedVersion);
      await this.deps.reloadTabsWithBundle(
        fb.bundleUrl,
        this.healthCheckTimeoutMs,
        fb.bundleVersion
      );
      await this.deps.markBundleVerified?.();
      this.deps.onBundleSwitched(fb);
      this.stagedVersion = null;
      this.phase = 'RolledBack';
      this.deps.onBannerChange({
        kind: 'rolled-back',
        failedVersion,
        restoredVersion: fb.bundleVersion,
      });
      void this.deps.onNotifyOs?.(
        'Open HWP 자동 롤백 완료',
        `새 엔진(v${failedVersion}) 로딩에 실패하여 v${fb.bundleVersion}으로 복구되었습니다.`
      );
    } catch (err) {
      this.phase = 'Failed';
      this.deps.onBannerChange({
        kind: 'failed',
        message: err instanceof Error ? err.message : '롤백 중 오류가 발생했습니다.',
      });
    }
  }

  private stopCountdown(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopCountdown();
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer);
      this.autoHideTimer = null;
    }
  }
}
