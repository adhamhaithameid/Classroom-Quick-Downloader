// filepath: extension/tests/popup-download-counters.test.ts
/**
 * Popup download counters. Owner report (2026-12-17): the file-type ring
 * went up with every download while the download history and the lifetime
 * counter stayed at 0.
 *
 * Cause 1: Chrome's storage API returns objects with their keys sorted, so
 * a checksum over plain JSON.stringify of the written value never matched
 * the value read back. Every read of the history and the lifetime stats
 * failed its integrity check and came back empty. The in-memory stores in
 * the older suites keep insertion order, which is why they never saw it;
 * the store here sorts keys on read the way Chrome does.
 *
 * Cause 2: router decisions, entitlement checks and runtime errors were
 * counted as downloads in local_stats (the ring and the lifetime seed).
 */
import { describe, expect, it, vi } from 'vitest';
import {
  checksumMatches,
  computeChecksum,
  HISTORY_INTEGRITY_KEY,
  HISTORY_KEY,
  loadHistory,
  recordChecksum,
  recordDownloadHistory,
} from '../src/history/history-store';
import {
  countCompletedDownload,
  DOWNLOAD_STATS_INTEGRITY_KEY,
  DOWNLOAD_STATS_KEY,
  loadDownloadStats,
} from '../src/history/download-stats';
import {
  downloadOnlyTotals,
  downloadSuccessCount,
  isDownloadFileType,
  NON_DOWNLOAD_FILE_TYPES,
} from '../entrypoints/utils/analytics/download-counts';
import { DECISION_FILE_TYPE } from '../src/engines/router/router-shadow';
import { RUNTIME_ERROR_FILE_TYPE } from '../entrypoints/utils/analytics/runtime-errors';
import { ENTITLEMENT_CHECK_FILE_TYPE } from '../entrypoints/background/entitlement';
import { loadFlowHarness } from './helpers/background-flow';

/** Deep copy with object keys sorted, the way Chrome's storage reads back. */
function chromeRoundTrip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(chromeRoundTrip);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = chromeRoundTrip(v);
    }
    return out;
  }
  return value;
}

function installChromeLikeStore(): Map<string, unknown> {
  const store = new Map<string, unknown>();
  (chrome.storage.local.get as any) = vi.fn((keys: unknown, cb?: (r: Record<string, unknown>) => void) => {
    const list =
      keys == null ? [...store.keys()] : Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys as object);
    const out: Record<string, unknown> = {};
    for (const k of list as string[]) if (store.has(k)) out[k] = chromeRoundTrip(store.get(k));
    cb?.(out);
    return Promise.resolve(out);
  });
  (chrome.storage.local.set as any) = vi.fn((kv: Record<string, unknown>, cb?: () => void) => {
    for (const [k, v] of Object.entries(kv)) store.set(k, JSON.parse(JSON.stringify(v)));
    cb?.();
    return Promise.resolve();
  });
  return store;
}

const pending = (n: number) => ({
  requestId: `req-${n}`,
  baseUrl: 'https://drive.usercontent.google.com/download?id=F',
  originalUrl: `https://drive.google.com/file/d/F${n}/view`,
  fileMeta: { name: `photo-${n}.jpg`, ext: 'jpg' },
  totalBytes: 1000 + n,
});

