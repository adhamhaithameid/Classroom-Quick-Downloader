// filepath: extension/tests/popup-firefox-settings.test.ts
/**
 * Issue #1005: the switch in the popup that asks for the optional cookies
 * permission, so the new engine can use Firefox container accounts. Shown
 * only on a Gecko build.
 */
import { act, createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const gecko = vi.hoisted(() => ({ value: true }));
vi.mock('../src/privacy/usage-stats-consent', () => ({
  isFirefoxBuild: () => gecko.value,
  readFirefoxConsent: async () => 'granted',
  setFirefoxConsent: async () => 'granted',
}));

import { SettingsPage } from '../entrypoints/popup/Settings';
import { DEFAULT_SETTINGS } from '../src/ui/settings/store';

const LABEL = '[aria-label="Firefox container accounts"]';

const nothing = (): void => undefined;

describe('settings: container accounts switch', () => {
  let container: HTMLDivElement;
  let root: Root;
  let granted: boolean;
  let request: ReturnType<typeof vi.fn>;

  function stubChrome(store: Record<string, unknown>): void {
    (chrome.storage.local as any).get = vi.fn((keys: unknown, cb?: (r: unknown) => void) => {
      const res: Record<string, unknown> = {};
      for (const k of [keys].flat() as string[]) res[k] = store[k];
      cb?.(res);
      return Promise.resolve(res);
    });
    (chrome.storage.local as any).set = vi.fn((kv: Record<string, unknown>, cb?: () => void) => {
      Object.assign(store, kv);
      cb?.();
    });
    (chrome.storage.onChanged as any) = { addListener: vi.fn(), removeListener: vi.fn() };
    request = vi.fn((_p: unknown, cb: (g: boolean) => void) => {
      granted = true;
      cb(true);
    });
    (chrome as any).permissions = {
      contains: vi.fn((_p: unknown, cb: (g: boolean) => void) => cb(granted)),
      request,
      remove: vi.fn((_p: unknown, cb: (r: boolean) => void) => {
        granted = false;
        cb(true);
      }),
      onAdded: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
    };
  }

  async function renderWith(store: Record<string, unknown>): Promise<void> {
    stubChrome(store);
    flushSync(() => root.render(createElement(SettingsPage, { settings: DEFAULT_SETTINGS, onToggle: nothing, onChange: nothing, onChangelog: nothing, onPrivacy: nothing, onClearHistory: nothing })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await act(async () => [...container.querySelectorAll<HTMLElement>('[role="tab"]')].at(-1)!.click());
  }

  beforeEach(() => {
    gecko.value = true;
    granted = false;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  it('asks for the cookies permission from the click and shows the grant', async () => {
    await renderWith({});
    const toggle = container.querySelector(LABEL) as HTMLInputElement;
    expect((toggle as HTMLInputElement).checked).toBe(false);
    await act(async () => {
      toggle.click();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(request).toHaveBeenCalledWith({ permissions: ['cookies'] }, expect.any(Function));
    expect((container.querySelector(LABEL) as HTMLInputElement).checked).toBe(true);
  });

  it('reflects a permission granted earlier', async () => {
    granted = true;
    await renderWith({});
    expect((container.querySelector(LABEL) as HTMLInputElement).checked).toBe(true);
  });

  it('is not there in Chromium, whose downloads can not take a container', async () => {
    gecko.value = false;
    await renderWith({});
    expect(container.querySelector(LABEL)).toBeNull();
  });
});
