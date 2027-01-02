/** The whole background, on a Chrome where the question about usage stats has no answer. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROBLEM_MESSAGE } from '../src/problems/problem';

const real = globalThis.chrome;
let store: Record<string, unknown>;
let listeners: Map<string, Array<(...args: unknown[]) => unknown>>;
let alarms: Set<string>;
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

const read = (keys: string | string[] | null, done?: (values: object) => void): Promise<object> => {
  const wanted = keys === null ? Object.keys(store) : [keys].flat();
  const values = structuredClone(Object.fromEntries(wanted.filter((key) => key in store).map((key) => [key, store[key]])));
  done?.(values);
  return Promise.resolve(values);
};

beforeEach(() => {
  vi.resetModules();
  // fake-indexeddb runs on setImmediate: that one stays real.
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 4, 12), toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  [store, listeners, alarms] = [{}, new Map(), new Set()];
  request = vi.fn(async () => new Response('{"ok":true}'));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('chrome', browserApi('', {
    'runtime.id': 'me',
    'runtime.lastError': null,
    'runtime.getManifest': () => ({ version: '2.0.0', host_permissions: [] }),
    'runtime.getURL': (file: string) => file,
    'storage.local.get': read,
    'tabs.query': (_query: unknown, done?: (tabs: object[]) => void) => (done?.([]), Promise.resolve([])),
    'storage.local.set': (values: object, done?: () => void) => {
      Object.assign(store, structuredClone(values));
      done?.();
      return Promise.resolve();
    },
    'alarms.create': async (name: string) => void alarms.add(name),
    'alarms.get': async (name: string) => (alarms.has(name) ? { name } : undefined),
  }));
});

afterEach(async () => {
  await (await import('../entrypoints/utils/analytics/storage')).saveQueue([]);
  vi.unstubAllGlobals();
  globalThis.chrome = real;
  vi.useRealTimers();
});

async function settle(ms = 100): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 50; i += 1) await new Promise((done) => setImmediate(done));
}
const queued = async (): Promise<unknown[]> => (await (await import('../entrypoints/utils/analytics/storage')).loadQueue()).queue;
const ringAll = async (): Promise<void> => {
  for (const name of new Set([...alarms, 'CQD_ANALYTICS_FLUSH', 'CQD_PROBLEMS_SEND'])) {
    for (const tell of listeners.get('alarms.onAlarm') ?? []) tell({ name });
    await settle();
  }
};
const sentTo = (end: string): unknown[] => request.mock.calls.filter(([url]) => String(url).endsWith(end));

async function start(): Promise<void> {
  const background = (await import('../entrypoints/background/index')).default as unknown as () => void;
  background();
  await settle();
}

async function useTheExtension(): Promise<void> {
  const { recordDownloadEvent } = await import('../entrypoints/utils/analytics');
  recordDownloadEvent({ status: 'success', type: 'pdf' });
  const problem = { place: 'engine.start', name: 'TypeError', at: '' };
  for (const tell of listeners.get('runtime.onMessage') ?? []) tell({ type: PROBLEM_MESSAGE, problem }, { id: 'me' }, () => undefined);
  await settle();
}

describe('the background and the question about usage stats', () => {
  it('sends nothing and queues nothing without an answer', async () => {
    await start();
    await useTheExtension();
    await settle(2 * 864e5);
    await ringAll();
    expect(sentTo('/track')).toEqual([]);
    expect(sentTo('/problems')).toEqual([]);
    expect(await queued()).toEqual([]);
  });

  it.each([['no answer', {}], ['a no', { usageStatsAnswered: true, usageStatsEnabled: false }]])(
    'keeps nothing from %s for a later yes',
    async (_name, answer) => {
      Object.assign(store, answer);
      await start();
      await useTheExtension();
      Object.assign(store, { usageStatsAnswered: true, usageStatsEnabled: true });
      await settle(2 * 864e5);
      await ringAll();
      expect(sentTo('/track')).toEqual([]);
      expect(sentTo('/problems')).toEqual([]);
    },
  );

  it('empties a queue that an older version left', async () => {
    const { saveQueue } = await import('../entrypoints/utils/analytics/storage');
    await saveQueue([{ id: 'old', timestamp: 1, status: 'success' } as never]);
    await start();
    expect(await queued()).toEqual([]);
  });
});
