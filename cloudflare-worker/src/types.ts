// filepath: cloudflare-worker/src/types.ts

/**
 * Single stored analytics event in the Durable Object buffer.
 * This matches what the browser extension sends to /track.
 */
export interface StoredEvent {
  status: "success" | "fail" | "cancelled";
  file_type: string;
  browser: string;
  os: string;
  ext_version: string;
  duration_ms: number;
  bypass_used: boolean;
  language: string;
  country?: string; // optional country ISO code or name
  timestamp: number;

  /**
   * Optional unique ID for idempotency (deduplication).
   */
  id?: string;

  /**
   * Optional sender IP (masked or full) for debugging/abuse tracking.
   */
  ip_address?: string;

  /**
   * Use-case context (1ef6.1/1ef6.2): Classroom view kind, engine mode,
   * and acquisition strategy at request time. snake_case on the wire here;
   * the extension sends camelCase and /track aliases it.
   */
  page_type?: string;
  engine_mode?: string;
  strategy?: string;

  /**
   * Optional error code / reason for fails.
   * Example: "BROWSER_START_FAIL", "AUTH_ALL_FAILED", etc.
   */
  error_type?: string;

  /**
   * Optional tag: where this came from (download_all, single, etc.).
   */
  source?: string;

  /**
   * Optional rollup count (compacted offline events).
   * When present, represents multiple events aggregated into this entry.
   */
  count?: number;

  /**
   * Optional rollup marker for compacted events.
   */
  rollup?: boolean;

  /**
   * Internal monotonic sequence assigned by the DO for commit tracking.
   */
  seq?: number;
}

/**
 * Aggregated counters for stats.
 */
export interface Counters {
  byStatus: Record<string, number>;
  byType: Record<string, number>;
  byBrowser: Record<string, number>;
  byOs: Record<string, number>;
  byExtVersion: Record<string, number>;
  byLanguage: Record<string, number>;
  byCountry: Record<string, number>;
  byErrorType: Record<string, number>; // NEW: breakdown by error_type
  /**
   * Successful downloads bucketed by the download-level retry count
   * ("0" = first attempt, "1", "2", "3+"). Reliability-metric input
   * (bead 0h4d.1.10) — join with totalSuccess/totalFail for rates.
   */
  successByRetries: Record<string, number>;
}

/**
 * Retry/backoff state for archive flushing.
 */
export interface RetryState {
  consecutiveFailures: number;
  lastError?: string;
  lastFlushAttemptAt?: number; // timestamp (ms)
  nextRetryAt?: number;        // timestamp (ms)
}

/**
 * Quota / mode descriptor computed from daily request count.
 */
export interface QuotaDescriptor {
  /**
   * Approx. number of requests hitting the Worker today (UTC).
   */
  requestsToday: number;

  /**
   * String label for quota level.
   * e.g. "BELOW_LIMITS", "QUOTA_SOFT_LIMIT", "ADMIN_REMOTE_OFF", ...
   */
  quotaLevel: string;

  /**
   * Human-readable label the dashboard shows, e.g. "chill", "busy", "emergency".
   */
  modeLabel: string;

  /**
   * Whether remote analytics should be considered enabled.
   */
  remoteEnabled: boolean;

  /**
   * Reason remote analytics is enabled/disabled.
   */
  remoteEnabledReason?: string;

  /**
   * Suggested batch size for extensions (events per POST).
   */
  batchSizeSuggestion: number;
}

/**
 * Snapshot of environment configuration for the dashboard to display.
 */
export interface EnvSnapshot {
  maxBatchEvents: string;
  archiveMode: string;
}

/**
 * Response payload for /stats (DO -> Worker -> dashboard).
 */
export interface StatsResponse {
  ok: boolean;

  totalEvents: number;
  totalDownloads: number;
  totalSuccess: number;
  totalFail: number;
  totalCancelled?: number;
  pendingEvents: number;

