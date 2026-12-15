// filepath: extension/tests/v3-api-config-hardening.test.ts
/**
 * Mutation hardening for src/engines/v3/api/config.ts (chat 7, 2026-11-19).
 * Baseline mutation score 76.19% with 16 survivors + 9 NoCoverage mutants;
 * the brief targets 90%+ here. Every test names the survivor cluster it
 * kills or the uncovered line it executes; the AFTER mutation run is the
 * kill proof.
 *
 * Contract additions pinned here (all consistent with ADR-0010 + csaa.7):
 *   - no chrome global answers false (never throws),
 *   - a manifest without oauth2 answers false (never throws),
 *   - navigator ABSENT answers false (never throws),
 *   - a THROWING userAgentData reads as not-Google-Chrome (catch → false)
 *     and never lets the identity-permission shortcut lie,
 *   - a Google Chrome brand with client_id answers TRUE even on an
 *     unrecognizable UA (the brands path precedes the probe),
 *   - brand-name reading feeds the probe (Brave brands route a plain UA to
 *     webAuthFlow),
 *   - a launchWebAuthFlow surface alone (no relay) configures on Edge,
 *   - the background getAuthToken shortcut stays: identity API + client_id
 *     → configured without any brand/probe consult.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isApiConfigured,
  setNonChromeTokenSourceWired,
} from '../src/engines/v3/api/config';
import { setEngineBase } from '../src/engines/engine-base';

type ChromeStub = Record<string, unknown>;

const WEB_CLIENT_ID = 'web-client.apps.googleusercontent.com';

function installChrome(stub: ChromeStub | undefined): void {
  if (stub === undefined) {
    delete (globalThis as { chrome?: unknown }).chrome;
    return;
  }
  (globalThis as { chrome?: unknown }).chrome = stub;
}

function manifestStub(overrides: Record<string, unknown> = {}): ChromeStub {
  return {
    runtime: {
      getManifest: () => ({
        oauth2: {
          client_id: 'c-id.apps.googleusercontent.com',
          web_client_id: WEB_CLIENT_ID,
        },
        permissions: ['identity'],
        ...overrides,
      }),
    },
    runtimeSendMessage: undefined,
  };
}

/** A content-script-shaped chrome: runtime exists, identity does not. */
function contentScriptChrome(overrides: Record<string, unknown> = {}): ChromeStub {
  const stub = manifestStub();
  (stub.runtime as Record<string, unknown>).sendMessage = () => {};
  (stub.runtime as Record<string, unknown>).getManifest = () => ({
    oauth2: {
      client_id: 'c-id.apps.googleusercontent.com',
      web_client_id: WEB_CLIENT_ID,
    },
    permissions: ['identity'],
    ...overrides,
  });
  return stub;
}

function setUserAgentData(value: unknown): void {
  Object.defineProperty(globalThis.navigator, 'userAgentData', {
    value,
    configurable: true,
  });
}

