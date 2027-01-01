// filepath: extension/tests/popup-queue-port.test.ts
/**
 * Queue panel transport (0h4d.1.2): the popup no longer polls
 * CQD_QUEUE_SNAPSHOT every 600 ms (that kept the service worker awake).
 * It opens a QUEUE_PORT_NAME port, applies pushed views, reconnects a few
 * times if the worker restarts, and falls back to ONE snapshot after the
 * retries run out. These guards pin that transport contract:
 *   - connect is called with the shared port name and pushed views render;
 *   - a throwing host falls back to a single snapshot;
 *   - repeated disconnects retry (250ms * attempt) then fall back;
 *   - unmount disconnects the port and stops the retry loop.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../entrypoints/popup/App';
import { QUEUE_PORT_NAME, type QueueView } from '../src/ui/popup/queue-port';

type Listener = (arg: unknown) => void;

interface FakePort {
  name: string;
  onMessage: { addListener: (fn: Listener) => void };
  onDisconnect: { addListener: (fn: Listener) => void };
  postMessage: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  emitMessage: (msg: QueueView) => void;
  emitDisconnect: () => void;
}

function makeFakePort(): FakePort {
  const onMessageListeners: Listener[] = [];
  const onDisconnectListeners: Listener[] = [];
  return {
    name: QUEUE_PORT_NAME,
    onMessage: { addListener: (fn) => onMessageListeners.push(fn) },
    onDisconnect: { addListener: (fn) => onDisconnectListeners.push(fn) },
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    emitMessage: (msg) => onMessageListeners.forEach((fn) => fn(msg)),
    emitDisconnect: () => onDisconnectListeners.forEach((fn) => fn(undefined)),
  };
}

const SNAP_VIEW: QueueView = {
  ok: true,
  paused: false,
  rows: [{ requestId: 'r-1', queued: false, filename: 'syllabus.pdf', ext: 'pdf' }],
};

describe('popup queue port transport', () => {
  let container: HTMLDivElement;
  let root: Root;

  function installChromeMock(opts: {
    connect?: (port: FakePort | null) => void;
    snapshot?: QueueView;
  }): { connect: ReturnType<typeof vi.fn>; sendMessage: ReturnType<typeof vi.fn> } {
    const connect = vi.fn(() => {
      if (!opts.connect) return undefined;
      const port = makeFakePort();
      opts.connect(port);
      return port;
    });
    const sendMessage = vi.fn((_msg: unknown, cb: (res: QueueView) => void) => {
      cb(opts.snapshot ?? SNAP_VIEW);
    });
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        getManifest: () => ({ version: '1.3.0' }),
        lastError: null,
        connect,
        sendMessage,
      },
      tabs: {
        query: vi.fn((_q: unknown, cb: (tabs: Array<{ id: number; url: string }>) => void) => {
          cb([{ id: 1, url: 'https://classroom.google.com/' }]);
        }),
        create: vi.fn(),
      },
      storage: {
        local: {
          get: vi.fn((_k: unknown, cb: (r: Record<string, unknown>) => void) => {
            cb({ extensionEnabled: true, cqd_changelog_seen_v1: [] });
          }),
          set: vi.fn(),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };
    return { connect, sendMessage };
  }

  /** The live port from the latest connect() call. */
  function lastPort(): FakePort | undefined {
    return (globalThis as unknown as {
      chrome: { runtime: { connect: ReturnType<typeof vi.fn> } };
    }).chrome.runtime.connect.mock.results.at(-1)?.value as FakePort | undefined;
  }

  async function mount(): Promise<void> {
    await act(async () => {
      root.render(createElement(App));
      // Let the passive effects (port open / snapshot fallback) run.
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    vi.useRealTimers();
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    delete (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
  });

  it('opens the named port and renders pushed queue views', async () => {
    const { connect } = installChromeMock({});

    await mount();
    expect(connect).toHaveBeenCalledWith({ name: QUEUE_PORT_NAME });

    await act(async () => {
      lastPort()?.emitMessage(SNAP_VIEW);
    });

    const panel = container.querySelector('section.cqd-queue');
    expect(panel).not.toBeNull();
    expect(container.querySelector('.cqd-queue h2')?.textContent).toContain('1 active');
    expect(container.querySelector('.cqd-queue .cqd-file-name')?.textContent).toBe('syllabus.pdf');
  });

  it('can cancel one file, and pause all', async () => {
    const { sendMessage } = installChromeMock({
      connect: () => {
        throw new Error('no ports in this host');
      },
    });
    await mount();
    const [pause, cancel] = [...container.querySelectorAll<HTMLButtonElement>('.cqd-queue button')];
    expect([pause!.textContent, cancel!.getAttribute('aria-label')]).toEqual(['Pause', 'Cancel: syllabus.pdf']);
    await act(async () => cancel!.click());
    await act(async () => pause!.click());
    const sent = sendMessage.mock.calls.map((call) => call[0] as { type?: string });
    expect(sent).toContainEqual(expect.objectContaining({ type: 'CQD_CANCEL_DOWNLOAD' }));
    expect(sent).toContainEqual({ type: 'CQD_QUEUE_PAUSE', paused: true });
  });

  it('falls back to one snapshot when the host has no working port', async () => {
    const { connect, sendMessage } = installChromeMock({
      connect: () => {
        throw new Error('no ports in this host');
      },
    });

    await mount();

    expect(connect).toHaveBeenCalledOnce();
    const snapshotCalls = sendMessage.mock.calls.filter(
      (call) => (call[0] as { type?: string }).type === 'CQD_QUEUE_SNAPSHOT',
    );
    expect(snapshotCalls).toHaveLength(1);
    expect(container.querySelector('.cqd-queue .cqd-file-name')?.textContent).toBe('syllabus.pdf');
  });

  it('retries after disconnects, then falls back to one snapshot', async () => {
    vi.useFakeTimers();
    let attempt = 0;
    const { sendMessage } = installChromeMock({
      connect: () => {
        attempt += 1;
      },
    });

    await mount();
    expect(attempt).toBe(1);

    // Three retryable disconnects: 250ms, 500ms, 750ms.
    for (const delay of [250, 500, 750]) {
      await act(async () => {
        lastPort()?.emitDisconnect();
        await vi.advanceTimersByTimeAsync(delay);
      });
    }
    expect(attempt).toBe(4);

    // Fourth disconnect exhausts the retries: exactly one snapshot, and no
    // more reconnect attempts even as time passes.
    await act(async () => {
      lastPort()?.emitDisconnect();
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(attempt).toBe(4);
    const snapshotCalls = sendMessage.mock.calls.filter(
      (call) => (call[0] as { type?: string }).type === 'CQD_QUEUE_SNAPSHOT',
    );
    expect(snapshotCalls).toHaveLength(1);
    expect(container.querySelector('.cqd-queue .cqd-file-name')?.textContent).toBe('syllabus.pdf');
  });

  it('disconnects the port on unmount and never retries after it', async () => {
    vi.useFakeTimers();
    let attempt = 0;
    const { connect } = installChromeMock({
      connect: () => {
        attempt += 1;
      },
    });

    await mount();
    const live = lastPort();

    act(() => {
      root.unmount();
    });
    expect(live?.disconnect).toHaveBeenCalled();
    expect(attempt).toBe(1);

    // A stray disconnect after unmount must not schedule a reconnect.
    await act(async () => {
      live?.emitDisconnect();
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(attempt).toBe(1);
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