  lastEventAt: number | null;
  lastFlushAt: number | null;

  counters: Counters;
  /**
   * 1.9.0: aggregate of per-install lifetime download counts (dormant until
   * the extension's REMOTE_COUNTS_ENABLED switch flips; absent from old DO
   * snapshots, so optional).
   */
  downloadCountAggregates?: {
    total: number;
    installs: number;
    byBrowser: Record<string, number>;
    reportsProcessed: number;
    /** Reports from unknown installs refused at the map cap. */
    dropped?: number;
    /** Last 20 accepted count reports (worldwide activity card). */
    recentReports?: Array<{
      ts: number;
      count: number;
      browser?: string;
    }>;
    /**
     * Per-country reported totals (worldwide map card). Bounded: top 100
     * named ISO 3166-1 alpha-2 codes plus a "ZZ" rest bucket; unknown and
     * junk codes fold into ZZ server-side.
     */
    byCountry?: Record<string, number>;
  };
  retryState: RetryState | null;

  quota: QuotaDescriptor;

  envSnapshot: EnvSnapshot;
  
  // Request tracking
  requestsToday: number;
  requestDate: string | null;
  uniqueRequestsToday: number;
  uniqueIpsToday: number; // Backwards compatibility
  uniqueCountriesAllTime?: number;
  // CAP INDICATOR: true when unique counts are approximated (10,000+ capped)
  isApproximated: boolean;
  
  // Remote config for dashboard display
  remoteConfig: {
    batchSize: number;
    maxDailyRequests: number;
    maxRetry: number;
    maxEventsPerRequest: number;
    maxBufferSize: number;
    flushMode: string;
    timeFlushMinutes: { low: number; mid: number; high: number };
    dailyFlushWindowStartUtc?: number;
    dailyFlushWindowMinutes?: number;
    configVersion?: number;
    cancelHoldDelayMs?: number;
    allowLegacyEvents?: boolean;
    healthThresholds?: {
      warnPendingBatches: number;
      criticalPendingBatches: number;
      warnFailures: number;
      criticalFailures: number;
      warnStaleMs: number;
      criticalStaleMs: number;
      warnBufferUtil: number;
      criticalBufferUtil: number;
    };
    healthNotifyIntervalsMs?: {
      warn: number;
      critical: number;
    };
    remoteEnabledReason?: string;
    hardRemoteOff: boolean;
  };
  
  // Buffer utilization
  bufferStatus: {
    currentSize: number;
    maxSize: number;
    utilizationPercent: string;
  };
  
  nextAlarmAt: string | null;
  
  // Changelog data for dashboard
  changelog: ChangelogEntry[];
  changelogRevisions?: ChangelogRevision[];
  changelogConfig: ChangelogConfig;

