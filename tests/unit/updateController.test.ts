import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateBannerViewState } from '../../src/components/UpdateBanner';
import { UpdateController } from '../../src/state/updateController';

describe('UpdateController', () => {
  let dirty = false;
  let bannerViews: UpdateBannerViewState[];
  let switchToStagedBundle: ReturnType<typeof vi.fn>;
  let rollbackBundle: ReturnType<typeof vi.fn>;
  let resetToBuiltinBundle: ReturnType<typeof vi.fn>;
  let reloadTabsWithBundle: ReturnType<typeof vi.fn>;
  let saveAllDirtyTabs: ReturnType<typeof vi.fn>;
  let onNotifyOs: ReturnType<typeof vi.fn>;
  let onBundleSwitched: ReturnType<typeof vi.fn>;
  let controller: UpdateController;

  beforeEach(() => {
    vi.useFakeTimers();
    dirty = false;
    bannerViews = [];
    switchToStagedBundle = vi.fn(async (version: string) => ({
      bundleUrl: `http://127.0.0.1:9999/tok/releases/${version}/index.html`,
      bundleVersion: version,
      bundleSource: 'downloaded',
      previousVersion: '0.9.2',
    }));
    rollbackBundle = vi.fn(async () => ({
      bundleUrl: 'http://127.0.0.1:9999/tok/releases/0.9.2/index.html',
      bundleVersion: '0.9.2',
      bundleSource: 'downloaded',
      previousVersion: null,
    }));
    resetToBuiltinBundle = vi.fn(async () => ({
      bundleUrl: 'http://127.0.0.1:9999/tok/builtin/index.html',
      bundleVersion: '0.9.2',
      bundleSource: 'builtin',
      previousVersion: null,
    }));
    reloadTabsWithBundle = vi.fn(async () => {});
    saveAllDirtyTabs = vi.fn(async () => {
      dirty = false;
      return true;
    });
    onNotifyOs = vi.fn(async () => {});
    onBundleSwitched = vi.fn();

    controller = new UpdateController({
      hasDirtyTabs: () => dirty,
      saveAllDirtyTabs,
      switchToStagedBundle,
      rollbackBundle,
      resetToBuiltinBundle,
      reloadTabsWithBundle,
      onBannerChange: (view) => bannerViews.push(view),
      onBundleSwitched,
      onNotifyOs,
    });
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
  });

  const lastBanner = () => bannerViews[bannerViews.length - 1];

  it('runs 5s countdown on Clean state and applies update automatically', async () => {
    controller.handleBackendEvent({ state: 'Downloading', version: '0.10.0', progress: 50 });
    expect(lastBanner()).toEqual({ kind: 'downloading', version: '0.10.0', progress: 50 });

    controller.handleBackendEvent({
      state: 'ReadyToApply',
      version: '0.10.0',
      releaseNotes: 'Bug fixes',
    });
    expect(controller.getPhase()).toBe('CountdownApply');
    expect(lastBanner()).toEqual({ kind: 'countdown', version: '0.10.0', secondsLeft: 5 });

    await vi.advanceTimersByTimeAsync(5000);

    expect(switchToStagedBundle).toHaveBeenCalledWith('0.10.0');
    expect(reloadTabsWithBundle).toHaveBeenCalledWith(
      'http://127.0.0.1:9999/tok/releases/0.10.0/index.html',
      15000,
      '0.10.0'
    );
    expect(controller.getPhase()).toBe('Applied');
    expect(lastBanner()).toEqual({
      kind: 'applied',
      version: '0.10.0',
      releaseNotes: 'Bug fixes',
    });

    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.getPhase()).toBe('Idle');
    expect(lastBanner()).toEqual({ kind: 'hidden' });
  });

  it('dismisses countdown when user clicks Later', async () => {
    controller.handleBackendEvent({ state: 'ReadyToApply', version: '0.10.0' });
    expect(controller.getPhase()).toBe('CountdownApply');

    controller.dismissLater();
    expect(controller.getPhase()).toBe('Idle');
    await vi.advanceTimersByTimeAsync(6000);
    expect(switchToStagedBundle).not.toHaveBeenCalled();
  });

  it('waits in WaitingDirty when dirty tabs exist and transitions to countdown when saved', async () => {
    dirty = true;
    controller.handleBackendEvent({ state: 'ReadyToApply', version: '0.10.0' });
    expect(controller.getPhase()).toBe('WaitingDirty');
    expect(lastBanner()).toEqual({ kind: 'waiting-dirty', version: '0.10.0' });

    await vi.advanceTimersByTimeAsync(10000);
    expect(switchToStagedBundle).not.toHaveBeenCalled();

    dirty = false;
    controller.onDirtyStateChanged(false);
    expect(controller.getPhase()).toBe('CountdownApply');

    await vi.advanceTimersByTimeAsync(5000);
    expect(switchToStagedBundle).toHaveBeenCalledWith('0.10.0');
    expect(controller.getPhase()).toBe('Applied');
  });

  it('automatically rolls back when new bundle fails 15s healthcheck', async () => {
    reloadTabsWithBundle
      .mockRejectedValueOnce(new Error('rhwp engine ready timeout after 15000ms'))
      .mockResolvedValueOnce(undefined);

    controller.handleBackendEvent({ state: 'ReadyToApply', version: '0.10.0' });
    await controller.applyNow();

    expect(rollbackBundle).toHaveBeenCalledWith('0.10.0');
    expect(reloadTabsWithBundle).toHaveBeenCalledTimes(2);
    expect(controller.getPhase()).toBe('RolledBack');
    expect(lastBanner()).toEqual({
      kind: 'rolled-back',
      failedVersion: '0.10.0',
      restoredVersion: '0.9.2',
    });
  });

  it('displays ShellUpgradeRequired when minShellVersion exceeds shell version', () => {
    controller.handleBackendEvent({
      state: 'ShellUpgradeRequired',
      version: '2.0.0',
      releasePageUrl: 'https://github.com/edwardkim/rhwp/releases',
    });
    expect(controller.getPhase()).toBe('ShellUpgradeRequired');
    expect(lastBanner()).toEqual({
      kind: 'shell-upgrade',
      version: '2.0.0',
      releasePageUrl: 'https://github.com/edwardkim/rhwp/releases',
    });
  });

  it('ignores Checking/Idle while CountdownApply or WaitingDirty is active and preserves pending dot after Later', async () => {
    controller.handleBackendEvent({ state: 'ReadyToApply', version: '0.10.0' });
    expect(controller.getPhase()).toBe('CountdownApply');
    expect(controller.isPendingApply()).toBe(true);

    controller.handleBackendEvent({ state: 'Checking' });
    controller.handleBackendEvent({ state: 'Idle' });
    expect(controller.getPhase()).toBe('CountdownApply');

    controller.dismissLater();
    expect(controller.getPhase()).toBe('Idle');
    expect(controller.isPendingApply()).toBe(true);
  });

  it('automatically rolls back deferred startup bundle if needsHealthCheck fails', async () => {
    reloadTabsWithBundle
      .mockRejectedValueOnce(new Error('boot failure'))
      .mockResolvedValueOnce(undefined);

    await controller.verifyStartupBundle('0.10.0', 'http://127.0.0.1:9999/tok/bundle/index.html');
    expect(rollbackBundle).toHaveBeenCalledWith('0.10.0');
    expect(controller.getPhase()).toBe('RolledBack');
  });
});
