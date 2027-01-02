import { describe, expect, it, vi } from 'vitest';
import { createBrowserSave, hasDeterminingFilename, probeCapabilities, type DownloadsApiLike } from '../../src/adapters/download/browser-save';

function api(overrides: Partial<DownloadsApiLike> = {}): DownloadsApiLike & { calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = [];
  return {
    calls,
    download: (options, callback) => {
      calls.push(options);
      callback(42);
    },
    search: (_q, callback) => callback([{ state: 'complete', mime: 'application/pdf', totalBytes: 3, bytesReceived: 3 }]),
    cancel: (_id, callback) => callback?.(),
    erase: (_q, callback) => callback?.(),
    ...overrides,
  };
}

describe('new engine: browser save adapter', () => {
  it('detects the Chromium family by its filename event, not the user agent', () => {
    const hook = { addListener: () => undefined };
    expect(probeCapabilities({ ...api(), onDeterminingFilename: hook }, true).determiningFilename).toBe(true);
    expect(probeCapabilities({ ...api(), onDeterminingFilename: hook }, true).containers).toBe(false);
    expect(probeCapabilities(api(), true).containers).toBe(true);
  });

  it('needs a callable addListener before it counts the filename hook', () => {
    expect(hasDeterminingFilename(undefined)).toBe(false);
    expect(hasDeterminingFilename({})).toBe(false);
    expect(hasDeterminingFilename({ onDeterminingFilename: {} })).toBe(false);
    expect(hasDeterminingFilename({ onDeterminingFilename: { addListener: () => undefined } })).toBe(true);
  });

  it('passes the final name up front and the container on Gecko', async () => {
    const downloads = api();
    const save = createBrowserSave({ downloads, runtime: {}, useContainers: true });
    const result = await save.start({ url: 'https://x', filename: 'A/b.pdf', cookieStoreId: 'firefox-container-2' });
    expect(result).toEqual({ ok: true, downloadId: 42 });
    expect(downloads.calls[0]).toMatchObject({ filename: 'A/b.pdf', cookieStoreId: 'firefox-container-2', conflictAction: 'uniquify' });
  });

  it('leaves the default container out', async () => {
    const downloads = api();
    const save = createBrowserSave({ downloads, runtime: {}, useContainers: true });
    await save.start({ url: 'https://x', filename: 'b.pdf', cookieStoreId: 'firefox-default' });
    expect(downloads.calls[0]).not.toHaveProperty('cookieStoreId');
  });

  it('reports a refused start', async () => {
    const save = createBrowserSave({
      downloads: api({ download: (_o, callback) => callback(undefined) }),
      runtime: {},
      useContainers: false,
    });
    expect(await save.start({ url: 'https://x', filename: 'b' })).toEqual({ ok: false, reason: 'refused' });
  });

  it.each([
    ['Invalid filename', 'NAME'],
    ['filename must not contain illegal characters', 'NAME'],
    ['Invalid URL', 'URL'],
    ['USER_CANCELED', 'CANCELED'],
    ['NETWORK_FAILED', 'NETWORK'],
    ['SERVER_FORBIDDEN', 'SERVER'],
    ['FILE_ACCESS_DENIED', 'FILE'],
    ['Cannot save "My secret essay.pdf"', 'OTHER'],
  ])('keeps a short reason for "%s", never the words', async (message, why) => {
    const runtime = { lastError: { message } };
    const save = createBrowserSave({
      downloads: api({ download: (_o, callback) => callback(undefined) }),
      runtime,
      useContainers: false,
    });
    expect(await save.start({ url: 'https://x', filename: 'b' })).toEqual({ ok: false, reason: 'refused', why });
  });

  it('keeps a reason when the browser throws', async () => {
    const save = createBrowserSave({
      downloads: api({ download: () => { throw new TypeError('Error in invocation of downloads.download'); } }),
      runtime: {},
      useContainers: false,
    });
    expect(await save.start({ url: 'https://x', filename: 'b' })).toEqual({ ok: false, reason: 'refused', why: 'OTHER' });
  });

  it('times out a start that never answers and discards it if it starts later', async () => {
    vi.useFakeTimers();
    let late: ((id?: number) => void) | undefined;
    const cancel = vi.fn((_id: number, callback?: () => void) => callback?.());
    const save = createBrowserSave({
      downloads: api({ download: (_o, callback) => (late = callback), cancel }),
      runtime: {},
      useContainers: false,
    });
    const pending = save.start({ url: 'https://x', filename: 'b' });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toEqual({ ok: false, reason: 'timeout' });
    late?.(77);
    expect(cancel).toHaveBeenCalledWith(77, expect.any(Function));
    vi.useRealTimers();
  });

  it('reads item facts', async () => {
    const save = createBrowserSave({ downloads: api(), runtime: {}, useContainers: false });
    expect(await save.read(42)).toMatchObject({ downloadId: 42, state: 'complete', mime: 'application/pdf' });
  });
});
