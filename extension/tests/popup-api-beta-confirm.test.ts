// filepath: extension/tests/popup-api-beta-confirm.test.ts
/**
 * The Classroom API switch inside V4, and its consent card (legal round 2,
 * surface 03 T2). Turning it on shows the facts first and saves nothing until
 * the user agrees. Turning it off takes one click. apiBetaConfirmed is the
 * consent that V4 reads before every API call.
 */
import { createElement } from 'react';
import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/popup/App';

type LocalArea = {
  get: (keys: unknown, cb: (r: Record<string, unknown>) => void) => void;
  set: (kv: Record<string, unknown>, cb?: () => void) => void;
};

function installChromeMock(initial: Record<string, unknown> = {}): { store: Record<string, unknown> } {
  const store: Record<string, unknown> = { ...initial };
  // getAuthToken counts only on an explicit Google Chrome brand (ADR-0010).
  Object.defineProperty(navigator, 'userAgentData', {
    value: { brands: [{ brand: 'Google Chrome' }] },
    configurable: true,
  });
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      getManifest: () => ({ version: '1.8.9', oauth2: { client_id: 'client-id' } }),
      lastError: null,
      openOptionsPage: vi.fn(),
    },
    identity: { getAuthToken: () => {} },
    tabs: {
      query: vi.fn((_q: unknown, cb: (tabs: Array<{ id: number; url: string }>) => void) => {
        cb([{ id: 1, url: 'https://classroom.google.com/' }]);
      }),
      sendMessage: vi.fn((_t: number, _msg: unknown, cb?: () => void) => {
        cb?.();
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
          return Promise.resolve();
        }),
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  };
  return { store };
}

describe('popup Classroom API switch', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    // setup.ts turns fake timers on globally; the async chrome mock settles
    // on real macrotasks.
    vi.useRealTimers();
    vi.restoreAllMocks();
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    localStorage.clear();
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    delete (navigator as unknown as { userAgentData?: unknown }).userAgentData;
    delete (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
  });

  const tick = () => new Promise((r) => setTimeout(r, 0));

  /** Wait for the Classroom branch (the engine radiogroup) to render. */
  async function waitForEngineRow(): Promise<void> {
    for (let i = 0; i < 40; i += 1) {
      if (container.querySelector('[data-mode="auto"]')) return;
      await act(async () => {
        await tick();
      });
    }
    throw new Error('engine radiogroup never rendered');
  }

  async function renderPopup(initial: Record<string, unknown> = {}): Promise<{ store: Record<string, unknown> }> {
    const ctx = installChromeMock(initial);
    flushSync(() => {
      root.render(createElement(App));
    });
    // Let the async loads (settings, engine mode, version) settle and the
    // Classroom branch render (popup-legend-a11y's act+tick convention).
    await act(async () => {
      await tick();
    });
    await waitForEngineRow();
    return ctx;
  }

  function radio(mode: string): HTMLButtonElement {
    return container.querySelector<HTMLButtonElement>(`[data-mode="${mode}"]`)!;
  }

  function confirmCard(): HTMLElement | null {
    return container.querySelector('.cqd-api-confirm');
  }
  function apiSwitch(): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="API (beta)"]');
  }
  const click = (el: Element | null) => flushSync(() => (el as HTMLElement).click());

  it('asks first: the switch stays off and nothing is saved', async () => {
    const { store } = await renderPopup();
    click(apiSwitch());

    const text = confirmCard()?.textContent ?? '';
    expect(text).toContain("Google asks for permission on Google's own screen.");
    expect(text).toContain('Your sign-in is used only while you run a beta download — never in the background.');
    expect(text).toContain('You can turn it off here at any time.');
    expect(apiSwitch()?.getAttribute('aria-checked')).toBe('false');
    expect(store['apiBetaConfirmed']).not.toBe(true);
  });

  it('saves the consent when the user agrees, and stays on Auto', async () => {
    const { store } = await renderPopup();
    click(apiSwitch());
    click(container.querySelector('.cqd-api-confirm-try'));

    expect(store['apiBetaConfirmed']).toBe(true);
    expect(apiSwitch()?.getAttribute('aria-checked')).toBe('true');
    expect(confirmCard()).toBeNull();
    expect(radio('auto').getAttribute('aria-checked')).toBe('true');
  });

  it('saves nothing when the user declines', async () => {
    const { store } = await renderPopup();
    click(apiSwitch());
    click(container.querySelector('.cqd-api-confirm-stay'));

    expect(confirmCard()).toBeNull();
    expect(store['apiBetaConfirmed']).not.toBe(true);
  });

  it('turns off with one click and no question', async () => {
    const { store } = await renderPopup({ apiBetaConfirmed: true });
    expect(apiSwitch()?.getAttribute('aria-checked')).toBe('true');
    click(apiSwitch());

    expect(confirmCard()).toBeNull();
    expect(store['apiBetaConfirmed']).toBe(false);
  });

  it('closes the card when the user picks another engine, and hides the switch there', async () => {
    const { store } = await renderPopup();
    click(apiSwitch());
    click(radio('legacy'));

    expect(confirmCard()).toBeNull();
    expect(apiSwitch()).toBeNull();
    expect(store['cqdV2Mode']).toBe('legacy');
  });

  it('is not offered in a browser that cannot sign in to the API', async () => {
    installChromeMock();
    delete (navigator as unknown as { userAgentData?: unknown }).userAgentData;
    delete (chrome as unknown as { identity?: unknown }).identity;
    flushSync(() => root.render(createElement(App)));
    await act(tick);
    await waitForEngineRow();
    expect(apiSwitch()).toBeNull();
  });
});