function setUserAgent(value: string): void {
  Object.defineProperty(globalThis.navigator, 'userAgent', {
    value,
    configurable: true,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  setEngineBase('v2');
  // Restore the shipped rollout gate (the tests below open it via the
  // test-only seam; import.meta.env.MODE is 'test' under vitest).
  setNonChromeTokenSourceWired(false);
  delete (globalThis.navigator as { userAgentData?: unknown }).userAgentData;
  // Restore the jsdom defaults the tests overrode.
  setUserAgent(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.0.0',
  );
});

describe('isApiConfigured — mutation hardening (chat 7)', () => {
  it('no chrome global answers false (never throws)', () => {
    // Kills the typeof-chrome survivor: a dead gate would dereference chrome
    // and throw instead of answering false.
    installChrome(undefined);
    expect(() => isApiConfigured()).not.toThrow();
    expect(isApiConfigured()).toBe(false);
  });

  it('a manifest without oauth2 answers false (never throws)', () => {
    // Kills the oauth2 optional-chain survivor: L126 runs OUTSIDE the get
    // manifest try block — a missing oauth2 section must not throw.
    const stub = contentScriptChrome();
    (stub.runtime as Record<string, unknown>).getManifest = () => ({ permissions: ['identity'] });
    installChrome(stub);
    setUserAgent(
      'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    );
    setEngineBase('v3');
    expect(() => isApiConfigured()).not.toThrow();
    expect(isApiConfigured()).toBe(false);
  });

  it('navigator absent answers false via the empty-UA probe path', () => {
    // Covers the typeof-navigator guard + the '' UA fallback: no navigator
    // must answer false, never throw.
    const stub = contentScriptChrome();
    installChrome(stub);
    setEngineBase('v3');
    const nav = globalThis.navigator;
    let restored = false;
    try {
      Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true });
      const answer = isApiConfigured();
      restored = true;
      expect(answer).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true });
      expect(restored).toBe(true);
    }
  });

  it('a throwing userAgentData reads as not-Google-Chrome (never lies about identity)', () => {
    // Covers both catch blocks and kills the catch-return-true survivor:
    // a hostile brands getter must not flip isGoogleChromeBrand to true.
    const stub = contentScriptChrome();
    installChrome(stub);
    setUserAgent('plain-agent/1.0');
    setUserAgentData({
      get brands() {
        throw new Error('hostile UA-CH');
      },
    });
    setEngineBase('v3');
    expect(isApiConfigured()).toBe(false);
  });

  it('a Google Chrome brand with client_id answers true even on an unknown UA', () => {
    // Covers the isGoogleChromeBrand TRUE path and kills its body-empty
    // survivor (which would fall through to the probe and answer false here).
    const stub = contentScriptChrome();
    installChrome(stub);
    setUserAgent('plain-agent/1.0');
    setUserAgentData({ brands: [{ brand: 'Google Chrome' }, { brand: 'Chromium' }] });
    expect(isApiConfigured()).toBe(true);
  });

  it('brand names feed the probe: Brave brands on a plain UA reach webAuthFlow', () => {
    // Covers readBrandNames' map + brand?.brand reads and kills the
    // block-statement survivors: without real brand names the probe would
    // answer 'none' instead of 'webAuthFlow'.
    const stub = contentScriptChrome();
    installChrome(stub);
    setUserAgent('plain-agent/1.0');
    setUserAgentData({ brands: [{ brand: 'Brave' }, { brand: 'Chromium' }] });
    setNonChromeTokenSourceWired(true);
    setEngineBase('v3');
    expect(isApiConfigured()).toBe(true);
  });

  it('non-array userAgentData.brands reads as no brands (never throws)', () => {
    // Covers the Array.isArray fallback line in readBrandNames.
    const stub = contentScriptChrome();
    installChrome(stub);
    setUserAgent('plain-agent/1.0');
    setUserAgentData({ brands: 'not-an-array' });
    setEngineBase('v3');
    expect(isApiConfigured()).toBe(false);
  });

  it('a launchWebAuthFlow surface alone configures on Edge (no relay needed)', () => {
    // Covers the apis object literal (launchWebAuthFlow read) and kills the
    // apis-{} survivor: Edge with a real webAuthFlow surface but no
    // runtime.sendMessage must still configure.
    const stub = contentScriptChrome();
    delete (stub.runtime as Record<string, unknown>).sendMessage;
    (stub as Record<string, unknown>).identity = { launchWebAuthFlow: () => {} };
    installChrome(stub);
    setUserAgent(
      'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86',
    );
    setNonChromeTokenSourceWired(true);
    setEngineBase('v3');
    expect(isApiConfigured()).toBe(true);
  });

  it('relay-only content scripts configure on Firefox (flag ON)', () => {
    // Kills the relayAvailable survivors: sendMessage must count as a
    // webAuthFlow path.
    const stub = contentScriptChrome();
    installChrome(stub);
    setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
    );
    setNonChromeTokenSourceWired(true);
    setEngineBase('v3');
    expect(isApiConfigured()).toBe(true);
  });

  it('the flag gate blocks the web path even with web_client_id present', () => {
    // Covers getEngineBase() !== 'v3' → false: flag OFF keeps every browser
    // on today's answer (false here).
    const stub = contentScriptChrome();
    installChrome(stub);
    setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
    );
    // engineBase stays 'v2' (default, restored by afterEach).
    expect(isApiConfigured()).toBe(false);
  });

  it('the background getAuthToken shortcut still answers configured', () => {
    // Covers the early background branch: identity API + client_id → true
    // with no brand or probe consult.
    const stub = manifestStub();
    (stub as Record<string, unknown>).identity = { getAuthToken: () => {} };
    installChrome(stub);
    expect(isApiConfigured()).toBe(true);
  });

  it('a manifest without the identity permission stays unconfigured (web path)', () => {
    // Covers the permissions gate on the ADR-0010 branch.
    const stub = contentScriptChrome();
    (stub.runtime as Record<string, unknown>).getManifest = () => ({
      oauth2: {
        client_id: 'c-id.apps.googleusercontent.com',
        web_client_id: WEB_CLIENT_ID,
      },
      permissions: ['storage'],
    });
    installChrome(stub);
    setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
    );
    setEngineBase('v3');
    expect(isApiConfigured()).toBe(false);
  });
});
