import { beforeEach, describe, expect, it, vi } from 'vitest';

type AlarmName = 'CQD_ANALYTICS_FLUSH' | 'CQD_ANALYTICS_CONFIG' | 'CQD_CHANGELOG_DAILY';
async function loadAlarmModule(isFirefox = false) {
  vi.resetModules();
  const flushSpy = vi.fn();
  const refreshSpy = vi.fn(async () => {});

  vi.doMock('../entrypoints/utils/analytics', () => ({
    Analytics: { flush: flushSpy },
    refreshRemoteAnalyticsConfig: refreshSpy,
  }));
  vi.doMock('../entrypoints/background/state', () => ({
    IS_FIREFOX: isFirefox,
  }));

  const mod = await import('../entrypoints/background/analytics-alarm');
  return { mod, flushSpy, refreshSpy };
}

describe('background analytics alarm', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    (chrome as any).alarms = {
      create: vi.fn(),
      onAlarm: {
        addListener: vi.fn(),
      },
    };
  });

  it('initializes the flush alarm once, clears the retired changelog alarm, and dispatches the flush handler', async () => {
    const { mod, flushSpy } = await loadAlarmModule(false);
    const addListener = (chrome as any).alarms.onAlarm.addListener as ReturnType<typeof vi.fn>;
    (chrome as any).alarms.clear = vi.fn();
    mod.ensureAnalyticsAlarm();
    mod.ensureAnalyticsAlarm();

    expect((chrome as any).alarms.create).toHaveBeenCalledTimes(1);
    expect((chrome as any).alarms.create).toHaveBeenCalledWith('CQD_ANALYTICS_FLUSH', { periodInMinutes: 60 });
    expect((chrome as any).alarms.clear).toHaveBeenCalledWith('CQD_CHANGELOG_DAILY');
    expect(addListener).toHaveBeenCalledTimes(1);

    const listener = addListener.mock.calls[0]?.[0] as (alarm: { name: AlarmName }) => void;
    listener({ name: 'CQD_ANALYTICS_FLUSH' });
    expect(flushSpy).toHaveBeenCalledTimes(1);
  });

  it('never schedules a remote-config or changelog alarm on the free model', async () => {
    const { mod } = await loadAlarmModule(false);
    mod.ensureAnalyticsAlarm();

    const create = (chrome as any).alarms.create as ReturnType<typeof vi.fn>;
    const configCall = create.mock.calls.find((call) => call[0] === 'CQD_ANALYTICS_CONFIG');
    expect(configCall).toBeUndefined();
    const changelogCall = create.mock.calls.find((call) => call[0] === 'CQD_CHANGELOG_DAILY');
    expect(changelogCall).toBeUndefined();
  });

  it('no-ops when alarms API is unavailable', async () => {
    const { mod } = await loadAlarmModule();
    (chrome as any).alarms = undefined;
    expect(() => mod.ensureAnalyticsAlarm()).not.toThrow();
  });
});
