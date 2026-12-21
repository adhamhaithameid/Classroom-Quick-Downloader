/**
 * Which /track events are real downloads.
 *
 * The extension's Analytics.track pipe also carries events that are not
 * downloads: shadow-router decisions, entitlement checks and runtime error
 * reports. Mirror of extension/entrypoints/utils/analytics/download-counts.ts.
 * In 2026-12, extension 1.9.21 entitlement checks were counted as downloads
 * and inflated the public total from ~1.3k/day to over 100k/day.
 */
export const NON_DOWNLOAD_FILE_TYPES: ReadonlySet<string> = new Set([
  "engine_router_decision",
  "entitlement_check",
  "runtime_error",
]);

export function isDownloadFileType(fileType: unknown): boolean {
  return !NON_DOWNLOAD_FILE_TYPES.has(String(fileType ?? "").toLowerCase());
}
