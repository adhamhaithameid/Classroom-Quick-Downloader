import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as iconManager from '../entrypoints/background/icon-manager';
import {
  UPDATE_CHECK_ALARM,
  createUpdateDotController,
  ensureUpdateCheckAlarm,
} from '../entrypoints/background/update-dot';
import { CHANGELOG_SEEN_KEY, UPDATE_STATE_KEY } from '../entrypoints/utils/update-state';

const DAY_MS = 24 * 60 * 60 * 1000;

function makeChrome() {
  const store: Record<string, unknown> = {};
  const setIcon = vi.fn();
  (chrome as any).runtime = { getManifest: () => ({ version: '1.9.3' }), id: 'test' };
  (chrome as any).storage = {
    local: {
      get: vi.fn(async (key: string) => (key in store ? { [key]: store[key] } : {})),
      set: vi.fn(async (patch: Record<string, unknown>) => {
        Object.assign(store, patch);
      }),
    },
    onChanged: { addListener: vi.fn() },
  };
  (chrome as any).tabs = { query: vi.fn((_q: unknown, cb: (t: unknown[]) => void) => cb([])) };
  (chrome as any).action = { setIcon };
  (chrome as any).alarms = { create: vi.fn() };
  return { store, setIcon, alarmCreate: (chrome as any).alarms.create };
}

function changelogResponse(latest: string) {
  return new Response(
    JSON.stringify({ ok: true, entries: [{ version: latest }, { version: '1.0.1' }] }),
    { status: 200 },
  );
}

