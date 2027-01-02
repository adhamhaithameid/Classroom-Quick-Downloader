/** The daily message: the contract, the record, and the whole background with a fake browser. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIELD_NAMES, isDailyName, REASONS, USED } from '../src/privacy/daily-contract';
import { addToState, buildMessage, emptyState, type Facts } from '../src/privacy/daily-message';
import { PROBLEM_MESSAGE } from '../src/problems/problem';

const DAY = 20_000;
const facts: Facts = { version: '2.0.0', browser: 'chrome', form: 'computer', lang: 'ar', noAccess: false, off: [], isDark: false, installDay: DAY, past: () => ({ saved: 0, level: 0 }) };

describe('the daily record', () => {
  it('takes only names of the contract', () => {
    expect(['ok', 'kind.pdf', 'used.zoom', 'scan.3', 'why.DRIVE_QUOTA', 'page.t'].every(isDailyName)).toBe(true);
    expect(['My report.pdf', 'kind.exe', 'used.Class 9B', 'scan.4', 'why.oops', 'ok.extra.part', '', 7].some(isDailyName)).toBe(false);
  });

  it('sends the sums of the last day of use, with today as flags, once a day', () => {
    let state = emptyState();
    for (const name of ['ok', 'ok', 'fail', 'why.DRIVE_QUOTA', 'kind.pdf', 'wait.1', 'used.post', 'page.s', 'page.t', 'saw', 'saw'] as const) state = addToState(state, name, 1, DAY, '2.0.0');
    const first = buildMessage({ ...state, now: undefined, days: [] }, DAY, facts)!;
    expect(first.message).toMatchObject({ first: 1, newWeek: 1, newMonth: 1, age: 0, often: 1, past: { saved: 0, level: 0 } });
    const next = buildMessage(state, DAY + 2, facts)!;
    expect(next.message).toMatchObject({ ago: 2, vLast: '2.0.0', ok: 2, fail: 1, why: { DRIVE_QUOTA: 1 }, kind: { pdf: 1 }, wait: [0, 1, 0], used: ['post'], page: 't', saw: 1 });
    // The past waits for a message without sums.
    expect(next.message.past).toBeUndefined();
    expect(buildMessage(next.sent, DAY + 2, facts)).toBeNull();
    expect(buildMessage(next.sent, DAY + 3, facts)!.message.ok).toBeUndefined();
  });

  it('drops sums older than 14 days and says "back" once in the second week', () => {
    const state = addToState(emptyState(), 'ok', 1, DAY, '2.0.0');
    expect(buildMessage(state, DAY + 15, facts)!.message.ok).toBeUndefined();
    const back = buildMessage(state, DAY + 9, facts)!;
    expect(back.message.back).toBe(1);
    expect(buildMessage(back.sent, DAY + 10, facts)!.message.back).toBeUndefined();
  });

  it('has each field of the contract in PRIVACY.md', () => {
    // The mutation tool runs a copy of this folder, one or two folders deeper.
    const file = ['../..', '../../..', '../../../..'].map((up) => join(__dirname, up, 'PRIVACY.md')).find(existsSync)!;
    const privacy = readFileSync(file, 'utf8');
    expect([...FIELD_NAMES, ...USED, 'saved', 'level'].filter((name) => !privacy.includes(`\`${name}\``))).toEqual([]);
    expect(REASONS.length).toBeGreaterThan(30);
  });
});

// --- The whole background ---

const real = globalThis.chrome;
let store: Record<string, unknown>;
let listeners: Map<string, Array<(...args: unknown[]) => unknown>>;
let request: ReturnType<typeof vi.fn>;

/** Any API of the browser: events keep their listeners, calls answer with nothing. */
function browserApi(path: string, own: Record<string, unknown>): unknown {
  if (path in own) return own[path];
  const call = (...args: unknown[]): unknown => {
    const done = args.at(-1);
    if (typeof done === 'function') done(undefined);
    return Promise.resolve(undefined);
  };
  return new Proxy(call, {
    get: (_target, key: string) => {
      if (key === 'then') return undefined;
      if (key === 'addListener') return (tell: () => void) => listeners.set(path, [...(listeners.get(path) ?? []), tell]);
      return browserApi(path ? `${path}.${key}` : key, own);
    },
  });
}

const emit = (event: string, ...args: unknown[]): void => (listeners.get(event) ?? []).forEach((tell) => (tell as (...a: unknown[]) => void)(...args));
const read = (keys: string | string[] | null, done?: (values: object) => void): Promise<object> => {
  const wanted = keys === null ? Object.keys(store) : [keys].flat();
  const values = structuredClone(Object.fromEntries(wanted.filter((key) => key in store).map((key) => [key, store[key]])));
  done?.(values);
  return Promise.resolve(values);
};
const write = (values: Record<string, unknown>, done?: () => void): Promise<void> => {
  const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { oldValue: store[key], newValue }]));
  Object.assign(store, structuredClone(values));
  done?.();
  emit('storage.onChanged', changes, 'local');
  return Promise.resolve();
};

