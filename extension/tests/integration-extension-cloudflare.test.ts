import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadsDurable } from '../../cloudflare-worker/src/downloads_do';

type StorageMap = Record<string, unknown>;

class MockStorage {
  private map = new Map<string, unknown>();
  private alarm: number | null = null;

  async get<T>(key: string): Promise<T | undefined> {
    return this.map.get(key) as T | undefined;
  }

  async put(key: string, value: unknown): Promise<void> {
    this.map.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  async getAlarm(): Promise<number | null> {
    return this.alarm;
  }

  async setAlarm(ts: number): Promise<void> {
    this.alarm = ts;
  }

  async deleteAlarm(): Promise<void> {
    this.alarm = null;
  }
}

class MockState {
  storage = new MockStorage();
  pending: Promise<unknown>[] = [];

  waitUntil(promise: Promise<unknown>) {
    this.pending.push(promise.catch(() => {}));
  }

  async drain(): Promise<void> {
    await Promise.all(this.pending);
    this.pending = [];
  }
}

function installChromeStorage(seed: StorageMap = {}): StorageMap {
  const data: StorageMap = { usageStatsAnswered: true, ...seed };
  vi.spyOn(chrome.storage.local, 'get').mockImplementation((keys: unknown, callback?: (result: StorageMap) => void) => {
    const keyList = Array.isArray(keys) ? keys : [keys];
    const result: StorageMap = {};
    for (const key of keyList) {
      if (typeof key === 'string') {
        result[key] = data[key];
      }
    }
    callback?.(result);
    return Promise.resolve(result);
  });
  vi.spyOn(chrome.storage.local, 'set').mockImplementation((items: StorageMap, callback?: () => void) => {
    Object.assign(data, items);
    callback?.();
    return Promise.resolve();
  });
  return data;
}

async function buildIntegrationContext() {
  vi.resetModules();
  let legacyChangelogPayload: Record<string, unknown> = {
    ok: true,
    entries: [],
    config: { rules: [] },
    meta: { contentChecksum: 'empty' },
  };
  vi.doMock('../entrypoints/utils/analytics/constants', async () => {
    const actual = await vi.importActual<Record<string, unknown>>('../entrypoints/utils/analytics/constants');
    return {
      ...actual,
      WORKER_BASE_URL: 'https://worker.test',
      TRACK_URL: 'https://worker.test/track',
      CONFIG_URL: 'https://worker.test/config',
    };
  });

  const state = new MockState();
  const env = {
    DO_SHARED_SECRET: 'secret',
    MAX_BATCH_EVENTS: '10000',
  } as any;
  const durable = new DownloadsDurable(state as any, env);

  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const requestUrl = input instanceof Request
      ? input.url
      : typeof input === 'string'
        ? input
        : input.toString();
    const requestMethod = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const requestHeaders = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    const requestBody = typeof init?.body === 'string'
      ? init.body
      : input instanceof Request
        ? await input.text()
        : undefined;
    const url = new URL(requestUrl);
    if (url.pathname === '/track') {
      return durable.fetch(new Request('https://do/track', {
        method: requestMethod,
        headers: requestHeaders,
        body: requestBody,
      }));
    }
    if (url.pathname === '/config') {
      return durable.fetch(new Request('https://do/config', {
        method: 'GET',
      }));
    }
    if (url.pathname === '/api/public/extension/changelog') {
      return new Response(JSON.stringify(legacyChangelogPayload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          ETag: '"changelog-etag"',
        },
      });
    }
    throw new Error(`Unexpected integration fetch URL: ${requestUrl}`);
  });
  vi.stubGlobal('fetch', fetchSpy);

  const storage = await import('../entrypoints/utils/analytics/storage');
  const flush = await import('../entrypoints/utils/analytics/flush');
  const analytics = await import('../entrypoints/utils/analytics/index');
  const changelog = await import('../entrypoints/utils/changelog');

  const setLegacyChangelogPayload = (payload: Record<string, unknown>) => {
    legacyChangelogPayload = payload;
  };
  return { durable, state, fetchSpy, storage, flush, analytics, changelog, setLegacyChangelogPayload };
}

describe('extension <-> cloudflare integration', () => {
  beforeAll(() => {
    vi.useRealTimers();
  });

  afterAll(() => {
    vi.useFakeTimers();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    installChromeStorage();
  });

  it('loads manual changelog data, applies notification rules, and keeps revision-aware seen state', async () => {
    const { changelog, fetchSpy } = await buildIntegrationContext();

    const data = await changelog.fetchChangelog(true);
    expect(data?.entries.length).toBeGreaterThan(0);
    const latestVersion = data?.entries[0]?.version;
    expect(latestVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(data?.entries[0]?.changes[0]).toContain('Summary:');
    expect(data?.revisionToken).toBeTruthy();

    const rule = changelog.getMatchingRule(data?.config, '1.3.8');
    expect(rule?.priority).toBe('major');
    expect(rule?.effect).toBe('pulse');
    expect(changelog.getRuleClasses(rule, false)).toContain('cqd-pill-major');
    await changelog.markAsSeen('1.3.8', data);
    expect(await changelog.isVersionSeen('1.3.8', data)).toBe(true);

    const updated = await changelog.fetchChangelog(true);
    expect(updated?.revisionToken).toBeTruthy();
    expect(updated?.revisionToken).toBe(data?.revisionToken);
    expect(updated?.entries[0]?.version).toBe(latestVersion);
    expect(await changelog.isVersionSeen('1.3.8', updated)).toBe(true);

    expect(fetchSpy.mock.calls.some((call) => String(call[0]).includes('/api/public/extension/changelog'))).toBe(false);
  });
});
