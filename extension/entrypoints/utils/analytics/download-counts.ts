// filepath: extension/entrypoints/utils/analytics/download-counts.ts
/**
 * Which analytics events are real downloads.
 *
 * local_stats feeds the popup's "Download Activity" ring and seeds the
 * lifetime counter, but the same Analytics.track pipe also carries events
 * that are not downloads: the shadow router's decisions (status 'success'),
 * entitlement checks ('success' when licensed) and runtime error reports
 * ('fail'). Counting those inflated the ring's total, added fake file types
 * to its legend, and pushed the lifetime seed above the real number of
 * saved files. They still go to the remote analytics queue; they just never
 * touch the local download counters.
 */
import type { LocalStats } from './types';

/**
 * file_type values that ride Analytics.track but are not downloads. Kept as
 * literals so the analytics module does not import the router or the error
 * reporter; tests/popup-download-counters.test.ts pins each one to its
 * source constant.
 */
export const NON_DOWNLOAD_FILE_TYPES: ReadonlySet<string> = new Set([
  'engine_router_decision', // src/engines/router/router-shadow.ts DECISION_FILE_TYPE
  'entitlement_check', // entrypoints/background/entitlement.ts
  'runtime_error', // entrypoints/utils/analytics/runtime-errors.ts RUNTIME_ERROR_FILE_TYPE
]);

/** A stored counter as a safe number: anything not finite becomes 0, negatives too. */
function finiteCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function isDownloadFileType(fileType: string | undefined): boolean {
  return !NON_DOWNLOAD_FILE_TYPES.has(fileType ?? '');
}

/**
 * Download-only view of a stored stats record. Records written before this
 * fix may already hold non-download types; they are dropped from byType and
 * subtracted from the total so the popup ring shows downloads only.
 */
export function downloadOnlyTotals(stats: Pick<LocalStats, 'total' | 'byType'> | undefined): {
  total: number;
  byType: Record<string, number>;
} {
  const rawByType = stats?.byType && typeof stats.byType === 'object' ? stats.byType : {};
  const byType: Record<string, number> = {};
  let excluded = 0;
  for (const [type, value] of Object.entries(rawByType)) {
    const count = finiteCount(value);
    if (isDownloadFileType(type)) byType[type] = count;
    else excluded += count;
  }
  return { total: Math.max(0, finiteCount(stats?.total) - excluded), byType };
}

/**
 * Successful downloads in a stored stats record, for seeding the lifetime
 * counter. Router decisions and licensed entitlement checks were counted as
 * successes before this fix; both are subtracted (their byType counts are
 * the closest record of them). Never below zero. Failed licence checks also
 * sit in byType but never in success, so the seed can be a few low; it is
 * never high. The stored data cannot tell the two apart.
 */
export function downloadSuccessCount(stats: Pick<LocalStats, 'success' | 'byType'> | undefined): number {
  const success = finiteCount(stats?.success);
  const byType = stats?.byType ?? {};
  let excluded = 0;
  for (const type of NON_DOWNLOAD_FILE_TYPES) {
    if (type === 'runtime_error') continue; // always 'fail', never a success
    excluded += finiteCount(byType[type]);
  }
  return Math.max(0, Math.floor(success - excluded));
}
