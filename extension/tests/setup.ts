/**
 * Test Setup - Global configuration for Vitest
 * Mocks browser APIs not available in JSDOM
 */

import { vi } from 'vitest';
import 'fake-indexeddb/auto';

// No test may reach a real server. Only stub servers on this machine answer.
// A test that needs other answers replaces fetch itself.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  String(input instanceof Request ? input.url : input).startsWith('http://127.0.0.1:')
    ? realFetch(input, init)
    : Promise.reject(new TypeError('unit tests have no network'));

// Mock chrome API
const mockChrome = {
  storage: {
    local: {
      get: vi.fn((keys, callback) => {
        // The test user said yes to the usage stats: Chrome sends nothing before an answer.
        const stored = keys === 'usageStatsAnswered' ? { usageStatsAnswered: true } : {};
        if (typeof callback === 'function') {
          callback(stored);
          return;
        }
        return Promise.resolve(stored);
      }),
      set: vi.fn((items, callback) => {
        callback?.();
        return Promise.resolve();
      }),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  runtime: {
    // Real Chrome NEVER leaves a one-shot sendMessage callback uncalled: with
    // no async responder the callback fires with lastError set ("port
    // closed"). A silent vi.fn() wedges every awaiter (e.g. the csaa.7 token
    // relay) — so the mock mirrors the browser and answers with lastError,
    // then clears it like Chrome does.
    sendMessage: vi.fn(
      (_message: unknown, callback?: (response: unknown) => void) => {
        if (typeof callback !== 'function') return;
        mockChrome.runtime.lastError = {
          message: 'The message port closed before a response was received.',
        };
        callback(undefined);
        mockChrome.runtime.lastError = null;
      },
    ),
    getManifest: vi.fn(() => ({ version: '1.3.0-test' })),
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
    lastError: null as chrome.runtime.LastError | null,
  },
  tabs: {
    create: vi.fn(),
    remove: vi.fn(),
    get: vi.fn(),
    onUpdated: { addListener: vi.fn() },
    onActivated: { addListener: vi.fn() },
  },
  downloads: {
    download: vi.fn(),
    // Invoke callback immediately so tests cover the lastError-suppression
    // callbacks added to cancel/erase calls without needing per-test overrides.
    cancel: vi.fn((_id: number, cb?: () => void) => cb?.()),
    erase: vi.fn((_filter: object, cb?: () => void) => cb?.()),
    onDeterminingFilename: { addListener: vi.fn() },
    onCreated: { addListener: vi.fn() },
    onChanged: { addListener: vi.fn() },
  },
  alarms: {
    create: vi.fn(),
    clear: vi.fn(),
    get: vi.fn(),
    onAlarm: { addListener: vi.fn() },
  },
  action: {
    setIcon: vi.fn(),
  },
};

// @ts-expect-error - Mock chrome global
globalThis.chrome = mockChrome;

// WXT macro shims used by entrypoint modules in tests.
// @ts-expect-error - test-only global shim
globalThis.defineContentScript = (config: unknown) => config;
// @ts-expect-error - test-only global shim
globalThis.defineBackground = (factory: unknown) => factory;

// Mock window.getComputedStyle for JSDOM
const originalGetComputedStyle = window.getComputedStyle;
window.getComputedStyle = (element: Element, pseudoElt?: string | null) => {
  try {
    return originalGetComputedStyle(element, pseudoElt);
  } catch {
    return {
      display: 'block',
      visibility: 'visible',
      position: 'static',
      direction: 'ltr',
      borderRadius: '8px',
    } as CSSStyleDeclaration;
  }
};

// Mock document.createTreeWalker if needed
if (!document.createTreeWalker) {
  // @ts-expect-error - Minimal mock
  document.createTreeWalker = () => ({
    nextNode: () => null,
  });
}

// Set consistent date for testing
vi.useFakeTimers();
vi.setSystemTime(new Date('2026-01-24T08:00:00.000Z'));
