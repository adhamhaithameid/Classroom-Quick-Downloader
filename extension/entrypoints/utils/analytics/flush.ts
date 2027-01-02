/**
 * The local counts of a download, and the uninstall address.
 */

import type { AnalyticsEvent } from './types';
import { loadStats, saveStats } from './storage';
import { bucketDuration } from './detection';
import { isDownloadFileType } from './download-counts';

// Conservative ceiling for chrome.runtime.setUninstallURL; keep the URL well
// under browser limits by dropping the optional stats params first.
const MAX_UNINSTALL_URL_LENGTH = 500;

/**
 * Coerce a stat counter into a compact non-negative integer string.
 * undefined/NaN → '0'; negatives → '0'; floats → floored.
 */
export function normalizeCountParam(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return String(Math.max(0, Math.floor(value)));
}

/** The lowest count of the group: 0, 1 to 9, 10 to 99, 100 or more. Never an exact total. */
function countGroup(value: number | undefined): string {
  const count = Number(normalizeCountParam(value));
  return String([100, 10, 1].find((low) => count >= low) ?? 0);
}

/**
 * Download totals for the uninstall URL, as groups: `d` (successful+failed
 * downloads) and `a` (attempts). Pure — no chrome access.
 */
export function buildUninstallStatsParams(stats: { total?: number; attempts?: number }): URLSearchParams {
  const params = new URLSearchParams();
  params.set('d', countGroup(stats?.total));
  params.set('a', countGroup(stats?.attempts));
  return params;
}

export interface UninstallUrlOptions {
  source: string;
  browser: string;
  version: string;
  stats?: { total?: number; attempts?: number } | null;
}

/**
 * Assemble the full uninstall URL. If the final URL exceeds
 * MAX_UNINSTALL_URL_LENGTH, the optional d/a stats params are dropped and the
 * URL is retried — source/browser/version always survive.
 */
export function buildUninstallUrl(base: string, opts: UninstallUrlOptions): string {
  const url = new URL(base);
  url.searchParams.set('source', opts.source);
  url.searchParams.set('browser', opts.browser);
  url.searchParams.set('version', opts.version);

  // null: the user said no to usage stats, so no totals at all.
  const statsParams = opts.stats === null ? new URLSearchParams() : buildUninstallStatsParams(opts.stats ?? {});
  for (const [key, value] of statsParams.entries()) {
    url.searchParams.set(key, value);
  }

  if (url.toString().length > MAX_UNINSTALL_URL_LENGTH) {
    url.searchParams.delete('d');
    url.searchParams.delete('a');
  }
  return url.toString();
}

/**
 * Update local stats with an event.
 */
export async function updateLocalStats(event: AnalyticsEvent): Promise<void> {
  // Router decisions, entitlement checks and runtime errors share this pipe
  // but are not downloads: they stay out of all local stats (counters,
  // attempts, speed, language, cancelled, failures, bypass), not only the
  // popup's download counters.
  if (!isDownloadFileType(event.file_type)) return;
  const stats = await loadStats();

  const isCountedDownload = event.status === 'success' || event.status === 'fail';
  if (isCountedDownload) {
    stats.total++;
    stats.byType[event.file_type] = (stats.byType[event.file_type] ?? 0) + 1;
  }

  if (event.status === 'success') {
    stats.success = (stats.success ?? 0) + 1;
  } else if (event.status === 'fail') {
    stats.fail = (stats.fail ?? 0) + 1;
    if (event.error_type) {
      stats.failByErrorType = stats.failByErrorType ?? {};
      stats.failByErrorType[event.error_type] = (stats.failByErrorType[event.error_type] ?? 0) + 1;
    }
  } else if (event.status === 'cancelled') {
    stats.cancelled = (stats.cancelled ?? 0) + 1;
  }

  stats.attempts = (stats.attempts ?? 0) + 1;

  const speed = bucketDuration(event.duration_ms);
  stats.bySpeed = stats.bySpeed ?? { fast: 0, medium: 0, slow: 0 };
  stats.bySpeed[speed]++;

  if (event.bypass_used) {
    stats.bypassCount = (stats.bypassCount ?? 0) + 1;
  }

  stats.byLanguage = stats.byLanguage ?? {};
  stats.byLanguage[event.language] = (stats.byLanguage[event.language] ?? 0) + 1;

  stats.lastUpdated = Date.now();

  await saveStats(stats);
}
