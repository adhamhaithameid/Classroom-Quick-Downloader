/**
 * Plan R5: after an extension update, a click in an old tab settles at once
 * with a clear outcome and shows one notice with a Reload button.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTEXT_LOST_DETAIL,
  createPageRuntimeBridge,
  isExtensionContextLost,
} from '../src/adapters/bridge/runtime-bridge';
import {
  CONTEXT_LOST_MESSAGE,
  CONTEXT_LOST_NOTICE_ID,
  showContextLostNotice,
} from '../src/v2/render/context-lost-notice';

const originalChrome = (globalThis as any).chrome;

function installRuntime(runtime: Record<string, unknown>) {
  (globalThis as any).chrome = {
    ...originalChrome,
    runtime: {
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      ...runtime,
    },
  };
}

describe('page bridge after the extension context is lost (plan R5)', () => {
  afterEach(() => {
    (globalThis as any).chrome = originalChrome;
  });

  it('reads a missing runtime id as a lost context', () => {
    installRuntime({ id: undefined });
    expect(isExtensionContextLost()).toBe(true);
    installRuntime({ id: 'ext' });
    expect(isExtensionContextLost()).toBe(false);
  });

  it('settles the request at once and calls onContextLost only once', () => {
    const sendMessage = vi.fn();
    installRuntime({ id: undefined, sendMessage });
    const onContextLost = vi.fn();
    const page = createPageRuntimeBridge({ onContextLost });
    const answered: Array<[string, unknown]> = [];
    page.onResponse((id, response) => answered.push([id, response]));

    page.send({ requestId: 'r-1', payload: {} });
    page.send({ requestId: 'r-2', payload: {} });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(answered).toEqual([
      ['r-1', { status: 'failed', detail: CONTEXT_LOST_DETAIL }],
      ['r-2', { status: 'failed', detail: CONTEXT_LOST_DETAIL }],
    ]);
    expect(onContextLost).toHaveBeenCalledTimes(1);
  });

  it('treats a thrown "Extension context invalidated" as a lost context', () => {
    installRuntime({
      id: 'ext',
      sendMessage: vi.fn(() => {
        throw new Error('Extension context invalidated.');
      }),
    });
    const onContextLost = vi.fn();
    const page = createPageRuntimeBridge({ onContextLost });
    const answered: string[] = [];
    page.onResponse((id) => answered.push(id));

    page.send({ requestId: 'r-3', payload: {} });

    expect(answered).toEqual(['r-3']);
    expect(onContextLost).toHaveBeenCalledTimes(1);
  });

  it('leaves other send failures to the normal timeout path', () => {
    installRuntime({
      id: 'ext',
      sendMessage: vi.fn(() => {
        throw new Error('Could not establish connection.');
      }),
    });
    const onContextLost = vi.fn();
    const page = createPageRuntimeBridge({ onContextLost });
    const answered: string[] = [];
    page.onResponse((id) => answered.push(id));

    page.send({ requestId: 'r-4', payload: {} });

    expect(answered).toEqual([]);
    expect(onContextLost).not.toHaveBeenCalled();
  });
});

describe('context lost notice (plan R5)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('shows one polite notice with a working Reload button', () => {
    const reload = vi.fn();
    const first = showContextLostNotice({ reload });
    const second = showContextLostNotice({ reload });

    expect(first).toBe(second);
    expect(document.querySelectorAll(`#${CONTEXT_LOST_NOTICE_ID}`)).toHaveLength(1);
    expect(first?.getAttribute('role')).toBe('status');
    expect(first?.textContent).toContain(CONTEXT_LOST_MESSAGE);

    const button = [...first!.querySelectorAll('button')].find((b) => b.textContent === 'Reload tab');
    button?.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('can be dismissed', () => {
    const notice = showContextLostNotice({ reload: vi.fn() });
    notice?.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')?.click();
    expect(document.getElementById(CONTEXT_LOST_NOTICE_ID)).toBeNull();
  });
});
