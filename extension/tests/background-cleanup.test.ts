import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, cleanupOrphanedPendingDownloads } from '../entrypoints/background/cleanup';
import {
  cancelledByUs,
  pendingByDownloadId,
  pendingByRequestId,
  pendingByUrl,
  pendingByUrlAdd,
  recentDownloads,
  PENDING_DOWNLOAD_TTL_MS,
} from '../entrypoints/background/state';
import type { PendingDownload } from '../entrypoints/background/types';

function makePending(overrides: Partial<PendingDownload> = {}): PendingDownload {
  return {
    requestId: 'req-cleanup',
    startTime: Date.now(),
    originalUrl: 'https://example.com/file.pdf',
    baseUrl: 'https://example.com/file.pdf',
    isDrive: false,
    fileMeta: { ext: 'pdf', name: 'file.pdf' },
    attemptedAuthUsers: [],
    isCancelled: false,
    ...overrides,
  };
}

describe('background cleanup', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    pendingByRequestId.clear();
    pendingByDownloadId.clear();
    pendingByUrl.clear();
    cancelledByUs.clear();
    recentDownloads.clear();
  });

  it('cleans all maps for a pending download (zero-tab: nothing to close)', () => {
    const pending = makePending();
    pendingByRequestId.set(pending.requestId, pending);
    pendingByDownloadId.set(9, pending);
    pendingByUrlAdd('https://example.com/file.pdf', pending);
    cancelledByUs.add(9);

    cleanup(pending, 9);

    expect(pendingByRequestId.has(pending.requestId)).toBe(false);
    expect(pendingByDownloadId.has(9)).toBe(false);
    expect(cancelledByUs.has(9)).toBe(false);
    expect(pendingByUrl.size).toBe(0);
  });

  it('removes stale pending downloads and old recent-download records', () => {
    const staleStart = Date.now() - PENDING_DOWNLOAD_TTL_MS - 1000;
    const freshStart = Date.now() - 100;
    const stale = makePending({ requestId: 'stale', startTime: staleStart });
    const fresh = makePending({ requestId: 'fresh', startTime: freshStart });
    pendingByRequestId.set(stale.requestId, stale);
    pendingByRequestId.set(fresh.requestId, fresh);
    recentDownloads.set('old.pdf', staleStart);
    recentDownloads.set('new.pdf', freshStart);

    cleanupOrphanedPendingDownloads();

    expect(pendingByRequestId.has('stale')).toBe(false);
    expect(pendingByRequestId.has('fresh')).toBe(true);
    expect(recentDownloads.has('old.pdf')).toBe(false);
    expect(recentDownloads.has('new.pdf')).toBe(true);
  });

  it('bounds cancelled-by-us set size to avoid unbounded growth', () => {
    for (let i = 0; i < 120; i += 1) {
      cancelledByUs.add(i);
    }
    cleanupOrphanedPendingDownloads();
    expect(cancelledByUs.size).toBe(50);
  });
});


describe('orphaned pending downloads with an assigned browser download id', () => {
  beforeEach(() => {
    pendingByRequestId.clear();
    pendingByDownloadId.clear();
    pendingByUrl.clear();
    cancelledByUs.clear();
    recentDownloads.clear();
  });

  it('reclaims pendingByDownloadId and cancelledByUs when sweeping a stale entry', () => {
    // A download that got as far as being assigned a browser download id, then
    // stalled and went stale. The TTL sweep only knows the pending object, so
    // if cleanup() ignores pending.currentDownloadId these two maps keep the
    // entry forever — a genuine leak in a long-lived service worker.
    const downloadId = 4242;
    const pending = makePending({
      requestId: 'req-stale-with-id',
      startTime: Date.now() - PENDING_DOWNLOAD_TTL_MS - 1000,
      currentDownloadId: downloadId,
    });

    pendingByRequestId.set(pending.requestId, pending);
    pendingByDownloadId.set(downloadId, pending);
    pendingByUrlAdd(pending.baseUrl, pending);
    cancelledByUs.add(downloadId);

    cleanupOrphanedPendingDownloads();

    expect(pendingByRequestId.has(pending.requestId), 'requestId map should be swept').toBe(false);
    expect(pendingByUrl.size, 'url buckets should be swept').toBe(0);
    expect(
      pendingByDownloadId.has(downloadId),
      'pendingByDownloadId leaked a stale entry'
    ).toBe(false);
    expect(cancelledByUs.has(downloadId), 'cancelledByUs leaked a stale entry').toBe(false);
  });

  it('still reclaims by the explicit id when one is passed', () => {
    const downloadId = 77;
    const pending = makePending({ requestId: 'req-explicit', currentDownloadId: downloadId });
    pendingByRequestId.set(pending.requestId, pending);
    pendingByDownloadId.set(downloadId, pending);
    cancelledByUs.add(downloadId);

    cleanup(pending, downloadId);

    expect(pendingByDownloadId.has(downloadId)).toBe(false);
    expect(cancelledByUs.has(downloadId)).toBe(false);
  });

  it('does not throw when a pending has no download id at all', () => {
    const pending = makePending({ requestId: 'req-no-id' });
    pendingByRequestId.set(pending.requestId, pending);

    expect(() => cleanup(pending)).not.toThrow();
    expect(pendingByRequestId.has('req-no-id')).toBe(false);
  });

  it('plan R3: measures silence from the last activity, not from the start', () => {
    const old = Date.now() - PENDING_DOWNLOAD_TTL_MS - 60_000;
    const busy = makePending({ requestId: 'busy', startTime: old, lastActivityAt: Date.now() - 1000 });
    const quiet = makePending({ requestId: 'quiet', startTime: old, lastActivityAt: old });
    pendingByRequestId.set(busy.requestId, busy);
    pendingByRequestId.set(quiet.requestId, quiet);

    cleanupOrphanedPendingDownloads();

    expect(pendingByRequestId.has('busy')).toBe(true);
    expect(pendingByRequestId.has('quiet')).toBe(false);
  });

  it('plan R3: never sweeps a request that is still waiting in the queue', () => {
    const old = Date.now() - PENDING_DOWNLOAD_TTL_MS - 60_000;
    const waiting = makePending({ requestId: 'waiting', startTime: old });
    pendingByRequestId.set(waiting.requestId, waiting);

    cleanupOrphanedPendingDownloads({ isWaiting: (id) => id === 'waiting' });

    expect(pendingByRequestId.has('waiting')).toBe(true);
  });

  it('plan R3: hands an expired request to onExpired so the page hears about it', () => {
    const old = Date.now() - PENDING_DOWNLOAD_TTL_MS - 60_000;
    const stale = makePending({ requestId: 'stale-hook', startTime: old });
    pendingByRequestId.set(stale.requestId, stale);
    const onExpired = vi.fn();

    cleanupOrphanedPendingDownloads({ onExpired });

    expect(onExpired).toHaveBeenCalledWith(stale);
  });
});