  // End-to-end delivery metrics chain
  deliveryMetrics?: {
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
  deliveryHealth?: {
    acceptedMinusCommitted: number;
    forwardedMinusCommitted: number;
  };

  // Structured failure sink summary
  failureSink?: {
    totalRollups: number;
    unsentRollups: number;
    recent: Array<{
      key: string;
      source: "cloudflare-do";
      stage: string;
      errorCode: string;
      errorDetail: string;
      sampleCount: number;
      unsentCount: number;
      firstTs: number;
      lastTs: number;
    }>;
  };
}

export interface PublicSiteMetricsResponse {
  ok: boolean;
  source: "cloudflare-worker";
  generatedAt: number;
  snapshotAtUtc: number;
  totals: {
    downloads: number;
    countries: number;
  };
  countries: Array<{
    countryCode: string;
    count: number;
  }>;
  schedule: {
    refreshHoursUtc: number[];
    activeHourUtc: number;
    isRefreshWindow: boolean;
    lastRefreshAtUtc: number;
    nextRefreshAtUtc: number;
  };
}

/**
 * Response payload for /config (used by the extension).
 */
export interface ConfigResponse {
  ok: boolean;
  configVersion?: number;
  batchSize: number;
  maxDailyRequests: number;
  maxRetry: number;
  maxEventsPerRequest: number;
  flushMode: string;
  timeFlushMinutes: {
    low: number;
    mid: number;
    high: number;
  };
  dailyFlushWindowStartUtc?: number;
  dailyFlushWindowMinutes?: number;
  remoteEnabled: boolean;
  remoteEnabledReason?: string;
  cancelHoldDelayMs?: number;
  allowLegacyEvents?: boolean;
  healthThresholds?: {
    warnPendingBatches: number;
    criticalPendingBatches: number;
    warnFailures: number;
    criticalFailures: number;
    warnStaleMs: number;
    criticalStaleMs: number;
    warnBufferUtil: number;
    criticalBufferUtil: number;
  };
  healthNotifyIntervalsMs?: {
    warn: number;
    critical: number;
  };
  serverTimeUtc?: number;
  committedSeq?: number;
  quota: QuotaDescriptor;
  // Changelog config
  changelogConfig?: ChangelogConfig;
}

export interface PipelineHealthResponse {
  ok: boolean;
  status: "ok" | "warn" | "critical";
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
}

export interface KVNamespaceBinding {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: {
      expirationTtl?: number;
      expiration?: number;
    }
  ): Promise<void>;
  delete?(key: string): Promise<void>;
}

export interface D1DatabaseBinding {
  prepare(query: string): unknown;
  batch?(statements: unknown[]): Promise<unknown>;
  exec?(query: string): Promise<unknown>;
}

/**
 * Worker Env shape (bindings injected by Cloudflare).
 * This is used by index.ts (not the Durable Object itself).
 */
export interface Env {
  DOWNLOADS_DO: DurableObjectNamespace;
  SITE_SNAPSHOT_KV?: KVNamespaceBinding;
  SITE_CACHE_DB?: D1DatabaseBinding;
  DO_SHARED_SECRET: string;
  DASHBOARD_PASSWORD?: string;
  DANGER_PASSWORD: string;
  /**
   * Optional external analytics mirror (e.g. a restored Oracle server).
   * Unset = fully Cloudflare-only. When set, archived batches are mirrored
   * best-effort; the D1 archive stays authoritative. Never required.
   */
  ORACLE_ENDPOINT?: string;
  MAX_BATCH_EVENTS: string;
  ALERT_WEBHOOK_URL?: string;
  /**
   * Optional: Set to "true" to allow HTTP cookies on non-loopback hosts.
   * Use for LAN development only. Production should never set this.
   */
  ALLOW_INSECURE_COOKIES?: string;
  /**
   * Optional session replay hardening mode: "off" | "optional" | "strict".
   * strict enforces coarse client fingerprint checks (IP prefix + UA hash).
   */
  SESSION_BINDING_MODE?: string;
  /**
   * Optional comma-separated origin allowlist for protected CORS routes.
   * Example: "https://classroom-quick-downloader-website.pages.dev,https://admin.example.com"
   */
  CORS_ALLOWED_ORIGINS?: string;
  /**
   * Optional comma-separated strict origin allowlist for admin/debug routes.
   * No fallback to CORS_ALLOWED_ORIGINS; admin/debug origins must be explicitly set.
   */
  ADMIN_CORS_ALLOWED_ORIGINS?: string;
  /**
   * Optional Cloudflare Access enforcement for dashboard/admin routes.
   * When true, dashboard routes require Access identity headers.
   */
  CLOUDFLARE_ACCESS_REQUIRED?: string;
  /**
   * Optional comma-separated Access email allowlist.
   * If configured, access identity email must match one of these entries.
   */
  CLOUDFLARE_ACCESS_EMAIL_ALLOWLIST?: string;
  /**
   * Licensing (bead 0h4d.2.2): HMAC-SHA256 signing key for entitlement
   * payloads. Required for validate/activate; without it those endpoints
   * fail closed with 503 signing_key_unconfigured.
   */
  ENTITLEMENT_SIGNING_KEY?: string;
  /**
   * Licensing: provider webhook signing secret (Lemon Squeezy signs the raw
   * body with HMAC-SHA256, sent as the X-Signature hex digest). Required
   * for the webhook receiver; without it webhook verification fails closed.
   */
  LICENSE_WEBHOOK_SECRET?: string;
  /**
   * Licensing: provider selector ("lemonsqueezy"). Unknown names fail
   * closed; the LicenseProvider interface keeps the vendor swappable.
   */
  LICENSE_PROVIDER?: string;
  /**
   * Licensing: Lemon Squeezy license API base URL. Defaults to
   * https://api.lemonsqueezy.com/v1; override only for tests/proxies.
   */
  LS_LICENSE_API_BASE?: string;
}