describe('background update dot (08fg.3)', () => {
  let env: ReturnType<typeof makeChrome>;
  let decorate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    env = makeChrome();
    decorate = vi.spyOn(iconManager, 'setIconDecorationPaths');
    iconManager.setIconDecorationPaths(null); // clear leaked module state
    decorate.mockClear(); // the reset call is not an assertion subject
  });

  it('fetches the live changelog and decorates the icon for a newer unseen version', async () => {
    const fetchImpl = vi.fn(async () => changelogResponse('1.9.4'));
    const c = createUpdateDotController({ fetchImpl, now: () => 1_000 * DAY_MS });
    await c.checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({ latestVersion: '1.9.4' });
    expect(decorate).toHaveBeenLastCalledWith({
      color: expect.objectContaining({ 16: 'icon/dot/16.png', 128: 'icon/dot/128.png' }),
      gray: expect.objectContaining({ 16: 'icon/dot-gray/16.png' }),
    });
  });

  it('skips the decoration when the installed version is not older', async () => {
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.3')),
      now: () => 1_000 * DAY_MS,
    });
    await c.checkNow();
    expect(decorate).toHaveBeenLastCalledWith(null);
  });

  it('dismisses the dot when the seen map covers the latest version', async () => {
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.4')),
      now: () => 1_000 * DAY_MS,
    });
    await c.checkNow();
    expect(decorate).toHaveBeenLastCalledWith(expect.objectContaining({ color: expect.anything() }));

    env.store[CHANGELOG_SEEN_KEY] = { '1.9.4': 'tok' };
    await c.onStorageChanged(CHANGELOG_SEEN_KEY);
    expect(decorate).toHaveBeenLastCalledWith(null);
  });

  it('is staleness-gated: a second check within 12h does not fetch', async () => {
    const fetchImpl = vi.fn(async () => changelogResponse('1.9.4'));
    let t = 1_000 * DAY_MS;
    const c = createUpdateDotController({ fetchImpl, now: () => t });
    await c.checkNow();
    t += DAY_MS / 4; // 6h < the 12h gate
    await c.checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    t += DAY_MS;
    await c.checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('force bypasses the staleness gate', async () => {
    const fetchImpl = vi.fn(async () => changelogResponse('1.9.4'));
    const t = 1_000 * DAY_MS;
    const c = createUpdateDotController({ fetchImpl, now: () => t });
    await c.checkNow();
    await c.checkNow(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('keeps the previous state when the fetch fails', async () => {
    const t = 1_000 * DAY_MS;
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.4')),
      now: () => t,
    });
    await c.checkNow();
    const fail = createUpdateDotController({
      fetchImpl: vi.fn(async () => new Response('{}', { status: 500 })),
      now: () => t + DAY_MS,
    });
    await fail.checkNow();
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({ latestVersion: '1.9.4' });
  });

  it('backs off after a failed fetch instead of refetching on every wake', async () => {
    // 2026-12 incident: a failing /changelog left checkedAt untouched, so every
    // service-worker wake refetched and burned the worker's daily quota.
    let t = 1_000 * DAY_MS;
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 500 }));
    const c = createUpdateDotController({ fetchImpl, now: () => t });
    await c.checkNow();
    t += 5 * 60 * 1000; // next wake, 5 min later
    await c.checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    t += 60 * 60 * 1000; // past the 1h failure back-off
    await c.checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('backs off after a network error too', async () => {
    let t = 1_000 * DAY_MS;
    const fetchImpl = vi.fn(async (): Promise<Response> => {
      throw new TypeError('Failed to fetch');
    });
    const c = createUpdateDotController({ fetchImpl, now: () => t });
    await c.checkNow();
    t += 60 * 1000;
    await c.checkNow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('keeps state written while a failing check was in flight', async () => {
    // CI qa-09: the boot check failed slowly, then wrote the state it read
    // before the fetch and wiped an update signal stored in the meantime.
    const t = 1_000 * DAY_MS;
    const fetchImpl = vi.fn(async () => {
      env.store[UPDATE_STATE_KEY] = { latestVersion: '9.9.9', checkedAt: t, pendingVersion: '1.9.3', pendingReason: 'updated' };
      return new Response('{}', { status: 500 });
    });
    const c = createUpdateDotController({ fetchImpl, now: () => t });
    await c.checkNow(true);
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({ latestVersion: '9.9.9', pendingVersion: '1.9.3', pendingReason: 'updated' });
  });

  it('keeps the known version when the worker answers degraded or empty', async () => {
    const t = 1_000 * DAY_MS;
    const ok = createUpdateDotController({ fetchImpl: vi.fn(async () => changelogResponse('1.9.4')), now: () => t });
    await ok.checkNow();
    for (const body of [{ ok: true, entries: [], meta: { degraded: true } }, { ok: true, entries: [] }]) {
      const degraded = createUpdateDotController({
        fetchImpl: vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
        now: () => t + DAY_MS,
      });
      await degraded.checkNow(true);
      expect(env.store[UPDATE_STATE_KEY]).toMatchObject({ latestVersion: '1.9.4' });
    }
  });

  it('a failed check never writes the shared update state', async () => {
    // Production QA replay: another writer seeded the state between the
    // re-read and the write. A failure now writes only its own back-off key.
    const t = 1_000 * DAY_MS;
    env.store[UPDATE_STATE_KEY] = { latestVersion: '9.9.9', checkedAt: 0, pendingVersion: null, pendingReason: null };
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => new Response('{}', { status: 500 })),
      now: () => t,
    });
    await c.checkNow(true);
    const writes = (chrome.storage.local.set as ReturnType<typeof vi.fn>).mock.calls.map((call) => Object.keys(call[0]));
    expect(writes.flat()).not.toContain(UPDATE_STATE_KEY);
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({ latestVersion: '9.9.9', checkedAt: 0 });
  });

  it('routes the update-check alarm to checkNow', async () => {
    const fetchImpl = vi.fn(async () => changelogResponse('1.9.4'));
    const c = createUpdateDotController({ fetchImpl, now: () => 1_000 * DAY_MS });
    await c.onAlarm(UPDATE_CHECK_ALARM);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await c.onAlarm('unrelated-alarm');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('shows the dot when the browser just applied an update (onInstalled update)', async () => {
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.3')),
      now: () => 1_000 * DAY_MS,
    });
    await c.onInstalled({ reason: 'update', previousVersion: '1.9.2' });
    expect(decorate).toHaveBeenLastCalledWith(expect.objectContaining({ color: expect.anything() }));
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({
      pendingVersion: '1.9.3',
      pendingReason: 'updated',
    });
  });

  it('ignores a fresh install', async () => {
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.4')),
      now: () => 1_000 * DAY_MS,
    });
    await c.onInstalled({ reason: 'install' });
    expect(env.store[UPDATE_STATE_KEY]).toBeUndefined();
    expect(decorate).not.toHaveBeenCalled();
  });

  it('shows the dot when the browser schedules an update (onUpdateAvailable)', async () => {
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.3')),
      now: () => 1_000 * DAY_MS,
    });
    await c.onRuntimeUpdateAvailable('1.9.5');
    expect(decorate).toHaveBeenLastCalledWith(expect.objectContaining({ color: expect.anything() }));
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({
      pendingVersion: '1.9.5',
      pendingReason: 'scheduled',
    });
  });

  it('keeps the live latest when a browser event fires without a version', async () => {
    const t = 1_000 * DAY_MS;
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.4')),
      now: () => t,
    });
    await c.checkNow();
    expect(decorate).toHaveBeenLastCalledWith(expect.anything());
    await c.onRuntimeUpdateAvailable(undefined);
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({ latestVersion: '1.9.4' });
    expect(decorate).toHaveBeenLastCalledWith(expect.anything());
  });

  it('a seen pending version falls through to a newer unseen live release', async () => {
    let t = 1_000 * DAY_MS;
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.5')),
      now: () => t,
    });
    await c.onRuntimeUpdateAvailable('1.9.4');
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({ pendingVersion: '1.9.4' });
    t += DAY_MS;
    await c.checkNow(); // learns the live latest, keeps the pending version
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({
      pendingVersion: '1.9.4',
      latestVersion: '1.9.5',
    });
    env.store[CHANGELOG_SEEN_KEY] = { '1.9.4': 'tok' };
    await c.onStorageChanged(CHANGELOG_SEEN_KEY);
    expect(decorate).toHaveBeenLastCalledWith(expect.objectContaining({ color: expect.anything() }));
  });

  it('checkNow preserves a pending version while updating the live latest', async () => {
    let t = 1_000 * DAY_MS;
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.6')),
      now: () => t,
    });
    await c.onInstalled({ reason: 'update', previousVersion: '1.9.2' });
    t += DAY_MS;
    await c.checkNow();
    expect(env.store[UPDATE_STATE_KEY]).toMatchObject({
      pendingVersion: '1.9.3',
      pendingReason: 'updated',
      latestVersion: '1.9.6',
    });
  });

  it('accepts a v1 state without pending fields (migration on read)', async () => {
    env.store[UPDATE_STATE_KEY] = { latestVersion: '1.9.4', checkedAt: 1_000 * DAY_MS };
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => new Response('{}', { status: 500 })),
      now: () => 1_000 * DAY_MS,
    });
    await c.evaluate();
    expect(decorate).toHaveBeenLastCalledWith(expect.objectContaining({ color: expect.anything() }));
  });

  it('ensureUpdateCheckAlarm registers a 12h repeating alarm', () => {
    ensureUpdateCheckAlarm();
    expect(env.alarmCreate).toHaveBeenCalledWith(UPDATE_CHECK_ALARM, {
      delayInMinutes: 1,
      periodInMinutes: 720,
    });
  });

  it('repaints known tabs with the dot variant per classroom state', async () => {
    (chrome.tabs.query as any).mockImplementation((_q: unknown, cb: (t: unknown[]) => void) =>
      cb([
        { id: 7, url: 'https://classroom.google.com/h' },
        { id: 8, url: 'https://example.com' },
      ]),
    );
    const c = createUpdateDotController({
      fetchImpl: vi.fn(async () => changelogResponse('1.9.4')),
      now: () => 1_000 * DAY_MS,
    });
    await c.checkNow();
    expect(env.setIcon).toHaveBeenCalledWith({
      tabId: 7,
      path: expect.objectContaining({ 16: 'icon/dot/16.png' }),
    });
    expect(env.setIcon).toHaveBeenCalledWith({
      tabId: 8,
      path: expect.objectContaining({ 16: 'icon/dot-gray/16.png' }),
    });
  });
});
