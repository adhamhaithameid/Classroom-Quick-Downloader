import { afterEach, describe, expect, it, vi } from 'vitest';
import { createJob } from '../../src/core/acquire/job';
import { fileKeyOf, resolveTarget } from '../../src/core/acquire/resolve-target';
import { createFakeJobStore, memoryStorage } from '../fakes/fake-job-store';
import { askFromBridge, askFromMessage, startDownloadEngine } from '../../entrypoints/background/download-engine/wire';

const flush = async () => {
  for (let i = 0; i < 200; i += 1) await Promise.resolve();
};

afterEach(() => vi.unstubAllGlobals());

describe('download engine wiring', () => {
  it('hands the engine over before it recovers and starts a saved job', async () => {
    // Storage answers at once, so recover() runs on microtasks alone: the
    // narrowest window a late hand-over would lose.
    const area = memoryStorage();
    const data = area.data;
    const url = 'https://drive.google.com/file/d/saved/view';
    const target = resolveTarget(url, {});
    await createFakeJobStore(area).put(
      createJob({
        id: 'saved',
        ask: { requestId: 'r', url, via: 'message' },
        target,
        fileKey: fileKeyOf(target),
        filename: 'Saved.pdf',
        now: Date.now(),
      }),
    );

    const order: string[] = [];
    vi.stubGlobal('chrome', {
      runtime: { lastError: undefined },
      storage: {
        local: {
          get: (key: string, cb: (items: Record<string, unknown>) => void) => cb({ [key]: data[key] }),
          set: (items: Record<string, unknown>, cb: () => void) => {
            Object.assign(data, items);
            cb();
          },
        },
        onChanged: { addListener: vi.fn() },
      },
      downloads: {
        onChanged: { addListener: vi.fn() },
        download: (_options: unknown, cb: (id?: number) => void) => {
          order.push('download');
          cb(7);
        },
        search: (_query: unknown, cb: (items: unknown[]) => void) => cb([]),
        cancel: vi.fn(),
        erase: vi.fn(),
      },
    });

    await startDownloadEngine({
      bridge: { respond: vi.fn() } as never,
      notifySettled: () => undefined,
      onChange: () => undefined,
      onReady: () => order.push('ready'),
    });
    await flush();
    expect(order).toEqual(['ready', 'download']);
  });
});

describe('container accounts permission', () => {
  it('re-reads the cookies permission after Options grants it', async () => {
    const data: Record<string, unknown> = {};
    let granted = false;
    const onAdded: Array<() => void> = [];
    const sent: Array<Record<string, unknown>> = [];
    let id = 0;
    vi.stubGlobal('chrome', {
      runtime: { lastError: undefined },
      storage: {
        local: {
          get: (key: string, cb: (items: Record<string, unknown>) => void) => cb({ [key]: data[key] }),
          set: (items: Record<string, unknown>, cb: () => void) => {
            Object.assign(data, items);
            cb();
          },
        },
        onChanged: { addListener: vi.fn() },
      },
      permissions: {
        contains: (_p: unknown, cb: (g: boolean) => void) => cb(granted),
        onAdded: { addListener: (l: () => void) => onAdded.push(l) },
        onRemoved: { addListener: vi.fn() },
      },
      // Gecko: no onDeterminingFilename, so containers apply.
      downloads: {
        onChanged: { addListener: vi.fn() },
        download: (options: Record<string, unknown>, cb: (id?: number) => void) => {
          sent.push(options);
          cb((id += 1));
        },
        search: (_query: unknown, cb: (items: unknown[]) => void) => cb([]),
        cancel: vi.fn(),
        erase: vi.fn(),
      },
    });

    const wiring = await startDownloadEngine({
      bridge: { respond: vi.fn() } as never,
      notifySettled: () => undefined,
      onChange: () => undefined,
    });
    const ask = (requestId: string) =>
      wiring.engine.ask({
        requestId,
        url: `https://drive.google.com/file/d/${requestId}/view`,
        via: 'message',
        cookieStoreId: 'firefox-container-2',
      });

    await ask('before');
    await flush();
    expect(sent[0]?.cookieStoreId).toBeUndefined();

    granted = true;
    for (const listener of onAdded) listener();
    await flush();
    await ask('after');
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();
    expect(sent[1]?.cookieStoreId).toBe('firefox-container-2');
  });
});

describe('asks from requests', () => {
  it('maps a click message with its tab and container', () => {
    const ask = askFromMessage(
      { url: 'https://drive.google.com/file/d/x/view', requestId: 'r1', fileMeta: { name: 'A', ext: 'pdf', kind: 'other', courseTitle: 'Bio' } },
      { tab: { id: 4, cookieStoreId: 'firefox-container-1' } } as never,
    );
    expect(ask).toMatchObject({
      requestId: 'r1', name: 'A', ext: 'pdf', kind: 'other', course: 'Bio',
      tabId: 4, cookieStoreId: 'firefox-container-1', via: 'message',
    });
  });

  it('maps a bridge request, including the course the page relay adds', () => {
    const ask = askFromBridge(
      'b1',
      { file: { url: 'https://drive.google.com/file/d/x/view', name: 'B', course: 'Chem' } },
      { tabId: 9 },
    );
    expect(ask).toMatchObject({ requestId: 'b1', name: 'B', course: 'Chem', tabId: 9, via: 'bridge' });
  });

  it('refuses a request with no URL', () => {
    expect(askFromBridge('b2', { file: {} }, undefined)).toBeNull();
    expect(askFromMessage({}, {} as never)).toBeNull();
  });
});
