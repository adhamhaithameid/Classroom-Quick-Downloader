// filepath: extension/tests/background-sender-guard.test.ts
/**
 * History and queue control messages answer only the extension's own pages.
 * A content script shares sender.id with the extension, so sender.id alone
 * let any content script on classroom.google.com read every past download
 * URL, clear the history, pause the queue or start a re-download.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXTENSION_PAGE_ONLY_MESSAGES,
  isExtensionPageSender,
} from '../entrypoints/background/sender-guard';
import { QUEUE_PORT_NAME } from '../src/ui/popup/queue-port';
import { loadFlowHarness, POPUP_SENDER } from './helpers/background-flow';

const BASE = 'chrome-extension://guard-test-id/';
type RuntimeLike = { id?: string; getURL?: (path?: string) => string };

describe('isExtensionPageSender', () => {
  const runtime = chrome.runtime as unknown as RuntimeLike;
  const saved = { id: runtime.id, getURL: runtime.getURL };

  afterEach(() => {
    runtime.id = saved.id;
    runtime.getURL = saved.getURL;
  });

  function useRuntime(): void {
    runtime.id = 'guard-test-id';
    runtime.getURL = (path = '') => `${BASE}${path}`;
  }

  it('accepts the popup, options and diagnostics pages', () => {
    useRuntime();
    for (const page of ['popup.html', 'options.html', 'diagnostics.html']) {
      expect(isExtensionPageSender({ id: 'guard-test-id', url: `${BASE}${page}` })).toBe(true);
    }
  });

  it('accepts an extension page opened in a tab', () => {
    useRuntime();
    const sender = { id: 'guard-test-id', url: `${BASE}diagnostics.html`, tab: { id: 9 } };
    expect(isExtensionPageSender(sender as unknown as chrome.runtime.MessageSender)).toBe(true);
  });

  it('rejects content scripts, other extensions and missing data', () => {
    useRuntime();
    const contentScript = {
      id: 'guard-test-id',
      url: 'https://classroom.google.com/c/abc',
      tab: { id: 3 },
    } as unknown as chrome.runtime.MessageSender;
    expect(isExtensionPageSender(contentScript)).toBe(false);
    expect(isExtensionPageSender({ id: 'other-ext', url: 'chrome-extension://other-ext/popup.html' })).toBe(false);
    expect(isExtensionPageSender({ id: 'guard-test-id', url: 'chrome-extension://guard-test-id.evil/x' })).toBe(false);
    expect(isExtensionPageSender({ id: 'guard-test-id' })).toBe(false);
    expect(isExtensionPageSender(undefined)).toBe(false);
  });

  it('rejects everything when getURL is unavailable', () => {
    runtime.id = 'guard-test-id';
    runtime.getURL = undefined;
    expect(isExtensionPageSender({ id: 'guard-test-id', url: `${BASE}popup.html` })).toBe(false);
  });

  it('covers the history and queue control messages', () => {
    expect([...EXTENSION_PAGE_ONLY_MESSAGES].sort()).toEqual([
      'CQD_HISTORY_CLEAR',
      'CQD_HISTORY_GET',
      'CQD_HISTORY_REDOWNLOAD',
      'CQD_QUEUE_PAUSE',
      'CQD_QUEUE_SNAPSHOT',
    ]);
  });
});

describe('background listener refuses page-only messages from content scripts', () => {
  const CONTENT_SCRIPT_SENDER = { url: 'https://classroom.google.com/c/abc', tab: { id: 5 } };

  it('CQD_HISTORY_GET from a content script gets no answer', async () => {
    const harness = await loadFlowHarness();
    const returns = harness.dispatchMessageReturns(
      { type: 'CQD_HISTORY_GET', query: '' },
      CONTENT_SCRIPT_SENDER,
    );
    expect(returns.some((r) => r === true)).toBe(false);
  });

  it('CQD_HISTORY_REDOWNLOAD from a content script starts no download', async () => {
    const harness = await loadFlowHarness();
    harness.dispatchMessage(
      { type: 'CQD_HISTORY_REDOWNLOAD', url: 'https://drive.google.com/file/d/abc/view' },
      CONTENT_SCRIPT_SENDER,
    );
    expect(harness.downloadCalls).toHaveLength(0);
  });

  it('CQD_HISTORY_GET from the popup still answers', async () => {
    const harness = await loadFlowHarness();
    const returns = harness.dispatchMessageReturns(
      { type: 'CQD_HISTORY_GET', query: '' },
      POPUP_SENDER,
    );
    expect(returns.some((r) => r === true)).toBe(true);
  });
});

describe('queue port answers only extension pages', () => {
  type ConnectListener = (port: unknown) => void;

  async function connectFrom(sender: Record<string, unknown>) {
    const listeners: ConnectListener[] = [];
    (chrome.runtime as unknown as { onConnect: unknown }).onConnect = {
      addListener: (fn: ConnectListener) => listeners.push(fn),
    };
    await loadFlowHarness();
    const port = {
      name: QUEUE_PORT_NAME,
      sender: { id: chrome.runtime.id, ...sender },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
      onDisconnect: { addListener: vi.fn() },
    };
    for (const fn of listeners) fn(port);
    return port;
  }

  it('a content script port is disconnected and gets no queue view', async () => {
    const port = await connectFrom({ url: 'https://classroom.google.com/c/abc', tab: { id: 5 } });
    expect(port.disconnect).toHaveBeenCalled();
    expect(port.postMessage).not.toHaveBeenCalled();
  });

  it('the popup port still gets the queue view', async () => {
    const port = await connectFrom(POPUP_SENDER);
    expect(port.disconnect).not.toHaveBeenCalled();
    expect(port.postMessage).toHaveBeenCalled();
  });
});
