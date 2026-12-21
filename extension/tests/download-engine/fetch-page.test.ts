import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchFailurePage, PAGE_READ_LIMIT } from '../../entrypoints/background/download-engine/fetch-page';

const realFetch = globalThis.fetch;

function respond(body: string, init: { status?: number; type?: string; url?: string } = {}) {
  const status = init.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    url: init.url ?? 'https://drive.google.com/uc?id=x',
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? (init.type ?? null) : null) },
    body: null,
    text: async () => body,
  } as unknown as Response;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('new engine: failure page fetch', () => {
  it('skips the read in a Firefox container, where cookies would not match', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    expect(await fetchFailurePage('https://drive.google.com/uc?id=x', 'firefox-container-2')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports a served file when the URL answers with something that is not a page', async () => {
    globalThis.fetch = vi.fn(async () => respond('%PDF', { type: 'application/pdf' })) as unknown as typeof fetch;
    expect(await fetchFailurePage('https://drive.google.com/uc?id=x', 'firefox-default')).toEqual({
      status: 200,
      finalUrl: 'https://drive.google.com/uc?id=x',
      servedFile: true,
    });
  });

  it('returns the start of an HTML page with its status', async () => {
    const page = 'x'.repeat(PAGE_READ_LIMIT + 10);
    globalThis.fetch = vi.fn(async () =>
      respond(page, { status: 403, type: 'text/html; charset=utf-8' }),
    ) as unknown as typeof fetch;
    const facts = await fetchFailurePage('https://drive.google.com/uc?id=x');
    expect(facts?.status).toBe(403);
    expect(facts?.body?.length).toBe(PAGE_READ_LIMIT);
  });

  it('returns null when the fetch fails', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch;
    expect(await fetchFailurePage('https://drive.google.com/uc?id=x')).toBeNull();
  });
});