export interface WebsiteConsoleSummaryResponse {
  ok: boolean;
  code: string;
  message: string;
  generatedAtUtc: number;
  runtime: {
    kvConfigured: boolean;
    d1Configured: boolean;
    d1ArchiveConfigured: boolean;
  };
  snapshot: {
    snapshotId: string | null;
    generatedAtUtc: number | null;
    totals: {
      downloads: number;
      countries: number;
    };
    cacheState: "hit" | "miss";
  };
  telemetry: Record<string, unknown>;
  doWebsite: Record<string, unknown>;
}

export interface WebsiteConsoleKVResponse {
  ok: boolean;
  code: string;
  message: string;
  generatedAtUtc: number;
  key: string;
  sizeBytes: number;
  exists: boolean;
  valueRaw: string | null;
  valueJson: unknown;
}

export interface WebsiteConsoleD1TablesResponse {
  ok: boolean;
  code: string;
  message: string;
  generatedAtUtc: number;
  tables: string[];
}

export interface WebsiteConsoleD1QueryRequest {
  query: string;
  maxRows?: number;
}

export interface WebsiteConsoleD1QueryResponse {
  ok: boolean;
  code: string;
  message: string;
  generatedAtUtc: number;
  maxRows: number;
  rowCount: number;
  query: string;
  rows: Record<string, unknown>[];
}

export interface WebsiteConsoleTelemetryResponse {
  ok: boolean;
  code: string;
  message: string;
  generatedAtUtc: number;
  telemetry: Record<string, unknown>;
  publicSnapshot: Record<string, unknown>;
}

export interface WebsiteConsoleSnapshotRawResponse {
  ok: boolean;
  code: string;
  message: string;
  generatedAtUtc: number;
  kvSnapshotRaw: string | null;
  kvSnapshotJson: Record<string, unknown> | null;
  doPublicSnapshot: Record<string, unknown> | null;
}

/**
 * Changelog entry for manual updates.
 */
export interface ChangelogEntry {
  id: string; // UUID or timestamp based
  version: string;
  date: string; // ISO date string
  changes: string[]; // List of changes
  summary?: string;
  added?: string[];
  changed?: string[];
  fixed?: string[];
  markdown?: string;
  source?: "manual" | "github" | "import";
  isImportant?: boolean; // Highlight in UI?
}

export interface ChangelogRevision {
  id: string;
  source: "manual" | "github" | "github_auto" | "api";
  createdAt: number;
  actor: string;
  markdownUrl?: string;
  markdownLength: number;
  releases: number;
  valid: boolean;
  errors?: string[];
}

export interface NotificationRule {
  id: string;
  target: string; // "all" or specific version "1.2.3"
  priority: 'normal' | 'minor' | 'major';
  effect: 'none' | 'glow' | 'pulse';
}

export type ChangelogApplyMode = "manual" | "auto_github";
export type ChangelogSyncStatus = "idle" | "ok" | "error";

/**
 * Configuration for the "Version Pill" in the extension.
 */