describe('checksums survive Chrome reordering the keys', () => {
  it('the old plain-JSON checksum does not match a value read back with sorted keys', () => {
    const entry = { id: 'a', ts: 1, filename: 'x.jpg', status: 'success', host: 'h', url: 'u' };
    const written = computeChecksum(JSON.stringify([entry]));
    expect(written).not.toBe(computeChecksum(JSON.stringify(chromeRoundTrip([entry]))));
    // The new checksum is the same either way.
    expect(recordChecksum([entry])).toBe(recordChecksum(chromeRoundTrip([entry])));
  });

  it('records written with the old checksum in insertion order still verify', () => {
    const stats = { schemaVersion: 1, installId: 'i', lifetimeCount: 7 };
    expect(checksumMatches(computeChecksum(JSON.stringify(stats)), stats)).toBe(true);
    expect(checksumMatches('nope', stats)).toBe(false);
    expect(checksumMatches(undefined, stats)).toBe(false);
  });

  it('history keeps every row across Chrome-style reads', async () => {
    const store = installChromeLikeStore();
    for (let n = 1; n <= 3; n++) await recordDownloadHistory(pending(n), 'success');
    const { entries, valid } = await loadHistory();
    expect(valid).toBe(true);
    expect(entries.map((e) => e.id)).toEqual(['req-1', 'req-2', 'req-3']);
    expect(store.get(HISTORY_INTEGRITY_KEY)).toBe(recordChecksum(store.get(HISTORY_KEY)));
  });

  it('the lifetime count keeps counting across Chrome-style reads', async () => {
    const store = installChromeLikeStore();
    for (let n = 1; n <= 3; n++) await countCompletedDownload(`life-${n}`);
    const { stats, valid } = await loadDownloadStats();
    expect(valid).toBe(true);
    expect(stats.lifetimeCount).toBe(3);
    expect(store.get(DOWNLOAD_STATS_INTEGRITY_KEY)).toBe(recordChecksum(store.get(DOWNLOAD_STATS_KEY)));
  });

  it('real background settles fill the history and the lifetime count', async () => {
    const h = await loadFlowHarness({ downloadScript: ['id'] });
    (chrome.downloads as any).search = vi.fn((_q: unknown, cb: (items: unknown[]) => void) =>
      cb([{ mime: 'image/jpeg', filename: 'pic.jpg', totalBytes: 500, bytesReceived: 500 }]),
    );
    installChromeLikeStore();
    for (let i = 0; i < 4; i++) {
      h.requestDownload(`https://drive.google.com/uc?id=pc${i}`, `pc-${i}`);
      h.dispatchDownloadChange({ id: 1000 + i, state: { current: 'complete' } });
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(500);
    const history = await loadHistory();
    expect(history.valid).toBe(true);
    expect(history.entries).toHaveLength(4);
    const { stats, valid } = await loadDownloadStats();
    expect(valid).toBe(true);
    expect(stats.lifetimeCount).toBe(4);
  });
});

describe('only downloads count as downloads', () => {
  it('the non-download types match the constants their senders use', () => {
    expect(NON_DOWNLOAD_FILE_TYPES.has(DECISION_FILE_TYPE)).toBe(true);
    expect(NON_DOWNLOAD_FILE_TYPES.has(RUNTIME_ERROR_FILE_TYPE)).toBe(true);
    expect(NON_DOWNLOAD_FILE_TYPES.has(ENTITLEMENT_CHECK_FILE_TYPE)).toBe(true);
    expect(isDownloadFileType('jpg')).toBe(true);
    expect(isDownloadFileType(undefined)).toBe(true);
  });

  it('the ring drops non-download types already stored by older versions', () => {
    expect(
      downloadOnlyTotals({
        total: 120,
        byType: { jpg: 60, pdf: 40, engine_router_decision: 12, entitlement_check: 5, runtime_error: 3 },
      }),
    ).toEqual({ total: 100, byType: { jpg: 60, pdf: 40 } });
    expect(downloadOnlyTotals(undefined)).toEqual({ total: 0, byType: {} });
    expect(downloadOnlyTotals({ total: 2, byType: { runtime_error: 9 } }).total).toBe(0);
  });

  it('the lifetime seed leaves out router decisions and entitlement checks', () => {
    expect(
      downloadSuccessCount({
        success: 1017,
        byType: { jpg: 1000, engine_router_decision: 12, entitlement_check: 5, runtime_error: 40 },
      }),
    ).toBe(1000);
    expect(downloadSuccessCount({ success: 3, byType: { entitlement_check: 9 } })).toBe(0);
    expect(downloadSuccessCount(undefined)).toBe(0);
    // Corrupt stored values count as 0, never as negative or NaN.
    expect(downloadSuccessCount({ success: 5, byType: { entitlement_check: -4, engine_router_decision: Number.NaN } })).toBe(5);
  });
});
