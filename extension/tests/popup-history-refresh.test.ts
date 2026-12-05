import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/popup/App';

// Bead 36e9: the popup history panel fetched only on query changes, so a
// download settling while the popup stayed open stayed invisible until the
// user typed in the search box. The panel must refetch when the history
// store (cqd_history_v1) changes.

type LocalArea = {
  get: (keys: unknown, cb?: (r: Record<string, unknown>) => void) => void;
  set: (kv: Record<string, unknown>, cb?: () => void) => void;
};

function installChrome(historyRows: Array<Record<string, unknown>>) {
  const historyGets: Array<Record<string, unknown>> = [];
  const onChangedListeners: Array<(changes: Record<string, { newValue?: unknown }>, area: string) => void> = [];
  const store: Record<string, unknown> = { cqd_changelog_seen_v1: {} };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      getManifest: () => ({ version: '1.8.9' }),
      lastError: null,
      sendMessage: vi.fn((msg: any, cb?: (res: any) => void) => {
        if (msg?.type === 'CQD_HISTORY_GET') {
          historyGets.push(msg);
          cb?.({ ok: true, rows: historyRows });
        } else {
          cb?.({ ok: true });
        }
      }),
    },
    tabs: {
      query: vi.fn((_q: unknown, cb: (tabs: Array<{ id: number }>) => void) => {
        cb([{ id: 1 }]);
      }),
      create: vi.fn(),
    },
    storage: {
      local: {
        get: vi.fn((keys: unknown, cb?: (r: Record<string, unknown>) => void) => {
          const res: Record<string, unknown> = {};
          if (Array.isArray(keys)) for (const k of keys) res[k] = store[k];
          else res[keys as string] = store[keys as string];
          cb?.(res);
          return Promise.resolve(res);
        }) as unknown as LocalArea['get'],
        set: vi.fn((kv: Record<string, unknown>, cb?: () => void) => {
          Object.assign(store, kv);
          cb?.();
        }),
      },
      onChanged: {
        addListener: vi.fn((l: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => {
          onChangedListeners.push(l);
        }),
        removeListener: vi.fn(),
      },
    },
  };
  return { historyGets, onChangedListeners };
}

describe('popup history panel live refresh (bead 36e9)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('refetches history rows when cqd_history_v1 changes while open', async () => {
    const rows = [{ url: 'https://example.com/a.pdf', file: 'a.pdf', status: 'success', at: 1 }];
    const { historyGets, onChangedListeners } = installChrome(rows);
    await act(async () => {
      root.render(createElement(App));
    });

    // The initial debounced fetch fires after 200ms.
    await new Promise((r) => setTimeout(r, 260));
    const initialGets = historyGets.length;
    expect(initialGets).toBeGreaterThanOrEqual(1);

    // A background settle writes the history store while the popup is open.
    await act(async () => {
      for (const listener of onChangedListeners) {
        listener({ cqd_history_v1: { newValue: rows } }, 'local');
      }
    });
    await new Promise((r) => setTimeout(r, 260));

    expect(historyGets.length).toBeGreaterThan(initialGets);
    expect(onChangedListeners.length).toBeGreaterThan(0);
  });
});