export interface ChangelogConfig {
  rules: NotificationRule[];
  applyMode?: ChangelogApplyMode;
  autoSyncEnabled?: boolean;
  autoSyncIntervalMinutes?: number;
  lastAutoSyncAt?: number;
  lastAutoSyncStatus?: ChangelogSyncStatus;
  lastAutoSyncError?: string;
  nextAutoSyncAt?: number;
  liveHash?: string;
  markdownSourceUrl?: string;
  markdownHelpUrl?: string;
  lastParsedAt?: number;
  lastUpdated?: number;
}

// Duplicate interfaces removed for type safety - see definitions above

// ---------------------------------------------------------------------------
// AnalyticsArchiveBatch types (edge archive envelope)
// ---------------------------------------------------------------------------

/**
 * Aggregated totals for a single time bucket (typically one hour).
 */
export interface BucketTotals {
  totalEvents: number;
  totalDownloads: number;
  totalSuccess: number;
  totalFail: number;
}

/**
 * Per-dimension counters for a time bucket.
 */
export interface BucketCounters {
  byStatus: Record<string, number>;
  byType: Record<string, number>;
  byBrowser: Record<string, number>;
  byOs: Record<string, number>;
  byExtVersion: Record<string, number>;
  byLanguage: Record<string, number>;
  byCountry: Record<string, number>;
  byErrorType: Record<string, number>;
  /** Successful downloads by retry bucket ("0"/"1"/"2"/"3+") — 0h4d.1.10. */
  successByRetries: Record<string, number>;
}

/**
 * One aggregated time bucket (typically one hour).
 */
export interface TimeBucket {
  bucketStart: string; // RFC3339 UTC, e.g. "2025-12-11T03:00:00Z"
  bucketEnd: string;
  totals: BucketTotals;
  counters: BucketCounters;
}

/**
 * Detailed summary for the entire batch.
 * This aggregates all events in the payload into one view.
 */
export interface BatchSummary {
  totals: BucketTotals;
  // Full breakdowns
  browsers: Record<string, number>;
  os: Record<string, number>;
  countries: Record<string, number>;
  languages: Record<string, number>;
  versions: Record<string, number>;
  types: Record<string, number>;
  errorReasons: Record<string, number>;
  
  // Calculated "Top" stats
  topBrowser: string;
  topOs: string;
  topCountry: string;
  topType: string;
}

/**
 * DO state snapshot included in each batch.
 */
export interface DOStateBatch {
  ok: boolean;
  totalEvents: number;
  totalDownloads: number;
  totalSuccess: number;
  totalFail: number;
  pendingEvents: number;
  lastEventAt: number | null;
  lastFlushAt: number | null;
  quota?: QuotaDescriptor;
  envSnapshot?: EnvSnapshot;
}

export interface BatchDeliverySnapshot {
  deliveryId: string;
  acceptedCount: number;
  storedCount: number;
  forwardedCount: number;
  committedCount: number;
  createdAt: number;
  minSeq?: number | null;
  maxSeq?: number | null;
}

export interface BatchFailureLogEntry {
  key: string;
  source: "cloudflare-do";
  stage: string;
  errorCode: string;
  errorDetail: string;
  sampleCount: number;
  tsUtc: number;
}

/**
 * The aggregated payload persisted to the D1 archive.
 */
export interface AnalyticsArchiveBatch {
  batchId: string;
  generatedAt: number; // Unix ms
  timeZone: string;
  
  // The new detailed summary for the whole batch
  summary: BatchSummary;
  
  timeBuckets: TimeBucket[];
  /** Set since the worker stores downloads only. Read by board/history.ts. */
  nonDownloadsDropped?: boolean;
  doState: DOStateBatch;
  delivery?: BatchDeliverySnapshot;
  failureLogs?: BatchFailureLogEntry[];
  
  // LEAN INGESTION: Unique IPs for Geo Map persistence
  // Raw events are intentionally excluded to reduce payload size
  uniqueIps: string[];
}
