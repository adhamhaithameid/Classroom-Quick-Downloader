// filepath: extension/entrypoints/utils/analytics/count-reporter.ts
/**
 * Download-count reporting (1.9.0 commit 4; live since 1.9.23).
 *
 * Clones the /track POST pattern (flush.ts sendBatchToCloudflare): one small
 * JSON body {installId, lifetimeCount, browser, clientBatchId} to the same
 * TRACK_URL. The worker keys a per-install cumulative counter on installId
 * (latest-report-wins with a monotonic max guard) and serves the aggregate
 * to the admin dashboard.
 *
 * Gating: REMOTE_COUNTS_ENABLED (constants.ts, on since 1.9.23) and the
 * usage-stats consent gate. When either says no, every entry point returns
 * { success: false, skipped: true } BEFORE any fetch is constructed.
 *
 * Idempotency: clientBatchId is deterministic — the same install reporting
 * the same lifetime count always produces the same id, so a retry or replay
 * collapses to one change on the worker (its processed-report ring).
 */

import { isUsageStatsAllowed } from '../../../src/privacy/usage-stats-consent';
import { REMOTE_COUNTS_ENABLED, TRACK_URL } from './constants';
import { ensureDownloadStatsSeeded } from '../../../src/history/download-stats';
import { detectBrowser } from './detection';

export interface DownloadCountPayload {
  installId: string;
  lifetimeCount: number;
  browser: string;
  clientBatchId: string;
}

export interface CountReportResult {
  success: boolean;
  /** True when the switch kept the report on the ground (no fetch). */
  skipped?: boolean;
  duplicate?: boolean;
  error?: string;
}

/**
 * Deterministic batch id: dlc-<installId>-<lifetimeCount>. The worker's
 * idempotency ring collapses duplicates; replays and downgrades cannot
 * double-count (and its monotonic guard cannot lower a count).
 */
export function buildCountBatchId(installId: string, lifetimeCount: number): string {
  return `dlc-${installId}-${lifetimeCount}`;
}

/** POST one count report to /track. Gate first: no URL, no payload, no fetch. */
export async function sendCountReport(payload: DownloadCountPayload): Promise<CountReportResult> {
  if (!REMOTE_COUNTS_ENABLED) {
    return { success: false, skipped: true };
  }
  if (!TRACK_URL || !payload.installId || !Number.isFinite(payload.lifetimeCount)) {
    return { success: false, skipped: true, error: 'No URL or invalid payload' };
  }
  if (!(await isUsageStatsAllowed())) {
    return { success: false, skipped: true };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const resp = await fetch(TRACK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (resp.status === 429) {
      return { success: false, error: 'Rate limited' };
    }
    if (!resp.ok) {
      return { success: false, error: `HTTP ${resp.status}` };
    }
    const json = (await resp.json()) as { ok?: boolean; duplicate?: boolean };
    return { success: json.ok === true, duplicate: json.duplicate === true };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { success: false, error: 'Request timeout' };
    }
    return { success: false, error: String(err) };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * The wired call site: assemble the payload (deterministic batch id, UA
 * browser name) and attempt one report. With the switch off this is a
 * no-op that never touches the network.
 */
export async function reportDownloadCount(stats: {
  installId: string;
  lifetimeCount: number;
}): Promise<CountReportResult> {
  return sendCountReport({
    installId: stats.installId,
    lifetimeCount: stats.lifetimeCount,
    browser: detectBrowser() || 'unknown',
    clientBatchId: buildCountBatchId(stats.installId, stats.lifetimeCount),
  });
}

/** Storage key: when this install last sent its lifetime count. */
export const COUNT_REPORT_AT_KEY = 'cqd_count_report_at_v1';
/** Each install reports its lifetime count at most once a week. */
export const COUNT_REPORT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

interface WeeklyReportDeps {
  now?: () => number;
  loadStats?: () => Promise<{ installId: string; lifetimeCount: number }>;
  storage?: {
    get(key: string): Promise<Record<string, unknown>>;
    set(patch: Record<string, unknown>): Promise<void>;
  };
  report?: typeof reportDownloadCount;
}

/**
 * Weekly lifetime-count report, run on service-worker start. Milestone and
 * every-100th reports alone left most installs silent for weeks; this makes
 * every active install's total reach the worker within a week. The same
 * consent gate applies (sendCountReport). Returns true when a report was
 * accepted; failures are not stamped, so the next start retries.
 */
export async function reportLifetimeCountIfDue(deps: WeeklyReportDeps = {}): Promise<boolean> {
  try {
    const now = (deps.now ?? Date.now)();
    const storage = deps.storage ?? (globalThis as { chrome?: { storage?: { local?: WeeklyReportDeps['storage'] } } }).chrome?.storage?.local;
    if (!storage) return false;
    const last = Number((await storage.get(COUNT_REPORT_AT_KEY))[COUNT_REPORT_AT_KEY]);
    if (Number.isFinite(last) && now - last < COUNT_REPORT_INTERVAL_MS) return false;
    const loadStats = deps.loadStats ?? ensureDownloadStatsSeeded;
    const stats = await loadStats();
    if (!stats.installId || !(stats.lifetimeCount > 0)) return false;
    const result = await (deps.report ?? reportDownloadCount)({
      installId: stats.installId,
      lifetimeCount: stats.lifetimeCount,
    });
    if (!result.success && !result.duplicate) return false;
    await storage.set({ [COUNT_REPORT_AT_KEY]: now });
    return true;
  } catch {
    return false;
  }
}