async function settle(ms = 100): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 80; i += 1) await new Promise((done) => setImmediate(done));
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 4, 12), toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  store = {};
  request = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('chrome', browserApi('', {
    'runtime.id': 'me',
    'runtime.lastError': null,
    'runtime.getManifest': () => ({ version: '2.0.0', host_permissions: [] }),
    'runtime.getURL': (file: string) => file,
    'storage.local.get': read,
    'storage.local.set': write,
    'storage.local.remove': async (keys: string | string[]) => void [keys].flat().forEach((key) => delete store[key]),
    'tabs.query': (_query: unknown, done?: (tabs: object[]) => void) => (done?.([]), Promise.resolve([])),
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.chrome = real;
  vi.useRealTimers();
});

/** One start of the background, as after the browser stopped it. */
async function start(): Promise<void> {
  vi.resetModules();
  listeners = new Map();
  ((await import('../entrypoints/background/index')).default as unknown as () => void)();
  await settle();
}
const tell = async (message: object): Promise<void> => {
  emit('runtime.onMessage', message, { id: 'me' }, () => undefined);
  await settle();
};
const use = (): Promise<void> => tell({ type: 'CQD_DAILY_BUMP', name: 'opened', count: 1 });
const bodies = (end: string): unknown[] => request.mock.calls.filter(([url]) => String(url).endsWith(end)).map(([, init]) => JSON.parse(String((init as RequestInit).body)));
const yes = { usageStatsAnswered: true, usageStatsEnabled: true };
const noThanks = async (): Promise<void> => {
  await write({ usageStatsEnabled: false, usageStatsAnswered: true });
  await tell({ type: 'CQD_DAILY_SAID_NO' });
};
const tomorrow = (): void => void vi.setSystemTime(Date.now() + 86_400_000);

async function download(): Promise<void> {
  const { recordDownloadEvent } = await import('../entrypoints/utils/analytics');
  recordDownloadEvent({ status: 'success', type: 'pdf' });
  await settle();
}

describe('the background and the daily message', () => {
  it('sends nothing and keeps no record without an answer', async () => {
    for (let i = 0; i < 20; i += 1) {
      await start();
      await use();
      await download();
    }
    await tell({ type: PROBLEM_MESSAGE, problem: { place: 'engine.start', name: 'TypeError', at: '' } });
    await settle(2 * 864e5);
    expect(request.mock.calls.map(([url]) => String(url)).filter((url) => /\/(daily|track|problems)$/.test(url))).toEqual([]);
    expect(store.cqd_daily_v1).toBeUndefined();
  }, 180_000);

  it('after a yes sends one message a day, for 20 starts', async () => {
    Object.assign(store, yes);
    for (let i = 0; i < 20; i += 1) {
      await start();
      await use();
    }
    expect(bodies('/daily')).toHaveLength(1);
    expect(bodies('/track')).toEqual([]);
    await download();
    tomorrow();
    await start();
    await use();
    expect(bodies('/daily')).toHaveLength(2);
    expect(bodies('/daily')[1]).toMatchObject({ v: '2.0.0', ago: 1, ok: 1, kind: { pdf: 1 } });
    expect(JSON.stringify(bodies('/daily'))).not.toMatch(/installId|[0-9a-f]{8}-[0-9a-f]{4}/);
  }, 180_000);

  it('after "No thanks" sends exactly {"no":1}, once, and then nothing for 30 days', async () => {
    await start();
    await noThanks();
    expect(bodies('/daily')).toEqual([{ no: 1 }]);
    for (let i = 0; i < 30; i += 1) {
      tomorrow();
      await start();
      await use();
      await download();
    }
    // A yes and a second "off" later: not counted again.
    await write(yes);
    await settle();
    await noThanks();
    expect(bodies('/daily').filter((body) => 'no' in (body as object))).toEqual([{ no: 1 }]);
    expect(store.cqd_daily_v1).toBeUndefined();
  }, 180_000);

  it('a saved "off" from an older version sends nothing', async () => {
    Object.assign(store, { usageStatsEnabled: false });
    await start();
    await use();
    expect(request.mock.calls.filter(([url]) => String(url).endsWith('/daily'))).toEqual([]);
  });

  it('tries a failed send again at the next start, not in a loop, and counts it once', async () => {
    Object.assign(store, yes);
    await start();
    await use();
    await download();
    tomorrow();
    request.mockImplementation(async () => {
      throw new TypeError('offline');
    });
    await start();
    await use();
    await settle(3_600_000);
    const failed = bodies('/daily').length;
    expect(failed).toBe(2);
    request.mockImplementation(async () => new Response(null, { status: 204 }));
    await start();
    expect(bodies('/daily')).toHaveLength(3);
    expect(bodies('/daily')[2]).toMatchObject({ ok: 1 });
    await start();
    await use();
    expect(bodies('/daily')).toHaveLength(3);
  });

  it('an update removes the id and the old queue, and keeps the count of the popup', async () => {
    const { saveDownloadStats, createEmptyStats, loadDownloadStats } = await import('../src/history/download-stats');
    await saveDownloadStats({ ...createEmptyStats(), lifetimeCount: 42, installId: 'old-id' } as never);
    Object.assign(store, { cqd_install_id_v1: 'old-id', pending_events: [1], local_stats: { total: 42, byType: { pdf: 42 } } });
    await start();
    emit('runtime.onInstalled', { reason: 'update', previousVersion: '1.9.36' });
    await settle();
    expect(JSON.stringify(store)).not.toContain('old-id');
    expect(store.pending_events).toBeUndefined();
    expect((await loadDownloadStats()).stats.lifetimeCount).toBe(42);
    expect(store.local_stats).toMatchObject({ total: 42, byType: { pdf: 42 } });
  });
});
