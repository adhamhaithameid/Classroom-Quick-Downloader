// filepath: cloudflare-worker/src/downloads_do.ts

import { isDownloadFileType } from "./download-types";
import type {
  Counters,
  RetryState,
  QuotaDescriptor,
  StoredEvent,
  EnvSnapshot,
  AnalyticsArchiveBatch,
  TimeBucket,
  BucketTotals,
  BucketCounters,
  DOStateBatch,
  BatchSummary,
  ChangelogEntry,
  ChangelogRevision,
  ChangelogConfig,
  ChangelogApplyMode,
  ChangelogSyncStatus,
  KVNamespaceBinding,
} from "./types";
// Explicit type imports (not the tsconfig global): the extension test suite
// imports this module, and that program does not load workers-types globals.
import type { D1Database, DurableObjectState } from "@cloudflare/workers-types";
// workers-types WebSocket (the lib "WebWorker" global with the same name
// shadows it inside this file).
import type { WebSocket as DOWebSocket } from "@cloudflare/workers-types";
import {
  archiveBatch,
  PAYLOAD_TOO_LARGE_ERROR,
  pruneArchive,
  readArchiveStats,
} from "./event-archive";
import { updateDailyHistory } from "./board/history";
import { generateSecureRandomString, secureRandom } from "./downloads_do/helpers";
import { timingSafeStringEqual } from "./timing";

export interface Env {
  DO_SHARED_SECRET: string;
  MAX_BATCH_EVENTS: string;
  ALERT_WEBHOOK_URL?: string;
  /**
   * Optional external analytics mirror (e.g. a restored Oracle server).
   * Unset = fully Cloudflare-only. When set, archived batches are forwarded
   * best-effort; the D1 archive stays authoritative either way.
   */
  ORACLE_ENDPOINT?: string;
  /**
   * Optional KV binding used to publish the analytics config snapshot so the
   * worker can serve GET /config from the edge without a DO request.
   */
  SITE_SNAPSHOT_KV?: KVNamespaceBinding;
  /**
   * D1 archive for flushed analytics batches. Replaces the legacy external
   * analytics backend as the flush destination.
   */
  SITE_CACHE_DB?: D1Database;
}

// KV key + TTL for the edge /config snapshot. Shared with index.ts (the worker
// reads the same key); do not import index.ts from here (circular import).
export const ANALYTICS_CONFIG_KV_KEY = "analytics:config:v1";
export const ANALYTICS_CONFIG_KV_TTL_SECONDS = 604800; // 7 days

/**
 * One install's cumulative lifetime download count (1.9.0, dormant until the
 * extension's REMOTE_COUNTS_ENABLED switch flips). The count is a monotonic
 * max: a replayed or downgraded report never lowers it.
 */
interface InstallDownloadCount {
  count: number;
  browser: string;
  updatedAt: number;
}

/**
 * One accepted count report, kept for the dashboard's worldwide activity
 * card. `count` is what the client reported (lifetime downloads).
 */
interface RecentCountReport {
  ts: number;
  count: number;
  browser?: string;
}

/** Cap for the recentReports ring surfaced on /stats. */
export const MAX_RECENT_COUNT_REPORTS = 20;

/**
 * Live stats websocket (/admin/live): server pushes are throttled to at most
 * one per this interval. The dashboard's live mode is user-initiated and the
 * client sends nothing after the upgrade (incoming WS messages bill 20:1 on
 * the free plan), so this throttle bounds the whole feature's cost.
 */
export const LIVE_PUSH_MIN_INTERVAL_MS = 5000;

/**
 * Per-country download-count totals (dashboard worldwide map): keep the top
 * N named countries and fold everything else (including junk/unknown codes)
 * into one extra "rest" bucket. Hard bound: at most
 * MAX_DOWNLOAD_COUNT_COUNTRIES + 1 keys ever persist.
 */
export const MAX_DOWNLOAD_COUNT_COUNTRIES = 100;
/** Rest/unknown bucket key (ISO 3166-1 user-assigned range; never a country). */
export const DOWNLOAD_COUNTS_REST_COUNTRY = "ZZ";

/** Coerce stored recent-report entries; garbage rows are dropped. */
function normalizeRecentCountReports(input: unknown): RecentCountReport[] {
  if (!Array.isArray(input)) return [];
  const out: RecentCountReport[] = [];
  for (const value of input) {
    if (!value || typeof value !== "object") continue;
    const entry = value as Partial<RecentCountReport>;
    if (typeof entry.ts !== "number" || !Number.isFinite(entry.ts)) continue;
    if (typeof entry.count !== "number" || !Number.isFinite(entry.count) || entry.count < 0) continue;
    out.push({
      ts: Math.floor(entry.ts),
      count: Math.floor(entry.count),
      browser: typeof entry.browser === "string" && entry.browser ? entry.browser.slice(0, 24) : undefined,
    });
  }
  return out.slice(-MAX_RECENT_COUNT_REPORTS);
}

/**
 * Hard ceiling on distinct installs tracked in downloadCounts. Beyond the
 * cap the map grows no further: unknown installs are dropped (counted in
 * downloadCountsDropped), known installs keep updating. The feature is
 * dormant — this is cheap insurance against unbounded per-install growth.
 */
export const MAX_DOWNLOAD_COUNT_INSTALLS = 50_000;

/**
 * false: the public download number counts downloads only. true adds the
 * licence checks counted before the 2026-12 fix (about 720,000).
 */
const PUBLIC_TOTAL_INCLUDES_LICENCE_CHECKS = false;

// SEC-001: `GET /admin/storage-export?redacted=1` feeds a PUBLIC branch. It is
// an allow list, so a new key is private by default: totals and settings only.
// No install ID, no row of one event or person, no admin data. Manual admin
// exports (no param) keep full fidelity.
const BACKUP_CORE_KEYS: readonly string[] = [
  "totalEvents",
  "totalDownloads",
  "totalSuccess",
  "totalFail",
  "totalCancelled",
  "nonDownloadCorrectionV1",
  "legacyNonDownloadEvents",
  "pendingEvents",
  "lastEventAt",
  "lastFlushAt",
  "counters",
  "reqDailyCounts",
  "batchSeq",
  "eventSeq",
  "committedSeq",
  "deadLetteredBatchesTotal",
  "downloadCountsByCountry",
  "downloadCountsDropped",
  "uninstallSubmissionsTotal",
  "uninstallSeq",
  "hardRemoteOff",
  "publicSiteMetricsSnapshot",
  "websitePublicSyncEnabled",
  "websiteOverrideEnabled",
  "websiteOverrideDownloads",
  "websiteOverrideCountries",
];
// SEC-101 (rescan 2026-11-03): /track events are rebuilt from this whitelist
// before buffering — unknown wire keys never reach storage, the D1 archive,
// or the backup lane. Mirrors the StoredEvent contract in src/types.ts.
const TRACK_EVENT_ALLOWED_FIELDS: readonly string[] = [
  "status",
  "file_type",
  "browser",
  "os",
  "ext_version",
  "duration_ms",
  "bypass_used",
  "language",
  "country",
  "timestamp",
  "id",
  "page_type",
  "engine_mode",
  "strategy",
  "error_type",
  "source",
  "count",
  "rollup",
  "seq",
];

function rebuildWhitelistedTrackEvent(ev: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of TRACK_EVENT_ALLOWED_FIELDS) {
    if (field in ev) out[field] = ev[field];
  }
  return out;
}

/** Moves the groups under 5 of a map of counts to `other`. */
function foldSmallCounts(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isPlainObject(value)) return out;
  for (const [key, count] of Object.entries(value)) {
    if (typeof count !== "number") continue;
    const group = count < 5 ? "other" : key;
    out[group] = (out[group] ?? 0) + count;
  }
  return out;
}

export function redactStorageForBackup(
  storage: Record<string, unknown>,
): Record<string, unknown> {
  const state = storage.analytics_state;
  if (!isPlainObject(state)) return {};
  const core: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state)) {
    if (BACKUP_CORE_KEYS.includes(key) || /^config[A-Z]/.test(key)) core[key] = value;
  }
  if (isPlainObject(core.counters)) {
    core.counters = Object.fromEntries(
      Object.entries(core.counters).map(([name, counts]) => [name, foldSmallCounts(counts)]),
    );
  }
  if (core.downloadCountsByCountry) {
    core.downloadCountsByCountry = foldSmallCounts(core.downloadCountsByCountry);
  }
  return { analytics_state: core };
}

type DurableStateShape = {
  totalEvents: number;
  totalDownloads: number;
  totalSuccess: number;
  totalFail: number;
  totalCancelled: number;
  /** One-time fix applied: non-download events removed from totalDownloads. */
  nonDownloadCorrectionV1?: boolean;
  /** Non-download events the one-time fix removed. The public total adds
      them back (owner decision 2026-12-21) as a frozen offset. */
  legacyNonDownloadEvents?: number;
  pendingEvents: number;
  lastEventAt: number | null;
  lastFlushAt: number | null;
  counters: Counters;
  retryState: RetryState | null;

  // daily request counting for quota awareness
  reqCountToday: number;
  // every DO request counted (broader than reqCountToday, which is /track only)
  doRequestsToday: number;
  reqCountDate: string | null; // "YYYY-MM-DD" UTC
  reqDailyCounts: Record<string, number>;

  // admin switch: when true, remote analytics is forced OFF
  hardRemoteOff: boolean;

  // Buffered events waiting to be archived
  buffer: StoredEvent[];

  // 1ef6.2: pre-aggregated failure rollup keyed by
  // error_type|os|browser|ext_version|page_type|engine_mode|strategy.
  // Bounded to ERROR_ROLLUP_CAP keys; evicted smallest-count-first.
  errorRollup: Record<string, { count: number; lastSeen: number }>;
  
  // Monotonically increasing batch sequence number for stable batchId across retries
  // Only incremented after a batch is successfully archived
  batchSeq: number;

  // Monotonic sequence for event commit tracking
  eventSeq: number;

  // Highest event sequence confirmed archived
  committedSeq: number;

  // Durable queue of aggregated batches waiting to be archived
  pendingBatches: PendingArchiveBatch[];

  // Bounded forensic summaries of batches that exhausted their retry budget
  // Legacy field name kept for stored-state compatibility; holds dead-lettered
  // archive flush summaries (no external system involved).
  oracleDeadLetters: ArchiveDeadLetterSummary[];
  deadLetteredBatchesTotal: number;

  // End-to-end delivery metrics chain (accepted -> stored -> forwarded -> committed)
  deliveryMetrics: DeliveryMetricsState;

  // Structured failure sink rollups (persisted in DO, exported on successful flush)
  failureRollups: FailureRollupState[];

  // --- Privacy / Anti-Abuse ---
  // IP tracking is disabled for privacy compliance. These fields are kept
  // for backward compatibility but are always cleared.
  ipCounts: Record<string, number>;
  
  // Legacy cached size (always 0 when IP tracking is disabled)
  ipCountsSize: number;
  
  // Derived counter (always 0 when IP tracking is disabled)
  uniqueRequestsToday: number;
  
  // Set of recently processed event IDs for O(1) idempotency lookup
  processedIds: string[];

  // 1.9.0: DORMANT per-install lifetime download counts (reported through
  // /track's count-report shape). Latest report wins with a monotonic max
  // guard, so replays and downgrades cannot lower a count.
  downloadCounts: Record<string, InstallDownloadCount>;

  // Reports from unknown installs refused at the MAX_DOWNLOAD_COUNT_INSTALLS
  // cap (observability for the insurance policy, not an error path).
  downloadCountsDropped: number;

  // Ring of processed count-report clientBatchIds (idempotency, bounded like
  // processedIds).
  processedCountReports: string[];

  // Ring of the last MAX_RECENT_COUNT_REPORTS accepted count reports
  // (timestamp + reported count + browser) for the dashboard's worldwide
  // activity card. Bounded: 20 entries.
  recentCountReports: RecentCountReport[];

  // Slice 2: per-country reported download totals for the worldwide map
  // card. Bounded: top MAX_DOWNLOAD_COUNT_COUNTRIES named ISO codes plus a
  // ZZ rest bucket; unknown/junk country codes fold into the rest bucket.
  downloadCountsByCountry: Record<string, number>;

  // Burst tracking (legacy, kept for compatibility)
  burstCounts: Record<string, { count: number; minute: number }>;

  // Login attempts for rate limiting
  loginAttempts: Record<string, { attempts: number; firstAttemptAt: number }>;

  // IP Allowlist configuration
  ipAllowlistEnabled: boolean;
  ipAllowlist: string[];
  ipAllowlistStepUpBypassEnabled: boolean;
  dangerActionAuditLogs: DangerActionAuditRecord[];
  sessionBindingMismatchCount: number;
  sessionBindingLastMismatchAt: number | null;
  sessionBindingLastExpectedPrefix: string | null;
  sessionBindingLastActualPrefix: string | null;

  // Track endpoint rate limiting (per-IP, per-minute)
  trackRates: Record<string, { count: number; minute: number }>;

  // Public website write endpoints (per-IP, per-minute)
  websiteEventRates: Record<string, { count: number; minute: number }>;
  uninstallRates: Record<string, { count: number; minute: number }>;

  // Licensing endpoints (per-IP, per-minute; checked by the worker via
  // /license/rate-check before it serves validate/activate)
  licenseValidateRates: Record<string, { count: number; minute: number }>;
  licenseActivateRates: Record<string, { count: number; minute: number }>;

  // =========================================================================
  // CHANGELOG & CONFIG
  // =========================================================================
  changelog: ChangelogEntry[];
  changelogRevisions: ChangelogRevision[];
  changelogConfig: ChangelogConfig;
  changelogDraft: ChangelogDraftState | null;

  // Public website metrics snapshot refreshed on a fixed UTC schedule.
  publicSiteMetricsSnapshot: PublicSiteMetricsSnapshot | null;
  websitePublicSyncEnabled: boolean;
  websiteManualFlushAt: number | null;
  websiteOverrideEnabled: boolean;
  websiteOverrideDownloads: number;
  websiteOverrideCountries: PublicSiteCountryCount[];
  websiteTelemetryQueue: WebsiteTelemetryQueuedBatch[];
  websiteTelemetryDeadLetter: WebsiteTelemetryQueuedBatch[];
  websiteTelemetrySeenEventIds: string[];
  websiteTelemetryLastBatchCreatedAt: number | null;
  websiteTelemetryLastBatchSentAt: number | null;
  websiteTelemetryLastBatchAckAt: number | null;
  websiteTelemetryLastBatchID: string | null;
  websiteTelemetryLastCorrelationID: string | null;
  websiteTelemetryLastError: string | null;

  // Public uninstall feedback (buffered on the edge; no upstream required).
  uninstallSubmissions: UninstallSubmissionRecord[];
  uninstallSubmissionsTotal: number;
  uninstallSeq: number;
  uninstallSubmissionsDate: string | null;
  uninstallSubmissionsToday: number;

  // Optional external analytics mirror counters (best-effort forwarding).
  oracleMirrorForwards: number;
  oracleMirrorFailures: number;
  oracleMirrorLastOkAtUtc: number | null;
  oracleMirrorLastError: string | null;

  // =========================================================================
  // REMOTE CONFIG - Controllable from Cloudflare Dashboard
  // =========================================================================
  
  // Config schema version for migrations
  configVersion: number;

  // Extension batching: downloads per request (default: 50)
  configBatchSize: number;
  
  // Extension rate limit: max requests per day (default: 50)
  configMaxDailyRequests: number;
  
  // Extension retry: max retries before dropping event (default: 5)
  configMaxRetry: number;
  
  // Worker validation: max events per request (default: 5000)
  configMaxEventsPerRequest: number;
  
  // Worker buffer: max events in buffer (default: 50000)
  configMaxBufferSize: number;
  
  // Flush mode: 'next_day' | 'time_based' | 'weekly' (default: 'weekly')
  // next_day: Flush in a daily UTC window
  // time_based: Flush based on timeFlushMinutes
  // weekly: Flush once per local-day slot
  configFlushMode: 'next_day' | 'time_based' | 'weekly';

  // Daily flush window (UTC)
  configDailyFlushWindowStartUtc: number;
  configDailyFlushWindowMinutes: number;
  
  // Time-based flush intervals (only used if flushMode is 'time_based')
  configTimeFlushMinutes: {
    low: number;   // queue < 15 events
    mid: number;   // 15-35 events  
    high: number;  // 35+ events
  };

  // Cancel hold delay: time in ms before cancel button becomes active (default: 1000ms)
  // Range: 0-10000ms. Configurable from dashboard to prevent accidental cancels.
  configCancelHoldDelayMs: number;

  // Legacy compatibility: allow missing/invalid event IDs by assigning new IDs
  // Default: true (temporary migration support)
  configAllowLegacyEvents: boolean;

  // Pipeline health thresholds (configurable from dashboard)
  configHealthWarnPendingBatches: number;
  configHealthCriticalPendingBatches: number;
  configHealthWarnFailures: number;
  configHealthCriticalFailures: number;
  configHealthWarnStaleMs: number;
  configHealthCriticalStaleMs: number;
  configHealthWarnBufferUtil: number;
  configHealthCriticalBufferUtil: number;
  configHealthNotifyWarnIntervalMs: number;
  configHealthNotifyCritIntervalMs: number;

  // Pipeline health notification state
  lastHealthStatus?: PipelineHealthStatus;
  lastHealthNotifyAt?: number | null;
};

type ChangelogDraftState = {
  markdown: string;
  markdownUrl?: string;
  entries: ChangelogEntry[];
  errors: string[];
  valid: boolean;
  updatedAt: number;
  source: "manual" | "github" | "import";
};

type PendingArchiveBatch = {
  batch: AnalyticsArchiveBatch;
  weightedCount: number;
  maxSeq: number;
  attempts: number;
  createdAt: number;
};

// Forensic summary kept when a pending batch exhausts its retry budget and is
// dead-lettered. Payloads are intentionally NOT retained (bounded state).
type ArchiveDeadLetterSummary = {
  batchId: string;
  eventCount: number;
  weightedCount: number;
  attempts: number;
  createdAt: number;
  deadLetteredAt: number;
  lastStatus: number | null;
  lastError: string;
};

// Retry budget per pending batch before it is quarantined to the dead-letter
// summary list. With the scheduleRetry backoff ladder (60s → 1 day) this
// spans roughly two days of consecutive failures.
const MAX_BATCH_ATTEMPTS = 8;

// Hard cap on retained dead-letter summaries (oldest evicted).
const MAX_DEAD_LETTER_ENTRIES = 20;

type DeliveryStage = "accepted" | "stored" | "forwarded" | "committed";

type DeliveryMetricsState = {
  totals: {
    accepted: number;
    stored: number;
    forwarded: number;
    committed: number;
  };
  recent: Array<{
    deliveryId: string;
    batchId: string;
    accepted: number;
    stored: number;
    forwarded: number;
    committed: number;
    status: "pending" | "forwarded" | "committed";
    createdAt: number;
    updatedAt: number;
  }>;
};

type FailureRollupState = {
  key: string;
  source: "cloudflare-do";
  stage: string;
  errorCode: string;
  errorDetail: string;
  sampleCount: number;
  unsentCount: number;
  firstTs: number;
  lastTs: number;
};

type PublicSiteCountryCount = {
  countryCode: string;
  count: number;
};

type PublicSiteMetricsSnapshot = {
  slotKey: string;
  snapshotAtUtc: number;
  downloads: number;
  countries: PublicSiteCountryCount[];
};

type WebsiteTelemetryQueuedBatch = {
  schemaVersion: typeof WEBSITE_EVENTS_SCHEMA_VERSION;
  batchId: string;
  correlationId: string;
  generatedAtUtc: number;
  sessionId: string;
  pagePath: string;
  events: WebsiteEventPayload[];
  attempt: number;
  nextRetryAtUtc: number | null;
  lastError: string | null;
};

type UninstallSubmissionRecord = {
  submissionId: number;
  submittedAtUtc: number;
  reason: string;
  browser: string;
  version: string;
  source: string;
  notes: string | null;
};

type DangerActionAuditRecord = {
  id: string;
  tsUtc: number;
  actorIp: string;
  action: string;
  path: string;
  result: "ok" | "error";
  correlationId: string;
  detail: string | null;
};

const DEFAULT_RETRY_STATE: RetryState = {
  consecutiveFailures: 0,
};

const MAX_RECENT_DELIVERIES = 300;
const MAX_FAILURE_ROLLUPS = 500;
const MAX_FAILURE_EXPORT_PER_BATCH = 100;
const FAILURE_DETAIL_MAX_LEN = 240;
const FAILURE_ROLLUP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

// Uninstall feedback (public website form) retention and abuse guards.
const UNINSTALL_MAX_RETAINED = 120;
const UNINSTALL_DAILY_SUBMIT_CAP = 200;
const UNINSTALL_MAX_PAYLOAD_BYTES = 4096;

function createEmptyDeliveryMetrics(): DeliveryMetricsState {
  return {
    totals: {
      accepted: 0,
      stored: 0,
      forwarded: 0,
      committed: 0,
    },
    recent: [],
  };
}

function createEmptyCounters(): Counters {
  return {
    byStatus: {},
    byType: {},
    byBrowser: {},
    byOs: {},
    byExtVersion: {},
    byLanguage: {},
    byCountry: {},
    byErrorType: {},
    successByRetries: {},
  };
}

function cloneCounterMap(input: Record<string, number> | undefined): Record<string, number> {
  if (!input || typeof input !== "object") return {};
  return { ...input };
}

/** Coerce stored per-install counts; garbage rows are dropped, not trusted. */
function normalizeDownloadCounts(
  input: unknown,
): Record<string, InstallDownloadCount> {
  if (!isPlainObject(input)) return {};
  const out: Record<string, InstallDownloadCount> = {};
  for (const [installId, value] of Object.entries(input)) {
    if (!isPlainObject(value)) continue;
    const count = Number(value.count);
    if (!Number.isFinite(count) || count < 0) continue;
    out[installId] = {
      count: Math.floor(count),
      browser: typeof value.browser === "string" ? value.browser : "unknown",
      updatedAt:
        typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt)
          ? value.updatedAt
          : 0,
    };
  }
  return out;
}

/**
 * Aggregate per-install counts for /stats: the total across installs, the
 * per-browser split, and the install count. Zero-state safe.
 */
function computeDownloadCountAggregates(
  counts: Record<string, InstallDownloadCount>,
  reportsProcessed = 0,
  dropped = 0,
): {
  total: number;
  installs: number;
  byBrowser: Record<string, number>;
  reportsProcessed: number;
  dropped: number;
} {
  let total = 0;
  const byBrowser: Record<string, number> = {};
  let installs = 0;
  for (const entry of Object.values(counts)) {
    if (!entry || typeof entry.count !== "number") continue;
    total += entry.count;
    installs += 1;
    const b = (entry.browser || "unknown").toLowerCase();
    byBrowser[b] = (byBrowser[b] || 0) + entry.count;
  }
  return { total, installs, byBrowser, reportsProcessed, dropped };
}

const CONFIG_VERSION = 3;
// Flush just after the UTC daily reset (00:00): on the free plan the request
// quota is typically exhausted by late evening, so a 23:00 flush always ran
// into error 1027. 00:15 lands in a fresh quota window every day.
const DEFAULT_DAILY_FLUSH_WINDOW_START_UTC = 0;
const DEFAULT_DAILY_FLUSH_WINDOW_MINUTES = 120;
const WEBSITE_EVENTS_BODY_LIMIT_BYTES = 128 * 1024;
const WEBSITE_EVENTS_MAX_BATCH = 64;
const WEBSITE_EVENTS_SCHEMA_VERSION = "1" as const;
const WEBSITE_EVENTS_MAX_SESSION_ID_LEN = 96;
const WEBSITE_EVENTS_MAX_PAGE_PATH_LEN = 200;
const WEBSITE_EVENTS_MAX_PLACEMENT_LEN = 64;
const WEBSITE_EVENTS_MAX_META_KEYS = 8;
const WEBSITE_EVENTS_MAX_META_KEY_LEN = 40;
const WEBSITE_EVENTS_MAX_META_VALUE_STRING_LEN = 120;
const WEBSITE_EVENT_ID_PATTERN = /^[A-Za-z0-9._:-]{6,120}$/;
const WEBSITE_EVENT_TYPE_VALUES = ["cta", "map", "content"] as const;
const WEBSITE_EVENT_ACTION_VALUES = [
  "install_click",
  "download_click",
  "map_yes",
  "map_no",
  "guide_cta_click",
  "faq_expand",
  "guide_engaged",
  "uninstall_view",
  "page_error",
] as const;
const WEBSITE_EVENT_ACTION_TO_TYPE: Record<(typeof WEBSITE_EVENT_ACTION_VALUES)[number], (typeof WEBSITE_EVENT_TYPE_VALUES)[number]> = {
  install_click: "cta",
  download_click: "cta",
  map_yes: "map",
  map_no: "map",
  guide_cta_click: "cta",
  faq_expand: "content",
  guide_engaged: "content",
  uninstall_view: "content",
  page_error: "content",
};
const WEBSITE_EVENT_ROOT_KEYS = new Set(["schemaVersion", "sessionId", "pagePath", "events"]);
const WEBSITE_EVENT_KEYS = new Set(["eventId", "eventType", "action", "placement", "tsUtc", "meta"]);
const MAX_DANGER_AUDIT_LOGS = 500;
const WEBSITE_TELEMETRY_MAX_QUEUE_BATCHES = 4000;
const WEBSITE_TELEMETRY_MAX_DLQ_BATCHES = 1000;
const WEBSITE_TELEMETRY_MAX_DEDUPE_IDS = 50_000;
const WEBSITE_TELEMETRY_MAX_RETRY_ATTEMPTS = 5;
const WEBSITE_TELEMETRY_RETRY_BASE_MS = 60_000;
const WEBSITE_TELEMETRY_RETRY_MAX_MS = 6 * 60 * 60 * 1000;

// Quota thresholds (approx. Cloudflare daily request quotas)
const QUOTA_VERY_SOFT_LIMIT = 30_000;
const QUOTA_SOFT_LIMIT = 40_000;
const QUOTA_VERY_NORMAL_LIMIT = 50_000;
const QUOTA_NORMAL_LIMIT = 60_000;
const QUOTA_HARD_NORMAL_LIMIT = 70_000;
const QUOTA_HARD_LIMIT = 80_000;
const QUOTA_VERY_HARD_LIMIT = 70_000;

// Backpressure thresholds to prevent cascading failures
const REMOTE_DISABLE_BUFFER_UTIL = 0.9;
const REMOTE_DISABLE_FAILURES = 5;
const COMPACT_TRIGGER_UTIL = 0.8;
const COMPACT_TARGET_UTIL = 0.5;
const COMPACT_MAX_BATCH = 5000;
const MAX_PENDING_BATCHES = 50;
const MAX_ROLLUP_COUNT = 100_000;
const ERROR_ROLLUP_CAP = 200;

const HEALTH_WARN_PENDING_BATCHES = 10;
const HEALTH_CRIT_PENDING_BATCHES = 25;
const HEALTH_WARN_FAILURES = 3;
const HEALTH_CRIT_FAILURES = 5;
// The archive flush is DAILY (alarm at 00:15 UTC), so sinceFlushMs
// legitimately grows to ~24h between flushes. Warn only past one full
// cycle + 2h of slack; critical past two missed cycles. (6h/24h fired a
// false warn ~18h of every day — see bead ldlz.)
const HEALTH_WARN_STALE_MS = 26 * 60 * 60 * 1000;
const HEALTH_CRIT_STALE_MS = 48 * 60 * 60 * 1000;
const HEALTH_WARN_BUFFER_UTIL = 0.8;
const HEALTH_CRIT_BUFFER_UTIL = 0.95;
const HEALTH_NOTIFY_WARN_INTERVAL_MS = 30 * 60 * 1000;
const HEALTH_NOTIFY_CRIT_INTERVAL_MS = 10 * 60 * 1000;

// Track endpoint rate limits (per IP per minute). Prune/key-cap/policy
// constants are shared with the other public endpoints (PUBLIC_IP_RATE_*).
const TRACK_RATE_LIMIT_PER_MIN = 120;
// Public website write endpoints (per IP per minute). Each events request can
// carry up to 64 events and each uninstall submit is a user action, so these
// stay far above human traffic while bounding scripted abuse.
const WEBSITE_EVENTS_RATE_LIMIT_PER_MIN = 30;
const UNINSTALL_RATE_LIMIT_PER_MIN = 3;
// Licensing endpoints (per IP per minute). Validation is a periodic check;
// activation is a rare user action. Checked by the worker through
// /license/rate-check (same shared limiter machinery as the buckets above).
const LICENSE_VALIDATE_RATE_LIMIT_PER_MIN = 10;
const LICENSE_ACTIVATE_RATE_LIMIT_PER_MIN = 5;
const PUBLIC_IP_RATE_PRUNE_AFTER_MIN = 10;
const PUBLIC_IP_RATE_MAX_KEYS = 5000;
const REQUEST_HISTORY_DAYS = 400;
const PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC = [3, 6, 9, 12, 15, 18, 21] as const;
const MAX_PUBLIC_SITE_COUNTRIES = 300;
const ISO_ALPHA2_PATTERN = /^[A-Z]{2}$/;

/**
 * Server-side country capture for count reports: the worker copies
 * request.cf.country into the CF-IPCountry header before the DO sees the
 * request, so clients cannot choose their own country. Unknown ("XX") and
 * junk values fold into the ZZ rest bucket.
 */
function normalizeCountryCode(input: unknown): string {
  if (typeof input !== "string") return "";
  const cc = input.trim().toUpperCase();
  if (!ISO_ALPHA2_PATTERN.test(cc)) return "";
  // XX = Cloudflare "unknown"; ZZ is this feature's rest bucket. Both land
  // in the same anonymous pile rather than posing as real countries.
  if (cc === "XX") return "";
  return cc;
}

/** Coerce stored per-country totals; junk rows are dropped, map stays bounded. */
function normalizeDownloadCountsByCountry(input: unknown): Record<string, number> {
  if (!isPlainObject(input)) return {};
  const out: Record<string, number> = {};
  for (const [rawCc, rawCount] of Object.entries(input)) {
    const cc = normalizeCountryCode(rawCc);
    const count = Number(rawCount);
    if (!cc || !Number.isFinite(count) || count < 0) continue;
    out[cc] = Math.floor(count);
  }
  return out;
}

/**
 * Collapse the smallest named countries into the ZZ rest bucket until the
 * map holds at most MAX_DOWNLOAD_COUNT_COUNTRIES named entries plus ZZ.
 */
function collapseDownloadCountsByCountry(input: Record<string, number>): Record<string, number> {
  const entries = Object.entries(input);
  if (entries.length <= MAX_DOWNLOAD_COUNT_COUNTRIES + 1) {
    return input;
  }
  const rest = entries.find(([cc]) => cc === DOWNLOAD_COUNTS_REST_COUNTRY);
  const named = entries.filter(([cc]) => cc !== DOWNLOAD_COUNTS_REST_COUNTRY);
  named.sort((a, b) => b[1] - a[1]);
  const kept = named.slice(0, MAX_DOWNLOAD_COUNT_COUNTRIES);
  const overflow = named.slice(MAX_DOWNLOAD_COUNT_COUNTRIES);
  const out: Record<string, number> = {};
  for (const [cc, count] of kept) out[cc] = count;
  let restTotal = rest?.[1] ?? 0;
  for (const [, count] of overflow) restTotal += count;
  if (restTotal > 0) out[DOWNLOAD_COUNTS_REST_COUNTRY] = restTotal;
  return out;
}

/** Copy of the per-country map for /stats and live pushes (already bounded). */
function summarizeDownloadCountsByCountry(input: Record<string, number> | undefined): Record<string, number> {
  return input && typeof input === "object" ? { ...input } : {};
}
const USER_FRIENDLY_CHANGELOG_GITHUB_URL =
  "https://raw.githubusercontent.com/adhamhaithameid/Classroom-Quick-Downloader/main/user-friendly-changelog.md";
const CHANGELOG_DEFAULT_APPLY_MODE: ChangelogApplyMode = "manual";
const CHANGELOG_DEFAULT_AUTO_SYNC_ENABLED = false;
const CHANGELOG_DEFAULT_AUTO_SYNC_INTERVAL_MINUTES = 60;
const CHANGELOG_MIN_AUTO_SYNC_INTERVAL_MINUTES = 5;
const CHANGELOG_MAX_AUTO_SYNC_INTERVAL_MINUTES = 1440;
const CHANGELOG_MARKDOWN_MAX_BYTES = 750_000;
const CHANGELOG_ALLOWED_CONTENT_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  "application/octet-stream",
]);

/**
 * SSRF guard (W1): the changelog sync fetches a URL derived from admin input.
 * Restrict destinations to the GitHub hosts the feature actually syncs from;
 * anything else — including https URLs to internal services — is rejected
 * before any fetch happens. Only the default port is allowed and credentials
 * in the URL are refused, so the fetch cannot be steered onto another
 * origin or smuggled auth.
 */
const CHANGELOG_ALLOWED_MARKDOWN_HOSTS = new Set(["raw.githubusercontent.com", "github.com"]);

function defaultExtensionChangelogEntries(): ChangelogEntry[] {
  return [
    {
      id: "release-139",
      version: "1.3.9",
      date: "2026-03-03T00:00:00.000Z",
      isImportant: true,
      changes: [
        "Manual changelog mode is now source-controlled for deterministic release notes.",
        "Session-pinned website metrics prevent in-tab number drift until refresh.",
        "Improved telemetry routing through edge snapshot and events endpoints."
      ]
    },
    {
      id: "release-137",
      version: "1.3.7",
      date: "2026-02-28T00:00:00.000Z",
      isImportant: true,
      changes: [
        "New cleaner release notes experience so updates are easier to read.",
        "Better download flow stability in large classes with many files.",
        "Polished install and version messaging for non-technical users."
      ]
    },
    {
      id: "release-136",
      version: "1.3.6",
      date: "2026-02-20T00:00:00.000Z",
      changes: [
        "Improved reliability when batch downloads include mixed file types.",
        "Reduced stuck-progress cases after tab wake or network hiccups.",
        "Small security hardening updates across extension internals."
      ]
    },
    {
      id: "release-135",
      version: "1.3.5",
      date: "2026-02-19T00:00:00.000Z",
      changes: [
        "Smoother keyboard and popup interactions for faster navigation.",
        "More consistent status updates while downloads are running.",
        "General bug fixes focused on everyday classroom workflows."
      ]
    },
    {
      id: "release-134",
      version: "1.3.4",
      date: "2026-02-18T00:00:00.000Z",
      changes: [
        "Safer handling around internal requests and validation checks.",
        "Improved compatibility with current Chromium and Firefox builds.",
        "UI polish for clearer feedback in the extension popup."
      ]
    },
    {
      id: "release-133",
      version: "1.3.3",
      date: "2026-02-12T00:00:00.000Z",
      changes: [
        "Faster response when starting multi-file downloads.",
        "Better recovery when a tab refreshes mid-download.",
        "Reduced noisy errors in normal successful runs."
      ]
    },
    {
      id: "release-132",
      version: "1.3.2",
      date: "2026-02-08T00:00:00.000Z",
      changes: [
        "Improved analytics reliability without collecting personal data.",
        "More accurate completion tracking for partial/cancelled actions.",
        "Refined background logic for steadier long sessions."
      ]
    },
    {
      id: "release-131",
      version: "1.3.1",
      date: "2026-02-04T00:00:00.000Z",
      changes: [
        "First stability wave for the 1.3 series with faster queue handling.",
        "Improved extension behavior on heavy Google Classroom pages.",
        "General fixes and cleanup for a smoother daily experience."
      ]
    }
  ];
}

type UserFriendlyRelease = {
  version: string;
  summary: string;
  added: string[];
  changed: string[];
  fixed: string[];
};

type ParsedUserFriendlyChangelog = {
  releases: UserFriendlyRelease[];
  errors: string[];
};

function normalizeReleaseVersion(raw: string): string {
  const value = raw.trim().replace(/^v/i, "");
  if (!value) return "";
  return value.replace(/\s+/g, "");
}

function parseUserFriendlyChangelogMarkdown(markdown: string): ParsedUserFriendlyChangelog {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const errors: string[] = [];
  const releases: UserFriendlyRelease[] = [];

  let current: UserFriendlyRelease | null = null;
  let activeSection: "summary" | "added" | "changed" | "fixed" | null = null;

  const pushCurrent = () => {
    if (!current) return;
    current.summary = current.summary.trim();
    if (!current.version) {
      errors.push("Found a release block without a version heading.");
      current = null;
      return;
    }
    if (!current.summary) {
      const fallback = current.added[0] || current.changed[0] || current.fixed[0] || "";
      current.summary = fallback.trim();
    }
    if (!current.summary) {
      errors.push(`Release v${current.version} is missing a Summary section.`);
      current = null;
      return;
    }
    releases.push({
      version: current.version,
      summary: current.summary,
      added: [...current.added],
      changed: [...current.changed],
      fixed: [...current.fixed],
    });
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const releaseMatch = line.match(/^##\s+v?([A-Za-z0-9._-]+)\s*$/i);
    if (releaseMatch) {
      pushCurrent();
      const version = normalizeReleaseVersion(releaseMatch[1] || "");
      current = {
        version,
        summary: "",
        added: [],
        changed: [],
        fixed: [],
      };
      activeSection = null;
      continue;
    }

    if (!current) {
      // Ignore preamble text outside release blocks.
      continue;
    }

    if (/^###\s+summary\s*$/i.test(line)) {
      activeSection = "summary";
      continue;
    }
    if (/^###\s+added\s*$/i.test(line)) {
      activeSection = "added";
      continue;
    }
    if (/^###\s+changed\s*$/i.test(line)) {
      activeSection = "changed";
      continue;
    }
    if (/^###\s+fixed\s*$/i.test(line)) {
      activeSection = "fixed";
      continue;
    }

    const bullet = line.match(/^-\s+(.+)$/);
    const value = trimAndLimitString((bullet ? bullet[1] : line), 400);
    if (!value) continue;

    if (activeSection === "summary") {
      current.summary = current.summary ? `${current.summary} ${value}` : value;
      continue;
    }
    if (activeSection === "added") {
      current.added.push(value);
      continue;
    }
    if (activeSection === "changed") {
      current.changed.push(value);
      continue;
    }
    if (activeSection === "fixed") {
      current.fixed.push(value);
      continue;
    }

    // If no section heading was set, treat as summary continuation.
    current.summary = current.summary ? `${current.summary} ${value}` : value;
  }

  pushCurrent();
  return { releases, errors };
}

function buildReleaseMarkdown(entry: UserFriendlyRelease): string {
  const lines: string[] = [];
  lines.push(`## v${entry.version}`);
  lines.push("### Summary");
  lines.push(entry.summary);
  lines.push("### Added");
  for (const point of entry.added) lines.push(`- ${point}`);
  lines.push("### Changed");
  for (const point of entry.changed) lines.push(`- ${point}`);
  lines.push("### Fixed");
  for (const point of entry.fixed) lines.push(`- ${point}`);
  return lines.join("\n");
}

function buildLegacyChanges(entry: UserFriendlyRelease): string[] {
  const out: string[] = [];
  out.push(`Summary: ${entry.summary}`);
  for (const point of entry.added) out.push(`Added: ${point}`);
  for (const point of entry.changed) out.push(`Changed: ${point}`);
  for (const point of entry.fixed) out.push(`Fixed: ${point}`);
  return out.slice(0, 24);
}

function toStructuredChangelogEntries(
  parsed: ParsedUserFriendlyChangelog,
  source: "manual" | "github" | "import",
  nowMs: number,
): ChangelogEntry[] {
  return parsed.releases.map((release, idx) => ({
    id: `release-${release.version.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || String(nowMs + idx)}`,
    version: release.version,
    date: new Date(nowMs - idx * 1000).toISOString(),
    summary: release.summary,
    added: [...release.added],
    changed: [...release.changed],
    fixed: [...release.fixed],
    markdown: buildReleaseMarkdown(release),
    source,
    changes: buildLegacyChanges(release),
    isImportant: idx === 0,
  }));
}

function sanitizeIncomingChangelogEntries(input: unknown): ChangelogEntry[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((row) => {
      if (!isPlainObject(row)) return null;
      const source = row as Record<string, unknown>;
      const id = trimAndLimitString(source.id, 160);
      const version = normalizeReleaseVersion(trimAndLimitString(source.version, 64));
      const dateRaw = trimAndLimitString(source.date, 64);
      const parsedDate = dateRaw ? Date.parse(dateRaw) : NaN;
      const date = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : new Date().toISOString();
      if (!id || !version) return null;
      const summary = trimAndLimitString(source.summary, 600);
      const added = Array.isArray(source.added)
        ? source.added.map((item) => trimAndLimitString(item, 300)).filter((item) => item.length > 0).slice(0, 20)
        : [];
      const changed = Array.isArray(source.changed)
        ? source.changed.map((item) => trimAndLimitString(item, 300)).filter((item) => item.length > 0).slice(0, 20)
        : [];
      const fixed = Array.isArray(source.fixed)
        ? source.fixed.map((item) => trimAndLimitString(item, 300)).filter((item) => item.length > 0).slice(0, 20)
        : [];
      const markdown = trimAndLimitString(source.markdown, 12000);
      const changes = Array.isArray(source.changes)
        ? source.changes.map((item) => trimAndLimitString(item, 300)).filter((item) => item.length > 0).slice(0, 40)
        : [];
      const release: UserFriendlyRelease = {
        version,
        summary: summary || "",
        added,
        changed,
        fixed,
      };
      const derivedChanges = changes.length > 0 ? changes : buildLegacyChanges(release);
      return {
        id,
        version,
        date,
        summary: summary || undefined,
        added,
        changed,
        fixed,
        markdown: markdown || (summary ? buildReleaseMarkdown(release) : undefined),
        source:
          source.source === "github" || source.source === "import" || source.source === "manual"
            ? source.source
            : "manual",
        changes: derivedChanges,
        isImportant: source.isImportant === true,
      } as ChangelogEntry;
    })
    .filter((entry): entry is ChangelogEntry => entry !== null);
}

function normalizeChangelogApplyMode(value: unknown): ChangelogApplyMode {
  return value === "auto_github" ? "auto_github" : CHANGELOG_DEFAULT_APPLY_MODE;
}

function normalizeChangelogSyncStatus(value: unknown): ChangelogSyncStatus {
  if (value === "ok" || value === "error") return value;
  return "idle";
}

function normalizeRuleTarget(value: unknown): string {
  const raw = trimAndLimitString(value, 64).toLowerCase();
  if (!raw) return "";
  if (raw === "all") return "all";
  return normalizeReleaseVersion(raw);
}

function sanitizeNotificationRules(input: unknown): ChangelogConfig["rules"] {
  if (!Array.isArray(input)) return [];
  const byTarget = new Map<string, ChangelogConfig["rules"][number]>();
  for (const row of input) {
    if (!isPlainObject(row)) continue;
    const source = row as Record<string, unknown>;
    const target = normalizeRuleTarget(source.target);
    if (!target) continue;
    const priority =
      source.priority === "major" || source.priority === "minor" || source.priority === "normal"
        ? source.priority
        : "normal";
    const effect = source.effect === "glow" || source.effect === "pulse" || source.effect === "none"
      ? source.effect
      : "none";
    const id = trimAndLimitString(source.id, 80) || `rule-${target.replace(/[^a-z0-9]+/g, "-")}`;
    byTarget.set(target, { id, target, priority, effect });
  }
  return [...byTarget.values()].slice(0, 200);
}

function normalizeAutoSyncIntervalMinutes(value: unknown): number {
  return clampInt(
    value,
    CHANGELOG_MIN_AUTO_SYNC_INTERVAL_MINUTES,
    CHANGELOG_MAX_AUTO_SYNC_INTERVAL_MINUTES,
    CHANGELOG_DEFAULT_AUTO_SYNC_INTERVAL_MINUTES,
  );
}

function computeChangelogLiveHash(entries: ChangelogEntry[]): string {
  const stable = entries
    .map((entry) => ({
      version: normalizeReleaseVersion(entry.version),
      summary: trimAndLimitString(entry.summary, 2000),
      added: Array.isArray(entry.added) ? entry.added.map((row) => trimAndLimitString(row, 400)) : [],
      changed: Array.isArray(entry.changed) ? entry.changed.map((row) => trimAndLimitString(row, 400)) : [],
      fixed: Array.isArray(entry.fixed) ? entry.fixed.map((row) => trimAndLimitString(row, 400)) : [],
      changes: Array.isArray(entry.changes) ? entry.changes.map((row) => trimAndLimitString(row, 400)) : [],
    }))
    .filter((entry) => entry.version.length > 0)
    .sort((a, b) => a.version.localeCompare(b.version));
  return JSON.stringify(stable);
}

function sanitizeLoadedChangelogDraft(raw: unknown): ChangelogDraftState | null {
  if (!isPlainObject(raw)) return null;
  const source = raw as Record<string, unknown>;
  const markdown = trimAndLimitString(source.markdown, 750_000);
  const markdownUrl = trimAndLimitString(source.markdownUrl, 600);
  const entries = sanitizeIncomingChangelogEntries(source.entries);
  const errors = Array.isArray(source.errors)
    ? source.errors
        .filter((item): item is string => typeof item === "string")
        .map((item) => trimAndLimitString(item, 240))
        .filter((item) => item.length > 0)
        .slice(0, 20)
    : [];
  const valid = source.valid === true;
  const updatedAt = clampInt(source.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0);
  const draftSource =
    source.source === "github" || source.source === "import" || source.source === "manual"
      ? source.source
      : "manual";
  if (!markdown && entries.length === 0) return null;
  return {
    markdown,
    markdownUrl: markdownUrl || undefined,
    entries,
    errors,
    valid,
    updatedAt: updatedAt > 0 ? updatedAt : Date.now(),
    source: draftSource,
  };
}

// Storage key inside DO storage
const STORAGE_KEY = "analytics_state";

// ---------------------------------------------------------------------------
// SHARDED STATE STORAGE
// The DO state used to live in a SINGLE storage value (`analytics_state`).
// With a 50k-event buffer, 50k dedupe IDs and a multi-thousand-entry website
// telemetry queue, that one serialized blob approaches the per-value storage
// limit; when persist() starts throwing, EVERY write path fails at once.
// The large collections below are therefore stored under their own keys and
// re-assembled in load(). Small scalars/maps stay in the core key.
// ---------------------------------------------------------------------------
const STORAGE_KEY_BUFFER = "analytics_buffer";
const STORAGE_KEY_BATCHES = "analytics_pending_batches";
const STORAGE_KEY_IDS = "analytics_processed_ids";
const STORAGE_KEY_TELEMETRY = "analytics_website_telemetry";
const STORAGE_KEY_CHANGELOG = "analytics_changelog";
const STORAGE_KEY_UNINSTALL = "analytics_uninstall";

function todayUtcDate(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

function currentUtcHour(ts: number): number {
  return new Date(ts).getUTCHours();
}

function makeSlotKey(ts: number): string {
  const now = new Date(ts);
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  const hour = String(now.getUTCHours()).padStart(2, "0");
  return `${year}-${month}-${day}T${hour}`;
}

function normalizePublicCountryCode(input: string): string | null {
  const normalized = input.trim().toUpperCase();
  if (!ISO_ALPHA2_PATTERN.test(normalized)) return null;
  if (normalized === "XX" || normalized === "ZZ") return null;
  if (normalized === "UN" || normalized === "EU") return null;
  return normalized;
}

function normalizeCountryCountsForPublicMap(
  byCountry: Record<string, number> | undefined,
): PublicSiteCountryCount[] {
  if (!byCountry || typeof byCountry !== "object") return [];

  const merged = new Map<string, number>();
  for (const [rawCountry, rawCount] of Object.entries(byCountry)) {
    const count = clampInt(rawCount, 0, Number.MAX_SAFE_INTEGER, 0);
    if (count <= 0) continue;
    const code = normalizePublicCountryCode(rawCountry);
    if (!code) continue;
    merged.set(code, (merged.get(code) ?? 0) + count);
  }

  const countries = [...merged.entries()].map(([countryCode, count]) => ({ countryCode, count }));
  countries.sort((a, b) => {
    if (a.count === b.count) return a.countryCode.localeCompare(b.countryCode);
    return b.count - a.count;
  });
  return countries.slice(0, MAX_PUBLIC_SITE_COUNTRIES);
}

function normalizePublicSiteCountryList(input: unknown): PublicSiteCountryCount[] {
  if (!Array.isArray(input)) return [];
  const merged = new Map<string, number>();
  for (const row of input) {
    if (!isPlainObject(row)) continue;
    const raw = row as Record<string, unknown>;
    const code = normalizePublicCountryCode(typeof raw.countryCode === "string" ? raw.countryCode : "");
    if (!code) continue;
    const count = clampInt(raw.count, 0, Number.MAX_SAFE_INTEGER, 0);
    if (count <= 0) continue;
    merged.set(code, (merged.get(code) ?? 0) + count);
  }
  const countries = [...merged.entries()].map(([countryCode, count]) => ({ countryCode, count }));
  countries.sort((a, b) => {
    if (a.count === b.count) return a.countryCode.localeCompare(b.countryCode);
    return b.count - a.count;
  });
  return countries.slice(0, MAX_PUBLIC_SITE_COUNTRIES);
}

function shiftUtcDateByDays(dateKey: string, deltaDays: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const dt = new Date(`${dateKey}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return null;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function normalizeReqDailyCounts(input: unknown): Record<string, number> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(input)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const n = clampInt(raw, 0, Number.MAX_SAFE_INTEGER, 0);
    out[key] = n;
  }
  return out;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

type WebsiteEventType = (typeof WEBSITE_EVENT_TYPE_VALUES)[number];
type WebsiteEventAction = (typeof WEBSITE_EVENT_ACTION_VALUES)[number];
type WebsiteEventMetaValue = string | number | boolean | null;

type WebsiteEventPayload = {
  eventId: string;
  eventType: WebsiteEventType;
  action: WebsiteEventAction;
  placement: string;
  tsUtc?: number;
  meta?: Record<string, WebsiteEventMetaValue>;
};

type WebsiteEventsRequest = {
  schemaVersion: typeof WEBSITE_EVENTS_SCHEMA_VERSION;
  sessionId: string;
  pagePath: string;
  events: WebsiteEventPayload[];
};

type WebsiteEventsBatchRequest = {
  schemaVersion: typeof WEBSITE_EVENTS_SCHEMA_VERSION;
  batchId: string;
  batchChecksum?: string;
  expectedEventCount?: number;
  generatedAtUtc: number;
  attempt: number;
  sessionId: string;
  pagePath: string;
  events: WebsiteEventPayload[];
};

type WebsiteEventsErrorCode =
  | "invalid_content_type"
  | "payload_too_large"
  | "invalid_json"
  | "invalid_payload"
  | "schema_version_required"
  | "unknown_field"
  | "event_unknown_field"
  | "events_required"
  | "events_batch_too_large"
  | "invalid_event_id"
  | "invalid_event_type"
  | "invalid_event_action"
  | "event_action_type_mismatch"
  | "invalid_placement"
  | "invalid_ts_utc"
  | "invalid_meta"
  | "internal_misconfigured"
  | "upstream_unavailable"
  | "upstream_rejected"
  | "upstream_invalid_response";

type WebsiteEventsErrorResponse = {
  ok: false;
  schemaVersion: typeof WEBSITE_EVENTS_SCHEMA_VERSION;
  error: {
    code: WebsiteEventsErrorCode;
    message: string;
    retryable: boolean;
  };
};

async function computeWebsiteEventsBatchChecksum(input: {
  batchId: string;
  generatedAtUtc: number;
  sessionId: string;
  pagePath: string;
  events: WebsiteEventPayload[];
}): Promise<string> {
  if (
    typeof crypto === "undefined" ||
    !crypto.subtle ||
    typeof crypto.subtle.digest !== "function"
  ) {
    return "";
  }

  const lines: string[] = [];
  lines.push(WEBSITE_EVENTS_SCHEMA_VERSION);
  lines.push(input.batchId || "");
  lines.push(String(Math.max(0, Math.trunc(input.generatedAtUtc || 0))));
  lines.push(input.sessionId || "");
  lines.push(input.pagePath || "/");
  lines.push(String(Array.isArray(input.events) ? input.events.length : 0));

  for (const event of input.events || []) {
    lines.push(event.eventId || "");
    lines.push(event.eventType || "");
    lines.push(event.action || "");
    lines.push(event.placement || "");
    lines.push(String(typeof event.tsUtc === "number" ? Math.max(0, Math.trunc(event.tsUtc)) : 0));
  }

  const payload = lines.join("\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const bytes = new Uint8Array(digest);
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function isWebsiteEventType(value: string): value is WebsiteEventType {
  return (WEBSITE_EVENT_TYPE_VALUES as readonly string[]).includes(value);
}

function isWebsiteEventAction(value: string): value is WebsiteEventAction {
  return (WEBSITE_EVENT_ACTION_VALUES as readonly string[]).includes(value);
}

function websiteEventsError(
  code: WebsiteEventsErrorCode,
  message: string,
  status: number,
  retryable = false,
): Response {
  const payload: WebsiteEventsErrorResponse = {
    ok: false,
    schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
    error: {
      code,
      message,
      retryable,
    },
  };
  return json(payload, { status });
}

function hasOnlyAllowedKeys(value: Record<string, unknown>, allowed: Set<string>): boolean {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function normalizeWebsiteEventsPagePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "/";
  const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return normalized.length <= WEBSITE_EVENTS_MAX_PAGE_PATH_LEN
    ? normalized
    : normalized.slice(0, WEBSITE_EVENTS_MAX_PAGE_PATH_LEN);
}

function sanitizeWebsiteEventMeta(raw: unknown): Record<string, WebsiteEventMetaValue> | null | undefined {
  if (raw == null) return undefined;
  if (!isPlainObject(raw)) return null;
  const out: Record<string, WebsiteEventMetaValue> = {};
  const entries = Object.entries(raw);
  if (entries.length > WEBSITE_EVENTS_MAX_META_KEYS) {
    return null;
  }
  for (const [key, value] of entries) {
    const cleanKey = key.trim();
    if (!cleanKey || cleanKey.length > WEBSITE_EVENTS_MAX_META_KEY_LEN) {
      return null;
    }
    if (typeof value === "string") {
      out[cleanKey] = value.slice(0, WEBSITE_EVENTS_MAX_META_VALUE_STRING_LEN);
      continue;
    }
    if (typeof value === "number" || typeof value === "boolean" || value === null) {
      out[cleanKey] = value;
      continue;
    }
    return null;
  }
  return out;
}

function parseWebsiteEventsRequest(raw: unknown): { ok: true; value: WebsiteEventsRequest } | { ok: false; response: Response } {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      response: websiteEventsError("invalid_payload", "Request body must be a JSON object.", 400, false),
    };
  }
  if (!hasOnlyAllowedKeys(raw, WEBSITE_EVENT_ROOT_KEYS)) {
    return {
      ok: false,
      response: websiteEventsError("unknown_field", "Request body contains unsupported fields.", 400, false),
    };
  }

  if (raw.schemaVersion !== WEBSITE_EVENTS_SCHEMA_VERSION) {
    return {
      ok: false,
      response: websiteEventsError("schema_version_required", "schemaVersion must be \"1\".", 400, false),
    };
  }

  const sessionId = typeof raw.sessionId === "string" ? raw.sessionId.trim() : "";
  if (!sessionId || sessionId.length > WEBSITE_EVENTS_MAX_SESSION_ID_LEN) {
    return {
      ok: false,
      response: websiteEventsError("invalid_payload", "sessionId is required and must be <= 96 characters.", 400, false),
    };
  }

  const pagePathRaw = typeof raw.pagePath === "string" ? raw.pagePath : "/";
  const pagePath = normalizeWebsiteEventsPagePath(pagePathRaw);

  if (!Array.isArray(raw.events) || raw.events.length === 0) {
    return {
      ok: false,
      response: websiteEventsError("events_required", "events must be a non-empty array.", 400, false),
    };
  }

  if (raw.events.length > WEBSITE_EVENTS_MAX_BATCH) {
    return {
      ok: false,
      response: websiteEventsError(
        "events_batch_too_large",
        `events length must be <= ${WEBSITE_EVENTS_MAX_BATCH}.`,
        413,
        false,
      ),
    };
  }

  const events: WebsiteEventPayload[] = [];
  for (const entry of raw.events) {
    if (!isPlainObject(entry)) {
      return {
        ok: false,
        response: websiteEventsError("invalid_payload", "Each event must be an object.", 400, false),
      };
    }
    if (!hasOnlyAllowedKeys(entry, WEBSITE_EVENT_KEYS)) {
      return {
        ok: false,
        response: websiteEventsError("event_unknown_field", "Event contains unsupported fields.", 400, false),
      };
    }

    const eventId = typeof entry.eventId === "string" ? entry.eventId.trim() : "";
    if (!WEBSITE_EVENT_ID_PATTERN.test(eventId)) {
      return {
        ok: false,
        response: websiteEventsError("invalid_event_id", "eventId must match the expected format.", 400, false),
      };
    }

    const rawEventType = typeof entry.eventType === "string" ? entry.eventType.trim().toLowerCase() : "";
    if (!isWebsiteEventType(rawEventType)) {
      return {
        ok: false,
        response: websiteEventsError("invalid_event_type", "eventType must be one of: cta, map, content.", 400, false),
      };
    }
    const eventType: WebsiteEventType = rawEventType;

    const rawAction = typeof entry.action === "string" ? entry.action.trim().toLowerCase() : "";
    if (!isWebsiteEventAction(rawAction)) {
      return {
        ok: false,
        response: websiteEventsError(
          "invalid_event_action",
          "action must be one of: install_click, download_click, map_yes, map_no, guide_cta_click, faq_expand, guide_engaged.",
          400,
          false,
        ),
      };
    }
    const action: WebsiteEventAction = rawAction;
    if (WEBSITE_EVENT_ACTION_TO_TYPE[action] !== eventType) {
      return {
        ok: false,
        response: websiteEventsError("event_action_type_mismatch", "action does not match eventType.", 400, false),
      };
    }

    const placement = typeof entry.placement === "string" ? entry.placement.trim().toLowerCase() : "";
    if (!placement || placement.length > WEBSITE_EVENTS_MAX_PLACEMENT_LEN) {
      return {
        ok: false,
        response: websiteEventsError("invalid_placement", "placement is required and must be <= 64 characters.", 400, false),
      };
    }

    let tsUtc: number | undefined;
    if (entry.tsUtc !== undefined) {
      if (typeof entry.tsUtc !== "number" || !Number.isFinite(entry.tsUtc) || entry.tsUtc <= 0) {
        return {
          ok: false,
          response: websiteEventsError("invalid_ts_utc", "tsUtc must be a positive Unix ms timestamp.", 400, false),
        };
      }
      tsUtc = Math.floor(entry.tsUtc);
    }

    const meta = sanitizeWebsiteEventMeta(entry.meta);
    if (meta === null) {
      return {
        ok: false,
        response: websiteEventsError("invalid_meta", "meta must be a small object of primitive values.", 400, false),
      };
    }

    events.push({
      eventId,
      eventType,
      action,
      placement,
      ...(tsUtc ? { tsUtc } : {}),
      ...(meta ? { meta } : {}),
    });
  }

  return {
    ok: true,
    value: {
      schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
      sessionId,
      pagePath,
      events,
    },
  };
}

function trimAndLimitString(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, Math.max(0, maxLen));
}

/**
 * User-authored free text (uninstall reason/notes): strip control characters
 * (including newlines, which would otherwise smuggle markup into the public
 * topReasons output), collapse the whitespace left behind, then clamp.
 */
function sanitizeUserFreeText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value
    // Matching control characters is the entire purpose of this sanitizer.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u0080-\u009f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, Math.max(0, maxLen));
}

function sanitizeWebsiteTelemetrySessionID(value: unknown): string {
  return trimAndLimitString(value, WEBSITE_EVENTS_MAX_SESSION_ID_LEN);
}

function sanitizeWebsiteTelemetryPagePath(value: unknown): string {
  if (typeof value !== "string") return "/";
  return normalizeWebsiteEventsPagePath(value);
}

function sanitizeLoadedChangelogRevision(raw: unknown): ChangelogRevision | null {
  if (!isPlainObject(raw)) return null;
  const source = raw as Record<string, unknown>;
  const id = trimAndLimitString(source.id, 160);
  const createdAt = clampInt(source.createdAt, 1, Number.MAX_SAFE_INTEGER, 0);
  const actor = trimAndLimitString(source.actor, 120);
  const sourceTypeRaw = trimAndLimitString(source.source, 24).toLowerCase();
  const sourceType: "manual" | "github" | "github_auto" | "api" =
    sourceTypeRaw === "github" || sourceTypeRaw === "github_auto" || sourceTypeRaw === "api"
      ? sourceTypeRaw
      : "manual";
  const markdownUrl = trimAndLimitString(source.markdownUrl, 600);
  const markdownLength = clampInt(source.markdownLength, 0, 2_000_000, 0);
  const releases = clampInt(source.releases, 0, 2000, 0);
  const valid = source.valid === true;
  const errors = Array.isArray(source.errors)
    ? source.errors
        .filter((item): item is string => typeof item === "string")
        .map((item) => trimAndLimitString(item, 240))
        .filter((item) => item.length > 0)
        .slice(0, 8)
    : [];
  if (!id || createdAt <= 0) return null;
  return {
    id,
    source: sourceType,
    createdAt,
    actor: actor || "unknown",
    markdownUrl: markdownUrl || undefined,
    markdownLength,
    releases,
    valid,
    errors: errors.length > 0 ? errors : undefined,
  };
}

function sanitizeLoadedWebsiteTelemetryBatch(raw: unknown): WebsiteTelemetryQueuedBatch | null {
  if (!isPlainObject(raw)) return null;
  const source = raw as Record<string, unknown>;
  if (source.schemaVersion !== WEBSITE_EVENTS_SCHEMA_VERSION) return null;
  const batchId = trimAndLimitString(source.batchId, 160);
  const correlationId =
    trimAndLimitString(source.correlationId, 160);
  const generatedAtUtc = clampInt(source.generatedAtUtc, 1, Number.MAX_SAFE_INTEGER, 0);
  const sessionId = sanitizeWebsiteTelemetrySessionID(source.sessionId);
  const pagePath = sanitizeWebsiteTelemetryPagePath(source.pagePath);
  const attempt = clampInt(source.attempt, 0, 100, 0);
  const nextRetryAtUtc = (() => {
    const value = clampInt(source.nextRetryAtUtc, 0, Number.MAX_SAFE_INTEGER, 0);
    return value > 0 ? value : null;
  })();
  const lastError = (() => {
    if (typeof source.lastError !== "string") return null;
    const normalized = trimAndLimitString(source.lastError, 280);
    return normalized || null;
  })();
  if (!batchId || !correlationId || generatedAtUtc <= 0 || sessionId === "" || pagePath === "") {
    return null;
  }
  if (!Array.isArray(source.events) || source.events.length === 0 || source.events.length > WEBSITE_EVENTS_MAX_BATCH) {
    return null;
  }
  const normalizedEvents: WebsiteEventPayload[] = [];
  for (const eventRaw of source.events) {
    if (!isPlainObject(eventRaw)) continue;
    const eventSource = eventRaw as Record<string, unknown>;
    const eventId = typeof eventSource.eventId === "string" ? eventSource.eventId.trim() : "";
    const eventType = typeof eventSource.eventType === "string" ? eventSource.eventType.trim().toLowerCase() : "";
    const action = typeof eventSource.action === "string" ? eventSource.action.trim().toLowerCase() : "";
    const placement = typeof eventSource.placement === "string" ? eventSource.placement.trim().toLowerCase() : "";
    if (!WEBSITE_EVENT_ID_PATTERN.test(eventId)) continue;
    if (!isWebsiteEventType(eventType)) continue;
    if (!isWebsiteEventAction(action)) continue;
    if (WEBSITE_EVENT_ACTION_TO_TYPE[action] !== eventType) continue;
    if (!placement || placement.length > WEBSITE_EVENTS_MAX_PLACEMENT_LEN) continue;
    const tsUtc = clampInt(eventSource.tsUtc, 1, Number.MAX_SAFE_INTEGER, generatedAtUtc);
    const meta = sanitizeWebsiteEventMeta(eventSource.meta);
    if (meta === null) continue;
    normalizedEvents.push({
      eventId,
      eventType,
      action,
      placement,
      tsUtc,
      ...(meta ? { meta } : {}),
    });
  }
  if (normalizedEvents.length === 0) return null;
  return {
    schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
    batchId,
    correlationId,
    generatedAtUtc,
    sessionId,
    pagePath,
    events: normalizedEvents,
    attempt,
    nextRetryAtUtc,
    lastError,
  };
}

function sanitizeLoadedUninstallSubmissions(raw: unknown): UninstallSubmissionRecord[] {
  if (!Array.isArray(raw)) return [];
  const normalized: UninstallSubmissionRecord[] = [];
  for (const row of raw) {
    if (!isPlainObject(row)) continue;
    const source = row as Record<string, unknown>;
    const submissionId = clampInt(source.submissionId, 1, Number.MAX_SAFE_INTEGER, 0);
    const submittedAtUtc = clampInt(source.submittedAtUtc, 1, Number.MAX_SAFE_INTEGER, 0);
    const reason = trimAndLimitString(source.reason, 200);
    if (submissionId <= 0 || submittedAtUtc <= 0 || !reason) continue;
    normalized.push({
      submissionId,
      submittedAtUtc,
      reason,
      browser: trimAndLimitString(source.browser, 80),
      version: trimAndLimitString(source.version, 80),
      source: trimAndLimitString(source.source, 80),
      notes: trimAndLimitString(source.notes ?? "", 400) || null,
    });
    if (normalized.length >= UNINSTALL_MAX_RETAINED) break;
  }
  return normalized;
}

function sanitizeString(
  value: unknown,
  maxLen: number,
  pattern?: RegExp,
  fallback = "unknown",
): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > maxLen) return fallback;
  if (pattern && !pattern.test(trimmed)) return fallback;
  return trimmed;
}

const FIELD_PATTERNS = {
  generic: /^[a-z0-9._-]+$/,
  language: /^[a-z0-9-]+$/,
};

type ParsedIp = { kind: "v4" | "v6"; value: bigint };
type ParsedCidr = { ip: ParsedIp; prefix: number };

function normalizeIp(input: string): string {
  const ip = (input || "").trim();
  if (!ip) return "";
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    if (end > 0) {
      return ip.slice(1, end);
    }
  }
  const colonCount = (ip.match(/:/g) || []).length;
  if (colonCount === 1 && ip.includes(".") && ip.includes(":")) {
    return ip.split(":")[0];
  }
  return ip;
}

function parseIPv4Bytes(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => {
    if (!/^\d{1,3}$/.test(part)) return -1;
    const num = Number(part);
    return num >= 0 && num <= 255 ? num : -1;
  });
  if (nums.some((n) => n < 0)) return null;
  return nums;
}

function parseIPv4(ip: string): ParsedIp | null {
  const bytes = parseIPv4Bytes(ip);
  if (!bytes) return null;
  const value =
    (bytes[0] << 24) +
    (bytes[1] << 16) +
    (bytes[2] << 8) +
    bytes[3];
  return { kind: "v4", value: BigInt(value >>> 0) };
}

function parseIPv6(input: string): ParsedIp | null {
  let ip = input.toLowerCase();
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }

  // IPv4-mapped IPv6 (e.g., ::ffff:192.0.2.1)
  if (ip.includes(".")) {
    const lastColon = ip.lastIndexOf(":");
    if (lastColon === -1) return null;
    const v4Part = ip.slice(lastColon + 1);
    const bytes = parseIPv4Bytes(v4Part);
    if (!bytes) return null;
    const part1 = ((bytes[0] << 8) | bytes[1]).toString(16);
    const part2 = ((bytes[2] << 8) | bytes[3]).toString(16);
    ip = `${ip.slice(0, lastColon)}:${part1}:${part2}`;
  }

  const pieces = ip.split("::");
  if (pieces.length > 2) return null;
  const head = pieces[0] ? pieces[0].split(":").filter(Boolean) : [];
  const tail = pieces[1] ? pieces[1].split(":").filter(Boolean) : [];
  if (pieces.length === 1 && head.length !== 8) return null;

  const missing = 8 - (head.length + tail.length);
  if (missing < 0) return null;
  const full = [...head, ...Array(missing).fill("0"), ...tail];
  if (full.length !== 8) return null;

  let value = 0n;
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    const num = Number.parseInt(part, 16);
    if (!Number.isFinite(num) || num < 0 || num > 0xffff) return null;
    value = (value << 16n) + BigInt(num);
  }
  return { kind: "v6", value };
}

function parseIp(input: string): ParsedIp | null {
  const normalized = normalizeIp(input);
  if (!normalized) return null;
  if (normalized.includes(":")) {
    return parseIPv6(normalized);
  }
  return parseIPv4(normalized);
}

function parseCidr(entry: string): ParsedCidr | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  const [ipPart, prefixPart] = trimmed.split("/");
  const parsed = parseIp(ipPart);
  if (!parsed) return null;
  const bits = parsed.kind === "v4" ? 32 : 128;
  const prefix = prefixPart == null || prefixPart === ""
    ? bits
    : Number(prefixPart);
  if (!Number.isFinite(prefix) || prefix < 0 || prefix > bits) return null;
  return { ip: parsed, prefix: Math.floor(prefix) };
}

function cidrContains(cidr: ParsedCidr, ip: ParsedIp): boolean {
  if (cidr.ip.kind !== ip.kind) return false;
  const bits = cidr.ip.kind === "v4" ? 32 : 128;
  const prefix = cidr.prefix;
  if (prefix <= 0) return true;
  const shift = BigInt(bits - prefix);
  const fullMask = (1n << BigInt(bits)) - 1n;
  const mask = fullMask ^ ((1n << shift) - 1n);
  return (cidr.ip.value & mask) === (ip.value & mask);
}

function normalizeAllowlistEntry(entry: unknown): string | null {
  if (typeof entry !== "string") return null;
  const trimmed = entry.trim();
  if (!trimmed) return null;
  return trimmed;
}

function isIpAllowed(ip: string, allowlist: string[]): boolean {
  const parsedIp = parseIp(ip);
  if (!parsedIp) return false;
  for (const entry of allowlist) {
    const parsedCidr = parseCidr(entry);
    if (!parsedCidr) continue;
    if (cidrContains(parsedCidr, parsedIp)) {
      return true;
    }
  }
  return false;
}

type PipelineHealthStatus = "ok" | "warn" | "critical";

type PipelineHealthResponse = {
  ok: boolean;
  status: PipelineHealthStatus;
  reasons: string[];
  now: number;
  bufferSize: number;
  maxBufferSize: number;
  bufferUtilization: number;
  pendingBatches: number;
  oldestPendingAgeMs: number | null;
  consecutiveFailures: number;
  lastFlushAt: number | null;
  lastEventAt: number | null;
  committedSeq: number;
  lastHealthNotifyAt: number | null;
  thresholds: {
    warnPendingBatches: number;
    criticalPendingBatches: number;
    warnFailures: number;
    criticalFailures: number;
    warnStaleMs: number;
    criticalStaleMs: number;
    warnBufferUtil: number;
    criticalBufferUtil: number;
  };
  websiteTelemetry?: {
    pendingBatches: number;
    deadLetterBatches: number;
    retryCount: number;
    lastBatchCreatedAtUtc: number | null;
    lastBatchSentAtUtc: number | null;
    lastBatchAckAtUtc: number | null;
    lastBatchId: string | null;
    lastCorrelationId: string | null;
    lastError: string | null;
    nextRetryAtUtc: number | null;
  };
};

type PipelineHealthNotification = PipelineHealthResponse & {
  previousStatus?: PipelineHealthStatus;
  notifiedAt: number;
  source: "pipeline-health";
};

async function readJsonBody<T>(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; value: T } | { ok: false; error: "invalid_json" | "body_too_large"; size?: number }> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength) {
    const size = Number(contentLength);
    if (Number.isFinite(size) && size > maxBytes) {
      return { ok: false, error: "body_too_large", size };
    }
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await request.arrayBuffer();
  } catch {
    return { ok: false, error: "invalid_json" };
  }

  if (buffer.byteLength > maxBytes) {
    return { ok: false, error: "body_too_large", size: buffer.byteLength };
  }

  const text = new TextDecoder().decode(buffer);
  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch {
    return { ok: false, error: "invalid_json" };
  }
}

/**
 * Decide quota level, mode label, remoteEnabled and batchSizeSuggestion
 * from the current daily request count.
 */
function computeQuotaDescriptor(
  requestsToday: number,
  hardRemoteOff: boolean,
): QuotaDescriptor {
  let quotaLevel = "BELOW_LIMITS";
  let modeLabel = "chill";
  let batchSizeSuggestion = 50;
  let remoteEnabled = !hardRemoteOff;

  if (requestsToday >= QUOTA_VERY_SOFT_LIMIT) {
    quotaLevel = "QUOTA_VERY_SOFT_LIMIT";
    modeLabel = "kinda easy";
    batchSizeSuggestion = 100;
  }
  if (requestsToday >= QUOTA_SOFT_LIMIT) {
    quotaLevel = "QUOTA_SOFT_LIMIT";
    modeLabel = "normal";
    batchSizeSuggestion = 150;
  }
  if (requestsToday >= QUOTA_VERY_NORMAL_LIMIT) {
    quotaLevel = "QUOTA_VERY_NORMAL_LIMIT";
    modeLabel = "slightly busy";
    batchSizeSuggestion = 200;
  }
  if (requestsToday >= QUOTA_NORMAL_LIMIT) {
    quotaLevel = "QUOTA_NORMAL_LIMIT";
    modeLabel = "kinda busy";
    batchSizeSuggestion = 250;
  }
  if (requestsToday >= QUOTA_HARD_NORMAL_LIMIT) {
    quotaLevel = "QUOTA_HARD_NORMAL_LIMIT";
    modeLabel = "busy";
    batchSizeSuggestion = 300;
  }
  if (requestsToday >= QUOTA_HARD_LIMIT) {
    quotaLevel = "QUOTA_HARD_LIMIT";
    modeLabel = "very busy";
    batchSizeSuggestion = 500;
  }
  if (requestsToday >= QUOTA_VERY_HARD_LIMIT) {
    quotaLevel = "QUOTA_VERY_HARD_LIMIT";
    modeLabel = "emergency";
    // At this point, we effectively "cut power" to remote analytics.
    remoteEnabled = false;
  }

  if (hardRemoteOff) {
    // Admin override / Danger Zone toggle.
    remoteEnabled = false;
    if (requestsToday < QUOTA_VERY_HARD_LIMIT) {
      quotaLevel = "ADMIN_REMOTE_OFF";
      modeLabel = "admin-cut-power";
    }
  }

  return {
    requestsToday,
    quotaLevel,
    modeLabel,
    remoteEnabled,
    batchSizeSuggestion,
  };
}

function computeRemoteEnabled(
  quotaEnabled: boolean,
  bufferLen: number,
  maxBuffer: number,
  retryState: RetryState | null,
): { enabled: boolean; reason: string } {
  if (!quotaEnabled) {
    return { enabled: false, reason: "quota_or_admin" };
  }
  if (maxBuffer > 0 && bufferLen >= maxBuffer * REMOTE_DISABLE_BUFFER_UTIL) {
    return { enabled: false, reason: "buffer_high" };
  }
  if (retryState && retryState.consecutiveFailures >= REMOTE_DISABLE_FAILURES) {
    return { enabled: false, reason: "archive_failures" };
  }
  return { enabled: true, reason: "ok" };
}

function json<T>(obj: T, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(obj), {
    ...init,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(init.headers || {}),
    },
  });
}

type LogLevel = "info" | "warn" | "error";

function logEvent(level: LogLevel, message: string, fields?: Record<string, unknown>): void {
  const payload = {
    level,
    message,
    ts: new Date().toISOString(),
    ...fields,
  };
  console.log(JSON.stringify(payload));
}

function generateAckId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `ack-${crypto.randomUUID()}`;
    }
  } catch {
    // ignore and fallback
  }
  const rand = generateSecureRandomString(8);
  return `ack-${Date.now().toString(36)}-${rand}`;
}

function generateEventId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `legacy-${crypto.randomUUID()}`;
    }
  } catch {
    // ignore and fallback
  }
  const rand = generateSecureRandomString(8);
  return `legacy-${Date.now().toString(36)}-${rand}`;
}

function normalizeFailureDetail(input: unknown): string {
  const raw = typeof input === "string" ? input : String(input ?? "");
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return "n/a";
  return collapsed.slice(0, FAILURE_DETAIL_MAX_LEN);
}

// ---------------------------------------------------------------------------
// Durable Object class
// ---------------------------------------------------------------------------

/**
 * True when the core shard still carries a legacy non-array changelogRevisions
 * value that needs the one-time repair (bd v68u). Absence is the sharded
 * steady state: persist() keeps changelogRevisions in its own shard key and
 * strips it from the core, so a missing field is NOT a migration need.
 * Kept as a named module function on purpose — an inline IIFE inside load()
 * would shift the anonymous-function indices the CRAP baseline keys on.
 */
function isLegacyChangelogRevisionShape(raw: unknown): boolean {
  if (typeof raw === "undefined") return false;
  return !Array.isArray(raw);
}

export class DownloadsDurable {
  private state: DurableObjectState;
  private env: Env;
  private data: DurableStateShape | null = null;
  private loaded: Promise<void> | null = null;

  // Live stats websocket bookkeeping (in-memory only; never persisted).
  // livePushLastAt bounds pushes to one per LIVE_PUSH_MIN_INTERVAL_MS;
  // livePushTimer holds the single trailing-edge push when a change lands
  // inside the throttle window.
  private livePushLastAt = 0;
  private livePushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
    // The first request reports a failure; without this catch it is unhandled.
    this.ensureLoaded().catch(() => {});
  }

  /* A failed load must not stay cached. When storage refuses one read (daily
   * row quota), every later request would fail until the object restarts. */
  private ensureLoaded(): Promise<void> {
    this.loaded ??= this.load().catch((error: unknown) => {
      this.loaded = null;
      throw error;
    });
    return this.loaded;
  }

  // ---------------------------------------------------------------------------
  // Loading & persistence
  // ---------------------------------------------------------------------------

  private async load(): Promise<void> {
    const stored = await this.readStored<DurableStateShape>(STORAGE_KEY);

    const base: DurableStateShape = {
      totalEvents: 0,
      totalDownloads: 0,
      totalSuccess: 0,
      totalFail: 0,
      totalCancelled: 0,
      // Fresh state only ever counts downloads: never run the legacy fix.
      nonDownloadCorrectionV1: true,
      pendingEvents: 0,
      lastEventAt: null,
      lastFlushAt: null,
      counters: createEmptyCounters(),
      retryState: { ...DEFAULT_RETRY_STATE },

      reqCountToday: 0,
      doRequestsToday: 0,
      reqCountDate: null,
      reqDailyCounts: {},
      hardRemoteOff: false,

      buffer: [],
      errorRollup: {},
      batchSeq: 0,
      eventSeq: 0,
      committedSeq: 0,
      pendingBatches: [],
      oracleDeadLetters: [],
      deadLetteredBatchesTotal: 0,
      deliveryMetrics: createEmptyDeliveryMetrics(),
      failureRollups: [],
      
      ipCounts: {},
      ipCountsSize: 0,
      uniqueRequestsToday: 0,
      processedIds: [],
      burstCounts: {},

      // 1.9.0 dormant per-install lifetime counts
      downloadCounts: {},
      downloadCountsDropped: 0,
      processedCountReports: [],
      recentCountReports: [],
      downloadCountsByCountry: {},

      // Auth-related state
      loginAttempts: {},
      ipAllowlistEnabled: false,
      ipAllowlist: [],
      ipAllowlistStepUpBypassEnabled: true,
      dangerActionAuditLogs: [],
      sessionBindingMismatchCount: 0,
      sessionBindingLastMismatchAt: null,
      sessionBindingLastExpectedPrefix: null,
      sessionBindingLastActualPrefix: null,
      trackRates: {},
      websiteEventRates: {},
      uninstallRates: {},
      licenseValidateRates: {},
      licenseActivateRates: {},

      // Remote config defaults
      configVersion: CONFIG_VERSION,
      configBatchSize: 50,
      configMaxDailyRequests: 50,
      configMaxRetry: 20,
      configMaxEventsPerRequest: 5000,
      configMaxBufferSize: 50000,
      configFlushMode: 'weekly',
      configDailyFlushWindowStartUtc: DEFAULT_DAILY_FLUSH_WINDOW_START_UTC,
      configDailyFlushWindowMinutes: DEFAULT_DAILY_FLUSH_WINDOW_MINUTES,
      configTimeFlushMinutes: { low: 1440, mid: 1440, high: 1440 }, // 1440 = 24h = next day
      configCancelHoldDelayMs: 1000, // 1 second default
      configAllowLegacyEvents: true,
      configHealthWarnPendingBatches: HEALTH_WARN_PENDING_BATCHES,
      configHealthCriticalPendingBatches: HEALTH_CRIT_PENDING_BATCHES,
      configHealthWarnFailures: HEALTH_WARN_FAILURES,
      configHealthCriticalFailures: HEALTH_CRIT_FAILURES,
      configHealthWarnStaleMs: HEALTH_WARN_STALE_MS,
      configHealthCriticalStaleMs: HEALTH_CRIT_STALE_MS,
      configHealthWarnBufferUtil: HEALTH_WARN_BUFFER_UTIL,
      configHealthCriticalBufferUtil: HEALTH_CRIT_BUFFER_UTIL,
      configHealthNotifyWarnIntervalMs: HEALTH_NOTIFY_WARN_INTERVAL_MS,
      configHealthNotifyCritIntervalMs: HEALTH_NOTIFY_CRIT_INTERVAL_MS,

      // Changelog defaults
      changelog: defaultExtensionChangelogEntries(),
      changelogRevisions: [],
      changelogConfig: {
        rules: [],
        applyMode: CHANGELOG_DEFAULT_APPLY_MODE,
        autoSyncEnabled: CHANGELOG_DEFAULT_AUTO_SYNC_ENABLED,
        autoSyncIntervalMinutes: CHANGELOG_DEFAULT_AUTO_SYNC_INTERVAL_MINUTES,
        lastAutoSyncStatus: "idle",
        liveHash: computeChangelogLiveHash(defaultExtensionChangelogEntries()),
        markdownSourceUrl: USER_FRIENDLY_CHANGELOG_GITHUB_URL,
        markdownHelpUrl: USER_FRIENDLY_CHANGELOG_GITHUB_URL,
        lastUpdated: Date.now(),
      },
      changelogDraft: null,
      publicSiteMetricsSnapshot: null,
      websitePublicSyncEnabled: true,
      websiteManualFlushAt: null,
      websiteOverrideEnabled: false,
      websiteOverrideDownloads: 0,
      websiteOverrideCountries: [],
      websiteTelemetryQueue: [],
      websiteTelemetryDeadLetter: [],
      websiteTelemetrySeenEventIds: [],
      websiteTelemetryLastBatchCreatedAt: null,
      websiteTelemetryLastBatchSentAt: null,
      websiteTelemetryLastBatchAckAt: null,
      websiteTelemetryLastBatchID: null,
      websiteTelemetryLastCorrelationID: null,
      websiteTelemetryLastError: null,
      uninstallSubmissions: [],
      uninstallSubmissionsTotal: 0,
      uninstallSeq: 0,
      uninstallSubmissionsDate: null,
      uninstallSubmissionsToday: 0,
      oracleMirrorForwards: 0,
      oracleMirrorFailures: 0,
      oracleMirrorLastOkAtUtc: null,
      oracleMirrorLastError: null,

      lastHealthStatus: "ok",
      lastHealthNotifyAt: null,
    };

    if (!stored) {
      this.data = base;
      return;
    }

    // Merge stored with defaults to be robust to schema changes.
    const stepUpBypassNeedsMigration =
      typeof stored.ipAllowlistStepUpBypassEnabled !== "boolean";
    const changelogRevisionNeedsMigration = isLegacyChangelogRevisionShape(
      (stored as unknown as Record<string, unknown>).changelogRevisions,
    );
    const changelogConfigNeedsMigration = (() => {
      if (!isPlainObject(stored.changelogConfig)) return true;
      const cfg = stored.changelogConfig as Record<string, unknown>;
      if (cfg.applyMode !== "manual" && cfg.applyMode !== "auto_github") return true;
      if (typeof cfg.autoSyncEnabled !== "boolean") return true;
      if (typeof cfg.autoSyncIntervalMinutes !== "number") return true;
      if (cfg.lastAutoSyncStatus !== "idle" && cfg.lastAutoSyncStatus !== "ok" && cfg.lastAutoSyncStatus !== "error") return true;
      if (typeof cfg.liveHash !== "string" || cfg.liveHash.trim() === "") return true;
      return false;
    })();
    const changelogDraftNeedsMigration = (() => {
      const draftRaw = (stored as unknown as Record<string, unknown>).changelogDraft;
      if (typeof draftRaw === "undefined" || draftRaw === null) return false;
      return !isPlainObject(draftRaw);
    })();
    this.data = {
      errorRollup: stored.errorRollup ?? base.errorRollup,
      totalEvents: stored.totalEvents ?? base.totalEvents,
      totalDownloads: stored.totalDownloads ?? base.totalDownloads,
      totalSuccess: stored.totalSuccess ?? base.totalSuccess,
      totalFail: stored.totalFail ?? base.totalFail,
      totalCancelled: stored.totalCancelled ?? base.totalCancelled,
      nonDownloadCorrectionV1: stored.nonDownloadCorrectionV1 === true,
      legacyNonDownloadEvents: Number.isFinite(stored.legacyNonDownloadEvents)
        ? Math.max(0, Number(stored.legacyNonDownloadEvents))
        : 0,
      pendingEvents: stored.pendingEvents ?? base.pendingEvents,
      lastEventAt: stored.lastEventAt ?? base.lastEventAt,
      lastFlushAt: stored.lastFlushAt ?? base.lastFlushAt,
      counters: {
        byStatus: cloneCounterMap(stored.counters?.byStatus),
        byType: cloneCounterMap(stored.counters?.byType),
        byBrowser: cloneCounterMap(stored.counters?.byBrowser),
        byOs: cloneCounterMap(stored.counters?.byOs),
        byExtVersion: cloneCounterMap(stored.counters?.byExtVersion),
        byLanguage: cloneCounterMap(stored.counters?.byLanguage),
        byCountry: cloneCounterMap(stored.counters?.byCountry),
        byErrorType: cloneCounterMap(stored.counters?.byErrorType),
        successByRetries: cloneCounterMap(stored.counters?.successByRetries),
      },
      retryState: stored.retryState ?? { ...DEFAULT_RETRY_STATE },

      reqCountToday: stored.reqCountToday ?? 0,
      doRequestsToday: stored.doRequestsToday ?? 0,
      reqCountDate: stored.reqCountDate ?? null,
      reqDailyCounts: normalizeReqDailyCounts(stored.reqDailyCounts),
      hardRemoteOff: stored.hardRemoteOff ?? false,

      buffer: Array.isArray(stored.buffer) ? stored.buffer : [],
      batchSeq: stored.batchSeq ?? 0,
      eventSeq: stored.eventSeq ?? 0,
      committedSeq: stored.committedSeq ?? 0,
      pendingBatches: Array.isArray(stored.pendingBatches) ? stored.pendingBatches : [],
      oracleDeadLetters: Array.isArray(stored.oracleDeadLetters) ? stored.oracleDeadLetters : [],
      deadLetteredBatchesTotal:
        typeof stored.deadLetteredBatchesTotal === "number" && stored.deadLetteredBatchesTotal >= 0
          ? Math.floor(stored.deadLetteredBatchesTotal)
          : 0,
      deliveryMetrics: (() => {
        const src = isPlainObject((stored as unknown as Record<string, unknown>).deliveryMetrics)
          ? ((stored as unknown as Record<string, unknown>).deliveryMetrics as Record<string, unknown>)
          : {};
        const totals = isPlainObject(src.totals) ? (src.totals as Record<string, unknown>) : {};
        const recentRaw = Array.isArray(src.recent) ? src.recent : [];
        const recent = recentRaw
          .filter((item) => isPlainObject(item))
          .map((item) => {
            const row = item as Record<string, unknown>;
            const statusRaw = typeof row.status === "string" ? row.status : "pending";
            const status: "pending" | "forwarded" | "committed" =
              statusRaw === "committed" || statusRaw === "forwarded" ? statusRaw : "pending";
            return {
              deliveryId: typeof row.deliveryId === "string" ? row.deliveryId : "",
              batchId: typeof row.batchId === "string" ? row.batchId : "",
              accepted: clampInt(row.accepted, 0, Number.MAX_SAFE_INTEGER, 0),
              stored: clampInt(row.stored, 0, Number.MAX_SAFE_INTEGER, 0),
              forwarded: clampInt(row.forwarded, 0, Number.MAX_SAFE_INTEGER, 0),
              committed: clampInt(row.committed, 0, Number.MAX_SAFE_INTEGER, 0),
              status,
              createdAt: clampInt(row.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
              updatedAt: clampInt(row.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
            };
          })
          .filter((row) => row.deliveryId && row.batchId);
        return {
          totals: {
            accepted: clampInt(totals.accepted, 0, Number.MAX_SAFE_INTEGER, 0),
            stored: clampInt(totals.stored, 0, Number.MAX_SAFE_INTEGER, 0),
            forwarded: clampInt(totals.forwarded, 0, Number.MAX_SAFE_INTEGER, 0),
            committed: clampInt(totals.committed, 0, Number.MAX_SAFE_INTEGER, 0),
          },
          recent: recent.slice(0, MAX_RECENT_DELIVERIES),
        };
      })(),
      failureRollups: (() => {
        const src = (stored as unknown as Record<string, unknown>).failureRollups;
        if (!Array.isArray(src)) return [];
        return src
          .filter((item) => isPlainObject(item))
          .map((item) => {
            const row = item as Record<string, unknown>;
            return {
              key: typeof row.key === "string" ? row.key : "",
              source: "cloudflare-do" as const,
              stage: sanitizeString(row.stage, 64, FIELD_PATTERNS.generic, "unknown_stage"),
              errorCode: sanitizeString(row.errorCode, 64, FIELD_PATTERNS.generic, "unknown_error"),
              errorDetail: normalizeFailureDetail(row.errorDetail),
              sampleCount: clampInt(row.sampleCount, 0, Number.MAX_SAFE_INTEGER, 0),
              unsentCount: clampInt(row.unsentCount, 0, Number.MAX_SAFE_INTEGER, 0),
              firstTs: clampInt(row.firstTs, 0, Number.MAX_SAFE_INTEGER, Date.now()),
              lastTs: clampInt(row.lastTs, 0, Number.MAX_SAFE_INTEGER, Date.now()),
            };
          })
          .filter((row) => row.key);
      })(),

      ipCounts: {},
      ipCountsSize: 0,
      uniqueRequestsToday: 0,
      processedIds: Array.isArray(stored.processedIds) ? stored.processedIds : [],
      burstCounts: stored.burstCounts ?? {},

      // 1.9.0 dormant per-install lifetime counts
      downloadCounts: normalizeDownloadCounts(stored.downloadCounts),
      downloadCountsDropped:
        typeof stored.downloadCountsDropped === "number" && stored.downloadCountsDropped >= 0
          ? Math.floor(stored.downloadCountsDropped)
          : 0,
      processedCountReports: Array.isArray(stored.processedCountReports)
        ? stored.processedCountReports.filter((id) => typeof id === "string")
        : [],
      recentCountReports: normalizeRecentCountReports(stored.recentCountReports),
      downloadCountsByCountry: collapseDownloadCountsByCountry(
        normalizeDownloadCountsByCountry(stored.downloadCountsByCountry),
      ),

      // Auth-related state
      loginAttempts: stored.loginAttempts ?? base.loginAttempts,
      ipAllowlistEnabled: stored.ipAllowlistEnabled ?? base.ipAllowlistEnabled,
      ipAllowlist: Array.isArray(stored.ipAllowlist) ? stored.ipAllowlist : base.ipAllowlist,
      ipAllowlistStepUpBypassEnabled:
        typeof stored.ipAllowlistStepUpBypassEnabled === "boolean"
          ? stored.ipAllowlistStepUpBypassEnabled
          : base.ipAllowlistStepUpBypassEnabled,
      dangerActionAuditLogs: (() => {
        const source = (stored as unknown as Record<string, unknown>).dangerActionAuditLogs;
        if (!Array.isArray(source)) return [];
        return source
          .filter((entry) => isPlainObject(entry))
          .map((entry) => {
            const row = entry as Record<string, unknown>;
            const resultRaw = typeof row.result === "string" ? row.result : "ok";
            const result: "ok" | "error" = resultRaw === "error" ? "error" : "ok";
            return {
              id: trimAndLimitString(row.id, 120) || "",
              tsUtc: clampInt(row.tsUtc, 0, Number.MAX_SAFE_INTEGER, 0),
              actorIp: trimAndLimitString(row.actorIp, 120) || "unknown",
              action: trimAndLimitString(row.action, 80) || "unknown",
              path: trimAndLimitString(row.path, 120) || "",
              result,
              correlationId: trimAndLimitString(row.correlationId, 160) || "",
              detail: (() => {
                const value = trimAndLimitString(row.detail, 280);
                return value || null;
              })(),
            };
          })
          .filter((entry) => entry.id !== "" && entry.tsUtc > 0)
          .slice(0, MAX_DANGER_AUDIT_LOGS);
      })(),
      sessionBindingMismatchCount: clampInt(
        (stored as unknown as Record<string, unknown>).sessionBindingMismatchCount,
        0,
        Number.MAX_SAFE_INTEGER,
        0,
      ),
      sessionBindingLastMismatchAt: (() => {
        const value = clampInt(
          (stored as unknown as Record<string, unknown>).sessionBindingLastMismatchAt,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
        );
        return value > 0 ? value : null;
      })(),
      sessionBindingLastExpectedPrefix:
        trimAndLimitString((stored as unknown as Record<string, unknown>).sessionBindingLastExpectedPrefix, 120) || null,
      sessionBindingLastActualPrefix:
        trimAndLimitString((stored as unknown as Record<string, unknown>).sessionBindingLastActualPrefix, 120) || null,
      trackRates: stored.trackRates && typeof stored.trackRates === "object" ? stored.trackRates : base.trackRates,
      websiteEventRates:
        stored.websiteEventRates && typeof stored.websiteEventRates === "object"
          ? stored.websiteEventRates
          : base.websiteEventRates,
      uninstallRates:
        stored.uninstallRates && typeof stored.uninstallRates === "object"
          ? stored.uninstallRates
          : base.uninstallRates,
      licenseValidateRates:
        stored.licenseValidateRates && typeof stored.licenseValidateRates === "object"
          ? stored.licenseValidateRates
          : base.licenseValidateRates,
      licenseActivateRates:
        stored.licenseActivateRates && typeof stored.licenseActivateRates === "object"
          ? stored.licenseActivateRates
          : base.licenseActivateRates,

      // Remote config - preserve stored values or use defaults
      configVersion: stored.configVersion ?? base.configVersion,
      configBatchSize: stored.configBatchSize ?? base.configBatchSize,
      configMaxDailyRequests: stored.configMaxDailyRequests ?? base.configMaxDailyRequests,
      // One-time migration: production DOs persisted with the old shipped
      // default (5) must pick up the resilience bump (20). An admin can still
      // set 5 explicitly afterwards via /admin/update-config.
      configMaxRetry:
        stored.configMaxRetry === 5 ? base.configMaxRetry : stored.configMaxRetry ?? base.configMaxRetry,
      configMaxEventsPerRequest: stored.configMaxEventsPerRequest ?? base.configMaxEventsPerRequest,
      configMaxBufferSize: stored.configMaxBufferSize ?? base.configMaxBufferSize,
      // One-time migration: production DOs persisted with the old shipped
      // default ('next_day') must pick up the new default ('weekly'). An
      // admin can still set any mode explicitly afterwards via
      // /admin/update-config.
      configFlushMode:
        stored.configFlushMode === 'next_day'
          ? base.configFlushMode
          : stored.configFlushMode ?? base.configFlushMode,
      configDailyFlushWindowStartUtc: stored.configDailyFlushWindowStartUtc ?? base.configDailyFlushWindowStartUtc,
      configDailyFlushWindowMinutes: stored.configDailyFlushWindowMinutes ?? base.configDailyFlushWindowMinutes,
      configTimeFlushMinutes: stored.configTimeFlushMinutes ?? base.configTimeFlushMinutes,
      configCancelHoldDelayMs: stored.configCancelHoldDelayMs ?? base.configCancelHoldDelayMs,
      configAllowLegacyEvents:
        typeof stored.configAllowLegacyEvents === "boolean"
          ? stored.configAllowLegacyEvents
          : base.configAllowLegacyEvents,
      configHealthWarnPendingBatches:
        stored.configHealthWarnPendingBatches ?? base.configHealthWarnPendingBatches,
      configHealthCriticalPendingBatches:
        stored.configHealthCriticalPendingBatches ?? base.configHealthCriticalPendingBatches,
      configHealthWarnFailures:
        stored.configHealthWarnFailures ?? base.configHealthWarnFailures,
      configHealthCriticalFailures:
        stored.configHealthCriticalFailures ?? base.configHealthCriticalFailures,
      configHealthWarnStaleMs:
        stored.configHealthWarnStaleMs ?? base.configHealthWarnStaleMs,
      configHealthCriticalStaleMs:
        stored.configHealthCriticalStaleMs ?? base.configHealthCriticalStaleMs,
      configHealthWarnBufferUtil:
        stored.configHealthWarnBufferUtil ?? base.configHealthWarnBufferUtil,
      configHealthCriticalBufferUtil:
        stored.configHealthCriticalBufferUtil ?? base.configHealthCriticalBufferUtil,
      configHealthNotifyWarnIntervalMs:
        stored.configHealthNotifyWarnIntervalMs ?? base.configHealthNotifyWarnIntervalMs,
      configHealthNotifyCritIntervalMs:
        stored.configHealthNotifyCritIntervalMs ?? base.configHealthNotifyCritIntervalMs,

      changelog:
        (() => {
          if (!Array.isArray(stored.changelog) || stored.changelog.length === 0) return base.changelog;
          const sanitized = sanitizeIncomingChangelogEntries(stored.changelog);
          return sanitized.length > 0 ? sanitized : base.changelog;
        })(),
      changelogRevisions: Array.isArray((stored as unknown as Record<string, unknown>).changelogRevisions)
        ? ((stored as unknown as Record<string, unknown>).changelogRevisions as unknown[])
            .map((row) => sanitizeLoadedChangelogRevision(row))
            .filter((row): row is ChangelogRevision => row !== null)
            .slice(0, 100)
        : [],
      changelogConfig: (() => {
        const config = isPlainObject(stored.changelogConfig)
          ? (stored.changelogConfig as ChangelogConfig)
          : base.changelogConfig;
        return {
          ...base.changelogConfig,
          ...config,
          rules: sanitizeNotificationRules(config.rules),
          applyMode: normalizeChangelogApplyMode(config.applyMode),
          autoSyncEnabled:
            typeof config.autoSyncEnabled === "boolean"
              ? config.autoSyncEnabled
              : CHANGELOG_DEFAULT_AUTO_SYNC_ENABLED,
          autoSyncIntervalMinutes: normalizeAutoSyncIntervalMinutes(config.autoSyncIntervalMinutes),
          lastAutoSyncAt: clampInt(config.lastAutoSyncAt, 0, Number.MAX_SAFE_INTEGER, 0) || undefined,
          lastAutoSyncStatus: normalizeChangelogSyncStatus(config.lastAutoSyncStatus),
          lastAutoSyncError: trimAndLimitString(config.lastAutoSyncError, 320) || undefined,
          nextAutoSyncAt: clampInt(config.nextAutoSyncAt, 0, Number.MAX_SAFE_INTEGER, 0) || undefined,
          liveHash:
            trimAndLimitString(config.liveHash, 2_000_000) ||
            computeChangelogLiveHash(
              Array.isArray(stored.changelog) && stored.changelog.length > 0
                ? (() => {
                    const sanitized = sanitizeIncomingChangelogEntries(stored.changelog);
                    return sanitized.length > 0 ? sanitized : base.changelog;
                  })()
                : base.changelog,
            ),
          markdownSourceUrl: trimAndLimitString(config.markdownSourceUrl, 600) || USER_FRIENDLY_CHANGELOG_GITHUB_URL,
          markdownHelpUrl: trimAndLimitString(config.markdownHelpUrl, 600) || USER_FRIENDLY_CHANGELOG_GITHUB_URL,
        };
      })(),
      changelogDraft: sanitizeLoadedChangelogDraft(
        (stored as unknown as Record<string, unknown>).changelogDraft,
      ),
      publicSiteMetricsSnapshot: (() => {
        const snapshot = (stored as unknown as Record<string, unknown>).publicSiteMetricsSnapshot;
        if (!isPlainObject(snapshot)) return null;
        const countriesRaw = Array.isArray(snapshot.countries) ? snapshot.countries : [];
        const countries = countriesRaw
          .filter((entry) => isPlainObject(entry))
          .map((entry) => {
            const row = entry as Record<string, unknown>;
            return {
              countryCode: normalizePublicCountryCode(typeof row.countryCode === "string" ? row.countryCode : "") ?? "",
              count: clampInt(row.count, 0, Number.MAX_SAFE_INTEGER, 0),
            };
          })
          .filter((entry) => entry.countryCode !== "" && entry.count > 0);
        countries.sort((a, b) => {
          if (a.count === b.count) return a.countryCode.localeCompare(b.countryCode);
          return b.count - a.count;
        });

        const snapshotAtUtc = clampInt(snapshot.snapshotAtUtc, 0, Number.MAX_SAFE_INTEGER, 0);
        const slotKey = typeof snapshot.slotKey === "string" ? snapshot.slotKey.slice(0, 32) : "";
        const downloads = clampInt(snapshot.downloads, 0, Number.MAX_SAFE_INTEGER, 0);
        if (!slotKey || snapshotAtUtc <= 0) return null;
        return { slotKey, snapshotAtUtc, downloads, countries };
      })(),
      websitePublicSyncEnabled:
        typeof (stored as unknown as Record<string, unknown>).websitePublicSyncEnabled === "boolean"
          ? Boolean((stored as unknown as Record<string, unknown>).websitePublicSyncEnabled)
          : base.websitePublicSyncEnabled,
      websiteManualFlushAt: (() => {
        const value = clampInt(
          (stored as unknown as Record<string, unknown>).websiteManualFlushAt,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
        );
        return value > 0 ? value : null;
      })(),
      websiteOverrideEnabled:
        typeof (stored as unknown as Record<string, unknown>).websiteOverrideEnabled === "boolean"
          ? Boolean((stored as unknown as Record<string, unknown>).websiteOverrideEnabled)
          : base.websiteOverrideEnabled,
      websiteOverrideDownloads: clampInt(
        (stored as unknown as Record<string, unknown>).websiteOverrideDownloads,
        0,
        Number.MAX_SAFE_INTEGER,
        0,
      ),
      websiteOverrideCountries: normalizePublicSiteCountryList(
        (stored as unknown as Record<string, unknown>).websiteOverrideCountries,
      ),
      websiteTelemetryQueue: (() => {
        const raw = (stored as unknown as Record<string, unknown>).websiteTelemetryQueue;
        if (!Array.isArray(raw)) return [];
        return raw
          .map((row) => sanitizeLoadedWebsiteTelemetryBatch(row))
          .filter((row): row is WebsiteTelemetryQueuedBatch => row !== null)
          .slice(0, WEBSITE_TELEMETRY_MAX_QUEUE_BATCHES);
      })(),
      websiteTelemetryDeadLetter: (() => {
        const raw = (stored as unknown as Record<string, unknown>).websiteTelemetryDeadLetter;
        if (!Array.isArray(raw)) return [];
        return raw
          .map((row) => sanitizeLoadedWebsiteTelemetryBatch(row))
          .filter((row): row is WebsiteTelemetryQueuedBatch => row !== null)
          .slice(0, WEBSITE_TELEMETRY_MAX_DLQ_BATCHES);
      })(),
      websiteTelemetrySeenEventIds: (() => {
        const raw = (stored as unknown as Record<string, unknown>).websiteTelemetrySeenEventIds;
        if (!Array.isArray(raw)) return [];
        const normalized = raw
          .filter((value) => typeof value === "string")
          .map((value) => value.trim())
          .filter((value) => WEBSITE_EVENT_ID_PATTERN.test(value));
        if (normalized.length <= WEBSITE_TELEMETRY_MAX_DEDUPE_IDS) return normalized;
        return normalized.slice(normalized.length - WEBSITE_TELEMETRY_MAX_DEDUPE_IDS);
      })(),
      websiteTelemetryLastBatchCreatedAt: (() => {
        const value = clampInt(
          (stored as unknown as Record<string, unknown>).websiteTelemetryLastBatchCreatedAt,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
        );
        return value > 0 ? value : null;
      })(),
      websiteTelemetryLastBatchSentAt: (() => {
        const value = clampInt(
          (stored as unknown as Record<string, unknown>).websiteTelemetryLastBatchSentAt,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
        );
        return value > 0 ? value : null;
      })(),
      websiteTelemetryLastBatchAckAt: (() => {
        const value = clampInt(
          (stored as unknown as Record<string, unknown>).websiteTelemetryLastBatchAckAt,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
        );
        return value > 0 ? value : null;
      })(),
      websiteTelemetryLastBatchID: (() => {
        const value = trimAndLimitString(
          (stored as unknown as Record<string, unknown>).websiteTelemetryLastBatchID,
          160,
        );
        return value || null;
      })(),
      websiteTelemetryLastCorrelationID: (() => {
        const value = trimAndLimitString(
          (stored as unknown as Record<string, unknown>).websiteTelemetryLastCorrelationID,
          160,
        );
        return value || null;
      })(),
      websiteTelemetryLastError: (() => {
        const value = trimAndLimitString(
          (stored as unknown as Record<string, unknown>).websiteTelemetryLastError,
          280,
        );
        return value || null;
      })(),

      uninstallSubmissions: sanitizeLoadedUninstallSubmissions(
        (stored as unknown as Record<string, unknown>).uninstallSubmissions,
      ),
      uninstallSubmissionsTotal: clampInt(
        (stored as unknown as Record<string, unknown>).uninstallSubmissionsTotal,
        0,
        Number.MAX_SAFE_INTEGER,
        0,
      ),
      uninstallSeq: clampInt(
        (stored as unknown as Record<string, unknown>).uninstallSeq,
        0,
        Number.MAX_SAFE_INTEGER,
        0,
      ),
      uninstallSubmissionsDate: (() => {
        const value = trimAndLimitString(
          (stored as unknown as Record<string, unknown>).uninstallSubmissionsDate,
          20,
        );
        return value || null;
      })(),
      uninstallSubmissionsToday: clampInt(
        (stored as unknown as Record<string, unknown>).uninstallSubmissionsToday,
        0,
        UNINSTALL_DAILY_SUBMIT_CAP,
        0,
      ),
      oracleMirrorForwards: clampInt(
        (stored as unknown as Record<string, unknown>).oracleMirrorForwards,
        0,
        Number.MAX_SAFE_INTEGER,
        0,
      ),
      oracleMirrorFailures: clampInt(
        (stored as unknown as Record<string, unknown>).oracleMirrorFailures,
        0,
        Number.MAX_SAFE_INTEGER,
        0,
      ),
      oracleMirrorLastOkAtUtc: (() => {
        const value = clampInt(
          (stored as unknown as Record<string, unknown>).oracleMirrorLastOkAtUtc,
          0,
          Number.MAX_SAFE_INTEGER,
          0,
        );
        return value > 0 ? value : null;
      })(),
      oracleMirrorLastError: (() => {
        const value = trimAndLimitString(
          (stored as unknown as Record<string, unknown>).oracleMirrorLastError,
          240,
        );
        return value || null;
      })(),

      lastHealthStatus: stored.lastHealthStatus ?? base.lastHealthStatus,
      lastHealthNotifyAt: stored.lastHealthNotifyAt ?? base.lastHealthNotifyAt,
    };

    // 2026-12 fix: before download-types.ts, every /track event raised
    // totalDownloads, including entitlement checks. byType counted the same
    // events, so subtracting its non-download types restores the real total.
    // In memory only (load() must not write); the flag persists with the next
    // regular persist(), so the subtraction runs exactly once.
    if (this.data.nonDownloadCorrectionV1 !== true) {
      const byType = this.data.counters.byType;
      const count = (type: string): number => {
        const n = byType[type];
        return Number.isFinite(n) && n > 0 ? n : 0;
      };
      let nonDownloads = 0;
      for (const type of Object.keys(byType)) if (!isDownloadFileType(type)) nonDownloads += count(type);
      const sub = (value: number, amount: number) => Math.max(0, value - amount);
      this.data.totalDownloads = sub(this.data.totalDownloads, nonDownloads);
      this.data.legacyNonDownloadEvents = nonDownloads;
      // Status counters by each type's fixed status: runtime errors are
      // "fail", router decisions "success", entitlement checks almost all
      // "cancelled" (unlicensed). Country counts cannot be split by type and
      // stay as they are.
      this.data.totalFail = sub(this.data.totalFail, count("runtime_error"));
      this.data.totalSuccess = sub(this.data.totalSuccess, count("engine_router_decision"));
      this.data.totalCancelled = sub(this.data.totalCancelled, count("entitlement_check"));
      this.data.nonDownloadCorrectionV1 = true;
    }

    // Re-assemble sharded state (see SHARDED STATE STORAGE note). Shard keys
    // win when present; a legacy single-blob deployment migrates transparently
    // because its whales were already merged from STORAGE_KEY above and the
    // next persist() writes them out under their own keys. A failed read fails
    // the load, and the next request tries again: going on with empty lists
    // would overwrite the stored events at the next persist().
    const [buffer, pendingBatches, processedIds, telemetry, changelogShard, uninstallShard] = await Promise.all([
      this.readStored<DurableStateShape["buffer"]>(STORAGE_KEY_BUFFER),
      this.readStored<DurableStateShape["pendingBatches"]>(STORAGE_KEY_BATCHES),
      this.readStored<DurableStateShape["processedIds"]>(STORAGE_KEY_IDS),
      this.readStored<{
        websiteTelemetryQueue: DurableStateShape["websiteTelemetryQueue"];
        websiteTelemetryDeadLetter: DurableStateShape["websiteTelemetryDeadLetter"];
        websiteTelemetrySeenEventIds: DurableStateShape["websiteTelemetrySeenEventIds"];
      }>(STORAGE_KEY_TELEMETRY),
      this.readStored<{
        changelog: DurableStateShape["changelog"];
        changelogRevisions: DurableStateShape["changelogRevisions"];
      }>(STORAGE_KEY_CHANGELOG),
      this.readStored<{
        uninstallSubmissions: DurableStateShape["uninstallSubmissions"];
      }>(STORAGE_KEY_UNINSTALL),
    ]);
    if (Array.isArray(buffer)) this.data.buffer = buffer;
    if (Array.isArray(pendingBatches)) this.data.pendingBatches = pendingBatches;
    if (Array.isArray(processedIds)) this.data.processedIds = processedIds;
    if (uninstallShard && Array.isArray(uninstallShard.uninstallSubmissions)) {
      this.data.uninstallSubmissions = sanitizeLoadedUninstallSubmissions(
        uninstallShard.uninstallSubmissions,
      );
    }
    if (telemetry) {
      if (Array.isArray(telemetry.websiteTelemetryQueue)) {
        this.data.websiteTelemetryQueue = telemetry.websiteTelemetryQueue;
      }
      if (Array.isArray(telemetry.websiteTelemetryDeadLetter)) {
        this.data.websiteTelemetryDeadLetter = telemetry.websiteTelemetryDeadLetter;
      }
      if (Array.isArray(telemetry.websiteTelemetrySeenEventIds)) {
        this.data.websiteTelemetrySeenEventIds = telemetry.websiteTelemetrySeenEventIds;
      }
    }
    if (changelogShard) {
      if (Array.isArray(changelogShard.changelog)) this.data.changelog = changelogShard.changelog;
      if (Array.isArray(changelogShard.changelogRevisions)) {
        this.data.changelogRevisions = changelogShard.changelogRevisions;
      }
    }

    if (this.data.reqCountDate && /^\d{4}-\d{2}-\d{2}$/.test(this.data.reqCountDate)) {
      const existing = this.data.reqDailyCounts[this.data.reqCountDate];
      if (typeof existing === "number" && Number.isFinite(existing) && existing >= 0) {
        this.data.reqCountToday = existing;
      } else {
        this.data.reqDailyCounts[this.data.reqCountDate] = this.data.reqCountToday;
      }
      this.compactRequestHistory(this.data.reqCountDate);
    }

    if (Array.isArray(this.data.pendingBatches)) {
      this.data.pendingBatches = this.data.pendingBatches
        .filter((b) => b && typeof b === "object" && b.batch)
        .map((b) => ({
          ...b,
          weightedCount:
            typeof (b as Partial<PendingArchiveBatch>).weightedCount === "number"
              ? Math.max(0, Math.floor((b as Partial<PendingArchiveBatch>).weightedCount || 0))
              : typeof (b as unknown as { eventCount?: number }).eventCount === "number"
                ? Math.max(0, Math.floor((b as unknown as { eventCount?: number }).eventCount || 0))
                : Math.max(0, Math.floor((b.batch?.summary?.totals?.totalDownloads as number) || 0)),
          attempts: typeof b.attempts === "number" ? b.attempts : 0,
          createdAt: typeof b.createdAt === "number" ? b.createdAt : Date.now(),
        }));
    } else {
      this.data.pendingBatches = [];
    }
    const pendingBefore = this.data.pendingBatches.length;
    this.mergePendingBatchesIfNeeded();
    const pendingCompacted = this.data.pendingBatches.length !== pendingBefore;

    const failureBefore = this.data.failureRollups.length;
    this.pruneFailureRollups();
    const failurePruned = this.data.failureRollups.length !== failureBefore;

    // Normalize config values and ensure schema version
    let configDirty = false;
    if (!Number.isFinite(this.data.configVersion) || this.data.configVersion < CONFIG_VERSION) {
      this.data.configVersion = CONFIG_VERSION;
      // ldlz retune (v3): the daily flush moved to a 00:15 UTC alarm, so the
      // stale thresholds re-based to 26h/48h. Migrate ONLY values still equal
      // to the OLD defaults — genuinely custom thresholds survive untouched.
      if (this.data.configHealthWarnStaleMs === 6 * 60 * 60 * 1000) {
        this.data.configHealthWarnStaleMs = HEALTH_WARN_STALE_MS;
      }
      if (this.data.configHealthCriticalStaleMs === 24 * 60 * 60 * 1000) {
        this.data.configHealthCriticalStaleMs = HEALTH_CRIT_STALE_MS;
      }
      configDirty = true;
    }
    this.data.configBatchSize = clampInt(this.data.configBatchSize, 1, 1000, base.configBatchSize);
    this.data.configMaxDailyRequests = clampInt(this.data.configMaxDailyRequests, 1, 1000, base.configMaxDailyRequests);
    this.data.configMaxRetry = clampInt(this.data.configMaxRetry, 0, 20, base.configMaxRetry);
    this.data.configMaxEventsPerRequest = clampInt(this.data.configMaxEventsPerRequest, 1, 50_000, base.configMaxEventsPerRequest);
    this.data.configMaxBufferSize = clampInt(this.data.configMaxBufferSize, 1, 500_000, base.configMaxBufferSize);
    this.data.configDailyFlushWindowStartUtc = clampInt(
      this.data.configDailyFlushWindowStartUtc,
      0,
      23,
      base.configDailyFlushWindowStartUtc
    );
    this.data.configDailyFlushWindowMinutes = clampInt(
      this.data.configDailyFlushWindowMinutes,
      1,
      24 * 60,
      base.configDailyFlushWindowMinutes
    );
    if (typeof this.data.configAllowLegacyEvents !== "boolean") {
      this.data.configAllowLegacyEvents = base.configAllowLegacyEvents;
      configDirty = true;
    }
    if (!this.data.configTimeFlushMinutes || typeof this.data.configTimeFlushMinutes !== "object") {
      this.data.configTimeFlushMinutes = { ...base.configTimeFlushMinutes };
      configDirty = true;
    } else {
      const tfm = this.data.configTimeFlushMinutes;
      const nextLow = clampInt(tfm.low, 1, 10080, base.configTimeFlushMinutes.low);
      const nextMid = clampInt(tfm.mid, 1, 10080, base.configTimeFlushMinutes.mid);
      const nextHigh = clampInt(tfm.high, 1, 10080, base.configTimeFlushMinutes.high);
      if (nextLow !== tfm.low || nextMid !== tfm.mid || nextHigh !== tfm.high) {
        this.data.configTimeFlushMinutes = { low: nextLow, mid: nextMid, high: nextHigh };
        configDirty = true;
      }
    }
    const nextCancelHold = clampInt(
      this.data.configCancelHoldDelayMs,
      0,
      10000,
      base.configCancelHoldDelayMs
    );
    if (nextCancelHold !== this.data.configCancelHoldDelayMs) {
      this.data.configCancelHoldDelayMs = nextCancelHold;
      configDirty = true;
    }

    const warnPending = clampInt(
      this.data.configHealthWarnPendingBatches,
      0,
      1000,
      base.configHealthWarnPendingBatches,
    );
    const critPending = clampInt(
      this.data.configHealthCriticalPendingBatches,
      0,
      2000,
      base.configHealthCriticalPendingBatches,
    );
    const warnFailures = clampInt(
      this.data.configHealthWarnFailures,
      0,
      100,
      base.configHealthWarnFailures,
    );
    const critFailures = clampInt(
      this.data.configHealthCriticalFailures,
      0,
      100,
      base.configHealthCriticalFailures,
    );
    const warnStaleMs = clampInt(
      this.data.configHealthWarnStaleMs,
      0,
      30 * 24 * 60 * 60 * 1000,
      base.configHealthWarnStaleMs,
    );
    const critStaleMs = clampInt(
      this.data.configHealthCriticalStaleMs,
      0,
      30 * 24 * 60 * 60 * 1000,
      base.configHealthCriticalStaleMs,
    );
    const warnBuffer = clampFloat(
      this.data.configHealthWarnBufferUtil,
      0,
      1,
      base.configHealthWarnBufferUtil,
    );
    const critBuffer = clampFloat(
      this.data.configHealthCriticalBufferUtil,
      0,
      1,
      base.configHealthCriticalBufferUtil,
    );
    const warnNotify = clampInt(
      this.data.configHealthNotifyWarnIntervalMs,
      60 * 1000,
      24 * 60 * 60 * 1000,
      base.configHealthNotifyWarnIntervalMs,
    );
    const critNotify = clampInt(
      this.data.configHealthNotifyCritIntervalMs,
      60 * 1000,
      24 * 60 * 60 * 1000,
      base.configHealthNotifyCritIntervalMs,
    );

    const pendingOk = warnPending <= critPending;
    const failuresOk = warnFailures <= critFailures;
    const staleOk = warnStaleMs <= critStaleMs;
    const bufferOk = warnBuffer <= critBuffer;
    const notifyOk = warnNotify >= critNotify;

    if (!pendingOk || !failuresOk || !staleOk || !bufferOk || !notifyOk) {
      this.data.configHealthWarnPendingBatches = base.configHealthWarnPendingBatches;
      this.data.configHealthCriticalPendingBatches = base.configHealthCriticalPendingBatches;
      this.data.configHealthWarnFailures = base.configHealthWarnFailures;
      this.data.configHealthCriticalFailures = base.configHealthCriticalFailures;
      this.data.configHealthWarnStaleMs = base.configHealthWarnStaleMs;
      this.data.configHealthCriticalStaleMs = base.configHealthCriticalStaleMs;
      this.data.configHealthWarnBufferUtil = base.configHealthWarnBufferUtil;
      this.data.configHealthCriticalBufferUtil = base.configHealthCriticalBufferUtil;
      this.data.configHealthNotifyWarnIntervalMs = base.configHealthNotifyWarnIntervalMs;
      this.data.configHealthNotifyCritIntervalMs = base.configHealthNotifyCritIntervalMs;
      configDirty = true;
    } else {
      if (warnPending !== this.data.configHealthWarnPendingBatches) {
        this.data.configHealthWarnPendingBatches = warnPending;
        configDirty = true;
      }
      if (critPending !== this.data.configHealthCriticalPendingBatches) {
        this.data.configHealthCriticalPendingBatches = critPending;
        configDirty = true;
      }
      if (warnFailures !== this.data.configHealthWarnFailures) {
        this.data.configHealthWarnFailures = warnFailures;
        configDirty = true;
      }
      if (critFailures !== this.data.configHealthCriticalFailures) {
        this.data.configHealthCriticalFailures = critFailures;
        configDirty = true;
      }
      if (warnStaleMs !== this.data.configHealthWarnStaleMs) {
        this.data.configHealthWarnStaleMs = warnStaleMs;
        configDirty = true;
      }
      if (critStaleMs !== this.data.configHealthCriticalStaleMs) {
        this.data.configHealthCriticalStaleMs = critStaleMs;
        configDirty = true;
      }
      if (warnBuffer !== this.data.configHealthWarnBufferUtil) {
        this.data.configHealthWarnBufferUtil = warnBuffer;
        configDirty = true;
      }
      if (critBuffer !== this.data.configHealthCriticalBufferUtil) {
        this.data.configHealthCriticalBufferUtil = critBuffer;
        configDirty = true;
      }
      if (warnNotify !== this.data.configHealthNotifyWarnIntervalMs) {
        this.data.configHealthNotifyWarnIntervalMs = warnNotify;
        configDirty = true;
      }
      if (critNotify !== this.data.configHealthNotifyCritIntervalMs) {
        this.data.configHealthNotifyCritIntervalMs = critNotify;
        configDirty = true;
      }
    }

    if (
      this.data.configFlushMode !== "next_day" &&
      this.data.configFlushMode !== "time_based" &&
      this.data.configFlushMode !== "weekly"
    ) {
      this.data.configFlushMode = base.configFlushMode;
      configDirty = true;
    }

    if (
      this.data.configBatchSize !== stored.configBatchSize ||
      this.data.configMaxDailyRequests !== stored.configMaxDailyRequests ||
      this.data.configMaxRetry !== stored.configMaxRetry ||
      this.data.configMaxEventsPerRequest !== stored.configMaxEventsPerRequest ||
      this.data.configMaxBufferSize !== stored.configMaxBufferSize ||
      this.data.configDailyFlushWindowStartUtc !== stored.configDailyFlushWindowStartUtc ||
      this.data.configDailyFlushWindowMinutes !== stored.configDailyFlushWindowMinutes ||
      this.data.configCancelHoldDelayMs !== stored.configCancelHoldDelayMs ||
      this.data.configAllowLegacyEvents !== stored.configAllowLegacyEvents ||
      this.data.configFlushMode !== stored.configFlushMode ||
      JSON.stringify(this.data.configTimeFlushMinutes) !== JSON.stringify(stored.configTimeFlushMinutes) ||
      this.data.configHealthWarnPendingBatches !== stored.configHealthWarnPendingBatches ||
      this.data.configHealthCriticalPendingBatches !== stored.configHealthCriticalPendingBatches ||
      this.data.configHealthWarnFailures !== stored.configHealthWarnFailures ||
      this.data.configHealthCriticalFailures !== stored.configHealthCriticalFailures ||
      this.data.configHealthWarnStaleMs !== stored.configHealthWarnStaleMs ||
      this.data.configHealthCriticalStaleMs !== stored.configHealthCriticalStaleMs ||
      this.data.configHealthWarnBufferUtil !== stored.configHealthWarnBufferUtil ||
      this.data.configHealthCriticalBufferUtil !== stored.configHealthCriticalBufferUtil ||
      this.data.configHealthNotifyWarnIntervalMs !== stored.configHealthNotifyWarnIntervalMs ||
      this.data.configHealthNotifyCritIntervalMs !== stored.configHealthNotifyCritIntervalMs
    ) {
      configDirty = true;
    }

    // PRIVACY: IP tracking disabled. Clear any persisted IP data on load.
    const hadLegacyIps = !!stored.ipCounts && Object.keys(stored.ipCounts).length > 0;
    this.data.ipCounts = {};
    this.data.ipCountsSize = 0;
    this.data.uniqueRequestsToday = 0;

    // Strip any persisted ip_address fields from buffered events
    let strippedEventIps = false;
    if (Array.isArray(this.data.buffer)) {
      for (const ev of this.data.buffer) {
        if (ev && typeof ev === "object" && "ip_address" in ev) {
          delete ev.ip_address;
          strippedEventIps = true;
        }
      }
    }

    // bd uta6: a storage-write failure here (DO free-tier row quota, as in
    // the 2026-12-15 incident) must not throw out of the constructor — that
    // turns every construction on a fresh isolate into a 502 on the request
    // path. Each write is caught separately so one failed step never blocks
    // the next (a failed repair persist must not skip alarm arming): the
    // deferred work retries on the next real mutation or alarm handler, and
    // console.warn keeps the deferrals visible in wrangler tail.
    try {
      if (
        hadLegacyIps ||
        strippedEventIps ||
        configDirty ||
        pendingCompacted ||
        failurePruned ||
        stepUpBypassNeedsMigration ||
        changelogRevisionNeedsMigration ||
        changelogConfigNeedsMigration ||
        changelogDraftNeedsMigration
      ) {
        await this.persist();
      }
    } catch (error) {
      console.warn(
        `[downloads_do] load-time repair persist deferred (serving with in-memory state): ${String(error).slice(0, 200)}`,
      );
    }

    // bd v68u: arm the changelog auto-sync alarm FIRST, then the daily flush
    // alarm. scheduleNextMidnightAlarm keeps an already-set earlier alarm, so
    // an unchanged spin-up writes at most one alarm row instead of two (the
    // old order wrote midnight first, then let the earlier sync alarm
    // overwrite it). Same end state whenever the stored alarm is current;
    // with a stale past alarm the sync simply re-arms on the next spin-up.
    try {
      const changelogAlarmDirty = await this.ensureChangelogAutoSyncAlarm(Date.now());
      if (changelogAlarmDirty) {
        await this.persist();
      }
    } catch (error) {
      console.warn(
        `[downloads_do] changelog auto-sync arm deferred: ${String(error).slice(0, 200)}`,
      );
    }

    try {
      // Ensure daily flush alarm is scheduled.
      await this.scheduleNextMidnightAlarm();
    } catch (error) {
      console.warn(`[downloads_do] midnight alarm scheduling deferred: ${String(error).slice(0, 200)}`);
    }
  }

  /* Every put is one billed row (free plan: 100,000 a day), so rewrite only
   * the values that changed since this instance last wrote them. */
  private written = new Map<string, string>();

  /* Also remembers what is stored, so the first persist() after a start does
   * not write every value again. */
  private async readStored<T>(key: string): Promise<T | undefined> {
    const value = await this.state.storage.get<T>(key);
    if (value !== undefined) this.written.set(key, JSON.stringify(value));
    return value;
  }

  private async putIfChanged(key: string, value: unknown): Promise<void> {
    const next = JSON.stringify(value);
    if (this.written.get(key) === next) return;
    await this.state.storage.put(key, value);
    this.written.set(key, next);
  }

  private async persist(): Promise<void> {
    if (!this.data) return;
    const d = this.data;
    // Shard the large collections into their own storage values so no single
    // value can approach the per-value size limit (see SHARDED STATE STORAGE).
    const {
      buffer,
      pendingBatches,
      processedIds,
      websiteTelemetryQueue,
      websiteTelemetryDeadLetter,
      websiteTelemetrySeenEventIds,
      changelog,
      changelogRevisions,
      uninstallSubmissions,
      ...core
    } = d;
    await this.putIfChanged(STORAGE_KEY, core);
    await this.putIfChanged(STORAGE_KEY_BUFFER, buffer);
    await this.putIfChanged(STORAGE_KEY_BATCHES, pendingBatches);
    await this.putIfChanged(STORAGE_KEY_IDS, processedIds);
    await this.putIfChanged(STORAGE_KEY_TELEMETRY, {
      websiteTelemetryQueue,
      websiteTelemetryDeadLetter,
      websiteTelemetrySeenEventIds,
    });
    await this.putIfChanged(STORAGE_KEY_CHANGELOG, { changelog, changelogRevisions });
    await this.putIfChanged(STORAGE_KEY_UNINSTALL, { uninstallSubmissions });

    // Durable-state boundary: persisted changes are what live dashboards
    // want to see. No-op unless a live websocket is attached, and throttled
    // to one push per LIVE_PUSH_MIN_INTERVAL_MS.
    this.notifyLiveStatsChanged();
  }

  private get d(): DurableStateShape {
    if (!this.data) {
      throw new Error("DurableObject state not loaded yet");
    }
    return this.data;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /**
   * Ensure reqCountToday is for the current UTC day. Resets counters
   * when the day changes.
   * 
   * LIFECYCLE CRITICAL: This method manages daily-bounded state variables.
   * IP tracking is disabled for privacy. We still reset legacy fields to
   * guarantee no stale IP data persists across days.
   */
  private ensureRequestDay(): void {
    const today = todayUtcDate();
    if (this.d.reqCountDate !== today) {
      this.d.reqCountDate = today;
      this.d.reqCountToday = 0;
      this.d.doRequestsToday = 0;
      
      // PRIVACY RESET: Clear legacy IP tracking fields every day
      this.d.ipCounts = {};
      this.d.ipCountsSize = 0;
      this.d.uniqueRequestsToday = 0;
      this.d.trackRates = {};
      this.d.websiteEventRates = {};
      this.d.uninstallRates = {};
      this.d.licenseValidateRates = {};
      this.d.licenseActivateRates = {};
      
      // hardRemoteOff is NOT reset automatically here.
    }

    if (!this.d.reqDailyCounts || typeof this.d.reqDailyCounts !== "object") {
      this.d.reqDailyCounts = {};
    }

    const todayCount = this.d.reqDailyCounts[today];
    if (typeof todayCount === "number" && Number.isFinite(todayCount) && todayCount >= 0) {
      this.d.reqCountToday = todayCount;
    } else {
      this.d.reqDailyCounts[today] = this.d.reqCountToday;
    }

    this.compactRequestHistory(today);
  }

  private compactRequestHistory(today: string): void {
    const cutoff = shiftUtcDateByDays(today, -(REQUEST_HISTORY_DAYS - 1));
    if (!cutoff) return;
    for (const key of Object.keys(this.d.reqDailyCounts)) {
      if (key < cutoff) {
        delete this.d.reqDailyCounts[key];
      }
    }
  }

  private sumRecentRequestHistory(days: number): number {
    if (days <= 0) return 0;
    this.ensureRequestDay();
    const today = this.d.reqCountDate || todayUtcDate();
    let total = 0;
    for (let i = 0; i < days; i += 1) {
      const dateKey = shiftUtcDateByDays(today, -i);
      if (!dateKey) break;
      total += this.d.reqDailyCounts[dateKey] ?? 0;
    }
    return total;
  }

  private getClientIp(request: Request): string {
    return request.headers.get("CF-Connecting-IP") || "unknown";
  }

  private buildDangerAuditID(now: number): string {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `wdaudit-${now}-${crypto.randomUUID()}`;
      }
    } catch {
      // Fallback handled below.
    }
    return `wdaudit-${now}-${generateSecureRandomString(10)}`;
  }

  private buildDangerAuditCorrelationID(now: number): string {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `wdcorr-${now}-${crypto.randomUUID()}`;
      }
    } catch {
      // Fallback handled below.
    }
    return `wdcorr-${now}-${generateSecureRandomString(10)}`;
  }

  private appendDangerAudit(
    request: Request,
    action: string,
    path: string,
    result: "ok" | "error",
    detail?: string,
  ): void {
    const now = Date.now();
    const entry: DangerActionAuditRecord = {
      id: this.buildDangerAuditID(now),
      tsUtc: now,
      actorIp: trimAndLimitString(this.getClientIp(request), 120) || "unknown",
      action: trimAndLimitString(action, 80) || "unknown",
      path: trimAndLimitString(path, 120) || "",
      result,
      correlationId: this.buildDangerAuditCorrelationID(now),
      detail: (() => {
        const value = trimAndLimitString(detail, 280);
        return value || null;
      })(),
    };
    this.d.dangerActionAuditLogs.push(entry);
    if (this.d.dangerActionAuditLogs.length > MAX_DANGER_AUDIT_LOGS) {
      this.d.dangerActionAuditLogs = this.d.dangerActionAuditLogs.slice(
        this.d.dangerActionAuditLogs.length - MAX_DANGER_AUDIT_LOGS,
      );
    }
  }

  private checkTrackRateLimit(ip: string, nowMs: number): { allowed: boolean; retryAfterSec?: number } {
    return this.checkIpMinuteRateLimit(this.d.trackRates, ip, nowMs, TRACK_RATE_LIMIT_PER_MIN);
  }

  private checkWebsiteEventsRateLimit(ip: string, nowMs: number): { allowed: boolean; retryAfterSec?: number } {
    return this.checkIpMinuteRateLimit(
      this.d.websiteEventRates,
      ip,
      nowMs,
      WEBSITE_EVENTS_RATE_LIMIT_PER_MIN,
    );
  }

  private checkUninstallRateLimit(ip: string, nowMs: number): { allowed: boolean; retryAfterSec?: number } {
    return this.checkIpMinuteRateLimit(this.d.uninstallRates, ip, nowMs, UNINSTALL_RATE_LIMIT_PER_MIN);
  }

  private checkLicenseValidateRateLimit(ip: string, nowMs: number): { allowed: boolean; retryAfterSec?: number } {
    return this.checkIpMinuteRateLimit(this.d.licenseValidateRates, ip, nowMs, LICENSE_VALIDATE_RATE_LIMIT_PER_MIN);
  }

  private checkLicenseActivateRateLimit(ip: string, nowMs: number): { allowed: boolean; retryAfterSec?: number } {
    return this.checkIpMinuteRateLimit(this.d.licenseActivateRates, ip, nowMs, LICENSE_ACTIVATE_RATE_LIMIT_PER_MIN);
  }

  /**
   * Shared per-IP per-minute limiter over one state bucket. Entries are
   * pruned when the bucket exceeds the shared key cap; an emergency reset
   * avoids unbounded memory growth under distributed abuse.
   */
  private checkIpMinuteRateLimit(
    bucket: Record<string, { count: number; minute: number }>,
    ip: string,
    nowMs: number,
    limitPerMin: number,
  ): { allowed: boolean; retryAfterSec?: number } {
    const minute = Math.floor(nowMs / 60000);
    const entry = bucket[ip];

    if (!entry || entry.minute !== minute) {
      bucket[ip] = { count: 1, minute };
    } else {
      entry.count += 1;
      if (entry.count > limitPerMin) {
        const nextMinuteMs = (minute + 1) * 60000;
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((nextMinuteMs - nowMs) / 1000)) };
      }
    }

    // Prune old entries to prevent unbounded growth.
    if (Object.keys(bucket).length > PUBLIC_IP_RATE_MAX_KEYS) {
      const minMinute = minute - PUBLIC_IP_RATE_PRUNE_AFTER_MIN;
      for (const [k, v] of Object.entries(bucket)) {
        if (!v || v.minute < minMinute) {
          delete bucket[k];
        }
      }
      if (Object.keys(bucket).length > PUBLIC_IP_RATE_MAX_KEYS) {
        // Still over cap (a same-window flood): evict oldest-minute entries
        // first instead of wiping the whole bucket. A blanket reset would
        // hand attackers a free counter reset and strip the current minute's
        // honest clients — the eviction keeps recent quota state intact.
        let excess = Object.keys(bucket).length - PUBLIC_IP_RATE_MAX_KEYS;
        const keysOldestFirst = Object.entries(bucket)
          .sort((a, b) => (a[1]?.minute ?? 0) - (b[1]?.minute ?? 0))
          .map(([k]) => k);
        for (const k of keysOldestFirst) {
          if (excess <= 0) break;
          delete bucket[k];
          excess -= 1;
        }
      }
    }

    return { allowed: true };
  }

  private isAuthorizedAdmin(request: Request): boolean {
    const header = request.headers.get("X-Admin-Secret") || "";
    const expected = this.env.DO_SHARED_SECRET;
    if (!expected) return false;
    return timingSafeStringEqual(header, expected);
  }

  // ---------------------------------------------------------------------------
  // Core fetch router
  // ---------------------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded();

    // Quota guard counts EVERY request to this singleton (not just /track) so
    // the emergency cutoff lands before Cloudflare's account-level wall.
    this.ensureRequestDay();
    this.d.doRequestsToday += 1;

    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/track" && request.method === "POST") {
      return this.handleTrack(request);
    }

    if (pathname === "/stats" && request.method === "GET") {
      return this.handleStats();
    }

    if (pathname === "/config" && request.method === "GET") {
      return this.handleConfig();
    }

    if (pathname === "/health" && request.method === "GET") {
      return this.handleHealth();
    }

    if (pathname === "/pipeline-health" && request.method === "GET") {
      return this.handlePipelineHealth(request);
    }

    // Live stats websocket (dashboard "Go live" toggle). The worker has
    // already passed the admin session check; the secret header below is the
    // session-injected credential. Hibernation API: the DO does not stay
    // resident for open sockets, and the client sends nothing after connect.
    if (pathname === "/admin/live" && request.method === "GET") {
      if (!this.isAuthorizedAdmin(request)) {
        return json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      return this.handleLiveSocket(request);
    }

    if (pathname === "/admin/storage-export" && request.method === "GET") {
      if (!this.isAuthorizedAdmin(request)) {
        return json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      return this.handleAdminStorageExport(request);
    }

    if (pathname === "/debug/flush" && request.method === "POST") {
      // Require admin auth for debug endpoints
      if (!this.isAuthorizedAdmin(request)) {
        return json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      return this.handleDebugFlush(request);
    }

    if (pathname === "/debug/reset" && request.method === "POST") {
      // Require admin auth for debug endpoints
      if (!this.isAuthorizedAdmin(request)) {
        return json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      return this.handleDebugReset(request);
    }

    if (pathname === "/admin/force-flush" && request.method === "POST") {
      return this.handleAdminForceFlush(request);
    }

    if (pathname === "/admin/cut-power" && request.method === "POST") {
      return this.handleAdminCutPower(request);
    }

    if (pathname === "/admin/restore-power" && request.method === "POST") {
      return this.handleAdminRestorePower(request);
    }

    // Admin endpoint to update remote config (batchSize, maxDailyRequests, etc.)
    if (pathname === "/admin/update-config" && request.method === "POST") {
      return this.handleAdminUpdateConfig(request);
    }

    if (pathname === "/admin/full-sync" && request.method === "POST") {
      return this.handleAdminFullSync(request);
    }

    if (pathname === "/admin/website/status" && request.method === "GET") {
      return this.handleAdminWebsiteStatus(request);
    }

    if (pathname === "/admin/website/error-rollup" && request.method === "GET") {
      return this.handleAdminErrorRollup(request);
    }

    if (pathname === "/admin/website/flush-now" && request.method === "POST") {
      return this.handleAdminWebsiteFlushNow(request);
    }

    if (pathname === "/admin/website/replay-dlq" && request.method === "POST") {
      return this.handleAdminWebsiteReplayDLQ(request);
    }

    if (pathname === "/admin/website/override" && request.method === "POST") {
      return this.handleAdminWebsiteOverride(request);
    }

    if (pathname === "/admin/website/refresh-toggle" && request.method === "POST") {
      return this.handleAdminWebsiteRefreshToggle(request);
    }

    // Public Changelog
    if (pathname === "/changelog" && request.method === "GET") {
      return this.handleGetChangelog();
    }

    if (pathname === "/public/site-metrics" && request.method === "GET") {
      return this.handlePublicSiteMetrics();
    }

    if (pathname === "/api/public/website/events" && request.method === "POST") {
      return this.handlePublicWebsiteEvents(request);
    }

    if (pathname === "/api/public/website/uninstall" && request.method === "POST") {
      return this.handlePublicUninstallSubmit(request);
    }
    if (pathname === "/api/public/website/uninstall" && request.method === "GET") {
      return this.handlePublicUninstallStats();
    }

    // Admin Changelog Update
    if (pathname === "/admin/changelog" && request.method === "POST") {
      return this.handleAdminUpdateChangelog(request);
    }
    if (pathname === "/admin/changelog" && request.method === "GET") {
      return this.handleAdminGetChangelogState(request);
    }
    if (pathname === "/admin/changelog/parse" && request.method === "POST") {
      return this.handleAdminParseChangelog(request);
    }
    if (pathname === "/admin/changelog/history" && request.method === "GET") {
      return this.handleAdminChangelogHistory(request);
    }
    if (pathname === "/admin/changelog/rules" && request.method === "POST") {
      return this.handleAdminSaveChangelogRules(request);
    }
    if (pathname === "/admin/changelog/draft" && request.method === "POST") {
      return this.handleAdminSaveChangelogDraft(request);
    }
    if (pathname === "/admin/changelog/publish" && request.method === "POST") {
      return this.handleAdminPublishChangelogDraft(request);
    }
    if (pathname === "/admin/changelog/mode" && request.method === "POST") {
      return this.handleAdminSetChangelogMode(request);
    }
    if (pathname === "/admin/changelog/sync-now" && request.method === "POST") {
      return this.handleAdminSyncChangelogNow(request);
    }

    // Login rate limiting - used by worker to check/record attempts
    if (pathname === "/auth/login-attempt" && request.method === "POST") {
      return this.handleLoginAttempt(request);
    }
    if (pathname === "/auth/session-binding-mismatch" && request.method === "POST") {
      return this.handleSessionBindingMismatch(request);
    }

    // License rate limiting - used by worker before serving validate/activate
    if (pathname === "/license/rate-check" && request.method === "POST") {
      return this.handleLicenseRateCheck(request);
    }

    // IP Allowlist check - used by worker before login
    if (pathname === "/auth/check-ip-allowlist" && request.method === "POST") {
      return this.handleCheckIpAllowlist(request);
    }

    // Admin IP Allowlist management
    if (pathname === "/admin/ip-allowlist" && request.method === "POST") {
      return this.handleAdminIpAllowlist(request);
    }
    if (pathname === "/admin/ip-allowlist" && request.method === "GET") {
      return this.handleGetIpAllowlist(request);
    }

    return new Response("Not found (DO)", { status: 404 });
  }

  // ---------------------------------------------------------------------------
  // Alarms for retry / backoff AND scheduled daily flush
  // ---------------------------------------------------------------------------

  async alarm(): Promise<void> {
    await this.ensureLoaded();
    const now = Date.now();
    this.ensureRequestDay();

    // Flush extension buffered events once daily at 00:15 UTC — shortly after
    // the free-plan request quota resets at midnight, so the flush does not
    // run into error 1027 on heavy-traffic days. CATCH-UP: a delayed alarm
    // (Cloudflare may fire an alarm hours late after a DO eviction) must not
    // skip the whole day, so any alarm on a day whose flush has not happened
    // yet also flushes.
    const currentHour = new Date().getUTCHours();
    const lastFlushDay =
      this.d.lastFlushAt != null
        ? new Date(this.d.lastFlushAt).toISOString().slice(0, 10)
        : null;
    const todayUtc = new Date(now).toISOString().slice(0, 10);
    const dailyFlushDue =
      currentHour === 0 || (lastFlushDay != null && lastFlushDay !== todayUtc);
    if ((this.d.buffer.length > 0 || this.d.pendingBatches.length > 0) && dailyFlushDue) {
      logEvent("info", "alarm_daily_flush", {
        bufferedEvents: this.d.buffer.length,
        pendingBatches: this.d.pendingBatches.length,
        catchUp: currentHour !== 0,
      });
      await this.flushBufferToArchive(true);
    }

    // Flush website telemetry queue once daily at 00:15 UTC (same catch-up).
    if (this.d.websiteTelemetryQueue.length > 0 && dailyFlushDue) {
      await this.flushWebsiteTelemetryQueue({
        force: true,
        trigger: "daily_alarm",
        maxBatches: 300,
      });
    }

    // Bound the archive: delete rows older than the retention window so D1
    // storage stays flat. Best-effort; shares the alarm's daily cadence.
    if (this.env.SITE_CACHE_DB && dailyFlushDue) {
      this.state.waitUntil(
        pruneArchive(this.env.SITE_CACHE_DB, REQUEST_HISTORY_DAYS).catch(() => {}),
      );
    }

    // Add the new archive batches to the daily history. The first run fills
    // the past. Best-effort: the next day takes what this one missed.
    if (this.env.SITE_CACHE_DB && dailyFlushDue) {
      await updateDailyHistory(this.env.SITE_CACHE_DB, now).catch((error: unknown) => {
        logEvent("warn", "daily_history_failed", { error: String(error).slice(0, 200) });
      });
    }

    // Schedule next daily alarm
    await this.scheduleNextMidnightAlarm();

    const changelogSync = this.getChangelogSyncState();
    if (changelogSync.applyMode === "auto_github" && changelogSync.autoSyncEnabled) {
      let syncTouchedState = false;
      const syncDueAt = changelogSync.nextAutoSyncAt || 0;
      if (syncDueAt <= 0 || now >= syncDueAt) {
        const syncResult = await this.applyAutoGithubSync({
          now,
          actor: "alarm",
          source: "alarm",
        });
        syncTouchedState = true;
        if (!syncResult.ok) {
          logEvent("warn", "changelog_auto_sync_failed", {
            error: syncResult.error || "sync_failed",
          });
        }
      }
      const alarmDirty = await this.ensureChangelogAutoSyncAlarm(now);
      if (syncTouchedState || alarmDirty) {
        await this.persist();
      }
    }

    // Retry failed extension archive flushes.
    if (this.d.retryState && this.d.retryState.nextRetryAt && now >= this.d.retryState.nextRetryAt) {
      await this.flushBufferToArchive(false);
    }

    // Retry failed website telemetry batches.
    const websiteHead = this.d.websiteTelemetryQueue[0];
    if (
      websiteHead &&
      websiteHead.nextRetryAtUtc &&
      now >= websiteHead.nextRetryAtUtc
    ) {
      await this.flushWebsiteTelemetryQueue({
        force: false,
        trigger: "retry_alarm",
        maxBatches: 100,
      });
    }

    // 7d1o: an earlier unrelated alarm (changelog sync, midnight catch-up)
    // consumes the DO's single alarm slot, and the midnight re-arm above is
    // the only writer left when this alarm ends. A retry already recorded
    // with a future due-time would then slip to the midnight catch-up,
    // delaying flushed data by up to ~24h. Re-arm the earliest still-future
    // retry due-time across both queues (scheduleAlarmAtEarliest keeps any
    // even-earlier alarm that a late writer raced in).
    const pendingRetryDueAt: number[] = [];
    if (this.d.retryState?.nextRetryAt && this.d.retryState.nextRetryAt > now) {
      pendingRetryDueAt.push(this.d.retryState.nextRetryAt);
    }
    for (const batch of this.d.websiteTelemetryQueue) {
      if (batch.nextRetryAtUtc && batch.nextRetryAtUtc > now) {
        pendingRetryDueAt.push(batch.nextRetryAtUtc);
      }
    }
    if (pendingRetryDueAt.length > 0) {
      await this.scheduleAlarmAtEarliest(Math.min(...pendingRetryDueAt));
    }

    const health = this.buildPipelineHealthPayload(now);
    this.state.waitUntil(this.notifyHealthIfNeeded(health).catch(() => {}));
  }

  private nextDailyFlushAt(): number {
    const now = Date.now();
    const next = new Date(now);
    next.setUTCHours(0, 15, 0, 0);
    if (next.getTime() <= now) {
      next.setUTCDate(next.getUTCDate() + 1);
    }
    return next.getTime();
  }

  /**
   * Schedule an alarm for the next 00:15 UTC daily flush — shortly after the
   * free-plan request quota resets at midnight, so the flush lands in a fresh
   * quota window instead of the always-exhausted 23:00 one.
   * Called after each alarm to ensure continuous scheduling.
   */
  private async scheduleNextMidnightAlarm(): Promise<void> {
    const alarmTime = this.nextDailyFlushAt();

    // Only set if no alarm is scheduled, if this is earlier, or if the stored
    // alarm is already in the past (fired or missed) — a stale past alarm must
    // never block re-arming, or the flush pipeline deadlocks forever.
    const currentAlarm = await this.state.storage.getAlarm();
    if (!currentAlarm || currentAlarm < Date.now() || currentAlarm > alarmTime) {
      await this.state.storage.setAlarm(alarmTime);
      logEvent("info", "alarm_scheduled_next_daily_flush", { at: new Date(alarmTime).toISOString() });
    }
  }

  private buildWebsiteTelemetryBatchID(now: number): string {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `ws-${now}-${crypto.randomUUID()}`;
      }
    } catch {
      // Fallback handled below.
    }
    return `ws-${now}-${generateSecureRandomString(10)}`;
  }

  private buildWebsiteTelemetryCorrelationID(now: number): string {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `wscorr-${now}-${crypto.randomUUID()}`;
      }
    } catch {
      // Fallback handled below.
    }
    return `wscorr-${now}-${generateSecureRandomString(10)}`;
  }

  private appendWebsiteTelemetrySeenEventIDs(eventIDs: string[]): void {
    if (!Array.isArray(eventIDs) || eventIDs.length === 0) return;
    this.d.websiteTelemetrySeenEventIds.push(...eventIDs);
    if (this.d.websiteTelemetrySeenEventIds.length > WEBSITE_TELEMETRY_MAX_DEDUPE_IDS) {
      this.d.websiteTelemetrySeenEventIds = this.d.websiteTelemetrySeenEventIds.slice(
        this.d.websiteTelemetrySeenEventIds.length - WEBSITE_TELEMETRY_MAX_DEDUPE_IDS,
      );
    }
  }

  private nextWebsiteTelemetryRetryAt(attempt: number): number {
    const safeAttempt = Math.max(1, Math.floor(attempt));
    const base = Math.min(
      WEBSITE_TELEMETRY_RETRY_MAX_MS,
      WEBSITE_TELEMETRY_RETRY_BASE_MS * Math.pow(2, safeAttempt - 1),
    );
    const jitter = Math.floor(base * (secureRandom() * 0.35));
    return Date.now() + base + jitter;
  }

  private async scheduleAlarmAtEarliest(targetAt: number): Promise<void> {
    const requestedAt = clampInt(targetAt, 1, Number.MAX_SAFE_INTEGER, 0);
    if (requestedAt <= 0) return;
    // The daily flush alarm is never later than this, and alarm() arms the
    // other deadlines again, so one write covers both schedules.
    const safeTarget = Math.min(requestedAt, this.nextDailyFlushAt());
    const currentAlarm = await this.state.storage.getAlarm();
    // A stored alarm in the past is stale (missed while the DO was evicted),
    // not an "earlier deadline": keeping it would block the new target here,
    // and scheduleNextMidnightAlarm would then replace it wholesale, delaying
    // whichever schedule the stale alarm stood for (bd v68u review: changelog
    // auto-sync could slip by up to a day). Treat stale as unset.
    if (!currentAlarm || currentAlarm < Date.now() || currentAlarm > safeTarget) {
      await this.state.storage.setAlarm(safeTarget);
    }
  }

  private moveWebsiteTelemetryBatchToDeadLetter(
    batch: WebsiteTelemetryQueuedBatch,
    errorMessage: string,
  ): void {
    const normalizedError = trimAndLimitString(errorMessage, 280) || "unknown_error";
    const deadLetterBatch: WebsiteTelemetryQueuedBatch = {
      ...batch,
      lastError: normalizedError,
      nextRetryAtUtc: null,
    };
    this.d.websiteTelemetryDeadLetter.push(deadLetterBatch);
    if (this.d.websiteTelemetryDeadLetter.length > WEBSITE_TELEMETRY_MAX_DLQ_BATCHES) {
      this.d.websiteTelemetryDeadLetter = this.d.websiteTelemetryDeadLetter.slice(
        this.d.websiteTelemetryDeadLetter.length - WEBSITE_TELEMETRY_MAX_DLQ_BATCHES,
      );
    }
  }

  private async flushWebsiteTelemetryQueue(options: {
    force: boolean;
    trigger: string;
    maxBatches?: number;
  }): Promise<{
    ok: boolean;
    processedBatches: number;
    sentEvents: number;
    deadLetteredBatches: number;
    remainingQueue: number;
    remainingDeadLetter: number;
    error?: string;
  }> {
    const maxBatches = clampInt(options.maxBatches, 1, 1000, 100);
    const now = Date.now();
    let processedBatches = 0;
    let sentEvents = 0;
    let deadLetteredBatches = 0;
    let lastError: string | undefined;

    if (this.d.websiteTelemetryQueue.length === 0) {
      return {
        ok: true,
        processedBatches,
        sentEvents,
        deadLetteredBatches,
        remainingQueue: 0,
        remainingDeadLetter: this.d.websiteTelemetryDeadLetter.length,
      };
    }

    // Archive target: batches persist to D1 (edge-local); no external upstream.
    const archiveDb = this.env.SITE_CACHE_DB ?? null;
    if (!archiveDb) {
      const msg = "SITE_CACHE_DB is not configured";
      this.d.websiteTelemetryLastError = msg;
      const head = this.d.websiteTelemetryQueue[0];
      if (head) {
        head.attempt = Math.max(1, head.attempt + 1);
        if (head.attempt >= WEBSITE_TELEMETRY_MAX_RETRY_ATTEMPTS) {
          this.moveWebsiteTelemetryBatchToDeadLetter(head, msg);
          this.d.websiteTelemetryQueue.shift();
          deadLetteredBatches += 1;
        } else {
          head.lastError = msg;
          head.nextRetryAtUtc = this.nextWebsiteTelemetryRetryAt(head.attempt);
          await this.scheduleAlarmAtEarliest(head.nextRetryAtUtc);
        }
      }
      await this.scheduleNextMidnightAlarm();
      await this.persist();
      return {
        ok: false,
        processedBatches,
        sentEvents,
        deadLetteredBatches,
        remainingQueue: this.d.websiteTelemetryQueue.length,
        remainingDeadLetter: this.d.websiteTelemetryDeadLetter.length,
        error: msg,
      };
    }

    while (this.d.websiteTelemetryQueue.length > 0 && processedBatches < maxBatches) {
      const batch = this.d.websiteTelemetryQueue[0];
      if (!batch) break;

      if (!options.force && batch.nextRetryAtUtc && now < batch.nextRetryAtUtc) {
        break;
      }

      const attempt = Math.max(1, batch.attempt + 1);
      const payloadBase: WebsiteEventsBatchRequest = {
        schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
        batchId: batch.batchId,
        generatedAtUtc: batch.generatedAtUtc,
        attempt,
        sessionId: batch.sessionId,
        pagePath: batch.pagePath,
        events: batch.events,
        expectedEventCount: batch.events.length,
      };
      const checksum = await computeWebsiteEventsBatchChecksum({
        batchId: payloadBase.batchId,
        generatedAtUtc: payloadBase.generatedAtUtc,
        sessionId: payloadBase.sessionId,
        pagePath: payloadBase.pagePath,
        events: payloadBase.events,
      });
      const payload: WebsiteEventsBatchRequest = checksum
        ? { ...payloadBase, batchChecksum: checksum }
        : payloadBase;

      this.d.websiteTelemetryLastBatchSentAt = Date.now();
      this.d.websiteTelemetryLastBatchID = batch.batchId;
      this.d.websiteTelemetryLastCorrelationID = batch.correlationId;

      logEvent("info", "website_telemetry_archive_attempt", {
        trigger: options.trigger,
        batchId: batch.batchId,
        correlationId: batch.correlationId,
        attempt,
        eventCount: batch.events.length,
      });

      try {
        const archiveResult = await archiveBatch(archiveDb, {
          batchId: batch.batchId,
          kind: "website-events",
          createdAtUtc: batch.generatedAtUtc,
          eventCount: batch.events.length,
          weightedCount: batch.events.length,
          payload: JSON.stringify(payload),
        });
        if (!archiveResult.ok) {
          throw new Error(archiveResult.error || "archive_write_failed");
        }

        if (this.oracleMirrorBaseUrl()) {
          const envelopeText = JSON.stringify(payload);
          this.state.waitUntil(
            this.forwardArchivedBatchToOracle(envelopeText, "website-events").catch(() => {}),
          );
        }

        this.d.websiteTelemetryQueue.shift();
        this.d.websiteTelemetryLastBatchAckAt = Date.now();
        this.d.websiteTelemetryLastError = null;
        sentEvents += batch.events.length;
        processedBatches += 1;
        continue;
      } catch (error) {
        const message = trimAndLimitString(String(error), 280) || "website_telemetry_archive_failed";
        batch.attempt = attempt;
        batch.lastError = message;
        this.d.websiteTelemetryLastError = message;
        lastError = message;

        if (batch.attempt >= WEBSITE_TELEMETRY_MAX_RETRY_ATTEMPTS) {
          this.moveWebsiteTelemetryBatchToDeadLetter(batch, message);
          this.d.websiteTelemetryQueue.shift();
          deadLetteredBatches += 1;
          processedBatches += 1;
          logEvent("warn", "website_telemetry_batch_dead_lettered", {
            trigger: options.trigger,
            batchId: batch.batchId,
            correlationId: batch.correlationId,
            attempt: batch.attempt,
          });
          continue;
        }

        batch.nextRetryAtUtc = this.nextWebsiteTelemetryRetryAt(batch.attempt);
        await this.scheduleAlarmAtEarliest(batch.nextRetryAtUtc);
        logEvent("warn", "website_telemetry_flush_retry_scheduled", {
          trigger: options.trigger,
          batchId: batch.batchId,
          correlationId: batch.correlationId,
          attempt: batch.attempt,
          nextRetryAtUtc: batch.nextRetryAtUtc,
        });
        break;
      }
    }

    const head = this.d.websiteTelemetryQueue[0];
    if (head?.nextRetryAtUtc) {
      await this.scheduleAlarmAtEarliest(head.nextRetryAtUtc);
    }
    await this.scheduleNextMidnightAlarm();
    await this.persist();

    return {
      ok: !lastError,
      processedBatches,
      sentEvents,
      deadLetteredBatches,
      remainingQueue: this.d.websiteTelemetryQueue.length,
      remainingDeadLetter: this.d.websiteTelemetryDeadLetter.length,
      ...(lastError ? { error: lastError } : {}),
    };
  }

  private async handlePublicWebsiteEvents(request: Request): Promise<Response> {
    const rate = this.checkWebsiteEventsRateLimit(this.getClientIp(request), Date.now());
    if (!rate.allowed) {
      return json(
        { ok: false, error: "rate_limited", retryAfterSec: rate.retryAfterSec ?? 60 },
        { status: 429, headers: { "retry-after": String(rate.retryAfterSec ?? 60) } },
      );
    }

    const contentType = request.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return websiteEventsError(
        "invalid_content_type",
        "Content-Type must be application/json.",
        400,
        false,
      );
    }

    const bodyText = await request.text();
    if (!bodyText || bodyText.length > WEBSITE_EVENTS_BODY_LIMIT_BYTES) {
      return websiteEventsError(
        "payload_too_large",
        `Request body must be <= ${WEBSITE_EVENTS_BODY_LIMIT_BYTES} bytes.`,
        413,
        false,
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(bodyText) as unknown;
    } catch {
      return websiteEventsError("invalid_json", "Request body must be valid JSON.", 400, false);
    }

    const validation = parseWebsiteEventsRequest(parsedBody);
    if (!validation.ok) {
      return validation.response;
    }
    const payload = validation.value;
    if (this.d.websiteTelemetryQueue.length >= WEBSITE_TELEMETRY_MAX_QUEUE_BATCHES) {
      return websiteEventsError(
        "upstream_unavailable",
        "Telemetry queue is full. Please retry shortly.",
        503,
        true,
      );
    }

    const knownIDs = new Set(this.d.websiteTelemetrySeenEventIds);
    const payloadSeenIDs = new Set<string>();
    const acceptedEvents: WebsiteEventPayload[] = [];
    let rejectedCount = 0;
    for (const event of payload.events) {
      if (payloadSeenIDs.has(event.eventId) || knownIDs.has(event.eventId)) {
        rejectedCount += 1;
        continue;
      }
      payloadSeenIDs.add(event.eventId);
      acceptedEvents.push({
        ...event,
        tsUtc: event.tsUtc && event.tsUtc > 0 ? Math.floor(event.tsUtc) : Date.now(),
      });
    }

    if (acceptedEvents.length === 0) {
      return json(
        {
          ok: true,
          schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
          generatedAt: Date.now(),
          acceptedCount: 0,
          rejectedCount,
        },
        { status: 200 },
      );
    }

    const now = Date.now();
    const batchId = this.buildWebsiteTelemetryBatchID(now);
    const correlationId = this.buildWebsiteTelemetryCorrelationID(now);
    const queuedBatch: WebsiteTelemetryQueuedBatch = {
      schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
      batchId,
      correlationId,
      generatedAtUtc: now,
      sessionId: sanitizeWebsiteTelemetrySessionID(payload.sessionId),
      pagePath: sanitizeWebsiteTelemetryPagePath(payload.pagePath),
      events: acceptedEvents,
      attempt: 0,
      nextRetryAtUtc: null,
      lastError: null,
    };
    this.d.websiteTelemetryQueue.push(queuedBatch);
    this.appendWebsiteTelemetrySeenEventIDs(acceptedEvents.map((event) => event.eventId));
    this.d.websiteTelemetryLastBatchCreatedAt = now;
    this.d.websiteTelemetryLastBatchID = batchId;
    this.d.websiteTelemetryLastCorrelationID = correlationId;
    await this.scheduleNextMidnightAlarm();
    await this.persist();

    return json(
      {
        ok: true,
        schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
        generatedAt: now,
        acceptedCount: acceptedEvents.length,
        rejectedCount,
      },
      { status: 200 },
    );
  }

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  private async handleTrack(request: Request): Promise<Response> {
    // Update daily request counters (for dashboard monitoring only)
    this.ensureRequestDay();
    const today = this.d.reqCountDate || todayUtcDate();
    const nextReqCount = (this.d.reqDailyCounts[today] ?? this.d.reqCountToday ?? 0) + 1;
    this.d.reqCountToday = nextReqCount;
    this.d.reqDailyCounts[today] = nextReqCount;

    const now = Date.now();
    const clientIp = this.getClientIp(request);

    const rate = this.checkTrackRateLimit(clientIp, now);
    if (!rate.allowed) {
      // Not persisted here: a flood of rejected requests must not cost rows.
      this.recordFailure("track_ingest", "rate_limited", `ip=${clientIp}`, 1, now);
      return json(
        { ok: false, error: "rate_limited", retryAfterSec: rate.retryAfterSec ?? 60 },
        { status: 429 },
      );
    }

    // --- Country from CF header ---
    const countryHeader =
      request.headers.get("CF-IPCountry") ||
      request.headers.get("X-Geo-Country");
    const countryFromRequest =
      countryHeader && countryHeader.length > 0 && countryHeader !== "XX"
        ? countryHeader
        : undefined;

    // =========================================================================
    // LAYER 1: PAYLOAD VALIDATION
    // =========================================================================
    const MAX_TRACK_BODY_BYTES = 5 * 1024 * 1024; // 5MB hard limit before parsing
    const parsedBody = await readJsonBody<{ events?: StoredEvent[]; clientBatchId?: string }>(
      request,
      MAX_TRACK_BODY_BYTES,
    );
    if (!parsedBody.ok) {
      if (parsedBody.error === "body_too_large") {
        logEvent("warn", "track_body_too_large", { size: parsedBody.size ?? -1, maxBytes: MAX_TRACK_BODY_BYTES });
        this.recordFailure("track_ingest", "body_too_large", `size=${parsedBody.size ?? -1}`, 1, now);
        await this.persist();
        return json(
          { ok: false, error: "body_too_large", maxBytes: MAX_TRACK_BODY_BYTES },
          { status: 413 },
        );
      }
      logEvent("warn", "track_invalid_json");
      this.recordFailure("track_ingest", "invalid_json", "track payload json parse failed", 1, now);
      await this.persist();
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
    const body = parsedBody.value as Record<string, unknown>;

    // 1.9.0: DORMANT download-count reports ride /track with a distinct
    // shape (installId + lifetimeCount, no events array). Everything below
    // assumes an events array, so branch before event validation.
    if (
      isPlainObject(body) &&
      !Array.isArray(body.events) &&
      typeof body.installId === "string" &&
      typeof body.lifetimeCount === "number"
    ) {
      // Country rides server-side: the worker copied request.cf.country into
      // the CF-IPCountry header; the client has no say in it.
      return this.handleDownloadCountReport(body, countryFromRequest);
    }

    if (!isPlainObject(body) || !Array.isArray(body.events)) {
      logEvent("warn", "track_invalid_payload");
      this.recordFailure("track_ingest", "invalid_payload", "missing events array", 1, now);
      await this.persist();
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }

    const events = body.events;
    const clientBatchId =
      typeof body.clientBatchId === "string" && body.clientBatchId.length <= 200
        ? body.clientBatchId
        : undefined;
    if (events.length === 0) {
      await this.persist();
      return json(
        {
          ok: true,
          accepted: 0,
          clientBatchId,
          ackId: generateAckId(),
          receivedAt: now,
        },
        { status: 202 },
      );
    }

    for (const ev of events) {
      if (!isPlainObject(ev)) {
        logEvent("warn", "track_invalid_event_payload");
        this.recordFailure("track_ingest", "invalid_event_payload", "event must be object", 1, now);
        await this.persist();
        return json({ ok: false, error: "invalid_event_payload" }, { status: 400 });
      }
    }

    // Allow large batches to support next-day consolidation (extension sends all pending at once)
    const MAX_EVENTS_PER_REQUEST = this.d.configMaxEventsPerRequest || 5000;
    const MAX_BUFFER_SIZE = this.d.configMaxBufferSize || 50_000;

    if (events.length > MAX_EVENTS_PER_REQUEST) {
      logEvent("warn", "track_too_many_events", { count: events.length, max: MAX_EVENTS_PER_REQUEST });
      this.recordFailure(
        "track_ingest",
        "too_many_events",
        `count=${events.length},max=${MAX_EVENTS_PER_REQUEST}`,
        events.length,
        now,
      );
      await this.persist();
      return json(
        { ok: false, error: "too_many_events", max: MAX_EVENTS_PER_REQUEST, message: `Max ${MAX_EVENTS_PER_REQUEST} events per request.` },
        { status: 400 }
      );
    }

    // =========================================================================
    // LAYER 2: EVENT SIZE VALIDATION (Prevent memory exhaustion via oversized payloads)
    // =========================================================================
    const MAX_EVENT_SIZE_BYTES = 10 * 1024; // 10KB per event
    const encoder = new TextEncoder();
    for (const ev of events) {
      try {
        const eventSize = encoder.encode(JSON.stringify(ev)).length;
        if (eventSize > MAX_EVENT_SIZE_BYTES) {
          this.recordFailure("track_ingest", "event_too_large", `max=${MAX_EVENT_SIZE_BYTES}`, 1, now);
          await this.persist();
          return json(
            { ok: false, error: "event_too_large", maxBytes: MAX_EVENT_SIZE_BYTES },
            { status: 400 }
          );
        }
      } catch {
        this.recordFailure("track_ingest", "invalid_event_structure", "failed to stringify event", 1, now);
        await this.persist();
        return json(
          { ok: false, error: "invalid_event_structure" },
          { status: 400 }
        );
      }
    }

    if (this.d.buffer.length + events.length > MAX_BUFFER_SIZE) {
      logEvent("warn", "track_buffer_full", { bufferSize: this.d.buffer.length, incoming: events.length, max: MAX_BUFFER_SIZE });
      this.recordFailure(
        "track_ingest",
        "buffer_full",
        `buffer=${this.d.buffer.length},incoming=${events.length},max=${MAX_BUFFER_SIZE}`,
        events.length,
        now,
      );
      await this.persist();
      return json(
        { ok: false, error: "buffer_full", bufferSize: this.d.buffer.length },
        { status: 503 }
      );
    }

    // =========================================================================
    // LAYER 3: ROBUST IDEMPOTENCY (Set-based O(1) lookup + timestamp validation)
    // =========================================================================
    // const MAX_PROCESSED_IDS = 5000;
    const MAX_FUTURE_DRIFT_MS = 7 * 24 * 60 * 60 * 1000; // used for clamping, not rejection

    // Use Set for O(1) lookup
    const processedSet = new Set(this.d.processedIds);
    let acceptedCount = 0;
    let duplicateCount = 0;
    let invalidCount = 0;
    const acceptedIds: string[] = [];
    const duplicateIds: string[] = [];
    const invalidIds: string[] = [];
    const acceptedSeqs: Array<[string, number]> = [];
    const seqBefore = this.d.eventSeq;

    for (const ev of events) {
      // ----- VALIDATION: Event ID required -----
      const hasValidId =
        typeof ev.id === "string" && ev.id.length >= 6 && ev.id.length <= 200;
      if (!hasValidId) {
        if (this.d.configAllowLegacyEvents) {
          ev.id = generateEventId();
        } else {
          const weight = this.normalizeEventCount(ev.count);
          invalidCount += weight;
          if (typeof ev.id === "string") invalidIds.push(ev.id);
          continue;
        }
      }
      const eventId = typeof ev.id === "string" ? ev.id : undefined;
      if (!eventId) {
        const weight = this.normalizeEventCount(ev.count);
        invalidCount += weight;
        continue;
      }

      const eventCount = this.normalizeEventCount(ev.count);
      if (eventCount !== 1) {
        ev.count = eventCount;
        ev.rollup = true;
      }

      // ----- IDEMPOTENCY: Skip duplicates -----
      if (processedSet.has(eventId)) {
        duplicateCount += eventCount;
        duplicateIds.push(eventId);
        continue;
      }

      // Licence checks, router decisions and runtime errors are not
      // downloads. Confirm them, so that old versions empty their queue, and
      // store nothing.
      if (!isDownloadFileType(ev.file_type)) {
        acceptedCount += eventCount;
        acceptedIds.push(eventId);
        acceptedSeqs.push([eventId, this.d.eventSeq]);
        continue;
      }

      // ----- VALIDATION: Timestamp sanity -----
      if (typeof ev.timestamp !== "number" || !Number.isFinite(ev.timestamp)) {
        ev.timestamp = now;
      }
      if (ev.timestamp > now + MAX_FUTURE_DRIFT_MS) {
        ev.timestamp = now;
      }

      // ----- VALIDATION: Required fields -----
      if (!ev.status || (ev.status !== "success" && ev.status !== "fail" && ev.status !== "cancelled")) {
        invalidCount += eventCount;
        invalidIds.push(eventId);
        continue;
      }

      // Add to processed set and array
      processedSet.add(eventId);
      this.d.processedIds.push(eventId);

      this.d.eventSeq += 1;
      ev.seq = this.d.eventSeq;

      // Hydrate country from CF geo if missing
      if (!ev.country && countryFromRequest) {
        ev.country = countryFromRequest;
      }

      // Sanitize high-cardinality fields to prevent unbounded growth
      ev.file_type = sanitizeString(ev.file_type, 24, FIELD_PATTERNS.generic);
      ev.browser = sanitizeString(ev.browser, 24, FIELD_PATTERNS.generic);
      ev.os = sanitizeString(ev.os, 24, FIELD_PATTERNS.generic);
      ev.language = sanitizeString(ev.language, 10, FIELD_PATTERNS.language);
      ev.ext_version = sanitizeString(ev.ext_version, 32, FIELD_PATTERNS.generic, "0.0.0");
      if (ev.error_type) {
        ev.error_type = sanitizeString(ev.error_type, 32, FIELD_PATTERNS.generic);
      }
      if (ev.source) {
        ev.source = sanitizeString(ev.source, 32, FIELD_PATTERNS.generic);
      }
      if (ev.country) {
        ev.country = sanitizeString(ev.country, 2, FIELD_PATTERNS.language);
      }
      // 1ef6.2: use-case context — alias camelCase to snake_case, sanitize.
      const rawAny = ev as Record<string, unknown>;
      if (typeof rawAny.pageType === "string" && rawAny.pageType) {
        ev.page_type = sanitizeString(rawAny.pageType, 20, FIELD_PATTERNS.generic);
      }
      if (typeof rawAny.engineMode === "string" && rawAny.engineMode) {
        ev.engine_mode = sanitizeString(rawAny.engineMode, 12, FIELD_PATTERNS.generic);
      }
      if (typeof rawAny.strategy === "string" && rawAny.strategy) {
        ev.strategy = sanitizeString(rawAny.strategy, 16, FIELD_PATTERNS.generic);
      }
      delete rawAny.pageType;
      delete rawAny.engineMode;
      // NB: strategy is its own snake_case name — nothing to delete.

      // Review 2026-11-03: a client can submit the snake_case fields
      // directly, skipping the alias block. Sanitize the persisted fields
      // unconditionally — over-length or off-pattern values fall back to
      // "unknown" (sanitizeString), so the rollup key stays bounded and
      // well-formed.
      if (ev.page_type) {
        ev.page_type = sanitizeString(ev.page_type, 20, FIELD_PATTERNS.generic);
      }
      if (ev.engine_mode) {
        ev.engine_mode = sanitizeString(ev.engine_mode, 12, FIELD_PATTERNS.generic);
      }
      if (ev.strategy) {
        ev.strategy = sanitizeString(ev.strategy, 16, FIELD_PATTERNS.generic);
      }

      // PRIVACY: Never persist IPs. Strip any client-provided ip_address.
      delete ev.ip_address;

      if (ev.status === "fail") {
        this.recordErrorRollup(ev, now);
      }

      // SEC-101 (rescan 2026-11-03): rebuild from the field whitelist —
      // unknown wire keys never reach the buffer, the D1 archive, or the
      // backup lane.
      this.d.buffer.push(
        rebuildWhitelistedTrackEvent(ev as Record<string, unknown>) as typeof ev,
      );
      this.d.totalEvents += eventCount;
      acceptedCount += eventCount;
      acceptedIds.push(eventId);
      acceptedSeqs.push([eventId, ev.seq]);
      
      // totalDownloads = all download attempts (success + fail).
      this.d.totalDownloads += eventCount;
      if (ev.status === "success") {
        this.d.totalSuccess += eventCount;
      } else if (ev.status === "cancelled") {
        this.d.totalCancelled += eventCount;
      } else {
        this.d.totalFail += eventCount;
      }

      this.d.pendingEvents += eventCount;
      this.d.lastEventAt = ev.timestamp ?? Date.now();

      // Update counters
      const c = this.d.counters;
      c.byStatus[ev.status] = (c.byStatus[ev.status] || 0) + eventCount;

      const type = (ev.file_type || "unknown").toLowerCase();
      c.byType[type] = (c.byType[type] || 0) + eventCount;

      const browser = (ev.browser || "unknown").toLowerCase();
      c.byBrowser[browser] = (c.byBrowser[browser] || 0) + eventCount;

      const os = (ev.os || "unknown").toLowerCase();
      c.byOs[os] = (c.byOs[os] || 0) + eventCount;

      const extVersion = ev.ext_version;
      c.byExtVersion[extVersion] =
        (c.byExtVersion[extVersion] || 0) + eventCount;

      const lang = (ev.language || "unknown").toLowerCase();
      c.byLanguage[lang] = (c.byLanguage[lang] || 0) + eventCount;

      // --- CHANGED: use request geo as fallback before "unknown" ---
      const effectiveCountry = (
        ev.country ||
        countryFromRequest ||
        "unknown"
      ).toLowerCase();
      c.byCountry[effectiveCountry] =
        (c.byCountry[effectiveCountry] || 0) + eventCount;

      // NEW: error-type counter (only for fails)
      if (ev.status === "fail") {
        const errKey = (ev.error_type || "unknown").toLowerCase();
        c.byErrorType[errKey] = (c.byErrorType[errKey] || 0) + eventCount;
      }

      // 0h4d.1.10: successful downloads bucketed by download-level retries
      // ("0" first attempt / "1" / "2" / "3+"); the reliability metric joins
      // this with totalSuccess/totalFail for the rates.
      if (ev.status === "success") {
        const rawRetries = Number((ev as { download_retries?: unknown }).download_retries);
        const retries = Number.isFinite(rawRetries)
          ? Math.max(0, Math.min(99, Math.floor(rawRetries)))
          : 0;
        const retryBucket = retries >= 3 ? "3+" : String(retries);
        c.successByRetries[retryBucket] = (c.successByRetries[retryBucket] || 0) + eventCount;
      }
    }

    // =========================================================================
    // CLEANUP - Trim processedIds to prevent unbounded growth
    // =========================================================================
    const MAX_PROCESSED_IDS_TRIM = 5000;
    if (this.d.processedIds.length > MAX_PROCESSED_IDS_TRIM) {
      // Keep newest IDs (from end)
      this.d.processedIds = this.d.processedIds.slice(-MAX_PROCESSED_IDS_TRIM);
    }

    if (invalidCount > 0) {
      this.recordFailure(
        "track_validation",
        "invalid_events_filtered",
        `invalid=${invalidCount}`,
        invalidCount,
        now,
      );
    }

    // A request that stored nothing costs no row write.
    if (this.d.eventSeq !== seqBefore || invalidCount > 0) {
      this.maybeCompactBuffer();
      await this.persist();
    }

    // Size-based flush to the archive
    const maxBatch =
      parseInt(this.env.MAX_BATCH_EVENTS || "10000", 10) || 10000;

    if (this.d.buffer.length >= maxBatch) {
      await this.flushBufferToArchive(false);
    }

    const acceptedSeqRange = acceptedSeqs.length
      ? {
          min: Math.min(...acceptedSeqs.map((entry) => entry[1])),
          max: Math.max(...acceptedSeqs.map((entry) => entry[1])),
        }
      : null;

    return json({ 
      ok: true, 
      accepted: acceptedCount,
      duplicates: duplicateCount,
      invalid: invalidCount,
      acceptedIds,
      duplicateIds,
      invalidIds,
      acceptedSeqs,
      // The events are stored above, so tell the client to drop them now. The
      // archive mark moves once a day and left every queue full, which made
      // each extension wake post again.
      committedSeq: this.d.eventSeq,
      acceptedSeqRange,
      clientBatchId,
      ackId: generateAckId(),
      receivedAt: now,
    }, { status: 202 });
  }

  private computeNextPublicMetricsRefreshAt(now: number): number {
    const sortedHours = [...PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC].sort((a, b) => a - b);
    const current = new Date(now);
    for (const hour of sortedHours) {
      const candidate = new Date(current);
      candidate.setUTCHours(hour, 0, 0, 0);
      if (candidate.getTime() > now) {
        return candidate.getTime();
      }
    }

    const nextDay = new Date(current);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    nextDay.setUTCHours(sortedHours[0], 0, 0, 0);
    return nextDay.getTime();
  }

  private buildPublicSiteMetricsSnapshot(now: number, slotKey: string): PublicSiteMetricsSnapshot {
    return {
      slotKey,
      snapshotAtUtc: now,
      // Public total: real downloads, or the sum of per-install lifetime counts when that is larger.
      downloads: clampInt(
        Math.max(
          this.d.totalDownloads + (PUBLIC_TOTAL_INCLUDES_LICENCE_CHECKS ? (this.d.legacyNonDownloadEvents ?? 0) : 0),
          computeDownloadCountAggregates(this.d.downloadCounts).total,
        ),
        0,
        Number.MAX_SAFE_INTEGER,
        0,
      ),
      countries: normalizeCountryCountsForPublicMap(this.d.counters?.byCountry),
    };
  }

  private shouldRefreshPublicSiteSnapshot(now: number, currentSlotKey: string): boolean {
    const snapshot = this.d.publicSiteMetricsSnapshot;
    if (!this.d.websitePublicSyncEnabled) {
      return !snapshot;
    }
    if (!snapshot) return true;

    const hour = currentUtcHour(now);
    const refreshHour = PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC.includes(hour as (typeof PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC)[number]);
    if (!refreshHour) {
      return false;
    }

    return snapshot.slotKey !== currentSlotKey;
  }

  private resolveEffectivePublicSiteSnapshot(baseSnapshot: PublicSiteMetricsSnapshot): PublicSiteMetricsSnapshot {
    if (!this.d.websiteOverrideEnabled) {
      return baseSnapshot;
    }
    return {
      slotKey: baseSnapshot.slotKey,
      snapshotAtUtc: baseSnapshot.snapshotAtUtc,
      downloads: clampInt(this.d.websiteOverrideDownloads, 0, Number.MAX_SAFE_INTEGER, 0),
      countries: normalizePublicSiteCountryList(this.d.websiteOverrideCountries),
    };
  }

  private async handlePublicSiteMetrics(): Promise<Response> {
    const now = Date.now();
    const slotKey = makeSlotKey(now);

    if (this.shouldRefreshPublicSiteSnapshot(now, slotKey)) {
      this.d.publicSiteMetricsSnapshot = this.buildPublicSiteMetricsSnapshot(now, slotKey);
      await this.persist();
    }

    const snapshot = this.d.publicSiteMetricsSnapshot ?? this.buildPublicSiteMetricsSnapshot(now, slotKey);
    const effectiveSnapshot = this.resolveEffectivePublicSiteSnapshot(snapshot);
    const activeHour = currentUtcHour(now);
    const isRefreshWindow = PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC.includes(activeHour as (typeof PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC)[number]);

    return json({
      ok: true,
      source: "cloudflare-worker",
      dataSource: this.d.websiteOverrideEnabled ? "override" : "snapshot",
      generatedAt: now,
      snapshotAtUtc: effectiveSnapshot.snapshotAtUtc,
      totals: {
        downloads: effectiveSnapshot.downloads,
        success: clampInt(this.d.totalSuccess, 0, Number.MAX_SAFE_INTEGER, 0),
        fail: clampInt(this.d.totalFail, 0, Number.MAX_SAFE_INTEGER, 0),
        cancelled: clampInt(this.d.totalCancelled, 0, Number.MAX_SAFE_INTEGER, 0),
        countries: effectiveSnapshot.countries.length,
      },
      // 0h4d.1.10: successful downloads by retry bucket — the reliability
      // metric's raw material (join with totals.success/fail for rates).
      successByRetries: Object.fromEntries(
        Object.entries(this.d.counters.successByRetries).map(([k, v]) => [
          k,
          clampInt(v, 0, Number.MAX_SAFE_INTEGER, 0),
        ]),
      ),
      countries: effectiveSnapshot.countries,
      schedule: {
        refreshHoursUtc: PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC,
        activeHourUtc: activeHour,
        isRefreshWindow,
        autoRefreshEnabled: this.d.websitePublicSyncEnabled,
        overrideEnabled: this.d.websiteOverrideEnabled,
        lastRefreshAtUtc: snapshot.snapshotAtUtc,
        nextRefreshAtUtc: this.computeNextPublicMetricsRefreshAt(now),
      },
    });
  }

  /**
   * Public uninstall-feedback submit. Buffered on the edge so the website's
   * uninstall page works without the legacy upstream; responses match the
   * website's UninstallFeedbackResponse contract.
   */
  private async handlePublicUninstallSubmit(request: Request): Promise<Response> {
    const now = Date.now();

    const rate = this.checkUninstallRateLimit(this.getClientIp(request), now);
    if (!rate.allowed) {
      return json(
        { ok: false, error: "rate_limited", retryAfterSec: rate.retryAfterSec ?? 60 },
        { status: 429, headers: { "retry-after": String(rate.retryAfterSec ?? 60) } },
      );
    }

    // No initializer: every try path assigns raw or returns, so the catch
    // fall-through always leaves raw assigned (and a `= null` start value
    // would be a provably dead write — eslint no-useless-assignment).
    let raw: unknown;
    try {
      const text = await request.text();
      if (text.length > UNINSTALL_MAX_PAYLOAD_BYTES) {
        return json({ ok: false, error: "payload_too_large" }, { status: 413 });
      }
      raw = JSON.parse(text) as unknown;
    } catch {
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
    if (!isPlainObject(raw)) {
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }

    const reason = sanitizeUserFreeText(raw.reason, 200);
    if (!reason) {
      return json({ ok: false, error: "reason_required" }, { status: 400 });
    }

    const today = todayUtcDate();
    if (this.d.uninstallSubmissionsDate !== today) {
      this.d.uninstallSubmissionsDate = today;
      this.d.uninstallSubmissionsToday = 0;
    }
    if (this.d.uninstallSubmissionsToday >= UNINSTALL_DAILY_SUBMIT_CAP) {
      return json({ ok: false, error: "rate_limited" }, { status: 429 });
    }

    this.d.uninstallSeq = this.d.uninstallSeq + 1;
    const record: UninstallSubmissionRecord = {
      submissionId: this.d.uninstallSeq,
      submittedAtUtc: now,
      reason,
      browser: trimAndLimitString(raw.browser, 80),
      version: trimAndLimitString(raw.version, 80),
      source: trimAndLimitString(raw.source, 80),
      notes: sanitizeUserFreeText(raw.notes ?? "", 400) || null,
    };
    this.d.uninstallSubmissions.push(record);
    if (this.d.uninstallSubmissions.length > UNINSTALL_MAX_RETAINED) {
      this.d.uninstallSubmissions.splice(
        0,
        this.d.uninstallSubmissions.length - UNINSTALL_MAX_RETAINED,
      );
    }
    this.d.uninstallSubmissionsTotal += 1;
    this.d.uninstallSubmissionsToday += 1;
    await this.persist();

    return json({
      ok: true,
      schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
      generatedAt: now,
      submissionId: record.submissionId,
      message: "Thanks — your feedback was received.",
    });
  }

  /** Aggregate uninstall-feedback stats served to the website's stats panel. */
  private async handlePublicUninstallStats(): Promise<Response> {    const reasonCounts = new Map<string, number>();
    for (const row of this.d.uninstallSubmissions) {
      if (!row.reason) continue;
      reasonCounts.set(row.reason, (reasonCounts.get(row.reason) ?? 0) + 1);
    }
    const topReasons = [...reasonCounts.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
      .slice(0, 8);
    const last = this.d.uninstallSubmissions[this.d.uninstallSubmissions.length - 1];

    return json({
      ok: true,
      schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
      generatedAt: Date.now(),
      stats: {
        totalSubmissions: this.d.uninstallSubmissionsTotal,
        lastSubmittedAtUtc: last ? last.submittedAtUtc : null,
        topReasons,
      },
    });
  }

  // 1ef6.2: bounded failure rollup. Key =
  // error_type|os|browser|ext_version|page_type|engine_mode|strategy.
  private recordErrorRollup(ev: StoredEvent, now: number): void {
    const rollup = this.d.errorRollup ?? {};
    const key = [
      ev.error_type || "unknown",
      ev.os || "unknown",
      ev.browser || "unknown",
      ev.ext_version || "unknown",
      ev.page_type || "unknown",
      ev.engine_mode || "unknown",
      ev.strategy || "unknown",
    ].join("|");
    const entry = rollup[key] ?? { count: 0, lastSeen: 0 };
    entry.count += 1;
    entry.lastSeen = now;
    rollup[key] = entry;
    const keys = Object.keys(rollup);
    if (keys.length > ERROR_ROLLUP_CAP) {
      let smallest: string | null = null;
      for (const k of keys) {
        if (smallest === null || rollup[k].count < rollup[smallest].count) {
          smallest = k;
        }
      }
      if (smallest) delete rollup[smallest];
    }
    this.d.errorRollup = rollup;
  }

  private async handleAdminErrorRollup(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const rollup = this.d.errorRollup ?? {};
    const rows = Object.entries(rollup)
      .map(([key, value]) => {
        const [errorType, os, browser, extVersion, pageType, engineMode, strategy] = key.split("|");
        return {
          errorType,
          os,
          browser,
          extVersion,
          pageType,
          engineMode,
          strategy,
          count: value.count,
          lastSeen: value.lastSeen,
        };
      })
      .sort((a, b) => b.count - a.count || b.lastSeen - a.lastSeen)
      .slice(0, 50);
    return json({ ok: true, rows, totalKeys: Object.keys(rollup).length, generatedAt: Date.now() });
  }

  private async handleAdminWebsiteStatus(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const now = Date.now();
    const slotKey = makeSlotKey(now);
    const snapshot = this.d.publicSiteMetricsSnapshot ?? this.buildPublicSiteMetricsSnapshot(now, slotKey);
    const effectiveSnapshot = this.resolveEffectivePublicSiteSnapshot(snapshot);
    const telemetryRetryCount = this.d.websiteTelemetryQueue.reduce(
      (max, batch) => Math.max(max, Math.max(0, Math.floor(batch.attempt || 0))),
      0,
    );
    const activeHour = currentUtcHour(now);
    const isRefreshWindow = PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC.includes(activeHour as (typeof PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC)[number]);
    return json({
      ok: true,
      generatedAt: now,
      website: {
        refreshEnabled: this.d.websitePublicSyncEnabled,
        overrideEnabled: this.d.websiteOverrideEnabled,
        overrideDownloads: clampInt(this.d.websiteOverrideDownloads, 0, Number.MAX_SAFE_INTEGER, 0),
        overrideCountries: normalizePublicSiteCountryList(this.d.websiteOverrideCountries),
        lastSnapshotAtUtc: snapshot.snapshotAtUtc,
        lastManualFlushAtUtc: this.d.websiteManualFlushAt ?? null,
        refreshHoursUtc: PUBLIC_SITE_METRICS_REFRESH_HOURS_UTC,
        activeHourUtc: activeHour,
        isRefreshWindow,
        nextRefreshAtUtc: this.computeNextPublicMetricsRefreshAt(now),
      },
      telemetry: {
        pendingBatches: this.d.websiteTelemetryQueue.length,
        deadLetterBatches: this.d.websiteTelemetryDeadLetter.length,
        retryCount: telemetryRetryCount,
        seenEventIdCacheSize: this.d.websiteTelemetrySeenEventIds.length,
        lastBatchCreatedAtUtc: this.d.websiteTelemetryLastBatchCreatedAt,
        lastBatchSentAtUtc: this.d.websiteTelemetryLastBatchSentAt,
        lastBatchAckAtUtc: this.d.websiteTelemetryLastBatchAckAt,
        lastBatchId: this.d.websiteTelemetryLastBatchID,
        lastCorrelationId: this.d.websiteTelemetryLastCorrelationID,
        lastError: this.d.websiteTelemetryLastError,
        nextRetryAtUtc: this.d.websiteTelemetryQueue[0]?.nextRetryAtUtc ?? null,
      },
      publicSnapshot: {
        source: this.d.websiteOverrideEnabled ? "override" : "snapshot",
        snapshotAtUtc: effectiveSnapshot.snapshotAtUtc,
        totals: {
          downloads: effectiveSnapshot.downloads,
          countries: effectiveSnapshot.countries.length,
        },
        countries: effectiveSnapshot.countries,
      },
      archive: await this.buildArchiveStatus(),
      security: {
        ipAllowlistEnabled: this.d.ipAllowlistEnabled,
        stepUpBypassEnabled: this.d.ipAllowlistStepUpBypassEnabled,
        sessionBindingMismatches: this.d.sessionBindingMismatchCount,
        lastSessionBindingMismatchAt: this.d.sessionBindingLastMismatchAt,
        lastSessionBindingExpectedPrefix: this.d.sessionBindingLastExpectedPrefix,
        lastSessionBindingActualPrefix: this.d.sessionBindingLastActualPrefix,
        dangerAuditRecent: [...this.d.dangerActionAuditLogs]
          .sort((a, b) => b.tsUtc - a.tsUtc)
          .slice(0, 25),
      },
    });
  }

  private async handleAdminWebsiteFlushNow(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const now = Date.now();
    const slotKey = makeSlotKey(now);
    this.d.publicSiteMetricsSnapshot = this.buildPublicSiteMetricsSnapshot(now, slotKey);
    this.d.websiteManualFlushAt = now;
    const telemetryFlush = await this.flushWebsiteTelemetryQueue({
      force: true,
      trigger: "admin_flush_now",
      maxBatches: 600,
    });
    if (!telemetryFlush.ok && telemetryFlush.error) {
      this.d.websiteTelemetryLastError = telemetryFlush.error;
    }
    this.appendDangerAudit(
      request,
      "website_flush_now",
      "/admin/website/flush-now",
      telemetryFlush.ok ? "ok" : "error",
      telemetryFlush.error || `processed=${telemetryFlush.processedBatches}`,
    );
    await this.persist();

    const effectiveSnapshot = this.resolveEffectivePublicSiteSnapshot(this.d.publicSiteMetricsSnapshot);
    return json({
      ok: telemetryFlush.ok,
      flushedAtUtc: now,
      source: this.d.websiteOverrideEnabled ? "override" : "snapshot",
      telemetry: telemetryFlush,
      snapshotAtUtc: effectiveSnapshot.snapshotAtUtc,
      totals: {
        downloads: effectiveSnapshot.downloads,
        countries: effectiveSnapshot.countries.length,
      },
      countries: effectiveSnapshot.countries,
    });
  }

  private async handleAdminWebsiteReplayDLQ(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    let limit = this.d.websiteTelemetryDeadLetter.length;
    if (request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      try {
        const body = await request.json() as { limit?: number };
        if (body && typeof body.limit === "number" && Number.isFinite(body.limit)) {
          limit = clampInt(body.limit, 1, 1000, limit);
        }
      } catch {
        // Ignore malformed body and replay all by default.
      }
    }

    const replayCount = Math.min(limit, this.d.websiteTelemetryDeadLetter.length);
    const replaying = this.d.websiteTelemetryDeadLetter.splice(0, replayCount);
    for (const batch of replaying.reverse()) {
      this.d.websiteTelemetryQueue.unshift({
        ...batch,
        attempt: 0,
        nextRetryAtUtc: null,
        lastError: null,
      });
    }
    if (this.d.websiteTelemetryQueue.length > WEBSITE_TELEMETRY_MAX_QUEUE_BATCHES) {
      this.d.websiteTelemetryQueue = this.d.websiteTelemetryQueue.slice(0, WEBSITE_TELEMETRY_MAX_QUEUE_BATCHES);
    }
    this.d.websiteTelemetryLastError = null;
    this.appendDangerAudit(
      request,
      "website_replay_dlq",
      "/admin/website/replay-dlq",
      "ok",
      `replayed=${replayCount}`,
    );
    await this.scheduleAlarmAtEarliest(Date.now() + 500);
    await this.persist();

    return json({
      ok: true,
      replayed: replayCount,
      pendingBatches: this.d.websiteTelemetryQueue.length,
      deadLetterBatches: this.d.websiteTelemetryDeadLetter.length,
      nextRetryAtUtc: this.d.websiteTelemetryQueue[0]?.nextRetryAtUtc ?? null,
    });
  }

  private async handleAdminWebsiteRefreshToggle(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
    if (!isPlainObject(body) || typeof body.enabled !== "boolean") {
      return json({ ok: false, error: "invalid_payload", field: "enabled" }, { status: 400 });
    }

    this.d.websitePublicSyncEnabled = body.enabled;
    this.appendDangerAudit(
      request,
      "website_refresh_toggle",
      "/admin/website/refresh-toggle",
      "ok",
      `enabled=${String(this.d.websitePublicSyncEnabled)}`,
    );
    await this.persist();
    return json({
      ok: true,
      refreshEnabled: this.d.websitePublicSyncEnabled,
    });
  }

  private async handleAdminWebsiteOverride(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
    if (!isPlainObject(body)) {
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }

    if ("enabled" in body) {
      if (typeof body.enabled !== "boolean") {
        return json({ ok: false, error: "invalid_payload", field: "enabled" }, { status: 400 });
      }
      this.d.websiteOverrideEnabled = body.enabled;
    }

    if ("downloads" in body) {
      if (typeof body.downloads !== "number" || !Number.isFinite(body.downloads)) {
        return json({ ok: false, error: "invalid_payload", field: "downloads" }, { status: 400 });
      }
      this.d.websiteOverrideDownloads = clampInt(body.downloads, 0, Number.MAX_SAFE_INTEGER, 0);
    }

    if ("countries" in body) {
      this.d.websiteOverrideCountries = normalizePublicSiteCountryList(body.countries);
    }

    this.appendDangerAudit(
      request,
      "website_override",
      "/admin/website/override",
      "ok",
      `enabled=${String(this.d.websiteOverrideEnabled)}`,
    );
    await this.persist();
    const now = Date.now();
    const slotKey = makeSlotKey(now);
    const snapshot = this.d.publicSiteMetricsSnapshot ?? this.buildPublicSiteMetricsSnapshot(now, slotKey);
    const effectiveSnapshot = this.resolveEffectivePublicSiteSnapshot(snapshot);

    return json({
      ok: true,
      override: {
        enabled: this.d.websiteOverrideEnabled,
        downloads: clampInt(this.d.websiteOverrideDownloads, 0, Number.MAX_SAFE_INTEGER, 0),
        countries: normalizePublicSiteCountryList(this.d.websiteOverrideCountries),
      },
      publicSnapshot: {
        source: this.d.websiteOverrideEnabled ? "override" : "snapshot",
        snapshotAtUtc: effectiveSnapshot.snapshotAtUtc,
        totals: {
          downloads: effectiveSnapshot.downloads,
          countries: effectiveSnapshot.countries.length,
        },
        countries: effectiveSnapshot.countries,
      },
    });
  }

  /**
   * Combined daily request count for quota decisions: the max of /track-ingest
   * count and the all-requests DO counter. max() keeps the guard honest when
   * either signal alone would understate real pressure.
   */
  private quotaRequestsToday(): number {
    return Math.max(this.d.reqCountToday, this.d.doRequestsToday);
  }

  // ---------------------------------------------------------------------------
  // 1.9.0: DORMANT per-install download-count reports (via /track shape)
  // ---------------------------------------------------------------------------

  /* A failed write still answers ok: clients retry a failed report on every
   * wake, and the next report carries the same running total. */
  private async persistCountReport(): Promise<void> {
    try {
      await this.persist();
    } catch (error) {
      console.warn(`[downloads_do] count report not persisted: ${String(error).slice(0, 200)}`);
    }
  }

  private async handleDownloadCountReport(
    body: Record<string, unknown>,
    country?: string,
  ): Promise<Response> {
    const now = Date.now();

    // Validation: bounded strings, non-negative integer count.
    const installId = sanitizeString(body.installId, 128, /^[\x20-\x7E]+$/) || "";
    const rawCount = Number(body.lifetimeCount);
    if (!installId || !Number.isFinite(rawCount) || rawCount < 0 || rawCount > 1e12) {
      this.recordFailure("track_ingest", "invalid_count_report", "bad installId or count", 1, now);
      await this.persist();
      return json({ ok: false, error: "invalid_count_report" }, { status: 400 });
    }
    const lifetimeCount = Math.floor(rawCount);
    const browser =
      sanitizeString(body.browser, 24, FIELD_PATTERNS.generic) || "unknown";
    const clientBatchId =
      typeof body.clientBatchId === "string" && body.clientBatchId.length <= 200
        ? body.clientBatchId
        : undefined;

    // Idempotency: a replayed clientBatchId collapses to a no-op (one change
    // per batch id), mirroring the event pipeline's processedIds ring.
    if (clientBatchId && this.d.processedCountReports.includes(clientBatchId)) {
      const existing = this.d.downloadCounts[installId];
      return json(
        {
          ok: true,
          duplicate: true,
          installId,
          count: existing?.count ?? 0,
          ackId: generateAckId(),
          receivedAt: now,
        },
        { status: 200 },
      );
    }

    // Cap guard: the per-install map is bounded insurance. Unknown installs
    // past MAX_DOWNLOAD_COUNT_INSTALLS are refused (and counted); known
    // installs keep updating so live users never stall at the cap.
    const isKnownInstall = installId in this.d.downloadCounts;
    if (
      !isKnownInstall &&
      Object.keys(this.d.downloadCounts).length >= MAX_DOWNLOAD_COUNT_INSTALLS
    ) {
      this.d.downloadCountsDropped = (this.d.downloadCountsDropped ?? 0) + 1;
      if (clientBatchId) {
        this.d.processedCountReports.push(clientBatchId);
        const MAX_PROCESSED_COUNT_REPORTS = 5000;
        if (this.d.processedCountReports.length > MAX_PROCESSED_COUNT_REPORTS) {
          this.d.processedCountReports = this.d.processedCountReports.slice(
            -MAX_PROCESSED_COUNT_REPORTS,
          );
        }
      }
      await this.persist();
      return json(
        {
          ok: true,
          dropped: true,
          installId,
          count: 0,
          ackId: generateAckId(),
          receivedAt: now,
        },
        { status: 200 },
      );
    }

    // Monotonic max guard: replays and downgrades cannot lower a count.
    const existing = this.d.downloadCounts[installId];
    const nextCount = Math.max(existing?.count ?? 0, lifetimeCount);
    this.d.downloadCounts[installId] = {
      count: nextCount,
      browser: browser !== "unknown" ? browser : existing?.browser ?? "unknown",
      updatedAt: now,
    };

    if (clientBatchId) {
      this.d.processedCountReports.push(clientBatchId);
      const MAX_PROCESSED_COUNT_REPORTS = 5000;
      if (this.d.processedCountReports.length > MAX_PROCESSED_COUNT_REPORTS) {
        this.d.processedCountReports = this.d.processedCountReports.slice(
          -MAX_PROCESSED_COUNT_REPORTS,
        );
      }
    }

    // Worldwide activity feed: keep the last N accepted reports for the
    // dashboard. Duplicates (replays) and cap-dropped installs stay out.
    this.d.recentCountReports.push({
      ts: now,
      count: lifetimeCount,
      browser: browser !== "unknown" ? browser : undefined,
    });
    if (this.d.recentCountReports.length > MAX_RECENT_COUNT_REPORTS) {
      this.d.recentCountReports = this.d.recentCountReports.slice(-MAX_RECENT_COUNT_REPORTS);
    }

    // Worldwide map: fold the report's server-captured country into the
    // bounded per-country totals. Unknown/junk codes land in the ZZ rest
    // bucket; the collapse keeps the map at top-N named countries plus ZZ.
    // Reports carry cumulative totals: add only this install's increase
    // over its previous count, or later reports count the same files again.
    const countryKey = normalizeCountryCode(country) || DOWNLOAD_COUNTS_REST_COUNTRY;
    const increase = nextCount - (existing?.count ?? 0);
    this.d.downloadCountsByCountry[countryKey] =
      (this.d.downloadCountsByCountry[countryKey] ?? 0) + Math.max(0, increase);
    this.d.downloadCountsByCountry = collapseDownloadCountsByCountry(
      this.d.downloadCountsByCountry,
    );

    await this.persistCountReport();
    return json(
      {
        ok: true,
        installId,
        count: nextCount,
        previousCount: existing?.count ?? 0,
        monotonicGuard: lifetimeCount < (existing?.count ?? 0),
        duplicate: false,
        ackId: generateAckId(),
        receivedAt: now,
      },
      { status: 200 },
    );
  }

  private async handleStats(): Promise<Response> {
    this.ensureRequestDay();
    const quota = computeQuotaDescriptor(
      this.quotaRequestsToday(),
      this.d.hardRemoteOff,
    );

    const envSnapshot: EnvSnapshot = {
      maxBatchEvents: this.env.MAX_BATCH_EVENTS || "n/a",
      archiveMode: this.env.SITE_CACHE_DB ? "d1" : "unconfigured",
    };

    // Get next scheduled alarm time
    const nextAlarm = await this.state.storage.getAlarm();
    const nextAlarmAt = nextAlarm ? new Date(nextAlarm).toISOString() : null;

    // Remote config with null-safe values for dashboard display
    const remoteConfig = {
      configVersion: this.d.configVersion ?? CONFIG_VERSION,
      batchSize: this.d.configBatchSize ?? 50,
      maxDailyRequests: this.d.configMaxDailyRequests ?? 50,
      maxRetry: this.d.configMaxRetry ?? 20,
      maxEventsPerRequest: this.d.configMaxEventsPerRequest ?? 5000,
      maxBufferSize: this.d.configMaxBufferSize ?? 50000,
      flushMode: this.d.configFlushMode ?? 'weekly',
      timeFlushMinutes: this.d.configTimeFlushMinutes ?? { low: 1440, mid: 1440, high: 1440 },
      dailyFlushWindowStartUtc: this.d.configDailyFlushWindowStartUtc ?? DEFAULT_DAILY_FLUSH_WINDOW_START_UTC,
      dailyFlushWindowMinutes: this.d.configDailyFlushWindowMinutes ?? DEFAULT_DAILY_FLUSH_WINDOW_MINUTES,
      cancelHoldDelayMs: this.d.configCancelHoldDelayMs ?? 1000,
      allowLegacyEvents: this.d.configAllowLegacyEvents ?? true,
      healthThresholds: {
        warnPendingBatches: this.d.configHealthWarnPendingBatches ?? HEALTH_WARN_PENDING_BATCHES,
        criticalPendingBatches: this.d.configHealthCriticalPendingBatches ?? HEALTH_CRIT_PENDING_BATCHES,
        warnFailures: this.d.configHealthWarnFailures ?? HEALTH_WARN_FAILURES,
        criticalFailures: this.d.configHealthCriticalFailures ?? HEALTH_CRIT_FAILURES,
        warnStaleMs: this.d.configHealthWarnStaleMs ?? HEALTH_WARN_STALE_MS,
        criticalStaleMs: this.d.configHealthCriticalStaleMs ?? HEALTH_CRIT_STALE_MS,
        warnBufferUtil: this.d.configHealthWarnBufferUtil ?? HEALTH_WARN_BUFFER_UTIL,
        criticalBufferUtil: this.d.configHealthCriticalBufferUtil ?? HEALTH_CRIT_BUFFER_UTIL,
      },
      healthNotifyIntervalsMs: {
        warn: this.d.configHealthNotifyWarnIntervalMs ?? HEALTH_NOTIFY_WARN_INTERVAL_MS,
        critical: this.d.configHealthNotifyCritIntervalMs ?? HEALTH_NOTIFY_CRIT_INTERVAL_MS,
      },
      remoteEnabledReason: "ok",
      hardRemoteOff: this.d.hardRemoteOff ?? false,
    };

    const remoteGate = computeRemoteEnabled(
      quota.remoteEnabled,
      this.d.buffer?.length ?? 0,
      remoteConfig.maxBufferSize,
      this.d.retryState ?? null,
    );
    quota.remoteEnabled = remoteGate.enabled;
    quota.remoteEnabledReason = remoteGate.reason;
    remoteConfig.remoteEnabledReason = remoteGate.reason;

    // Buffer status for dashboard
    const bufferStatus = {
      currentSize: this.d.buffer?.length ?? 0,
      maxSize: remoteConfig.maxBufferSize,
      utilizationPercent: ((this.d.buffer?.length ?? 0) / remoteConfig.maxBufferSize * 100).toFixed(2),
    };
    const uniqueCountriesAllTime = Object.keys(this.d.counters?.byCountry ?? {}).filter((country) => {
      const normalized = country.trim().toLowerCase();
      return normalized !== "" && normalized !== "xx" && normalized !== "unknown";
    }).length;

    const payload = {
      ok: true,
      totalEvents: this.d.totalEvents ?? 0,
      totalDownloads: this.d.totalDownloads ?? 0,
      totalSuccess: this.d.totalSuccess ?? 0,
      totalFail: this.d.totalFail ?? 0,
      totalCancelled: this.d.totalCancelled ?? 0,
      pendingEvents: this.d.pendingEvents ?? 0,
      lastEventAt: this.d.lastEventAt ?? null,
      lastFlushAt: this.d.lastFlushAt ?? null,
      counters: this.d.counters ?? {},
      downloadCountAggregates: {
        ...computeDownloadCountAggregates(
          this.d.downloadCounts,
          this.d.processedCountReports.length,
          this.d.downloadCountsDropped ?? 0,
        ),
        byCountry: summarizeDownloadCountsByCountry(this.d.downloadCountsByCountry),
        recentReports: (this.d.recentCountReports ?? []).slice(-MAX_RECENT_COUNT_REPORTS),
      },
      retryState: this.d.retryState ?? null,
      quota,
      envSnapshot,
      
      // NEW: Remote config for dashboard display
      remoteConfig,
      bufferStatus,
      nextAlarmAt,
      
      // Request tracking (for monitoring)
      requestsToday: this.d.reqCountToday ?? 0,
      doRequestsToday: this.d.doRequestsToday ?? 0,
      requestDate: this.d.reqCountDate ?? null,
      uniqueRequestsToday: this.d.uniqueRequestsToday ?? 0,
      // BACKWARDS COMPATIBILITY: Legacy dashboard uses uniqueIpsToday
      uniqueIpsToday: this.d.uniqueRequestsToday ?? 0,
      uniqueCountriesAllTime,
      // IP tracking disabled -> unique counts are not approximated
      isApproximated: false,
      
      // NEW: Changelog data
      changelog: this.d.changelog,
      changelogRevisions: this.d.changelogRevisions,
      changelogConfig: this.d.changelogConfig,

      // Delivery observability chain
      deliveryMetrics: this.d.deliveryMetrics,
      deliveryHealth: {
        acceptedMinusCommitted:
          (this.d.deliveryMetrics.totals.accepted || 0) -
          (this.d.deliveryMetrics.totals.committed || 0),
        forwardedMinusCommitted:
          (this.d.deliveryMetrics.totals.forwarded || 0) -
          (this.d.deliveryMetrics.totals.committed || 0),
      },

      // Structured failure sink snapshot
      failureSink: {
        totalRollups: this.d.failureRollups.length,
        unsentRollups: this.d.failureRollups.filter((item) => item.unsentCount > 0).length,
        recent: [...this.d.failureRollups]
          .sort((a, b) => b.lastTs - a.lastTs)
          .slice(0, 20),
      },
      security: {
        ipAllowlistEnabled: this.d.ipAllowlistEnabled,
        stepUpBypassEnabled: this.d.ipAllowlistStepUpBypassEnabled,
        sessionBindingMismatches: this.d.sessionBindingMismatchCount,
        lastSessionBindingMismatchAt: this.d.sessionBindingLastMismatchAt,
        lastSessionBindingExpectedPrefix: this.d.sessionBindingLastExpectedPrefix,
        lastSessionBindingActualPrefix: this.d.sessionBindingLastActualPrefix,
        dangerAuditRecent: [...this.d.dangerActionAuditLogs]
          .sort((a, b) => b.tsUtc - a.tsUtc)
          .slice(0, 50),
      },
    };

    return json(payload);
  }

  // ---------------------------------------------------------------------------
  // Live stats websocket (/admin/live, hibernation API)
  // ---------------------------------------------------------------------------

  /**
   * Accept the dashboard's live-stats upgrade. Called only after the admin
   * secret check passed (worker session check injects the credential).
   *
   * Hibernation API: acceptWebSocket lets the DO evict from memory while the
   * socket stays open — open sockets cost nothing on the free plan. The
   * client never sends application messages after connect (incoming messages
   * bill 20:1); protocol pings are answered by the auto-response pair
   * without waking the DO.
   */
  private handleLiveSocket(_request: Request): Response {
    const upgrade = (_request.headers.get("Upgrade") || "").toLowerCase();
    if (upgrade !== "websocket") {
      return json({ ok: false, error: "expected_websocket_upgrade" }, { status: 426 });
    }

    const hibernatable = this.state as DurableObjectState & {
      acceptWebSocket?: (ws: DOWebSocket, tags?: string[]) => void;
      setWebSocketAutoResponse?: (pair?: unknown) => void;
    };
    if (typeof hibernatable.acceptWebSocket !== "function") {
      // Runtime without the hibernation API (unit tests, old runtimes):
      // refuse instead of silently pinning the DO in memory.
      return json({ ok: false, error: "websocket_hibernation_unavailable" }, { status: 501 });
    }

    // lib "WebWorker" declares a DOM-flavored WebSocketPair that shadows the
    // workers-types one; align the pair with the hibernation API's type.
    const pair = new WebSocketPair() as unknown as { 0: DOWebSocket; 1: DOWebSocket };
    hibernatable.acceptWebSocket(pair[1]);
    if (typeof hibernatable.setWebSocketAutoResponse === "function") {
      hibernatable.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }

    // One server-initiated hello so a fresh client paints current values.
    // Strictly server -> client from here on.
    try {
      pair[1].send(JSON.stringify(this.buildLiveStatsMessage("hello")));
    } catch {
      // Socket died between accept and send; the client will see the close.
    }

    // The 101 MUST carry the CLIENT end of the pair on the response's
    // webSocket property (per the hibernation docs): the runtime hands it to
    // the connecting client. Without it workerd rejects the handshake and
    // every upgrade dies as 502 at the worker's stub.fetch. ResponseInit is
    // cast because lib "WebWorker" shadows the workers-types declaration
    // that carries the webSocket field.
    return new Response(null, {
      status: 101,
      statusText: "Switching Protocols",
      headers: { Upgrade: "websocket" },
      webSocket: pair[0],
    } as unknown as ResponseInit);
  }

  /**
   * Compact live snapshot: the fields the overview cards bind to, plus the
   * download-count aggregates (worldwide card). Deliberately much smaller
   * than the full /stats payload — this rides on every throttled push.
   */
  private buildLiveStatsMessage(reason: "hello" | "delta"): Record<string, unknown> {
    const d = this.d;
    return {
      type: "stats-delta",
      reason,
      ts: Date.now(),
      stats: {
        totalEvents: d.totalEvents ?? 0,
        totalDownloads: d.totalDownloads ?? 0,
        totalSuccess: d.totalSuccess ?? 0,
        totalFail: d.totalFail ?? 0,
        totalCancelled: d.totalCancelled ?? 0,
        pendingEvents: d.pendingEvents ?? 0,
        lastEventAt: d.lastEventAt ?? null,
        lastFlushAt: d.lastFlushAt ?? null,
        requestsToday: d.reqCountToday ?? 0,
        doRequestsToday: d.doRequestsToday ?? 0,
        quota: computeQuotaDescriptor(this.quotaRequestsToday(), d.hardRemoteOff),
        downloadCountAggregates: {
          ...computeDownloadCountAggregates(
            d.downloadCounts,
            d.processedCountReports.length,
            d.downloadCountsDropped ?? 0,
          ),
          byCountry: summarizeDownloadCountsByCountry(d.downloadCountsByCountry),
          recentReports: (d.recentCountReports ?? []).slice(-MAX_RECENT_COUNT_REPORTS),
        },
      },
    };
  }

  /** Connected live sockets; [] when the runtime lacks the hibernation API. */
  private liveSockets(): DOWebSocket[] {
    const hibernatable = this.state as DurableObjectState & {
      getWebSockets?: () => DOWebSocket[];
    };
    if (typeof hibernatable.getWebSockets !== "function") return [];
    const sockets = hibernatable.getWebSockets();
    return Array.isArray(sockets) ? sockets : [];
  }

  /** Push the current snapshot to every connected live socket. */
  private sendLiveStats(reason: "hello" | "delta"): void {
    const sockets = this.liveSockets();
    if (sockets.length === 0) return;
    this.livePushLastAt = Date.now();
    const payload = JSON.stringify(this.buildLiveStatsMessage(reason));
    for (const ws of sockets) {
      try {
        ws.send(payload);
      } catch {
        // Closed or hibernated mid-push; the socket cleans itself up.
      }
    }
  }

  /**
   * Throttle gate for state changes: immediate push when the window has
   * elapsed, otherwise one trailing push scheduled at the window edge. At
   * most one push per LIVE_PUSH_MIN_INTERVAL_MS no matter how hot ingest is.
   */
  private notifyLiveStatsChanged(): void {
    if (this.liveSockets().length === 0) return;
    const waitMs = this.livePushLastAt + LIVE_PUSH_MIN_INTERVAL_MS - Date.now();
    if (waitMs <= 0) {
      this.sendLiveStats("delta");
      return;
    }
    if (this.livePushTimer) return;
    this.livePushTimer = setTimeout(() => {
      this.livePushTimer = null;
      this.sendLiveStats("delta");
    }, waitMs);
  }

  /**
   * Config endpoint used by the extension to adapt batching / flush behaviour.
   * All these values are controllable from Cloudflare dashboard via admin endpoints.
   */
  private async handleConfig(): Promise<Response> {
    this.ensureRequestDay();
    return json(this.buildConfigPayload());
  }

  /**
   * Build the full /config payload. Single source of truth for the extension
   * config response and (minus per-request fields) the KV snapshot.
   */
  private buildConfigPayload(): Record<string, unknown> {
    const quota = computeQuotaDescriptor(
      this.quotaRequestsToday(),
      this.d.hardRemoteOff,
    );
    const remoteGate = computeRemoteEnabled(
      quota.remoteEnabled,
      this.d.buffer?.length ?? 0,
      this.d.configMaxBufferSize ?? 50000,
      this.d.retryState ?? null,
    );

    // Return all remote-controllable config values
    const config = {
      ok: true,
      configVersion: this.d.configVersion ?? CONFIG_VERSION,

      // Batching config
      batchSize: this.d.configBatchSize,
      maxDailyRequests: this.d.configMaxDailyRequests,
      maxRetry: this.d.configMaxRetry,
      maxEventsPerRequest: this.d.configMaxEventsPerRequest,

      // Flush mode: 'next_day' (default) or 'time_based'
      flushMode: this.d.configFlushMode,

      // Daily flush window (UTC)
      dailyFlushWindowStartUtc: this.d.configDailyFlushWindowStartUtc,
      dailyFlushWindowMinutes: this.d.configDailyFlushWindowMinutes,

      // Time-based flush intervals (only used if flushMode is 'time_based')
      timeFlushMinutes: this.d.configTimeFlushMinutes,

      // Remote enabled (can be disabled for emergencies or backpressure)
      remoteEnabled: remoteGate.enabled,
      remoteEnabledReason: remoteGate.reason,

      // Cancel hold delay: time before cancel becomes active (default 1000ms)
      cancelHoldDelayMs: this.d.configCancelHoldDelayMs,

      // Legacy acceptance flag (worker-side only, exposed for visibility)
      allowLegacyEvents: this.d.configAllowLegacyEvents,

      // Pipeline health thresholds (dashboard-configurable)
      healthThresholds: {
        warnPendingBatches: this.d.configHealthWarnPendingBatches ?? HEALTH_WARN_PENDING_BATCHES,
        criticalPendingBatches: this.d.configHealthCriticalPendingBatches ?? HEALTH_CRIT_PENDING_BATCHES,
        warnFailures: this.d.configHealthWarnFailures ?? HEALTH_WARN_FAILURES,
        criticalFailures: this.d.configHealthCriticalFailures ?? HEALTH_CRIT_FAILURES,
        warnStaleMs: this.d.configHealthWarnStaleMs ?? HEALTH_WARN_STALE_MS,
        criticalStaleMs: this.d.configHealthCriticalStaleMs ?? HEALTH_CRIT_STALE_MS,
        warnBufferUtil: this.d.configHealthWarnBufferUtil ?? HEALTH_WARN_BUFFER_UTIL,
        criticalBufferUtil: this.d.configHealthCriticalBufferUtil ?? HEALTH_CRIT_BUFFER_UTIL,
      },
      healthNotifyIntervalsMs: {
        warn: this.d.configHealthNotifyWarnIntervalMs ?? HEALTH_NOTIFY_WARN_INTERVAL_MS,
        critical: this.d.configHealthNotifyCritIntervalMs ?? HEALTH_NOTIFY_CRIT_INTERVAL_MS,
      },

      // Server UTC time for drift correction
      serverTimeUtc: Date.now(),

      // Highest committed event sequence
      committedSeq: this.d.committedSeq ?? 0,

      // Quota info for extension awareness
      quota,

      // NEW: Changelog config for extension
      changelogConfig: this.d.changelogConfig,
    };

    return config;
  }

  /**
   * Build the KV snapshot payload for edge /config serving: the config payload
   * minus per-request fields. serverTimeUtc is injected fresh by the worker at
   * serve time; committedSeq/quota are DO-internal and must not be cached.
   */
  private buildConfigKvSnapshot(): Record<string, unknown> {
    const snapshot: Record<string, unknown> = { ...this.buildConfigPayload() };
    delete snapshot.serverTimeUtc;
    delete snapshot.committedSeq;
    delete snapshot.quota;
    return snapshot;
  }

  /**
   * Best-effort KV publish of the config snapshot so GET /config can be served
   * from the edge. A KV failure must never fail the calling request.
   */
  private async writeConfigKvSnapshot(): Promise<void> {
    try {
      const kv = this.env.SITE_SNAPSHOT_KV;
      if (!kv) return;
      await kv.put(
        ANALYTICS_CONFIG_KV_KEY,
        JSON.stringify(this.buildConfigKvSnapshot()),
        { expirationTtl: ANALYTICS_CONFIG_KV_TTL_SECONDS },
      );
    } catch (err) {
      logEvent("warn", "analytics_config_kv_write_failed", { error: String(err) });
    }
  }

  private async handleHealth(): Promise<Response> {
    this.ensureRequestDay();
    return json({
      ok: true,
      pendingEvents: this.d.pendingEvents,
      lastEventAt: this.d.lastEventAt,
      lastFlushAt: this.d.lastFlushAt,
    });
  }

  private buildPipelineHealthPayload(nowOverride?: number): PipelineHealthResponse {
    const now = typeof nowOverride === "number" ? nowOverride : Date.now();
    const bufferLen = this.d.buffer.length;
    const maxBuffer = this.d.configMaxBufferSize || 50000;
    const bufferUtil = maxBuffer > 0 ? bufferLen / maxBuffer : 0;
    const pendingBatches = this.d.pendingBatches.length;
    const oldestPending = pendingBatches
      ? Math.min(...this.d.pendingBatches.map((b) => b.createdAt || now))
      : null;
    const oldestAgeMs = oldestPending != null ? Math.max(0, now - oldestPending) : null;
    const failures = this.d.retryState?.consecutiveFailures ?? 0;
    const lastFlushAt = this.d.lastFlushAt ?? null;
    const lastEventAt = this.d.lastEventAt ?? null;
    const sinceFlushMs = lastFlushAt != null ? now - lastFlushAt : null;

    const warnPending = this.d.configHealthWarnPendingBatches ?? HEALTH_WARN_PENDING_BATCHES;
    const critPending = this.d.configHealthCriticalPendingBatches ?? HEALTH_CRIT_PENDING_BATCHES;
    const warnFailures = this.d.configHealthWarnFailures ?? HEALTH_WARN_FAILURES;
    const critFailures = this.d.configHealthCriticalFailures ?? HEALTH_CRIT_FAILURES;
    const warnStaleMs = this.d.configHealthWarnStaleMs ?? HEALTH_WARN_STALE_MS;
    const critStaleMs = this.d.configHealthCriticalStaleMs ?? HEALTH_CRIT_STALE_MS;
    const warnBufferUtil = this.d.configHealthWarnBufferUtil ?? HEALTH_WARN_BUFFER_UTIL;
    const critBufferUtil = this.d.configHealthCriticalBufferUtil ?? HEALTH_CRIT_BUFFER_UTIL;

    const reasons: string[] = [];
    let status: PipelineHealthStatus = "ok";

    const addWarn = (reason: string) => {
      if (status === "ok") status = "warn";
      reasons.push(reason);
    };
    const addCritical = (reason: string) => {
      status = "critical";
      reasons.push(reason);
    };

    if (pendingBatches >= critPending) {
      addCritical("pending_batches_high");
    } else if (pendingBatches >= warnPending) {
      addWarn("pending_batches_elevated");
    }

    if (failures >= critFailures) {
      addCritical("archive_failures_high");
    } else if (failures >= warnFailures) {
      addWarn("archive_failures_elevated");
    }

    if (sinceFlushMs != null) {
      if (sinceFlushMs >= critStaleMs) {
        addCritical("flush_stale");
      } else if (sinceFlushMs >= warnStaleMs) {
        addWarn("flush_delayed");
      }
    }

    if (bufferUtil >= critBufferUtil) {
      addCritical("buffer_util_high");
    } else if (bufferUtil >= warnBufferUtil) {
      addWarn("buffer_util_elevated");
    }

    return {
      ok: true,
      status,
      reasons,
      now,
      bufferSize: bufferLen,
      maxBufferSize: maxBuffer,
      bufferUtilization: Number(bufferUtil.toFixed(3)),
      pendingBatches,
      oldestPendingAgeMs: oldestAgeMs,
      consecutiveFailures: failures,
      lastFlushAt,
      lastEventAt,
      committedSeq: this.d.committedSeq,
      lastHealthNotifyAt: this.d.lastHealthNotifyAt ?? null,
      thresholds: {
        warnPendingBatches: warnPending,
        criticalPendingBatches: critPending,
        warnFailures,
        criticalFailures: critFailures,
        warnStaleMs,
        criticalStaleMs: critStaleMs,
        warnBufferUtil,
        criticalBufferUtil: critBufferUtil,
      },
      websiteTelemetry: {
        pendingBatches: this.d.websiteTelemetryQueue.length,
        deadLetterBatches: this.d.websiteTelemetryDeadLetter.length,
        retryCount: this.d.websiteTelemetryQueue.reduce(
          (max, batch) => Math.max(max, Math.max(0, Math.floor(batch.attempt || 0))),
          0,
        ),
        lastBatchCreatedAtUtc: this.d.websiteTelemetryLastBatchCreatedAt,
        lastBatchSentAtUtc: this.d.websiteTelemetryLastBatchSentAt,
        lastBatchAckAtUtc: this.d.websiteTelemetryLastBatchAckAt,
        lastBatchId: this.d.websiteTelemetryLastBatchID,
        lastCorrelationId: this.d.websiteTelemetryLastCorrelationID,
        lastError: this.d.websiteTelemetryLastError,
        nextRetryAtUtc: this.d.websiteTelemetryQueue[0]?.nextRetryAtUtc ?? null,
      },
    };
  }

  /** D1 archive + optional mirror status for admin consoles. Best-effort. */
  private async buildArchiveStatus(): Promise<{
    mirrorConfigured: boolean;
    mirrorForwards: number;
    mirrorFailures: number;
    mirrorLastOkAtUtc: number | null;
    mirrorLastError: string | null;
    totalBatches: number;
    lastArchivedAtUtc: number | null;
  }> {
    let totalBatches = 0;
    let lastArchivedAtUtc: number | null = null;
    if (this.env.SITE_CACHE_DB) {
      const stats = await readArchiveStats(this.env.SITE_CACHE_DB);
      if (stats) {
        totalBatches = stats.totalBatches;
        lastArchivedAtUtc = stats.lastArchivedAtUtc;
      }
    }
    return {
      mirrorConfigured: Boolean(this.oracleMirrorBaseUrl()),
      mirrorForwards: this.d.oracleMirrorForwards,
      mirrorFailures: this.d.oracleMirrorFailures,
      mirrorLastOkAtUtc: this.d.oracleMirrorLastOkAtUtc,
      mirrorLastError: this.d.oracleMirrorLastError,
      totalBatches,
      lastArchivedAtUtc,
    };
  }

  /**
   * Full DO-storage export (admin only). Portability insurance: everything the
   * DO persists (counters, queues, config, audits, archive bookkeeping) in one
   * authenticated JSON dump, so the data can leave Cloudflare anytime.
   * `?redacted=1` drops visitor-identifying and admin-perimeter material
   * (see redactStorageForBackup) for the public backup lane.
   */
  private async handleAdminStorageExport(request: Request): Promise<Response> {
    const redacted = new URL(request.url).searchParams.get("redacted") === "1";
    const exported: Record<string, unknown> = {};
    const MAX_BYTES = 8 * 1024 * 1024;
    let totalBytes = 0;
    let truncated = false;
    const entries = await this.state.storage.list();
    for (const [key, value] of entries) {
      const text = JSON.stringify(value ?? null);
      if (totalBytes + text.length > MAX_BYTES) {
        truncated = true;
        break;
      }
      exported[key] = value;
      totalBytes += text.length;
    }
    const storage = redacted ? redactStorageForBackup(exported) : exported;
    return json(
      {
        ok: true,
        generatedAtUtc: Date.now(),
        redacted,
        keyCount: Object.keys(storage).length,
        totalBytes,
        truncated,
        storage,
      },
      { headers: { "cache-control": "no-store" } },
    );
  }

  private async handlePipelineHealth(request: Request): Promise<Response> {
    this.ensureRequestDay();
    const payload = this.buildPipelineHealthPayload();
    if (this.isAuthorizedAdmin(request)) {
      this.state.waitUntil(this.notifyHealthIfNeeded(payload).catch(() => {}));
      return json(payload);
    }
    // Public callers get the status verdict only: queue depths, sequence
    // numbers, and error strings are recon surface, not public data.
    return json({
      ok: payload.ok,
      status: payload.status,
      reasons: payload.reasons,
    });
  }

  private async notifyHealthIfNeeded(payload: PipelineHealthResponse): Promise<void> {
    const webhook = this.env.ALERT_WEBHOOK_URL;
    if (!webhook) return;

    const prevStatus = this.d.lastHealthStatus ?? "ok";
    const lastNotifyAt = this.d.lastHealthNotifyAt ?? 0;
    const now = Date.now();
    const interval =
      payload.status === "critical"
        ? (this.d.configHealthNotifyCritIntervalMs ?? HEALTH_NOTIFY_CRIT_INTERVAL_MS)
        : (this.d.configHealthNotifyWarnIntervalMs ?? HEALTH_NOTIFY_WARN_INTERVAL_MS);
    const shouldNotify =
      payload.status !== "ok" &&
      (payload.status !== prevStatus || now - lastNotifyAt >= interval);
    const shouldRecoverNotify = payload.status === "ok" && prevStatus !== "ok";

    if (!shouldNotify && !shouldRecoverNotify) {
      if (payload.status !== prevStatus) {
        this.d.lastHealthStatus = payload.status;
        await this.persist();
      }
      return;
    }

    const notification: PipelineHealthNotification = {
      ...payload,
      previousStatus: prevStatus,
      notifiedAt: now,
      source: "pipeline-health",
    };

    const res = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(notification),
    });

    if (!res.ok) {
      logEvent("warn", "health_webhook_failed", { status: res.status });
      this.recordFailure("alerting", "health_webhook_failed", `status=${res.status}`, 1, now);
      await this.persist();
      return;
    }

    this.d.lastHealthStatus = payload.status;
    this.d.lastHealthNotifyAt = now;
    await this.persist();
  }

  private async handleDebugFlush(request: Request): Promise<Response> {
    const before = this.d.buffer.length;
    this.appendDangerAudit(request, "clear_buffer", "/debug/flush", "ok", `buffer=${before}`);
    await this.persist();
    return json({
      ok: true,
      message: "debug flush not implemented in this step",
      bufferSize: before,
    });
  }

  private async handleDebugReset(request: Request): Promise<Response> {
    const today = todayUtcDate();
    // Preserve config settings during reset
    const preservedConfig = {
      configVersion: this.d.configVersion ?? CONFIG_VERSION,
      configBatchSize: this.d.configBatchSize ?? 50,
      configMaxDailyRequests: this.d.configMaxDailyRequests ?? 50,
      configMaxRetry: this.d.configMaxRetry ?? 20,
      configMaxEventsPerRequest: this.d.configMaxEventsPerRequest ?? 5000,
      configMaxBufferSize: this.d.configMaxBufferSize ?? 50000,
      configFlushMode: this.d.configFlushMode ?? 'weekly' as const,
      configDailyFlushWindowStartUtc: this.d.configDailyFlushWindowStartUtc ?? DEFAULT_DAILY_FLUSH_WINDOW_START_UTC,
      configDailyFlushWindowMinutes: this.d.configDailyFlushWindowMinutes ?? DEFAULT_DAILY_FLUSH_WINDOW_MINUTES,
      configTimeFlushMinutes: this.d.configTimeFlushMinutes ?? { low: 1440, mid: 1440, high: 1440 },
      configCancelHoldDelayMs: this.d.configCancelHoldDelayMs ?? 1000,
      configAllowLegacyEvents: this.d.configAllowLegacyEvents ?? true,
      configHealthWarnPendingBatches: this.d.configHealthWarnPendingBatches ?? HEALTH_WARN_PENDING_BATCHES,
      configHealthCriticalPendingBatches: this.d.configHealthCriticalPendingBatches ?? HEALTH_CRIT_PENDING_BATCHES,
      configHealthWarnFailures: this.d.configHealthWarnFailures ?? HEALTH_WARN_FAILURES,
      configHealthCriticalFailures: this.d.configHealthCriticalFailures ?? HEALTH_CRIT_FAILURES,
      configHealthWarnStaleMs: this.d.configHealthWarnStaleMs ?? HEALTH_WARN_STALE_MS,
      configHealthCriticalStaleMs: this.d.configHealthCriticalStaleMs ?? HEALTH_CRIT_STALE_MS,
      configHealthWarnBufferUtil: this.d.configHealthWarnBufferUtil ?? HEALTH_WARN_BUFFER_UTIL,
      configHealthCriticalBufferUtil: this.d.configHealthCriticalBufferUtil ?? HEALTH_CRIT_BUFFER_UTIL,
      configHealthNotifyWarnIntervalMs: this.d.configHealthNotifyWarnIntervalMs ?? HEALTH_NOTIFY_WARN_INTERVAL_MS,
      configHealthNotifyCritIntervalMs: this.d.configHealthNotifyCritIntervalMs ?? HEALTH_NOTIFY_CRIT_INTERVAL_MS,
      
      // Preserve Changelog
      changelog: this.d.changelog ?? [],
      changelogRevisions: this.d.changelogRevisions ?? [],
      changelogConfig: this.d.changelogConfig ?? {
        rules: [],
        applyMode: CHANGELOG_DEFAULT_APPLY_MODE,
        autoSyncEnabled: CHANGELOG_DEFAULT_AUTO_SYNC_ENABLED,
        autoSyncIntervalMinutes: CHANGELOG_DEFAULT_AUTO_SYNC_INTERVAL_MINUTES,
        lastAutoSyncStatus: "idle",
        liveHash: computeChangelogLiveHash(this.d.changelog ?? []),
        markdownSourceUrl: USER_FRIENDLY_CHANGELOG_GITHUB_URL,
        markdownHelpUrl: USER_FRIENDLY_CHANGELOG_GITHUB_URL,
        lastUpdated: Date.now(),
      },
      changelogDraft: this.d.changelogDraft ?? null,
      publicSiteMetricsSnapshot: this.d.publicSiteMetricsSnapshot ?? null,
      websitePublicSyncEnabled:
        typeof this.d.websitePublicSyncEnabled === "boolean" ? this.d.websitePublicSyncEnabled : true,
      websiteManualFlushAt: this.d.websiteManualFlushAt ?? null,
      websiteOverrideEnabled:
        typeof this.d.websiteOverrideEnabled === "boolean" ? this.d.websiteOverrideEnabled : false,
      websiteOverrideDownloads: clampInt(this.d.websiteOverrideDownloads, 0, Number.MAX_SAFE_INTEGER, 0),
      websiteOverrideCountries: normalizePublicSiteCountryList(this.d.websiteOverrideCountries),
      websiteTelemetryQueue: [],
      websiteTelemetryDeadLetter: [],
      websiteTelemetrySeenEventIds: [],
      websiteTelemetryLastBatchCreatedAt: null,
      websiteTelemetryLastBatchSentAt: null,
      websiteTelemetryLastBatchAckAt: null,
      websiteTelemetryLastBatchID: null,
      websiteTelemetryLastCorrelationID: null,
      websiteTelemetryLastError: null,
      dangerActionAuditLogs: this.d.dangerActionAuditLogs ?? [],
      sessionBindingMismatchCount: this.d.sessionBindingMismatchCount ?? 0,
      sessionBindingLastMismatchAt: this.d.sessionBindingLastMismatchAt ?? null,
      sessionBindingLastExpectedPrefix: this.d.sessionBindingLastExpectedPrefix ?? null,
      sessionBindingLastActualPrefix: this.d.sessionBindingLastActualPrefix ?? null,
    };
    
    this.data = {
      totalEvents: 0,
      totalDownloads: 0,
      totalSuccess: 0,
      totalFail: 0,
      totalCancelled: 0,
      pendingEvents: 0,
      lastEventAt: null,
      lastFlushAt: null,
      counters: createEmptyCounters(),
      retryState: { ...DEFAULT_RETRY_STATE },
      reqCountToday: 0,
      doRequestsToday: 0,
      reqCountDate: today,
      reqDailyCounts: { [today]: 0 },
      hardRemoteOff: false,
      buffer: [],
      errorRollup: {},
      batchSeq: 0,
      eventSeq: 0,
      committedSeq: 0,
      pendingBatches: [],
      oracleDeadLetters: [],
      deadLetteredBatchesTotal: 0,
      deliveryMetrics: createEmptyDeliveryMetrics(),
      failureRollups: [],
      ipCounts: {},
      ipCountsSize: 0,
      uniqueRequestsToday: 0,
      processedIds: [],
      burstCounts: {},
      downloadCounts: {},
      downloadCountsDropped: 0,
      processedCountReports: [],
      recentCountReports: [],
      downloadCountsByCountry: {},
      loginAttempts: {},
      ipAllowlistEnabled: false,
      ipAllowlist: [],
      ipAllowlistStepUpBypassEnabled: true,
      trackRates: {},
      websiteEventRates: {},
      uninstallRates: {},
      licenseValidateRates: {},
      licenseActivateRates: {},
      uninstallSubmissions: [],
      uninstallSubmissionsTotal: 0,
      uninstallSeq: 0,
      uninstallSubmissionsDate: null,
      uninstallSubmissionsToday: 0,
      oracleMirrorForwards: 0,
      oracleMirrorFailures: 0,
      oracleMirrorLastOkAtUtc: null,
      oracleMirrorLastError: null,
      ...preservedConfig,
    };
    await this.state.storage.delete(STORAGE_KEY);
    await this.state.storage.delete(STORAGE_KEY_BUFFER);
    await this.state.storage.delete(STORAGE_KEY_BATCHES);
    await this.state.storage.delete(STORAGE_KEY_IDS);
    await this.state.storage.delete(STORAGE_KEY_TELEMETRY);
    await this.state.storage.delete(STORAGE_KEY_CHANGELOG);
    await this.state.storage.delete(STORAGE_KEY_UNINSTALL);
    await this.state.storage.deleteAlarm();
    this.written.clear();
    this.appendDangerAudit(request, "full_reset", "/debug/reset", "ok", "full_state_reset");
    await this.persist();
    return json({ ok: true, message: "state reset" });
  }

  private async handleAdminForceFlush(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    const result = await this.flushBufferToArchive(true);
    if (!result.ok) {
      this.appendDangerAudit(
        request,
        "force_flush",
        "/admin/force-flush",
        "error",
        result.error || "flush_failed",
      );
      await this.persist();
      return json(
        {
          ok: false,
          error: result.error || "flush_failed",
          remaining: this.d.buffer.length,
        },
        { status: 500 },
      );
    }

    this.appendDangerAudit(
      request,
      "force_flush",
      "/admin/force-flush",
      "ok",
      `sent=${result.sent}`,
    );
    await this.persist();

    return json({
      ok: true,
      sent: result.sent,
      remaining: this.d.buffer.length,
    });
  }

  /**
   * Admin endpoint to update remote config values.
   * All extensions will pick up these changes on their next config fetch.
   * 
   * POST /admin/update-config
   * Body: { batchSize?: number, maxDailyRequests?: number, maxRetry?: number, 
   *         maxEventsPerRequest?: number, maxBufferSize?: number,
   *         flushMode?: 'next_day' | 'time_based',
   *         timeFlushMinutes?: { low: number, mid: number, high: number },
   *         dailyFlushWindowStartUtc?: number, dailyFlushWindowMinutes?: number,
   *         cancelHoldDelayMs?: number, allowLegacyEvents?: boolean }
   */
  private async handleAdminUpdateConfig(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }

    if (!isPlainObject(body)) {
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }

    const errors: string[] = [];
    const applyNumber = (
      key: string,
      min: number,
      max: number,
      setter: (value: number) => void,
    ) => {
      if (!(key in body)) return;
      const value = body[key];
      if (typeof value === "number" && Number.isFinite(value)) {
        setter(Math.min(max, Math.max(min, Math.floor(value))));
        return;
      }
      errors.push(key);
    };
    const applyBool = (key: string, setter: (value: boolean) => void) => {
      if (!(key in body)) return;
      const value = body[key];
      if (typeof value === "boolean") {
        setter(value);
        return;
      }
      errors.push(key);
    };

    applyNumber("batchSize", 1, 1000, (value) => {
      this.d.configBatchSize = value;
    });
    applyNumber("maxDailyRequests", 1, 1000, (value) => {
      this.d.configMaxDailyRequests = value;
    });
    applyNumber("maxRetry", 0, 20, (value) => {
      this.d.configMaxRetry = value;
    });
    applyNumber("maxEventsPerRequest", 1, 50000, (value) => {
      this.d.configMaxEventsPerRequest = value;
    });
    applyNumber("maxBufferSize", 1, 500000, (value) => {
      this.d.configMaxBufferSize = value;
    });
    applyNumber("dailyFlushWindowStartUtc", 0, 23, (value) => {
      this.d.configDailyFlushWindowStartUtc = value;
    });
    applyNumber("dailyFlushWindowMinutes", 1, 24 * 60, (value) => {
      this.d.configDailyFlushWindowMinutes = value;
    });
    applyBool("allowLegacyEvents", (value) => {
      this.d.configAllowLegacyEvents = value;
    });

    if ("flushMode" in body) {
      if (body.flushMode === "next_day" || body.flushMode === "time_based" || body.flushMode === "weekly") {
        this.d.configFlushMode = body.flushMode;
      } else {
        errors.push("flushMode");
      }
    }

    if ("timeFlushMinutes" in body) {
      if (isPlainObject(body.timeFlushMinutes)) {
        const tfm = body.timeFlushMinutes as Record<string, unknown>;
        if (
          typeof tfm.low === "number" &&
          typeof tfm.mid === "number" &&
          typeof tfm.high === "number" &&
          Number.isFinite(tfm.low) &&
          Number.isFinite(tfm.mid) &&
          Number.isFinite(tfm.high)
        ) {
          this.d.configTimeFlushMinutes = {
            low: Math.max(1, Math.min(10080, Math.floor(tfm.low))),   // 1 min to 7 days
            mid: Math.max(1, Math.min(10080, Math.floor(tfm.mid))),
            high: Math.max(1, Math.min(10080, Math.floor(tfm.high))),
          };
        } else {
          errors.push("timeFlushMinutes");
        }
      } else {
        errors.push("timeFlushMinutes");
      }
    }

    if ("cancelHoldDelayMs" in body) {
      applyNumber("cancelHoldDelayMs", 0, 10000, (value) => {
        this.d.configCancelHoldDelayMs = value;
      });
    }

    if ("healthThresholds" in body) {
      if (!isPlainObject(body.healthThresholds)) {
        errors.push("healthThresholds");
      } else {
        const ht = body.healthThresholds as Record<string, unknown>;
        const thresholdErrors: string[] = [];
        const readIntField = (
          key: string,
          min: number,
          max: number,
          fallback: number,
        ) => {
          if (!(key in ht)) return fallback;
          const value = ht[key];
          if (typeof value === "number" && Number.isFinite(value)) {
            return Math.min(max, Math.max(min, Math.floor(value)));
          }
          thresholdErrors.push(`healthThresholds.${key}`);
          return fallback;
        };
        const readFloatField = (
          key: string,
          min: number,
          max: number,
          fallback: number,
        ) => {
          if (!(key in ht)) return fallback;
          const value = ht[key];
          if (typeof value === "number" && Number.isFinite(value)) {
            return Math.min(max, Math.max(min, value));
          }
          thresholdErrors.push(`healthThresholds.${key}`);
          return fallback;
        };

        const nextWarnPending = readIntField(
          "warnPendingBatches",
          0,
          1000,
          this.d.configHealthWarnPendingBatches,
        );
        const nextCritPending = readIntField(
          "criticalPendingBatches",
          0,
          2000,
          this.d.configHealthCriticalPendingBatches,
        );
        const nextWarnFailures = readIntField(
          "warnFailures",
          0,
          100,
          this.d.configHealthWarnFailures,
        );
        const nextCritFailures = readIntField(
          "criticalFailures",
          0,
          100,
          this.d.configHealthCriticalFailures,
        );
        const nextWarnStale = readIntField(
          "warnStaleMs",
          0,
          30 * 24 * 60 * 60 * 1000,
          this.d.configHealthWarnStaleMs,
        );
        const nextCritStale = readIntField(
          "criticalStaleMs",
          0,
          30 * 24 * 60 * 60 * 1000,
          this.d.configHealthCriticalStaleMs,
        );
        const nextWarnBuffer = readFloatField(
          "warnBufferUtil",
          0,
          1,
          this.d.configHealthWarnBufferUtil,
        );
        const nextCritBuffer = readFloatField(
          "criticalBufferUtil",
          0,
          1,
          this.d.configHealthCriticalBufferUtil,
        );

        if (nextWarnPending > nextCritPending) {
          thresholdErrors.push("healthThresholds.pendingBatches");
        }
        if (nextWarnFailures > nextCritFailures) {
          thresholdErrors.push("healthThresholds.failures");
        }
        if (nextWarnStale > nextCritStale) {
          thresholdErrors.push("healthThresholds.staleMs");
        }
        if (nextWarnBuffer > nextCritBuffer) {
          thresholdErrors.push("healthThresholds.bufferUtil");
        }

        if (thresholdErrors.length > 0) {
          errors.push(...thresholdErrors);
        } else {
          this.d.configHealthWarnPendingBatches = nextWarnPending;
          this.d.configHealthCriticalPendingBatches = nextCritPending;
          this.d.configHealthWarnFailures = nextWarnFailures;
          this.d.configHealthCriticalFailures = nextCritFailures;
          this.d.configHealthWarnStaleMs = nextWarnStale;
          this.d.configHealthCriticalStaleMs = nextCritStale;
          this.d.configHealthWarnBufferUtil = nextWarnBuffer;
          this.d.configHealthCriticalBufferUtil = nextCritBuffer;
        }
      }
    }

    if ("healthNotifyIntervalsMs" in body) {
      if (!isPlainObject(body.healthNotifyIntervalsMs)) {
        errors.push("healthNotifyIntervalsMs");
      } else {
        const hi = body.healthNotifyIntervalsMs as Record<string, unknown>;
        const intervalErrors: string[] = [];
        const readInterval = (
          key: string,
          fallback: number,
        ) => {
          if (!(key in hi)) return fallback;
          const value = hi[key];
          if (typeof value === "number" && Number.isFinite(value)) {
            return Math.min(24 * 60 * 60 * 1000, Math.max(60 * 1000, Math.floor(value)));
          }
          intervalErrors.push(`healthNotifyIntervalsMs.${key}`);
          return fallback;
        };
        const nextWarn = readInterval("warn", this.d.configHealthNotifyWarnIntervalMs);
        const nextCrit = readInterval("critical", this.d.configHealthNotifyCritIntervalMs);
        if (nextWarn < nextCrit) {
          intervalErrors.push("healthNotifyIntervalsMs.order");
        }
        if (intervalErrors.length > 0) {
          errors.push(...intervalErrors);
        } else {
          this.d.configHealthNotifyWarnIntervalMs = nextWarn;
          this.d.configHealthNotifyCritIntervalMs = nextCrit;
        }
      }
    }

    if (errors.length > 0) {
      return json({ ok: false, error: "invalid_config", fields: errors }, { status: 400 });
    }

    await this.persist();

    // Best-effort: publish the updated config snapshot to KV so extensions
    // pick up the change on the next edge /config poll (no DO request).
    await this.writeConfigKvSnapshot();

    // Return current config state
    return json({
      ok: true,
      message: "Config updated. Extensions will pick up changes on next config fetch.",
      config: {
        configVersion: this.d.configVersion ?? CONFIG_VERSION,
        batchSize: this.d.configBatchSize,
        maxDailyRequests: this.d.configMaxDailyRequests,
        maxRetry: this.d.configMaxRetry,
        maxEventsPerRequest: this.d.configMaxEventsPerRequest,
        maxBufferSize: this.d.configMaxBufferSize,
        flushMode: this.d.configFlushMode,
        dailyFlushWindowStartUtc: this.d.configDailyFlushWindowStartUtc,
        dailyFlushWindowMinutes: this.d.configDailyFlushWindowMinutes,
        timeFlushMinutes: this.d.configTimeFlushMinutes,
        cancelHoldDelayMs: this.d.configCancelHoldDelayMs,
        allowLegacyEvents: this.d.configAllowLegacyEvents,
        healthThresholds: {
          warnPendingBatches: this.d.configHealthWarnPendingBatches,
          criticalPendingBatches: this.d.configHealthCriticalPendingBatches,
          warnFailures: this.d.configHealthWarnFailures,
          criticalFailures: this.d.configHealthCriticalFailures,
          warnStaleMs: this.d.configHealthWarnStaleMs,
          criticalStaleMs: this.d.configHealthCriticalStaleMs,
          warnBufferUtil: this.d.configHealthWarnBufferUtil,
          criticalBufferUtil: this.d.configHealthCriticalBufferUtil,
        },
        healthNotifyIntervalsMs: {
          warn: this.d.configHealthNotifyWarnIntervalMs,
          critical: this.d.configHealthNotifyCritIntervalMs,
        },
      },
    });
  }

  private async handleAdminCutPower(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    this.d.hardRemoteOff = true;
    this.appendDangerAudit(request, "cut_power", "/admin/cut-power", "ok", "remote_off");
    await this.persist();

    const quota = computeQuotaDescriptor(
      this.quotaRequestsToday(),
      this.d.hardRemoteOff,
    );

    return json({
      ok: true,
      remoteEnabled: quota.remoteEnabled,
      quotaLevel: quota.quotaLevel,
      modeLabel: quota.modeLabel,
    });
  }

  private async handleAdminRestorePower(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    this.d.hardRemoteOff = false;
    this.appendDangerAudit(request, "restore_power", "/admin/restore-power", "ok", "remote_on");
    await this.persist();

    const quota = computeQuotaDescriptor(
      this.quotaRequestsToday(),
      this.d.hardRemoteOff,
    );

    return json({
      ok: true,
      remoteEnabled: quota.remoteEnabled,
      quotaLevel: quota.quotaLevel,
      modeLabel: quota.modeLabel,
    });
  }

  private async handleAdminFullSync(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    let iterations = 0;
    let lastError: string | undefined;

    while ((this.d.buffer.length > 0 || this.d.pendingBatches.length > 0) && iterations < 20) {
      const result = await this.flushBufferToArchive(true);
      if (!result.ok) {
        lastError = result.error;
        break;
      }
      iterations++;
    }

    const ok = this.d.buffer.length === 0 && this.d.pendingBatches.length === 0 && !lastError;
    this.appendDangerAudit(
      request,
      "full_sync",
      "/admin/full-sync",
      ok ? "ok" : "error",
      lastError || `iterations=${iterations}`,
    );
    await this.persist();

    return json({
      ok,
      remaining: this.d.buffer.length,
      pendingBatches: this.d.pendingBatches.length,
      iterations,
      error: lastError,
    });
  }

  // ---------------------------------------------------------------------------
  // Archive flush + retry/backoff
  // ---------------------------------------------------------------------------

  /**
   * Quarantine the head pending batch when it has exhausted its retry budget.
   * Keeps only a bounded forensic summary so a permanently-poisoned batch
   * (e.g. a structurally invalid batch) cannot head-of-line
   * block every newer batch forever. Returns true when a batch was moved.
   */
  private deadLetterHeadBatchIfExhausted(
    lastStatus: number | null,
    lastError: string,
  ): boolean {
    const head = this.d.pendingBatches[0];
    if (!head || head.attempts < MAX_BATCH_ATTEMPTS) return false;
    return this.deadLetterHeadBatch(lastStatus, lastError);
  }

  /** Unconditional head-batch dead-letter — for errors that classify as
   * guaranteed-to-fail-on-every-retry (payload size), where burning the
   * attempts ladder adds nothing. */
  private deadLetterHeadBatch(
    lastStatus: number | null,
    lastError: string,
  ): boolean {
    const head = this.d.pendingBatches[0];
    if (!head) return false;

    this.d.pendingBatches.shift();
    this.d.pendingEvents = Math.max(0, this.d.pendingEvents - (head.weightedCount || 0));
    this.d.oracleDeadLetters.unshift({
      batchId: head.batch.batchId,
      eventCount: head.weightedCount || 0,
      weightedCount: head.weightedCount || 0,
      attempts: head.attempts,
      createdAt: head.createdAt,
      deadLetteredAt: Date.now(),
      lastStatus,
      lastError: lastError.slice(0, 500),
    });
    this.d.deadLetteredBatchesTotal += 1;
    while (this.d.oracleDeadLetters.length > MAX_DEAD_LETTER_ENTRIES) {
      this.d.oracleDeadLetters.pop();
    }
    logEvent("error", "oracle_batch_dead_lettered", {
      batchId: head.batch.batchId,
      attempts: head.attempts,
      lastStatus,
    });
    this.recordFailure(
      "oracle_forward",
      "dead_lettered",
      `batch ${head.batch.batchId} exhausted ${head.attempts} attempts`,
      1,
      Date.now(),
    );
    return true;
  }

  private async scheduleRetry(): Promise<void> {
    if (!this.d.retryState) {
      this.d.retryState = { ...DEFAULT_RETRY_STATE };
    }

    const rs = this.d.retryState;
    const backoffStepsSeconds = [
      60, // 1 min
      300, // 5 min
      900, // 15 min
      1800, // 30 min
      3600, // 1 hour
      21_600, // 6 hours
      43_200, // 12 hours
      86_400, // 1 day
    ];
    // FIX: first failure (1) should map to index 0 (60s)
    const idx = Math.min(
      Math.max((rs.consecutiveFailures || 0) - 1, 0),
      backoffStepsSeconds.length - 1,
    );
    const backoffSec = backoffStepsSeconds[idx];
    const nextMs = Date.now() + backoffSec * 1000;

    rs.nextRetryAt = nextMs;
    // Earliest-wins: the alarm is one shared bus (daily flush, telemetry
    // retries, changelog sync). Clobbering an earlier armed alarm would delay
    // or lose that machine's transition. (bead ic4n follow-up)
    await this.scheduleAlarmAtEarliest(nextMs);
  }

  /**
   * Helper to find the key with the highest count in a record
   */
  private getTopKey(record: Record<string, number>): string {
    let topKey = "unknown";
    let max = -1;
    for (const [key, val] of Object.entries(record)) {
      if (val > max) {
        max = val;
        topKey = key;
      }
    }
    return topKey;
  }

  private mergeCounts(target: Record<string, number>, source: Record<string, number>): Record<string, number> {
    for (const [key, val] of Object.entries(source)) {
      target[key] = (target[key] || 0) + (val || 0);
    }
    return target;
  }

  private mergeFailureLogs(
    a: Array<{ key: string; source: "cloudflare-do"; stage: string; errorCode: string; errorDetail: string; sampleCount: number; tsUtc: number }> = [],
    b: Array<{ key: string; source: "cloudflare-do"; stage: string; errorCode: string; errorDetail: string; sampleCount: number; tsUtc: number }> = [],
  ): Array<{ key: string; source: "cloudflare-do"; stage: string; errorCode: string; errorDetail: string; sampleCount: number; tsUtc: number }> {
    const map = new Map<string, { key: string; source: "cloudflare-do"; stage: string; errorCode: string; errorDetail: string; sampleCount: number; tsUtc: number }>();
    for (const row of [...a, ...b]) {
      if (!row?.key) continue;
      const existing = map.get(row.key);
      if (!existing) {
        map.set(row.key, {
          key: row.key,
          source: "cloudflare-do",
          stage: row.stage,
          errorCode: row.errorCode,
          errorDetail: row.errorDetail,
          sampleCount: Math.max(0, Math.floor(row.sampleCount || 0)),
          tsUtc: row.tsUtc || Date.now(),
        });
      } else {
        existing.sampleCount += Math.max(0, Math.floor(row.sampleCount || 0));
        if ((row.tsUtc || 0) >= existing.tsUtc) {
          existing.tsUtc = row.tsUtc || existing.tsUtc;
          existing.errorDetail = row.errorDetail || existing.errorDetail;
        }
      }
    }
    return Array.from(map.values())
      .sort((x, y) => y.tsUtc - x.tsUtc)
      .slice(0, MAX_FAILURE_EXPORT_PER_BATCH);
  }

  private normalizeEventCount(value: unknown): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return 1;
    const int = Math.floor(value);
    if (int <= 0) return 1;
    return Math.min(int, MAX_ROLLUP_COUNT);
  }

  private sumWeightedEventCount(events: StoredEvent[]): number {
    if (!Array.isArray(events) || events.length === 0) return 0;
    let total = 0;
    for (const ev of events) {
      total += this.normalizeEventCount(ev?.count);
    }
    return total;
  }

  private recordDeliveryStage(
    deliveryId: string,
    batchId: string,
    stage: DeliveryStage,
    count: number,
    now: number = Date.now(),
  ): void {
    if (!deliveryId || !batchId) return;
    const safeCount = Math.max(0, Math.floor(count || 0));
    if (safeCount <= 0) return;

    const totals = this.d.deliveryMetrics.totals;
    totals[stage] += safeCount;

    let rec = this.d.deliveryMetrics.recent.find((item) => item.deliveryId === deliveryId);
    if (!rec) {
      rec = {
        deliveryId,
        batchId,
        accepted: 0,
        stored: 0,
        forwarded: 0,
        committed: 0,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      };
      this.d.deliveryMetrics.recent.push(rec);
    }
    rec.batchId = batchId;
    rec[stage] += safeCount;
    if (stage === "forwarded") rec.status = "forwarded";
    if (stage === "committed") rec.status = "committed";
    rec.updatedAt = now;

    if (this.d.deliveryMetrics.recent.length > MAX_RECENT_DELIVERIES) {
      this.d.deliveryMetrics.recent = this.d.deliveryMetrics.recent
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_RECENT_DELIVERIES);
    }
  }

  private pruneFailureRollups(now: number = Date.now()): void {
    const floor = now - FAILURE_ROLLUP_RETENTION_MS;
    this.d.failureRollups = this.d.failureRollups
      .filter((item) => item && item.lastTs >= floor)
      .sort((a, b) => b.lastTs - a.lastTs);
    if (this.d.failureRollups.length > MAX_FAILURE_ROLLUPS) {
      this.d.failureRollups = this.d.failureRollups.slice(0, MAX_FAILURE_ROLLUPS);
    }
  }

  private recordFailure(
    stage: string,
    errorCode: string,
    errorDetail: unknown,
    sampleCount: number = 1,
    now: number = Date.now(),
  ): void {
    const normalizedStage = sanitizeString(stage, 64, FIELD_PATTERNS.generic, "unknown_stage");
    const normalizedCode = sanitizeString(errorCode, 64, FIELD_PATTERNS.generic, "unknown_error");
    const detail = normalizeFailureDetail(errorDetail);
    const day = new Date(now).toISOString().slice(0, 10);
    const key = `${day}|${normalizedStage}|${normalizedCode}`;
    const count = Math.max(1, Math.floor(sampleCount || 1));
    const existing = this.d.failureRollups.find((item) => item.key === key);
    if (existing) {
      existing.sampleCount += count;
      existing.unsentCount += count;
      existing.lastTs = now;
      existing.errorDetail = detail;
    } else {
      this.d.failureRollups.push({
        key,
        source: "cloudflare-do",
        stage: normalizedStage,
        errorCode: normalizedCode,
        errorDetail: detail,
        sampleCount: count,
        unsentCount: count,
        firstTs: now,
        lastTs: now,
      });
    }
    this.pruneFailureRollups(now);
  }

  private consumeFailureRollupsForBatch(now: number = Date.now()): Array<{
    key: string;
    source: "cloudflare-do";
    stage: string;
    errorCode: string;
    errorDetail: string;
    sampleCount: number;
    tsUtc: number;
  }> {
    this.pruneFailureRollups(now);
    const unsent = this.d.failureRollups
      .filter((item) => item.unsentCount > 0)
      .sort((a, b) => b.lastTs - a.lastTs)
      .slice(0, MAX_FAILURE_EXPORT_PER_BATCH);
    return unsent.map((item) => ({
      key: item.key,
      source: item.source,
      stage: item.stage,
      errorCode: item.errorCode,
      errorDetail: item.errorDetail,
      sampleCount: item.unsentCount,
      tsUtc: item.lastTs,
    }));
  }

  private markFailureRollupsExported(exported: Array<{ key: string; sampleCount: number }>): void {
    if (!Array.isArray(exported) || exported.length === 0) return;
    const byKey = new Map<string, number>();
    for (const row of exported) {
      if (!row?.key) continue;
      const prev = byKey.get(row.key) || 0;
      byKey.set(row.key, prev + Math.max(0, Math.floor(row.sampleCount || 0)));
    }
    for (const item of this.d.failureRollups) {
      const used = byKey.get(item.key) || 0;
      if (used <= 0) continue;
      item.unsentCount = Math.max(0, item.unsentCount - used);
    }
    this.pruneFailureRollups();
  }

  private mergeTimeBuckets(a: TimeBucket[], b: TimeBucket[]): TimeBucket[] {
    const map = new Map<string, TimeBucket>();
    const addBucket = (bucket: TimeBucket) => {
      const existing = map.get(bucket.bucketStart);
      if (!existing) {
        map.set(bucket.bucketStart, {
          bucketStart: bucket.bucketStart,
          bucketEnd: bucket.bucketEnd,
          totals: { ...bucket.totals },
          counters: { ...bucket.counters },
        });
        return;
      }
      existing.totals.totalEvents += bucket.totals.totalEvents;
      existing.totals.totalDownloads += bucket.totals.totalDownloads;
      existing.totals.totalSuccess += bucket.totals.totalSuccess;
      existing.totals.totalFail += bucket.totals.totalFail;
      this.mergeCounts(existing.counters.byStatus, bucket.counters.byStatus);
      this.mergeCounts(existing.counters.byType, bucket.counters.byType);
      this.mergeCounts(existing.counters.byBrowser, bucket.counters.byBrowser);
      this.mergeCounts(existing.counters.byOs, bucket.counters.byOs);
      this.mergeCounts(existing.counters.byExtVersion, bucket.counters.byExtVersion);
      this.mergeCounts(existing.counters.byLanguage, bucket.counters.byLanguage);
      this.mergeCounts(existing.counters.byCountry, bucket.counters.byCountry);
      this.mergeCounts(existing.counters.byErrorType, bucket.counters.byErrorType);
      this.mergeCounts(existing.counters.successByRetries, bucket.counters.successByRetries);
    };
    a.forEach(addBucket);
    b.forEach(addBucket);
    return Array.from(map.values()).sort((x, y) => x.bucketStart.localeCompare(y.bucketStart));
  }

  private mergePendingBatchesIfNeeded(): void {
    while (this.d.pendingBatches.length > MAX_PENDING_BATCHES) {
      let firstIdx = this.d.pendingBatches.findIndex((b) => (b.attempts ?? 0) === 0);
      let secondIdx = this.d.pendingBatches.findIndex(
        (b, idx) => idx > firstIdx && (b.attempts ?? 0) === 0,
      );
      if (firstIdx === -1 || secondIdx === -1) {
        // Fallback: merge the two oldest batches to enforce a hard cap during outages.
        const sorted = this.d.pendingBatches
          .map((b, idx) => ({ idx, createdAt: b.createdAt || 0 }))
          .sort((a, b) => a.createdAt - b.createdAt);
        if (sorted.length < 2) break;
        firstIdx = sorted[0].idx;
        secondIdx = sorted[1].idx;
      }
      const [second] = this.d.pendingBatches.splice(secondIdx, 1);
      const [first] = this.d.pendingBatches.splice(firstIdx > secondIdx ? firstIdx - 1 : firstIdx, 1);
      if (!first || !second) break;
      const mergedSummary = {
        totals: {
          totalEvents: first.batch.summary.totals.totalEvents + second.batch.summary.totals.totalEvents,
          totalDownloads: first.batch.summary.totals.totalDownloads + second.batch.summary.totals.totalDownloads,
          totalSuccess: first.batch.summary.totals.totalSuccess + second.batch.summary.totals.totalSuccess,
          totalFail: first.batch.summary.totals.totalFail + second.batch.summary.totals.totalFail,
        },
        browsers: this.mergeCounts({ ...first.batch.summary.browsers }, second.batch.summary.browsers),
        os: this.mergeCounts({ ...first.batch.summary.os }, second.batch.summary.os),
        countries: this.mergeCounts({ ...first.batch.summary.countries }, second.batch.summary.countries),
        languages: this.mergeCounts({ ...first.batch.summary.languages }, second.batch.summary.languages),
        versions: this.mergeCounts({ ...first.batch.summary.versions }, second.batch.summary.versions),
        types: this.mergeCounts({ ...first.batch.summary.types }, second.batch.summary.types),
        errorReasons: this.mergeCounts({ ...first.batch.summary.errorReasons }, second.batch.summary.errorReasons),
        topBrowser: "unknown",
        topOs: "unknown",
        topCountry: "unknown",
        topType: "unknown",
      };
      mergedSummary.topBrowser = this.getTopKey(mergedSummary.browsers);
      mergedSummary.topOs = this.getTopKey(mergedSummary.os);
      mergedSummary.topCountry = this.getTopKey(mergedSummary.countries);
      mergedSummary.topType = this.getTopKey(mergedSummary.types);

      const mergedWeightedCount = first.weightedCount + second.weightedCount;
      const now = Date.now();
      const mergedFailureLogs = this.mergeFailureLogs(
        first.batch.failureLogs as Array<{
          key: string;
          source: "cloudflare-do";
          stage: string;
          errorCode: string;
          errorDetail: string;
          sampleCount: number;
          tsUtc: number;
        }> | undefined,
        second.batch.failureLogs as Array<{
          key: string;
          source: "cloudflare-do";
          stage: string;
          errorCode: string;
          errorDetail: string;
          sampleCount: number;
          tsUtc: number;
        }> | undefined,
      );

      const mergedBatch: AnalyticsArchiveBatch = {
        batchId: `do-merge-${now}`,
        generatedAt: now,
        timeZone: "UTC",
        summary: mergedSummary,
        timeBuckets: this.mergeTimeBuckets(first.batch.timeBuckets, second.batch.timeBuckets),
        nonDownloadsDropped: first.batch.nonDownloadsDropped && second.batch.nonDownloadsDropped,
        doState: first.batch.doState,
        uniqueIps: [],
        delivery: {
          deliveryId: `dlv-do-merge-${now}`,
          acceptedCount:
            (first.batch.delivery?.acceptedCount || first.weightedCount) +
            (second.batch.delivery?.acceptedCount || second.weightedCount),
          storedCount:
            (first.batch.delivery?.storedCount || first.weightedCount) +
            (second.batch.delivery?.storedCount || second.weightedCount),
          forwardedCount:
            (first.batch.delivery?.forwardedCount || 0) +
            (second.batch.delivery?.forwardedCount || 0),
          committedCount:
            (first.batch.delivery?.committedCount || 0) +
            (second.batch.delivery?.committedCount || 0),
          createdAt: Math.min(first.createdAt || now, second.createdAt || now),
          minSeq:
            typeof first.batch.delivery?.minSeq === "number" || typeof second.batch.delivery?.minSeq === "number"
              ? Math.min(
                  typeof first.batch.delivery?.minSeq === "number" ? first.batch.delivery.minSeq : Number.MAX_SAFE_INTEGER,
                  typeof second.batch.delivery?.minSeq === "number" ? second.batch.delivery.minSeq : Number.MAX_SAFE_INTEGER,
                )
              : null,
          maxSeq:
            typeof first.batch.delivery?.maxSeq === "number" || typeof second.batch.delivery?.maxSeq === "number"
              ? Math.max(
                  typeof first.batch.delivery?.maxSeq === "number" ? first.batch.delivery.maxSeq : 0,
                  typeof second.batch.delivery?.maxSeq === "number" ? second.batch.delivery.maxSeq : 0,
                )
              : null,
        },
        failureLogs: mergedFailureLogs,
      };
      const merged: PendingArchiveBatch = {
        batch: mergedBatch,
        weightedCount: mergedWeightedCount,
        maxSeq: Math.max(first.maxSeq, second.maxSeq),
        attempts: Math.max(first.attempts ?? 0, second.attempts ?? 0),
        createdAt: Math.min(first.createdAt || Date.now(), second.createdAt || Date.now()),
      };
      this.d.pendingBatches.unshift(merged);
    }
  }

  private maybeCompactBuffer(): void {
    const maxBuffer = this.d.configMaxBufferSize || 50_000;
    if (this.d.buffer.length < Math.floor(maxBuffer * COMPACT_TRIGGER_UTIL)) {
      return;
    }

    const target = Math.floor(maxBuffer * COMPACT_TARGET_UTIL);
    const toCompact = this.d.buffer.length - target;
    if (toCompact <= 0) return;

    const sliceCount = Math.min(toCompact, COMPACT_MAX_BATCH);
    const events = this.d.buffer.slice(0, sliceCount);
    if (events.length === 0) return;

    const batchId = `do-compact-${Date.now()}-${events.length}ev`;
    const batch = this.buildAnalyticsArchiveBatch(events, batchId);
    const maxSeq = events.reduce((m, ev) => Math.max(m, ev.seq || 0), this.d.committedSeq || 0);
    const weightedCount = this.sumWeightedEventCount(events);
    if (batch.delivery) {
      this.recordDeliveryStage(batch.delivery.deliveryId, batch.batchId, "accepted", batch.delivery.acceptedCount);
      this.recordDeliveryStage(batch.delivery.deliveryId, batch.batchId, "stored", batch.delivery.storedCount);
    }
    this.d.pendingBatches.push({
      batch,
      weightedCount,
      maxSeq,
      attempts: 0,
      createdAt: Date.now(),
    });
    this.d.buffer = this.d.buffer.slice(sliceCount);

    this.mergePendingBatchesIfNeeded();
  }

  /**
   * Build an aggregated AnalyticsArchiveBatch from raw events in buffer.
   * Groups events by hour and aggregates counters.
   */
  private buildAnalyticsArchiveBatch(events: StoredEvent[], batchIdOverride?: string): AnalyticsArchiveBatch {
    const now = Date.now();
    
    // 1. Group events by hour bucket (Keep logic for historical data)
    const hourBuckets = new Map<string, StoredEvent[]>();
    for (const ev of events) {
      const ts = ev.timestamp || now;
      const d = new Date(ts);
      // Truncate to hour: "2025-12-11T03:00:00Z"
      const hourKey = d.toISOString().slice(0, 13) + ":00:00Z";
      if (!hourBuckets.has(hourKey)) {
        hourBuckets.set(hourKey, []);
      }
      hourBuckets.get(hourKey)!.push(ev);
    }

    // Aggregate each hour bucket
    const timeBuckets: TimeBucket[] = [];
    for (const [hourStart, evs] of hourBuckets) {
      const bucket = this.aggregateBucket(hourStart, evs);
      timeBuckets.push(bucket);
    }
    timeBuckets.sort((a, b) => a.bucketStart.localeCompare(b.bucketStart));

    // 2. Build Full Batch Summary (Aggregates EVERYTHING)
    const summary: BatchSummary = {
      totals: { totalEvents: 0, totalDownloads: 0, totalSuccess: 0, totalFail: 0 },
      browsers: {},
      os: {},
      countries: {},
      languages: {},
      versions: {},
      types: {},
      errorReasons: {},
      topBrowser: "unknown",
      topOs: "unknown",
      topCountry: "unknown",
      topType: "unknown"
    };
    let minSeq: number | null = null;
    let maxSeq: number | null = null;

    for (const ev of events) {
      const weight = this.normalizeEventCount(ev.count);
      summary.totals.totalEvents += weight;
      if (isDownloadFileType(ev.file_type)) {
        summary.totals.totalDownloads += weight;
        if (ev.status === "success") summary.totals.totalSuccess += weight;
        else summary.totals.totalFail += weight;
      }

      // Aggregations
      const browser = (ev.browser || "unknown").toLowerCase();
      summary.browsers[browser] = (summary.browsers[browser] || 0) + weight;

      const os = (ev.os || "unknown").toLowerCase();
      summary.os[os] = (summary.os[os] || 0) + weight;

      const country = (ev.country || "unknown").toLowerCase();
      summary.countries[country] = (summary.countries[country] || 0) + weight;

      const lang = (ev.language || "unknown").toLowerCase();
      summary.languages[lang] = (summary.languages[lang] || 0) + weight;

      const ver = sanitizeString(ev.ext_version, 32, FIELD_PATTERNS.generic, "0.0.0");
      summary.versions[ver] = (summary.versions[ver] || 0) + weight;

      const type = (ev.file_type || "unknown").toLowerCase();
      summary.types[type] = (summary.types[type] || 0) + weight;

      if (ev.status === "fail") {
        const err = (ev.error_type || "unknown").toLowerCase();
        summary.errorReasons[err] = (summary.errorReasons[err] || 0) + weight;
      }
      if (typeof ev.seq === "number" && Number.isFinite(ev.seq)) {
        minSeq = minSeq == null ? ev.seq : Math.min(minSeq, ev.seq);
        maxSeq = maxSeq == null ? ev.seq : Math.max(maxSeq, ev.seq);
      }
    }

    // Calculate "Top" stats
    summary.topBrowser = this.getTopKey(summary.browsers);
    summary.topOs = this.getTopKey(summary.os);
    summary.topCountry = this.getTopKey(summary.countries);
    summary.topType = this.getTopKey(summary.types);

    // 3. Build DO state snapshot
    const quota = computeQuotaDescriptor(this.quotaRequestsToday(), this.d.hardRemoteOff);
    const doState: DOStateBatch = {
      ok: true,
      totalEvents: this.d.totalEvents,
      totalDownloads: this.d.totalDownloads,
      totalSuccess: this.d.totalSuccess,
      totalFail: this.d.totalFail,
      pendingEvents: this.d.pendingEvents,
      lastEventAt: this.d.lastEventAt,
      lastFlushAt: this.d.lastFlushAt,
      quota,
      envSnapshot: {
        maxBatchEvents: this.env.MAX_BATCH_EVENTS || "n/a",
        archiveMode: this.env.SITE_CACHE_DB ? "d1" : "unconfigured",
      },
    };

    // Generate stable batch ID using sequence number (doesn't change on retry)
    const batchId = batchIdOverride || `do-seq${this.d.batchSeq}-${events.length}ev`;
    const weightedCount = this.sumWeightedEventCount(events);
    const failureLogs = this.consumeFailureRollupsForBatch(now);

    // PRIVACY FIX: IP collection disabled per PRIVACY.md policy
    // The privacy policy states IPs are never stored, so we don't send them to Oracle
    // This disables the Geo Map feature but aligns code with documented privacy claims
    // To re-enable, update PRIVACY.md to disclose IP storage and uncomment the code below
    const uniqueIps: string[] = [];  // Disabled for privacy compliance

    // LEAN INGESTION: Only send summaries, NOT raw events or IPs
    // This reduces payload size and maintains privacy compliance
    return {
      batchId,
      generatedAt: now,
      timeZone: "UTC",
      // Tells the daily history that these splits hold downloads only.
      nonDownloadsDropped: true,
      summary,      // Aggregated counters
      timeBuckets,  // Hourly aggregates
      doState,      // DO health snapshot
      delivery: {
        deliveryId: `dlv-${batchId}`,
        acceptedCount: weightedCount,
        storedCount: weightedCount,
        forwardedCount: 0,
        committedCount: 0,
        createdAt: now,
        minSeq,
        maxSeq,
      },
      failureLogs,
      uniqueIps,    // Empty - IPs not collected per privacy policy
      // NOTE: Raw events intentionally excluded to reduce payload size
    };

  }

  private aggregateBucket(hourStart: string, events: StoredEvent[]): TimeBucket {
    const totals: BucketTotals = {
      totalEvents: 0,
      totalDownloads: 0,
      totalSuccess: 0,
      totalFail: 0,
    };

    const counters: BucketCounters = {
      byStatus: {},
      byType: {},
      byBrowser: {},
      byOs: {},
      byExtVersion: {},
      byLanguage: {},
      byCountry: {},
      byErrorType: {},
      successByRetries: {},
    };

    for (const ev of events) {
      const weight = this.normalizeEventCount(ev.count);
      totals.totalEvents += weight;
      // totalDownloads = download attempts only (see download-types.ts)
      if (isDownloadFileType(ev.file_type)) {
        totals.totalDownloads += weight;
        if (ev.status === "success") {
          totals.totalSuccess += weight;
        } else {
          totals.totalFail += weight;
        }
      }

      // Aggregate counters
      const status = ev.status || "unknown";
      counters.byStatus[status] = (counters.byStatus[status] || 0) + weight;

      const type = (ev.file_type || "unknown").toLowerCase();
      counters.byType[type] = (counters.byType[type] || 0) + weight;

      const browser = (ev.browser || "unknown").toLowerCase();
      counters.byBrowser[browser] = (counters.byBrowser[browser] || 0) + weight;

      const os = (ev.os || "unknown").toLowerCase();
      counters.byOs[os] = (counters.byOs[os] || 0) + weight;

      const extVer = sanitizeString(ev.ext_version, 32, FIELD_PATTERNS.generic, "0.0.0");
      counters.byExtVersion[extVer] = (counters.byExtVersion[extVer] || 0) + weight;

      const lang = (ev.language || "unknown").toLowerCase();
      counters.byLanguage[lang] = (counters.byLanguage[lang] || 0) + weight;

      const country = (ev.country || "unknown").toLowerCase();
      counters.byCountry[country] = (counters.byCountry[country] || 0) + weight;

      if (ev.status === "fail") {
        const errType = (ev.error_type || "unknown").toLowerCase();
        counters.byErrorType[errType] = (counters.byErrorType[errType] || 0) + weight;
      }
    }

    // Calculate bucket end (1 hour later)
    const startDate = new Date(hourStart);
    const endDate = new Date(startDate.getTime() + 60 * 60 * 1000);
    const bucketEnd = endDate.toISOString().slice(0, 19) + "Z";

    return {
      bucketStart: hourStart,
      bucketEnd,
      totals,
      counters,
    };
  }

  /**
   * Optional external analytics mirror (e.g. a restored Oracle server).
   * Empty/unset stays fully Cloudflare-only. HTTPS required except loopback.
   */
  private oracleMirrorBaseUrl(): string {
    const raw = (this.env.ORACLE_ENDPOINT || "").trim().replace(/\/+$/, "");
    if (!raw) return "";
    if (raw.startsWith("https://")) return raw;
    if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(raw)) return raw;
    logEvent("warn", "oracle_mirror_endpoint_rejected", { reason: "insecure_scheme" });
    return "";
  }

  /**
   * Best-effort mirror of an archived batch to the external backend. Single
   * attempt, time-boxed; any failure is logged and rolled up but never blocks
   * the pipeline (the D1 archive already holds the data).
   */
  private async forwardArchivedBatchToOracle(payloadText: string, kind: "extension-batch" | "website-events"): Promise<void> {
    const base = this.oracleMirrorBaseUrl();
    if (!base) return;
    const path = kind === "website-events" ? "/api/internal/website/events/batch" : "/ingest-batch";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("oracle_mirror_timeout"), 5000);
    try {
      const res = await fetch(`${base}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-do-secret": this.env.DO_SHARED_SECRET || "",
        },
        body: payloadText,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`oracle_http_${res.status}`);
      }
      this.d.oracleMirrorForwards += 1;
      this.d.oracleMirrorLastOkAtUtc = Date.now();
      this.d.oracleMirrorLastError = null;
      await this.persist();
    } catch (error) {
      const msg = trimAndLimitString(String(error), 240) || "oracle_mirror_forward_failed";
      this.d.oracleMirrorFailures += 1;
      this.d.oracleMirrorLastError = msg;
      logEvent("warn", "oracle_mirror_forward_failed", { kind, error: msg });
      this.recordFailure("oracle_mirror", "forward_error", msg, 1, Date.now());
      await this.persist();
    } finally {
      clearTimeout(timer);
    }
  }

  private async flushBufferToArchive(
    _force: boolean,
  ): Promise<{ ok: boolean; sent: number; error?: string }> {
    const now = Date.now();

    if (!this.d.buffer.length && this.d.pendingBatches.length === 0) {
      // Nothing to flush; clear retry state + alarm.
      this.d.lastFlushAt = now;
      this.d.retryState = { ...DEFAULT_RETRY_STATE };
      await this.scheduleNextMidnightAlarm();
      await this.persist();
      return { ok: true, sent: 0 };
    }

    // Archive target: aggregated batches persist to D1 (edge-local); the
    // legacy external analytics backend is no longer part of the pipeline.
    const archiveDb = this.env.SITE_CACHE_DB ?? null;
    if (!archiveDb) {
      const msg = "SITE_CACHE_DB is not configured";
      if (!this.d.retryState) this.d.retryState = { ...DEFAULT_RETRY_STATE };
      this.d.retryState.lastError = msg;
      this.d.retryState.lastFlushAttemptAt = now;
      logEvent("error", "archive_misconfigured", {
        error: msg,
        reason: "d1_binding_missing",
      });
      this.recordFailure("archive_forward", "misconfigured", msg, 1, now);
      // Don't schedule retries if the archive is missing - just report error
      await this.state.storage.deleteAlarm();
      await this.persist();
      return { ok: false, sent: 0, error: msg };
    }

    const maxBatchEnv =
      parseInt(this.env.MAX_BATCH_EVENTS || "10000", 10) || 10000;
    // FIX: even "force" should chunk; force just means "try now / bypass gating"
    let eventsToFlush: StoredEvent[] = [];
    let oracleBatch: AnalyticsArchiveBatch | null = null;
    let pendingMeta: PendingArchiveBatch | null = null;

    if (this.d.pendingBatches.length > 0) {
      pendingMeta = this.d.pendingBatches[0];
      oracleBatch = pendingMeta.batch;
      pendingMeta.attempts = (pendingMeta.attempts ?? 0) + 1;
    } else {
      eventsToFlush = this.d.buffer.slice(0, maxBatchEnv);
      oracleBatch = this.buildAnalyticsArchiveBatch(eventsToFlush);
    }
    if (!oracleBatch) {
      return { ok: false, sent: 0, error: "no_oracle_batch" };
    }
    const flushWeightedCount = pendingMeta
      ? Math.max(
          pendingMeta.weightedCount || 0,
          oracleBatch.delivery?.acceptedCount || 0,
        )
      : this.sumWeightedEventCount(eventsToFlush);

    if (!oracleBatch.delivery) {
      oracleBatch.delivery = {
        deliveryId: `dlv-${oracleBatch.batchId}`,
        acceptedCount: flushWeightedCount,
        storedCount: flushWeightedCount,
        forwardedCount: 0,
        committedCount: 0,
        createdAt: now,
      };
    }
    if (!pendingMeta) {
      this.recordDeliveryStage(
        oracleBatch.delivery.deliveryId,
        oracleBatch.batchId,
        "accepted",
        oracleBatch.delivery.acceptedCount,
        now,
      );
      this.recordDeliveryStage(
        oracleBatch.delivery.deliveryId,
        oracleBatch.batchId,
        "stored",
        oracleBatch.delivery.storedCount,
        now,
      );
    }

    const stashFailedBatch = () => {
      if (pendingMeta || !oracleBatch || eventsToFlush.length === 0) return;
      const maxSeq = eventsToFlush.reduce(
        (m, ev) => Math.max(m, ev.seq || 0),
        this.d.committedSeq || 0,
      );
      this.d.pendingBatches.push({
        batch: oracleBatch,
        weightedCount: this.sumWeightedEventCount(eventsToFlush),
        maxSeq,
        attempts: 1,
        createdAt: now,
      });
      this.d.buffer = this.d.buffer.slice(eventsToFlush.length);
      this.mergePendingBatchesIfNeeded();
    };

    const targetPath = "d1://event_archive";
    logEvent("info", "archive_flush_attempt", {
      target: targetPath,
      fromPendingBatch: !!pendingMeta,
      eventCount: eventsToFlush.length,
    });

    if (!this.d.retryState) this.d.retryState = { ...DEFAULT_RETRY_STATE };
    this.d.retryState.lastFlushAttemptAt = now;
    if (pendingMeta) {
      oracleBatch.failureLogs = this.consumeFailureRollupsForBatch(now);
    }
    if (oracleBatch.delivery.forwardedCount < flushWeightedCount) {
      const forwardedDelta = flushWeightedCount - oracleBatch.delivery.forwardedCount;
      oracleBatch.delivery.forwardedCount += forwardedDelta;
      this.recordDeliveryStage(
        oracleBatch.delivery.deliveryId,
        oracleBatch.batchId,
        "forwarded",
        forwardedDelta,
        now,
      );
    }

    try {
      // Archive the aggregated batch envelope to D1 (edge-local storage).
      const archiveResult = await archiveBatch(archiveDb, {
        batchId: oracleBatch.batchId,
        kind: "extension-batch",
        createdAtUtc: oracleBatch.generatedAt,
        eventCount: eventsToFlush.length,
        weightedCount: flushWeightedCount,
        payload: JSON.stringify(oracleBatch),
      });
      if (!archiveResult.ok) {
        const msg = archiveResult.error || "archive_write_failed";
        this.d.retryState.lastError = msg;
        this.d.retryState.consecutiveFailures += 1;
        logEvent("warn", "archive_flush_failed", { error: msg });
        this.recordFailure("archive_forward", "write_error", msg, 1, now);
        // 0k86: a size-classified failure fails EVERY retry identically —
        // dead-letter the queued batch now instead of exhausting the ladder.
        if (msg === PAYLOAD_TOO_LARGE_ERROR && pendingMeta) {
          this.deadLetterHeadBatch(null, msg);
        } else {
          this.deadLetterHeadBatchIfExhausted(null, msg);
        }
        stashFailedBatch();
        await this.scheduleRetry();
        await this.persist();
        return { ok: false, sent: 0, error: msg };
      }

      // Optional mirror: when ORACLE_ENDPOINT is configured, forward the exact
      // archived envelope best-effort. The D1 archive stays authoritative —
      // mirror failures never block the commit or trigger the retry ladder.
      if (this.oracleMirrorBaseUrl()) {
        const envelopeText = JSON.stringify(oracleBatch);
        this.state.waitUntil(
          this.forwardArchivedBatchToOracle(envelopeText, "extension-batch").catch(() => {}),
        );
      }

      // Success: drop the sent events or pending batch and increment batch sequence
      if (pendingMeta) {
        this.d.pendingBatches.shift();
        this.d.pendingEvents = Math.max(0, this.d.pendingEvents - pendingMeta.weightedCount);
        this.d.committedSeq = Math.max(this.d.committedSeq, pendingMeta.maxSeq);
      } else {
        const maxSeq = eventsToFlush.reduce((m, ev) => Math.max(m, ev.seq || 0), this.d.committedSeq || 0);
        const weightedCount = this.sumWeightedEventCount(eventsToFlush);
        this.d.buffer = this.d.buffer.slice(eventsToFlush.length);
        this.d.pendingEvents = Math.max(
          0,
          this.d.pendingEvents - weightedCount,
        );
        this.d.committedSeq = Math.max(this.d.committedSeq, maxSeq);
      }
      this.d.lastFlushAt = now;
      this.d.batchSeq += 1; // Increment so next batch gets new ID
      if (oracleBatch.delivery.committedCount < flushWeightedCount) {
        const committedDelta = flushWeightedCount - oracleBatch.delivery.committedCount;
        oracleBatch.delivery.committedCount += committedDelta;
        this.recordDeliveryStage(
          oracleBatch.delivery.deliveryId,
          oracleBatch.batchId,
          "committed",
          committedDelta,
          now,
        );
      }
      this.markFailureRollupsExported(
        (oracleBatch.failureLogs || []).map((row) => ({
          key: row.key,
          sampleCount: row.sampleCount,
        })),
      );
      this.d.retryState = { ...DEFAULT_RETRY_STATE };
      await this.scheduleNextMidnightAlarm();
      await this.persist();

      return {
        ok: true,
        sent: flushWeightedCount,
      };
    } catch (err: unknown) {
      const msg = `Archive flush error: ${String(err)}`;
      if (!this.d.retryState) this.d.retryState = { ...DEFAULT_RETRY_STATE };
      this.d.retryState.lastError = msg;
      this.d.retryState.consecutiveFailures += 1;
      logEvent("error", "archive_flush_exception", { error: String(err) });
      this.recordFailure("archive_forward", "exception", msg, 1, now);
      // Mirror the ok:false branch: an exception path must also dead-letter
      // the head batch once its attempts are exhausted, or a poison batch
      // whose failures throw (not return ok:false) retries forever.
      this.deadLetterHeadBatchIfExhausted(null, msg);
      stashFailedBatch();
      await this.scheduleRetry();
      await this.persist();
      return { ok: false, sent: 0, error: msg };
    }
  }
  /**
   * Public endpoint for the extension to fetch the changelog.
   * Returns sorted entries and current config.
   */
  private async handleGetChangelog(): Promise<Response> {
    const sorted = this.getSortedChangelogEntries();
    const sync = this.getChangelogSyncState();
    return json(
      {
        ok: true,
        entries: sorted,
        config: this.d.changelogConfig,
        meta: {
          liveUpdatedAt: this.d.changelogConfig.lastUpdated ?? null,
          applyMode: sync.applyMode,
          lastAutoSyncAt: sync.lastAutoSyncAt,
          lastAutoSyncStatus: sync.lastAutoSyncStatus,
        },
      },
      {
        headers: {
          "cache-control": "no-store, max-age=0, must-revalidate",
        },
      },
    );
  }

  private getSortedChangelogEntries(): ChangelogEntry[] {
    return [...this.d.changelog].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }

  private getChangelogSyncState(): {
    applyMode: ChangelogApplyMode;
    autoSyncEnabled: boolean;
    autoSyncIntervalMinutes: number;
    lastAutoSyncAt: number | null;
    lastAutoSyncStatus: ChangelogSyncStatus;
    lastAutoSyncError: string | null;
    nextAutoSyncAt: number | null;
  } {
    return {
      applyMode: normalizeChangelogApplyMode(this.d.changelogConfig.applyMode),
      autoSyncEnabled: this.d.changelogConfig.autoSyncEnabled === true,
      autoSyncIntervalMinutes: normalizeAutoSyncIntervalMinutes(this.d.changelogConfig.autoSyncIntervalMinutes),
      lastAutoSyncAt: this.d.changelogConfig.lastAutoSyncAt ?? null,
      lastAutoSyncStatus: normalizeChangelogSyncStatus(this.d.changelogConfig.lastAutoSyncStatus),
      lastAutoSyncError: trimAndLimitString(this.d.changelogConfig.lastAutoSyncError, 320) || null,
      nextAutoSyncAt: this.d.changelogConfig.nextAutoSyncAt ?? null,
    };
  }

  private getAdminChangelogStatePayload(): Record<string, unknown> {
    const entries = this.getSortedChangelogEntries();
    const revisions = [...(this.d.changelogRevisions || [])].sort((a, b) => b.createdAt - a.createdAt);
    const sync = this.getChangelogSyncState();
    return {
      ok: true,
      // Backward compatibility
      entries,
      config: this.d.changelogConfig,
      history: revisions,
      // New explicit lifecycle payload
      live: {
        entries,
        config: this.d.changelogConfig,
        meta: {
          lastUpdatedAt: this.d.changelogConfig.lastUpdated ?? null,
          liveHash: this.d.changelogConfig.liveHash || computeChangelogLiveHash(entries),
        },
      },
      draft: this.d.changelogDraft,
      sync,
    };
  }

  private async parseMarkdownToEntries(params: {
    markdown?: unknown;
    markdownUrl?: unknown;
    now: number;
  }): Promise<
    | { ok: false; error: string; status: number }
    | {
        ok: true;
        markdown: string;
        markdownUrl?: string;
        source: "manual" | "github";
        errors: string[];
        entries: ChangelogEntry[];
        valid: boolean;
      }
  > {
    const markdownInput = trimAndLimitString(params.markdown, 750_000);
    const markdownUrl = trimAndLimitString(params.markdownUrl, 600);
    let markdown = markdownInput;
    let source: "manual" | "github" = "manual";

    if (!markdown && markdownUrl) {
      const fetched = await this.fetchMarkdownFromUrl(markdownUrl);
      if (!fetched.ok) {
        return { ok: false, error: fetched.error, status: 400 };
      }
      markdown = fetched.markdown;
      source = "github";
    }

    if (!markdown) {
      return { ok: false, error: "markdown_required", status: 400 };
    }

    const parsed = parseUserFriendlyChangelogMarkdown(markdown);
    const entries = toStructuredChangelogEntries(parsed, source, params.now);
    if (entries.length === 0) {
      return { ok: false, error: "markdown_parse_failed", status: 400 };
    }

    return {
      ok: true,
      markdown,
      markdownUrl: markdownUrl || undefined,
      source,
      errors: parsed.errors,
      entries,
      valid: parsed.errors.length === 0,
    };
  }

  private async applyAutoGithubSync(options: {
    now: number;
    actor: string;
    source: "alarm" | "manual";
  }): Promise<{ ok: boolean; updated: boolean; error?: string }> {
    const mode = normalizeChangelogApplyMode(this.d.changelogConfig.applyMode);
    const autoSyncEnabled = this.d.changelogConfig.autoSyncEnabled === true;
    const intervalMinutes = normalizeAutoSyncIntervalMinutes(this.d.changelogConfig.autoSyncIntervalMinutes);
    const nextAutoSyncAt = options.now + intervalMinutes * 60_000;

    if (mode !== "auto_github" || !autoSyncEnabled) {
      return { ok: false, updated: false, error: "auto_mode_disabled" };
    }

    const markdownUrl =
      trimAndLimitString(this.d.changelogConfig.markdownSourceUrl, 600) || USER_FRIENDLY_CHANGELOG_GITHUB_URL;
    const parsed = await this.parseMarkdownToEntries({
      markdownUrl,
      now: options.now,
    });

    if (!parsed.ok) {
      this.d.changelogConfig = {
        ...this.d.changelogConfig,
        applyMode: mode,
        autoSyncEnabled,
        autoSyncIntervalMinutes: intervalMinutes,
        lastAutoSyncStatus: "error",
        lastAutoSyncError: parsed.error,
        nextAutoSyncAt,
      };
      return { ok: false, updated: false, error: parsed.error };
    }

    const nextHash = computeChangelogLiveHash(parsed.entries);
    const prevHash = trimAndLimitString(this.d.changelogConfig.liveHash, 2_000_000);
    const changed = nextHash !== prevHash;
    if (changed) {
      this.d.changelog = parsed.entries;
      this.appendChangelogRevision({
        id: `rev-${options.now}-${Math.floor(secureRandom() * 1000000)}`,
        source: "github_auto",
        createdAt: options.now,
        actor: options.actor || options.source,
        markdownUrl,
        markdownLength: parsed.markdown.length,
        releases: parsed.entries.length,
        valid: parsed.valid,
        errors: parsed.errors.length > 0 ? parsed.errors.slice(0, 8) : undefined,
      });
    }

    this.d.changelogDraft = {
      markdown: parsed.markdown,
      markdownUrl,
      entries: parsed.entries,
      errors: parsed.errors.slice(0, 20),
      valid: parsed.valid,
      updatedAt: options.now,
      source: "github",
    };

    this.d.changelogConfig = {
      ...this.d.changelogConfig,
      applyMode: mode,
      autoSyncEnabled,
      autoSyncIntervalMinutes: intervalMinutes,
      markdownSourceUrl: markdownUrl,
      markdownHelpUrl: this.d.changelogConfig.markdownHelpUrl || USER_FRIENDLY_CHANGELOG_GITHUB_URL,
      lastParsedAt: options.now,
      lastUpdated: changed ? options.now : this.d.changelogConfig.lastUpdated,
      lastAutoSyncAt: options.now,
      lastAutoSyncStatus: "ok",
      lastAutoSyncError: undefined,
      nextAutoSyncAt,
      liveHash: nextHash,
    };

    return { ok: true, updated: changed };
  }

  private async ensureChangelogAutoSyncAlarm(now: number): Promise<boolean> {
    const mode = normalizeChangelogApplyMode(this.d.changelogConfig.applyMode);
    const autoSyncEnabled = this.d.changelogConfig.autoSyncEnabled === true;
    if (mode !== "auto_github" || !autoSyncEnabled) {
      return false;
    }
    const intervalMinutes = normalizeAutoSyncIntervalMinutes(this.d.changelogConfig.autoSyncIntervalMinutes);
    const existingNext = clampInt(this.d.changelogConfig.nextAutoSyncAt, 0, Number.MAX_SAFE_INTEGER, 0);
    const nextAt = existingNext > now ? existingNext : now + intervalMinutes * 60_000;
    const changed = nextAt !== existingNext;
    this.d.changelogConfig.nextAutoSyncAt = nextAt;
    this.d.changelogConfig.autoSyncIntervalMinutes = intervalMinutes;
    await this.scheduleAlarmAtEarliest(nextAt);
    return changed;
  }

  private async fetchMarkdownFromUrl(url: string): Promise<{ ok: true; markdown: string } | { ok: false; error: string }> {
    const target = trimAndLimitString(url, 600);
    if (!target) return { ok: false, error: "markdown_url_required" };
    let parsed: URL;
    try {
      parsed = new URL(target);
    } catch {
      return { ok: false, error: "invalid_markdown_url" };
    }
    if (parsed.protocol !== "https:") {
      return { ok: false, error: "markdown_url_must_be_https" };
    }
    if (!CHANGELOG_ALLOWED_MARKDOWN_HOSTS.has(parsed.hostname)) {
      return { ok: false, error: "markdown_url_host_not_allowed" };
    }
    if (parsed.username || parsed.password || parsed.port) {
      return { ok: false, error: "markdown_url_host_not_allowed" };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      // redirect: "error" — a redirect could bounce the allowlisted host onto
      // an arbitrary origin; raw.githubusercontent.com serves 200s directly.
      const res = await fetch(parsed.toString(), {
        method: "GET",
        signal: controller.signal,
        redirect: "error",
      });
      if (!res.ok) {
        return { ok: false, error: `markdown_fetch_failed_${res.status}` };
      }
      const contentLength = clampInt(res.headers.get("content-length"), 0, Number.MAX_SAFE_INTEGER, 0);
      if (contentLength > CHANGELOG_MARKDOWN_MAX_BYTES) {
        return { ok: false, error: "markdown_too_large" };
      }
      const contentType = (res.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
      if (contentType && !CHANGELOG_ALLOWED_CONTENT_TYPES.has(contentType)) {
        return { ok: false, error: "markdown_content_type_invalid" };
      }
      const rawMarkdown = await res.text();
      if (rawMarkdown.length > CHANGELOG_MARKDOWN_MAX_BYTES) {
        return { ok: false, error: "markdown_too_large" };
      }
      const markdown = trimAndLimitString(rawMarkdown, CHANGELOG_MARKDOWN_MAX_BYTES);
      if (!markdown) return { ok: false, error: "markdown_empty" };
      return { ok: true, markdown };
    } catch {
      return { ok: false, error: "markdown_fetch_failed" };
    } finally {
      clearTimeout(timeout);
    }
  }

  private appendChangelogRevision(revision: ChangelogRevision): void {
    const next = [revision, ...(this.d.changelogRevisions || [])];
    this.d.changelogRevisions = next.slice(0, 100);
  }

  private async handleAdminGetChangelogState(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    return json(this.getAdminChangelogStatePayload());
  }

  private async handleAdminParseChangelog(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    let body: { markdown?: string; markdownUrl?: string };
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }

    let markdown = trimAndLimitString(body.markdown, 750_000);
    let source: "manual" | "github" | "import" = "manual";
    let markdownUrl: string | undefined;
    if (!markdown && body.markdownUrl) {
      markdownUrl = trimAndLimitString(body.markdownUrl, 600);
      const fetched = await this.fetchMarkdownFromUrl(markdownUrl);
      if (!fetched.ok) {
        return json({ ok: false, error: fetched.error }, { status: 400 });
      }
      markdown = fetched.markdown;
      source = "github";
    }
    if (!markdown) {
      return json({ ok: false, error: "markdown_required" }, { status: 400 });
    }

    const parsed = parseUserFriendlyChangelogMarkdown(markdown);
    const entries = toStructuredChangelogEntries(parsed, source, Date.now());
    return json({
      ok: true,
      valid: parsed.errors.length === 0 && entries.length > 0,
      errors: parsed.errors,
      entries,
      source,
      markdownUrl: markdownUrl || null,
    });
  }

  private async handleAdminChangelogHistory(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const revisions = [...(this.d.changelogRevisions || [])].sort((a, b) => b.createdAt - a.createdAt);
    return json({
      ok: true,
      history: revisions,
    });
  }

  private async handleAdminSaveChangelogRules(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    let body: { rules?: unknown };
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }
    const now = Date.now();
    this.d.changelogConfig = {
      ...this.d.changelogConfig,
      rules: sanitizeNotificationRules(body.rules),
      lastUpdated: now,
    };
    await this.persist();
    return json(this.getAdminChangelogStatePayload());
  }

  private async handleAdminSaveChangelogDraft(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    let body: { markdown?: unknown; markdownUrl?: unknown };
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }
    const now = Date.now();
    const parsed = await this.parseMarkdownToEntries({
      markdown: body.markdown,
      markdownUrl: body.markdownUrl,
      now,
    });
    if (!parsed.ok) {
      return json({ ok: false, error: parsed.error }, { status: parsed.status });
    }

    this.d.changelogDraft = {
      markdown: parsed.markdown,
      markdownUrl: parsed.markdownUrl,
      entries: parsed.entries,
      errors: parsed.errors.slice(0, 20),
      valid: parsed.valid,
      updatedAt: now,
      source: parsed.source,
    };
    this.d.changelogConfig = {
      ...this.d.changelogConfig,
      markdownSourceUrl:
        parsed.markdownUrl || this.d.changelogConfig.markdownSourceUrl || USER_FRIENDLY_CHANGELOG_GITHUB_URL,
      markdownHelpUrl: this.d.changelogConfig.markdownHelpUrl || USER_FRIENDLY_CHANGELOG_GITHUB_URL,
      lastParsedAt: now,
      lastUpdated: now,
    };
    await this.persist();
    return json(this.getAdminChangelogStatePayload());
  }

  private async handleAdminPublishChangelogDraft(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const mode = normalizeChangelogApplyMode(this.d.changelogConfig.applyMode);
    if (mode !== "manual") {
      return json({ ok: false, error: "manual_mode_required" }, { status: 409 });
    }
    if (!this.d.changelogDraft || this.d.changelogDraft.entries.length === 0) {
      return json({ ok: false, error: "draft_missing" }, { status: 400 });
    }
    const now = Date.now();
    const actor = trimAndLimitString(request.headers.get("CF-Connecting-IP") || "admin", 120) || "admin";
    this.d.changelog = this.d.changelogDraft.entries;
    const nextHash = computeChangelogLiveHash(this.d.changelog);
    this.d.changelogConfig = {
      ...this.d.changelogConfig,
      applyMode: mode,
      lastUpdated: now,
      lastParsedAt: now,
      liveHash: nextHash,
    };
    this.appendChangelogRevision({
      id: `rev-${now}-${Math.floor(secureRandom() * 1000000)}`,
      source: this.d.changelogDraft.source === "github" ? "github" : "manual",
      createdAt: now,
      actor,
      markdownUrl: this.d.changelogDraft.markdownUrl,
      markdownLength: this.d.changelogDraft.markdown.length,
      releases: this.d.changelog.length,
      valid: this.d.changelogDraft.valid,
      errors: this.d.changelogDraft.errors.length > 0 ? this.d.changelogDraft.errors.slice(0, 8) : undefined,
    });
    await this.persist();
    return json(this.getAdminChangelogStatePayload());
  }

  private async handleAdminSetChangelogMode(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    let body: {
      applyMode?: unknown;
      autoSyncEnabled?: unknown;
      autoSyncIntervalMinutes?: unknown;
      markdownSourceUrl?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }

    const now = Date.now();
    const applyMode = normalizeChangelogApplyMode(body.applyMode ?? this.d.changelogConfig.applyMode);
    const explicitAutoSync = typeof body.autoSyncEnabled === "boolean" ? body.autoSyncEnabled : null;
    const nextAutoSyncEnabled = applyMode === "auto_github"
      ? explicitAutoSync ?? true
      : false;
    const autoSyncIntervalMinutes = normalizeAutoSyncIntervalMinutes(
      body.autoSyncIntervalMinutes ?? this.d.changelogConfig.autoSyncIntervalMinutes,
    );
    const markdownSourceUrl =
      trimAndLimitString(body.markdownSourceUrl, 600) ||
      trimAndLimitString(this.d.changelogConfig.markdownSourceUrl, 600) ||
      USER_FRIENDLY_CHANGELOG_GITHUB_URL;

    this.d.changelogConfig = {
      ...this.d.changelogConfig,
      applyMode,
      autoSyncEnabled: nextAutoSyncEnabled,
      autoSyncIntervalMinutes,
      markdownSourceUrl,
      markdownHelpUrl: this.d.changelogConfig.markdownHelpUrl || USER_FRIENDLY_CHANGELOG_GITHUB_URL,
      nextAutoSyncAt:
        applyMode === "auto_github" && nextAutoSyncEnabled
          ? now + autoSyncIntervalMinutes * 60_000
          : undefined,
      lastUpdated: now,
    };
    const changed = await this.ensureChangelogAutoSyncAlarm(now);
    if (!changed && (applyMode !== "auto_github" || !nextAutoSyncEnabled)) {
      this.d.changelogConfig.nextAutoSyncAt = undefined;
    }
    await this.persist();
    return json(this.getAdminChangelogStatePayload());
  }

  private async handleAdminSyncChangelogNow(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const now = Date.now();
    const actor = trimAndLimitString(request.headers.get("CF-Connecting-IP") || "admin", 120) || "admin";
    const result = await this.applyAutoGithubSync({ now, actor, source: "manual" });
    await this.ensureChangelogAutoSyncAlarm(now);
    await this.persist();
    if (!result.ok) {
      const payload = this.getAdminChangelogStatePayload();
      return json({ ...payload, ok: false, error: result.error || "sync_failed" }, { status: 400 });
    }
    const payload = this.getAdminChangelogStatePayload();
    return json({ ...payload, ok: true, updated: result.updated });
  }

  /**
   * Admin endpoint to update changelog or config.
   * Expects JSON body with `changelog` (array) or `config` (object) or both.
   */
  private async handleAdminUpdateChangelog(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    try {
      const body = await request.json() as {
        changelog?: unknown;
        config?: ChangelogConfig;
        markdown?: string;
        markdownUrl?: string;
        previewOnly?: boolean;
      };

      let updated = false;
      const now = Date.now();
      const previewOnly = body.previewOnly === true;
      const actor = trimAndLimitString(request.headers.get("CF-Connecting-IP") || "admin", 120) || "admin";
      let parsedErrors: string[] = [];
      let markdownSource: "manual" | "github" | "import" | null = null;
      let markdownUrl: string | undefined;
      let changelogFromMarkdown: ChangelogEntry[] | null = null;
      let markdownLength = 0;

      if (body.markdown || body.markdownUrl) {
        const parsed = await this.parseMarkdownToEntries({
          markdown: body.markdown,
          markdownUrl: body.markdownUrl,
          now,
        });
        if (!parsed.ok) {
          return json({ ok: false, error: parsed.error }, { status: parsed.status });
        }
        parsedErrors = parsed.errors;
        markdownSource = parsed.source;
        markdownUrl = parsed.markdownUrl;
        markdownLength = parsed.markdown.length;
        changelogFromMarkdown = parsed.entries;
        if (!previewOnly) {
          this.d.changelogDraft = {
            markdown: parsed.markdown,
            markdownUrl: parsed.markdownUrl,
            entries: parsed.entries,
            errors: parsed.errors.slice(0, 20),
            valid: parsed.valid,
            updatedAt: now,
            source: parsed.source,
          };
        }
      }

      if (changelogFromMarkdown) {
        this.d.changelog = changelogFromMarkdown;
        this.d.changelogConfig = {
          ...this.d.changelogConfig,
          liveHash: computeChangelogLiveHash(changelogFromMarkdown),
          markdownSourceUrl: markdownUrl || this.d.changelogConfig.markdownSourceUrl || USER_FRIENDLY_CHANGELOG_GITHUB_URL,
          markdownHelpUrl: this.d.changelogConfig.markdownHelpUrl || USER_FRIENDLY_CHANGELOG_GITHUB_URL,
          lastParsedAt: now,
          lastUpdated: now,
        };
        updated = true;
      } else if (Array.isArray(body.changelog)) {
        this.d.changelog = sanitizeIncomingChangelogEntries(body.changelog);
        this.d.changelogConfig = {
          ...this.d.changelogConfig,
          liveHash: computeChangelogLiveHash(this.d.changelog),
          lastUpdated: now,
        };
        updated = true;
      }

      if (body.config) {
        const nextConfig: ChangelogConfig = {
          ...this.d.changelogConfig,
          ...body.config,
        };
        if (typeof body.config.markdownSourceUrl === "string") {
          nextConfig.markdownSourceUrl =
            trimAndLimitString(body.config.markdownSourceUrl, 600) || USER_FRIENDLY_CHANGELOG_GITHUB_URL;
        }
        if (typeof body.config.markdownHelpUrl === "string") {
          nextConfig.markdownHelpUrl =
            trimAndLimitString(body.config.markdownHelpUrl, 600) || USER_FRIENDLY_CHANGELOG_GITHUB_URL;
        }
        nextConfig.rules = sanitizeNotificationRules(nextConfig.rules);
        nextConfig.applyMode = normalizeChangelogApplyMode(nextConfig.applyMode);
        nextConfig.autoSyncEnabled =
          typeof nextConfig.autoSyncEnabled === "boolean"
            ? nextConfig.autoSyncEnabled
            : CHANGELOG_DEFAULT_AUTO_SYNC_ENABLED;
        nextConfig.autoSyncIntervalMinutes = normalizeAutoSyncIntervalMinutes(nextConfig.autoSyncIntervalMinutes);
        nextConfig.lastAutoSyncStatus = normalizeChangelogSyncStatus(nextConfig.lastAutoSyncStatus);
        nextConfig.lastAutoSyncError = trimAndLimitString(nextConfig.lastAutoSyncError, 320) || undefined;
        nextConfig.nextAutoSyncAt = clampInt(nextConfig.nextAutoSyncAt, 0, Number.MAX_SAFE_INTEGER, 0) || undefined;
        nextConfig.liveHash =
          trimAndLimitString(nextConfig.liveHash, 2_000_000) ||
          trimAndLimitString(this.d.changelogConfig.liveHash, 2_000_000) ||
          computeChangelogLiveHash(this.d.changelog);
        this.d.changelogConfig = {
          ...nextConfig,
          lastUpdated: now,
        };
        updated = true;
      }

      if (previewOnly) {
        return json({
          ok: true,
          updated: false,
          previewOnly: true,
          entries: changelogFromMarkdown ?? this.d.changelog,
          config: this.d.changelogConfig,
          errors: parsedErrors,
        });
      }

      if (updated && (changelogFromMarkdown || Array.isArray(body.changelog))) {
        const revision: ChangelogRevision = {
          id: `rev-${now}-${Math.floor(secureRandom() * 1000000)}`,
          source: changelogFromMarkdown ? (markdownSource === "github" ? "github" : "manual") : "api",
          createdAt: now,
          actor,
          markdownUrl,
          markdownLength,
          releases: this.d.changelog.length,
          valid: parsedErrors.length === 0,
          errors: parsedErrors.length > 0 ? parsedErrors.slice(0, 8) : undefined,
        };
        this.appendChangelogRevision(revision);
      }

      if (updated) {
        await this.ensureChangelogAutoSyncAlarm(now);
        await this.persist();
      }

      return json({
        ok: true,
        updated,
        entries: [...this.d.changelog].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
        config: this.d.changelogConfig,
        history: [...(this.d.changelogRevisions || [])].sort((a, b) => b.createdAt - a.createdAt).slice(0, 30),
        errors: parsedErrors,
      });
    } catch {
      return json({ ok: false, error: "invalid_payload" }, { status: 400 });
    }
  }

  // ---------------------------------------------------------------------------
  // Login Rate Limiting
  // ---------------------------------------------------------------------------

  /**
   * Handles login attempt tracking for rate limiting.
   * POST /auth/login-attempt
   * Body: { ip: string, success: boolean }
   * 
   * On failed attempt: increment counter, check if blocked
   * On success: clear attempts for that IP
   * 
   * Returns: { allowed: boolean, attemptsRemaining?: number, blockedUntil?: number }
   */
  /**
   * Prune stale login-attempt entries. Entries live for LOCKOUT_DURATION_MS
   * after their first attempt; anything older can never block again, so it is
   * dead weight inside persisted state. A hard cap bounds the map even under a
   * distributed flood of unique IPs (oldest entries evicted first).
   */
  private pruneLoginAttempts(now: number): void {
    const attempts = this.d.loginAttempts;
    if (!attempts) return;
    const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
    const GRACE_MULTIPLIER = 4; // keep expired lockouts around briefly for dashboards
    const MAX_ENTRIES = 500;

    let expired = 0;
    for (const key of Object.keys(attempts)) {
      const record = attempts[key];
      if (!record || now - record.firstAttemptAt >= LOCKOUT_DURATION_MS * GRACE_MULTIPLIER) {
        delete attempts[key];
        expired++;
      }
    }
    if (expired === 0 && Object.keys(attempts).length <= MAX_ENTRIES) return;

    // Hard cap: evict oldest-first when still over budget.
    const keys = Object.keys(attempts);
    if (keys.length > MAX_ENTRIES) {
      keys
        .sort((a, b) => (attempts[a]?.firstAttemptAt ?? 0) - (attempts[b]?.firstAttemptAt ?? 0))
        .slice(0, keys.length - MAX_ENTRIES)
        .forEach((k) => delete attempts[k]);
    }
  }

  private async handleLoginAttempt(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const MAX_ATTEMPTS = 5;
    const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

    let body: { ip?: string; success?: boolean; checkOnly?: boolean };
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }

    const ip = body.ip || request.headers.get("CF-Connecting-IP") || "unknown";
    const isSuccess = body.success === true;
    const checkOnly = body.checkOnly === true;

    // Initialize if not present
    if (!this.d.loginAttempts) {
      this.d.loginAttempts = {};
    }
    this.pruneLoginAttempts(Date.now());

    const now = Date.now();
    const record = this.d.loginAttempts[ip];

    // Check-only mode: return current lockout state without mutating
    if (checkOnly) {
      if (record) {
        const elapsed = now - record.firstAttemptAt;
        if (elapsed >= LOCKOUT_DURATION_MS) {
          return json({
            ok: true,
            allowed: true,
            attemptsRemaining: MAX_ATTEMPTS,
          });
        }
        if (record.attempts >= MAX_ATTEMPTS) {
          const blockedUntil = record.firstAttemptAt + LOCKOUT_DURATION_MS;
          return json({
            ok: true,
            allowed: false,
            blockedUntil,
            blockedForSeconds: Math.ceil((blockedUntil - now) / 1000),
            message: "Too many failed login attempts. Try again later.",
          });
        }
        return json({
          ok: true,
          allowed: true,
          attemptsRemaining: MAX_ATTEMPTS - record.attempts,
        });
      }
      return json({
        ok: true,
        allowed: true,
        attemptsRemaining: MAX_ATTEMPTS,
      });
    }

    // On successful login, clear attempts
    if (isSuccess) {
      delete this.d.loginAttempts[ip];
      await this.persist();
      return json({ ok: true, allowed: true, attemptsRemaining: MAX_ATTEMPTS });
    }

    // Check if currently locked out
    if (record) {
      const elapsed = now - record.firstAttemptAt;
      
      // If lockout period expired, reset
      if (elapsed >= LOCKOUT_DURATION_MS) {
        this.d.loginAttempts[ip] = { attempts: 1, firstAttemptAt: now };
        await this.persist();
        return json({ 
          ok: true, 
          allowed: true, 
          attemptsRemaining: MAX_ATTEMPTS - 1 
        });
      }

      // Already at max attempts, deny
      if (record.attempts >= MAX_ATTEMPTS) {
        const blockedUntil = record.firstAttemptAt + LOCKOUT_DURATION_MS;
        return json({ 
          ok: true, 
          allowed: false, 
          blockedUntil,
          blockedForSeconds: Math.ceil((blockedUntil - now) / 1000),
          message: "Too many failed login attempts. Try again later."
        });
      }

      // Increment and check
      record.attempts += 1;
      await this.persist();

      if (record.attempts >= MAX_ATTEMPTS) {
        const blockedUntil = record.firstAttemptAt + LOCKOUT_DURATION_MS;
        return json({ 
          ok: true, 
          allowed: false, 
          blockedUntil,
          blockedForSeconds: Math.ceil((blockedUntil - now) / 1000),
          message: "Too many failed login attempts. Try again later."
        });
      }

      return json({ 
        ok: true, 
        allowed: true, 
        attemptsRemaining: MAX_ATTEMPTS - record.attempts 
      });
    }

    // First failed attempt for this IP
    this.d.loginAttempts[ip] = { attempts: 1, firstAttemptAt: now };
    await this.persist();
    
    return json({ 
      ok: true, 
      allowed: true, 
      attemptsRemaining: MAX_ATTEMPTS - 1 
    });
  }

  private async handleSessionBindingMismatch(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    let body: { expectedPrefix?: string; actualPrefix?: string };
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }

    const expectedPrefix = trimAndLimitString(body.expectedPrefix, 120) || "unknown";
    const actualPrefix = trimAndLimitString(body.actualPrefix, 120) || "unknown";
    const now = Date.now();

    this.d.sessionBindingMismatchCount += 1;
    this.d.sessionBindingLastMismatchAt = now;
    this.d.sessionBindingLastExpectedPrefix = expectedPrefix;
    this.d.sessionBindingLastActualPrefix = actualPrefix;
    await this.persist();

    logEvent("warn", "session_binding_mismatch_recorded", {
      expectedPrefix,
      actualPrefix,
      count: this.d.sessionBindingMismatchCount,
    });

    return json({
      ok: true,
      count: this.d.sessionBindingMismatchCount,
      lastMismatchAt: this.d.sessionBindingLastMismatchAt,
    });
  }

  // ---------------------------------------------------------------------------
  // License rate limiting (worker -> DO; same shared limiter as public writes)
  // ---------------------------------------------------------------------------

  /**
   * Rate-limit check for the licensing validate/activate endpoints.
   * POST /license/rate-check
   * Body: { kind: "validate" | "activate", ip: string }
   *
   * The worker calls this before serving a public license request, so the
   * DO's shared per-IP per-minute limiter stays the single rate-limiting
   * mechanism. Admin-authenticated like the other worker->DO endpoints.
   * Returns: { ok: true, allowed: boolean, retryAfterSec?: number }
   */
  private async handleLicenseRateCheck(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    let body: { kind?: string; ip?: string };
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }

    const kind = body.kind === "activate" ? "activate" : body.kind === "validate" ? "validate" : null;
    if (!kind) {
      return json({ ok: false, error: "invalid_kind" }, { status: 400 });
    }

    const ip = body.ip || request.headers.get("CF-Connecting-IP") || "unknown";
    const now = Date.now();
    const rate = kind === "activate"
      ? this.checkLicenseActivateRateLimit(ip, now)
      : this.checkLicenseValidateRateLimit(ip, now);

    if (!rate.allowed) {
      return json({
        ok: true,
        allowed: false,
        retryAfterSec: rate.retryAfterSec ?? 60,
      });
    }
    return json({ ok: true, allowed: true });
  }

  // ---------------------------------------------------------------------------
  // IP Allowlist Handlers
  // ---------------------------------------------------------------------------

  /**
   * Check if an IP is allowed to access the dashboard.
   * POST /auth/check-ip-allowlist
   * Body: { ip: string }
   * 
   * Returns: { allowed: boolean }
   */
  private async handleCheckIpAllowlist(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ allowed: false, error: "unauthorized" }, { status: 401 });
    }
    let body: { ip?: string };
    try {
      body = await request.json();
    } catch {
      return json({
        allowed: true,
        enabled: this.d.ipAllowlistEnabled,
        stepUpBypassEnabled: this.d.ipAllowlistStepUpBypassEnabled,
      }); // Allow on parse error to prevent lockout
    }

    const ip = normalizeIp(body.ip || "");

    // If allowlist is disabled, allow all
    if (!this.d.ipAllowlistEnabled || this.d.ipAllowlist.length === 0) {
      return json({
        allowed: true,
        enabled: this.d.ipAllowlistEnabled,
        stepUpBypassEnabled: this.d.ipAllowlistStepUpBypassEnabled,
      });
    }

    // Check CIDR/IP match
    const isAllowed = ip ? isIpAllowed(ip, this.d.ipAllowlist) : false;
    
    return json({
      allowed: isAllowed,
      enabled: this.d.ipAllowlistEnabled,
      stepUpBypassEnabled: this.d.ipAllowlistStepUpBypassEnabled,
    });
  }

  /**
   * Get current IP allowlist configuration.
   * GET /admin/ip-allowlist
   * Requires X-Admin-Secret
   */
  private async handleGetIpAllowlist(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    // Get the client IP from request headers (Cloudflare-provided)
    const clientIp = this.getClientIp(request);

    return json({
      ok: true,
      enabled: this.d.ipAllowlistEnabled,
      allowlist: this.d.ipAllowlist,
      stepUpBypassEnabled: this.d.ipAllowlistStepUpBypassEnabled,
      yourIp: clientIp,
    });
  }

  /**
   * Update IP allowlist configuration.
   * POST /admin/ip-allowlist
   * Body: { enabled?: boolean, allowlist?: string[], add?: string, remove?: string }
   * Requires X-Admin-Secret
   */
  private async handleAdminIpAllowlist(request: Request): Promise<Response> {
    if (!this.isAuthorizedAdmin(request)) {
      return json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    let body: { 
      enabled?: boolean; 
      allowlist?: string[]; 
      add?: string; 
      remove?: string;
      stepUpBypassEnabled?: boolean;
    };
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json" }, { status: 400 });
    }

    let updated = false;

    // Set enabled state
    if (typeof body.enabled === "boolean") {
      this.d.ipAllowlistEnabled = body.enabled;
      updated = true;
    }

    if (typeof body.stepUpBypassEnabled === "boolean") {
      this.d.ipAllowlistStepUpBypassEnabled = body.stepUpBypassEnabled;
      updated = true;
    }

    // Replace entire allowlist
    if (Array.isArray(body.allowlist)) {
      const normalized = body.allowlist
        .map((entry) => normalizeAllowlistEntry(entry))
        .filter((entry): entry is string => !!entry)
        .filter((entry) => parseCidr(entry) !== null);
      this.d.ipAllowlist = normalized;
      updated = true;
    }

    // Add single IP
    if (body.add && typeof body.add === "string") {
      const entry = normalizeAllowlistEntry(body.add);
      if (entry && parseCidr(entry) && !this.d.ipAllowlist.includes(entry)) {
        this.d.ipAllowlist.push(entry);
        updated = true;
      }
    }

    // Remove single IP
    if (body.remove && typeof body.remove === "string") {
      const entry = normalizeAllowlistEntry(body.remove);
      const idx = entry ? this.d.ipAllowlist.indexOf(entry) : -1;
      if (idx !== -1) {
        this.d.ipAllowlist.splice(idx, 1);
        updated = true;
      }
    }

    if (updated) {
      this.appendDangerAudit(
        request,
        "ip_allowlist_update",
        "/admin/ip-allowlist",
        "ok",
        `enabled=${String(this.d.ipAllowlistEnabled)};bypass=${String(this.d.ipAllowlistStepUpBypassEnabled)};entries=${this.d.ipAllowlist.length}`,
      );
      await this.persist();
    }

    return json({
      ok: true,
      updated,
      enabled: this.d.ipAllowlistEnabled,
      allowlist: this.d.ipAllowlist,
      stepUpBypassEnabled: this.d.ipAllowlistStepUpBypassEnabled,
    });
  }
}
