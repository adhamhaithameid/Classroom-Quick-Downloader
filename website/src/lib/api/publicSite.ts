import { PUBLIC_API_BASE_URL, SITE_BACKEND_BASE_URL, SITE_URL, STORE_LINKS, WORKER_BASE_URL } from '#lib/config.ts';
import type {
  InstallBrowser,
  MapResponse,
  OverviewResponse,
  PublicSchemaVersion,
  SnapshotResponse,
  StoreLiveReview,
  TestimonialsResponse,
  UserChangelogResponse,
  UninstallFeedbackRequest,
  UninstallFeedbackResponse,
  UninstallStatsResponse,
  WebsiteEventIngestResponse,
  WebsiteEventRequest,
  WebsiteSnapshotFetchResult,
  WebsiteSnapshotFetchSource,
  WebsiteSnapshot,
  WebsiteTrendDay,
  WebsiteTrendsSeries,
  WorkerHealth
} from '#lib/types/public.ts';
import { WEBSITE_MANUAL_CHANGELOG } from '#lib/content/changelog.manual.generated.ts';

const REQUEST_TIMEOUT_MS = 8000;
export const SNAPSHOT_REFRESH_MS = 6 * 60 * 60 * 1000;
/** @deprecated Use {@link SNAPSHOT_REFRESH_MS} — kept for backward compatibility. */
export const ORACLE_SNAPSHOT_REFRESH_MS = SNAPSHOT_REFRESH_MS;
const SNAPSHOT_STORAGE_KEY = 'cqd.website.snapshot.lastgood.v1';
const SNAPSHOT_SESSION_KEY = 'cqd.website.snapshot.session.v1';
const SNAPSHOT_NEXT_KEY = 'cqd.website.snapshot.next.v1';
const PUBLIC_SCHEMA_VERSION: PublicSchemaVersion = '1';
const BOOTSTRAP_SNAPSHOT_URL = '/data/bootstrap-snapshot.json';
const ISO2_COUNTRY_CODE = /^[A-Z]{2}$/;
const TRUSTED_BOOTSTRAP_SNAPSHOT_PREFIX = 'ws-public-website-snapshot-';

let cachedSnapshot: WebsiteSnapshot | null = null;
let cachedSnapshotSource: WebsiteSnapshotFetchSource = 'memory-cache';
let snapshotInFlight: Promise<WebsiteSnapshot> | null = null;
let snapshotResultInFlight: Promise<WebsiteSnapshotFetchResult> | null = null;
// Refresh-window gate for session-pinned snapshots: while a "next" snapshot is
// staged for adoption, repeated fetches are throttled until the STAGED
// snapshot's own window passes — so long-lived tabs self-heal once per window
// without visual churn (the pinned display never updates mid-session).
let stagedNextRefreshAtUtc = 0;
let snapshotStorageHydrated = false;

function isPlaceholderSnapshot(snapshot: WebsiteSnapshot): boolean {
  const hasAnyCoreMetric =
    snapshot.overview.totals.downloads > 0 ||
    snapshot.overview.installs.usersTotal > 0 ||
    snapshot.map.totals.countries > 0 ||
    snapshot.map.totals.downloads > 0;
  const hasIdentity = snapshot.snapshotId.trim().length > 0 && snapshot.generatedAt > 0;
  if (!hasIdentity) return true;
  // Changelog-only snapshots are treated as placeholders because overview/map metrics
  // are required for this page to render meaningful data.
  return !hasAnyCoreMetric;
}

function isSnapshotFresh(snapshot: WebsiteSnapshot): boolean {
  return Date.now() < snapshot.nextRefreshAtUtc;
}

function canUseBrowserStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function canUseSessionStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined';
}

function readRawStorageSnapshot(storageKey: string, useSession = false): WebsiteSnapshot | null {
  const hasStorage = useSession ? canUseSessionStorage() : canUseBrowserStorage();
  if (!hasStorage) return null;
  try {
    const storage = useSession ? window.sessionStorage : window.localStorage;
    const raw = storage.getItem(storageKey);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<WebsiteSnapshot> & { overview?: unknown; map?: unknown };
    const fetchedAtUtc = asNumber(parsed.fetchedAtUtc);
    const nextRefreshAtUtc = asNumber(parsed.nextRefreshAtUtc);
    if (fetchedAtUtc <= 0 || nextRefreshAtUtc <= 0) return null;

    const snapshot: WebsiteSnapshot = {
      source: (asString(parsed.source) as WebsiteSnapshot['source']) || 'edge-backend',
      snapshotId: asString(parsed.snapshotId),
      generatedAt: asNumber(parsed.generatedAt),
      fetchedAtUtc,
      nextRefreshAtUtc,
      overview: coerceOverviewPayload(parsed.overview),
      map: coerceMapPayload(parsed.map),
      changelog: coerceUserChangelogPayload(parsed.changelog),
      userChangelogSummary: normalizeUserChangelogSummary((parsed as Partial<SnapshotResponse>)?.userChangelogSummary),
      privacy: normalizePrivacyPointers((parsed as Partial<SnapshotResponse>)?.privacy),
      testimonials: coerceTestimonialsPayload((parsed as Partial<SnapshotResponse>)?.testimonials),
      trends: coerceTrendsPayload((parsed as Partial<SnapshotResponse>)?.trends)
    };
    if (isPlaceholderSnapshot(snapshot)) return null;
    return snapshot;
  } catch {
    return null;
  }
}

function readSnapshotFromStorage(): WebsiteSnapshot | null {
  const fromNext = readRawStorageSnapshot(SNAPSHOT_NEXT_KEY, false);
  if (fromNext) return fromNext;
  const fromLocal = readRawStorageSnapshot(SNAPSHOT_STORAGE_KEY, false);
  if (fromLocal) return fromLocal;
  // Backward-compatibility fallback for older session-pinned snapshots.
  // This path is intentionally last so reloads can pick newer local snapshots.
  const fromSession = readRawStorageSnapshot(SNAPSHOT_SESSION_KEY, true);
  if (fromSession) return fromSession;
  return null;
}

function writeSnapshotToStorage(snapshot: WebsiteSnapshot): void {
  if (!canUseBrowserStorage()) return;
  try {
    window.localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    window.localStorage.setItem(SNAPSHOT_NEXT_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota/privacy mode failures.
  }
}

function writeNextSnapshotToStorage(snapshot: WebsiteSnapshot): void {
  if (!canUseBrowserStorage()) return;
  try {
    // Stage ONLY the "next" slot: the running session stays pinned to its
    // current snapshot; the staged one is adopted on the next page load
    // (readSnapshotFromStorage prefers SNAPSHOT_NEXT_KEY).
    window.localStorage.setItem(SNAPSHOT_NEXT_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota/privacy mode failures.
  }
}

function isTrustedBootstrapSnapshot(snapshot: WebsiteSnapshot): boolean {
  return snapshot.snapshotId.startsWith(TRUSTED_BOOTSTRAP_SNAPSHOT_PREFIX);
}

function hydrateSnapshotCacheFromStorage(): void {
  if (snapshotStorageHydrated) return;
  snapshotStorageHydrated = true;
  const persisted = readSnapshotFromStorage();
  if (persisted) {
    cachedSnapshot = persisted;
    cachedSnapshotSource = 'storage-cache';
  }
}

async function fetchBootstrapSnapshot(): Promise<WebsiteSnapshot | null> {
  if (typeof window === 'undefined') return null;
  try {
    const response = await fetch(BOOTSTRAP_SNAPSHOT_URL, {
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const snapshotPayload = coerceSnapshotPayload(payload);
    const snapshot = await buildSnapshot(snapshotPayload);
    snapshot.source = 'edge-backend';
    if (!isTrustedBootstrapSnapshot(snapshot)) return null;
    return snapshot;
  } catch {
    return null;
  }
}

/**
 * Run a request under a deadline, and genuinely cancel it when the deadline
 * passes.
 *
 * The previous implementation took an already-started promise and simply
 * rejected alongside it. The underlying fetch kept running: it held a
 * connection, and its response was thrown away. For the POST endpoints that
 * was worse than untidy — a timed-out request that actually succeeded on the
 * server was invisible to the caller, so a retry could double-submit.
 *
 * Taking a factory instead of a promise lets us hand the request an
 * AbortSignal and abort it for real.
 */
function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Request timeout'));
    }, timeoutMs);

    run(controller.signal)
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

function buildRequestErrorMessage(status: number, requestLabel: string): string {
  if (status === 401 || status === 403) {
    return `Access denied (${status}).`;
  }
  if (status === 404) {
    return `Requested content was not found (${status}).`;
  }
  if (status === 429) {
    return `Too many requests (${status}). Please try again soon.`;
  }
  if (status >= 500) {
    return `Service temporarily unavailable (${status}). Please try again.`;
  }
  return `${requestLabel} request failed (${status}).`;
}

async function extractResponseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const payload = await response.json();
    const message =
      (typeof payload?.error?.message === 'string' && payload.error.message) ||
      (typeof payload?.message === 'string' && payload.message) ||
      '';
    return message.trim() || fallback;
  } catch {
    return fallback;
  }
}

/**
 * The whole worker is out of reach: a network/CORS failure or a 429 quota
 * answer. Other routes on the same worker would fail the same way, so
 * fallback chains stop instead of sending more requests.
 */
class WorkerUnavailableError extends Error {}

async function fetchJSONFromBase(baseUrl: string, pathname: string, requestLabel: string): Promise<unknown> {
  const normalizedBase = baseUrl.trim();
  if (!normalizedBase) {
    throw new Error('Public API is not configured.');
  }
  let response: Response;
  try {
    response = await withTimeout(
      (signal) =>
        fetch(`${normalizedBase}${pathname}`, {
          cache: 'no-store',
          headers: {
            Accept: 'application/json'
          },
          signal
        }),
      REQUEST_TIMEOUT_MS
    );
  } catch (error) {
    if (error instanceof TypeError) throw new WorkerUnavailableError(toErrorMessage(error));
    throw error;
  }
  if (response.status === 429) {
    throw new WorkerUnavailableError(buildRequestErrorMessage(response.status, requestLabel));
  }
  if (!response.ok) {
    throw new Error(buildRequestErrorMessage(response.status, requestLabel));
  }
  return response.json();
}

async function fetchPublicApiJSON(pathname: string): Promise<unknown> {
  return fetchJSONFromBase(PUBLIC_API_BASE_URL, pathname, 'Public data');
}

async function fetchSiteBackendJSON(pathname: string): Promise<unknown> {
  return fetchJSONFromBase(SITE_BACKEND_BASE_URL, pathname, 'Site backend');
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return 0;
}

function asNullableString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value;
  return null;
}

function asNullableNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function asWorkerHealth(value: unknown): WorkerHealth {
  if (value === 'up' || value === 'degraded' || value === 'down') {
    return value;
  }
  return 'down';
}

function asSchemaVersion(value: unknown): PublicSchemaVersion {
  return value === '1' ? '1' : PUBLIC_SCHEMA_VERSION;
}

function asStringArray(value: unknown, maxItems = 8): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const normalized = item.trim();
    if (!normalized) continue;
    out.push(normalized);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeBrowser(input: unknown): InstallBrowser {
  const candidate = input as Partial<InstallBrowser>;
  return {
    key: asString(candidate?.key),
    name: asString(candidate?.name),
    usersCount: asNumber(candidate?.usersCount),
    version: asString(candidate?.version),
    rating: asString(candidate?.rating),
    ratingCount: asNumber(candidate?.ratingCount)
  };
}

export function coerceOverviewPayload(input: unknown): OverviewResponse {
  const source = input as Partial<OverviewResponse>;
  return {
    schemaVersion: asSchemaVersion(source?.schemaVersion),
    ok: source?.ok === true,
    generatedAt: asNumber(source?.generatedAt),
    totals: {
      downloads: asNumber(source?.totals?.downloads),
      success: asNumber(source?.totals?.success),
      fail: asNumber(source?.totals?.fail)
    },
    installs: {
      usersTotal: asNumber(source?.installs?.usersTotal),
      lastSyncedAtUtc: asNumber(source?.installs?.lastSyncedAtUtc),
      browsers: Array.isArray(source?.installs?.browsers)
        ? source.installs.browsers.map(normalizeBrowser)
        : []
    },
    versions: {
      github: asNullableString(source?.versions?.github),
      chrome: asNullableString(source?.versions?.chrome),
      firefox: asNullableString(source?.versions?.firefox),
      edge: asNullableString(source?.versions?.edge)
    },
    status: {
      systemLive: source?.status?.systemLive === true,
      liveSinceUtc: asNullableNumber(source?.status?.liveSinceUtc),
      workerHealth: asWorkerHealth(source?.status?.workerHealth)
    },
    links: {
      chrome: asString(source?.links?.chrome) || STORE_LINKS.chrome,
      firefox: asString(source?.links?.firefox) || STORE_LINKS.firefox,
      edge: asString(source?.links?.edge) || STORE_LINKS.edge,
      github: asString(source?.links?.github) || STORE_LINKS.github
    }
  };
}

export function coerceMapPayload(input: unknown): MapResponse {
  const source = input as Partial<MapResponse>;
  const bucket = new Map<string, number>();

  if (Array.isArray(source?.countries)) {
    for (const item of source.countries) {
      const code = asString(item?.countryCode).toUpperCase();
      const count = asNumber(item?.count);
      if (!ISO2_COUNTRY_CODE.test(code) || count <= 0) continue;
      bucket.set(code, (bucket.get(code) ?? 0) + count);
    }
  }

  const countries = Array.from(bucket.entries())
    .map(([countryCode, count]) => ({ countryCode, count }))
    .sort((a, b) => b.count - a.count || a.countryCode.localeCompare(b.countryCode));
  const totalDownloads = countries.reduce((sum, item) => sum + item.count, 0);

  return {
    schemaVersion: asSchemaVersion(source?.schemaVersion),
    ok: source?.ok === true,
    generatedAt: asNumber(source?.generatedAt),
    granularity: 'country',
    countries,
    totals: {
      countries: countries.length,
      downloads: totalDownloads
    },
    privacyNote: asString(source?.privacyNote)
  };
}

function coerceUninstallStatsPayload(input: unknown): UninstallStatsResponse {
  const source = input as Partial<UninstallStatsResponse>;
  return {
    schemaVersion: asSchemaVersion(source?.schemaVersion),
    ok: source?.ok === true,
    generatedAt: asNumber(source?.generatedAt),
    stats: {
      totalSubmissions: asNumber(source?.stats?.totalSubmissions),
      lastSubmittedAtUtc: asNullableNumber(source?.stats?.lastSubmittedAtUtc),
      topReasons: Array.isArray(source?.stats?.topReasons)
        ? source.stats.topReasons
            .map((item) => ({
              reason: asString(item?.reason),
              count: asNumber(item?.count)
            }))
            .filter((item) => item.reason.length > 0 && item.count > 0)
        : []
    }
  };
}

function coerceUninstallSubmitPayload(input: unknown): UninstallFeedbackResponse {
  const source = input as Partial<UninstallFeedbackResponse>;
  return {
    schemaVersion: asSchemaVersion(source?.schemaVersion),
    ok: source?.ok === true,
    generatedAt: asNumber(source?.generatedAt),
    submissionId: asNumber(source?.submissionId),
    message: asString(source?.message)
  };
}

function coerceWebsiteEventIngestPayload(input: unknown): WebsiteEventIngestResponse {
  const source = input as Partial<WebsiteEventIngestResponse>;
  return {
    schemaVersion: asSchemaVersion(source?.schemaVersion),
    ok: source?.ok === true,
    generatedAt: asNumber(source?.generatedAt),
    acceptedCount: asNumber(source?.acceptedCount),
    rejectedCount: asNumber(source?.rejectedCount)
  };
}

/* NEWSLETTER_CTA_DISABLED_ROLLBACK_START
function coerceNewsletterSubscribePayload(input: unknown): NewsletterSubscribeResponse {
  const source = input as Partial<NewsletterSubscribeResponse>;
  return {
    schemaVersion: asSchemaVersion(source?.schemaVersion),
    ok: source?.ok === true,
    generatedAt: asNumber(source?.generatedAt),
    recordKey: asString(source?.recordKey),
    message: asString(source?.message)
  };
}
NEWSLETTER_CTA_DISABLED_ROLLBACK_END */

function coerceUserChangelogPayload(input: unknown): UserChangelogResponse {
  const source = input as Partial<UserChangelogResponse>;
  const entries = Array.isArray(source?.entries)
    ? source.entries
        .map((entry) => ({
          id: asString(entry?.id),
          version: asString(entry?.version),
          title: asString(entry?.title),
          summary: asString(entry?.summary),
          highlights: asStringArray(entry?.highlights, 6),
          releasedAtUtc: asNullableNumber(entry?.releasedAtUtc)
        }))
        .filter((entry) => entry.id.length > 0 && entry.version.length > 0 && entry.summary.length > 0)
    : [];

  entries.sort((a, b) => (b.releasedAtUtc ?? 0) - (a.releasedAtUtc ?? 0));

  return {
    schemaVersion: asSchemaVersion(source?.schemaVersion),
    ok: source?.ok === true,
    generatedAt: asNumber(source?.generatedAt),
    headline: asString(source?.headline),
    description: asString(source?.description),
    entries,
    fullChangelogUrl: asString(source?.fullChangelogUrl),
    lastUpdatedAtUtc: asNullableNumber(source?.lastUpdatedAtUtc)
  };
}

function normalizeUserChangelogSummary(input: unknown): SnapshotResponse['userChangelogSummary'] {
  const source = input as Partial<SnapshotResponse['userChangelogSummary']> | undefined;
  return {
    headline: asString(source?.headline),
    description: asString(source?.description),
    entriesCount: asNumber(source?.entriesCount),
    lastUpdatedAtUtc: asNullableNumber(source?.lastUpdatedAtUtc),
    fullChangelogUrl: asString(source?.fullChangelogUrl)
  };
}

function normalizePrivacyPointers(input: unknown): SnapshotResponse['privacy'] {
  const source = input as Partial<SnapshotResponse['privacy']> | undefined;
  return {
    headline: asString(source?.headline),
    description: asString(source?.description),
    userPrivacyUrl: asString(source?.userPrivacyUrl),
    fullPrivacyUrl: asString(source?.fullPrivacyUrl)
  };
}

function coerceSnapshotPayload(input: unknown): SnapshotResponse {
  const source = input as Partial<SnapshotResponse>;
  const overview = coerceOverviewPayload(source?.overview);
  const map = coerceMapPayload(source?.map);
  const changelog = coerceUserChangelogPayload(source?.changelog);

  return {
    schemaVersion: asSchemaVersion(source?.schemaVersion),
    ok: source?.ok === true,
    generatedAt: asNumber(source?.generatedAt),
    snapshotId: asString(source?.snapshotId),
    overview,
    map,
    changelog,
    userChangelogSummary: normalizeUserChangelogSummary(source?.userChangelogSummary),
    privacy: normalizePrivacyPointers(source?.privacy),
    testimonials: coerceTestimonialsPayload(source?.testimonials),
    trends: coerceTrendsPayload(source?.trends)
  };
}

/**
 * Sanitizing coercion for the downloads-over-time series arriving from the
 * worker snapshot. Fixed window, clamped numbers, ISO-shaped dates only.
 */
export function coerceTrendsPayload(input: unknown): WebsiteTrendsSeries | undefined {
  const source = input as Partial<WebsiteTrendsSeries> | null | undefined;
  if (!source || typeof source !== 'object') return undefined;
  if (!Array.isArray(source.daily) || source.daily.length === 0 || source.daily.length > 90) return undefined;

  const seenDates = new Set<string>();
  const daily: WebsiteTrendDay[] = [];
  for (const day of source.daily) {
    if (!day || typeof day !== 'object') continue;
    const date = typeof day.date === 'string' ? day.date : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || seenDates.has(date)) continue;
    const downloads = Number(day.downloads);
    seenDates.add(date);
    daily.push({
      date,
      downloads: Number.isFinite(downloads) && downloads >= 0 ? Math.floor(downloads) : 0
    });
  }
  if (daily.length === 0) return undefined;

  const weekOverWeek =
    typeof source.weekOverWeekPercent === 'number' && Number.isFinite(source.weekOverWeekPercent)
      ? Math.max(-99, Math.min(999, Math.round(source.weekOverWeekPercent)))
      : null;

  return {
    daily,
    weekOverWeekPercent: weekOverWeek,
    computedAtUtc:
      typeof source.computedAtUtc === 'number' && source.computedAtUtc > 0 ? source.computedAtUtc : Date.now()
  };
}

const TESTIMONIAL_STORE_KEYS = new Set(['chrome', 'firefox', 'edge']);

/**
 * Sanitizing coercion for live store reviews arriving from the worker
 * snapshot. Field-by-field validation, text clamping, and store allow-list
 * so anything unexpected in the payload is dropped rather than rendered.
 */
export function coerceTestimonialsPayload(input: unknown): TestimonialsResponse | undefined {
  const source = input as Partial<TestimonialsResponse> | null | undefined;
  if (!source || typeof source !== 'object') return undefined;
  const rawReviews = Array.isArray(source.reviews) ? source.reviews : [];
  const seen = new Set<string>();
  const reviews: StoreLiveReview[] = [];
  // The stop counts only reviews above 3 stars. Lower ones never show, so they
  // must not push a good review out. They have their own stop.
  let good = 0;
  let low = 0;
  for (const raw of rawReviews) {
    const item = raw as Partial<StoreLiveReview> | null;
    if (!item || typeof item !== 'object') continue;
    const store = typeof item.store === 'string' && TESTIMONIAL_STORE_KEYS.has(item.store)
      ? (item.store as StoreLiveReview['store'])
      : null;
    const reviewer = typeof item.reviewer === 'string' ? item.reviewer.replace(/[<>]/g, '').trim().slice(0, 80) : '';
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 5000) : '';
    const rating = typeof item.rating === 'number' && Number.isInteger(item.rating) && item.rating >= 1 && item.rating <= 5
      ? item.rating
      : null;
    const reviewUrl =
      typeof item.reviewUrl === 'string' && /^https:\/\//.test(item.reviewUrl) ? item.reviewUrl : '';
    if (!store || !reviewer || rating === null || !reviewUrl) continue;
    const id = typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 64 ? item.id : `${store}:${reviewer}`;
    if (seen.has(id)) continue;
    seen.add(id);
    if ((rating > 3 ? good++ : low++) >= 200) continue;
    reviews.push({
      id,
      store,
      reviewer,
      rating,
      text,
      reviewUrl,
      avatarUrl:
        typeof item.avatarUrl === 'string' && /^https:\/\/lh3\.googleusercontent\.com\//.test(item.avatarUrl)
          ? item.avatarUrl
          : null,
      dateText: typeof item.dateText === 'string' ? item.dateText.slice(0, 40) : '',
      dateUtc: typeof item.dateUtc === 'number' && Number.isFinite(item.dateUtc) ? item.dateUtc : null,
      helpful: typeof item.helpful === 'string' ? item.helpful.slice(0, 80) : null
    });
  }
  return {
    schemaVersion: asSchemaVersion(source.schemaVersion),
    ok: source.ok === true,
    generatedAt: asNumber(source.generatedAt),
    fetchedAtUtc: asNumber(source.fetchedAtUtc),
    reviews
  };
}

function snapshotHasMaterialData(payload: SnapshotResponse): boolean {
  return (
    payload.overview.totals.downloads > 0 ||
    payload.overview.installs.usersTotal > 0 ||
    payload.map.totals.downloads > 0 ||
    payload.map.totals.countries > 0 ||
    payload.changelog.entries.length > 0
  );
}

function assertSnapshotPayloadUsable(payload: SnapshotResponse, routeLabel: string): SnapshotResponse {
  if (!payload.snapshotId || payload.generatedAt <= 0) {
    throw new Error(`${routeLabel} returned malformed snapshot metadata.`);
  }
  if (!snapshotHasMaterialData(payload)) {
    throw new Error(`${routeLabel} returned an empty snapshot payload.`);
  }
  return payload;
}

function buildFallbackPrivacy(): SnapshotResponse['privacy'] {
  return {
    headline: 'Privacy-first',
    description: 'Telemetry is minimized and sanitized.',
    userPrivacyUrl: `${SITE_URL}/privacy`,
    fullPrivacyUrl: `${STORE_LINKS.github}/blob/main/PRIVACY.md`
  };
}

async function fetchCompositeSnapshotFromPublicEndpoints(): Promise<SnapshotResponse> {
  const [overviewRaw, mapRaw] = await Promise.all([
    fetchPublicApiJSON('/api/public/website/overview'),
    fetchPublicApiJSON('/api/public/website/map')
  ]);
  const overview = coerceOverviewPayload(overviewRaw);
  const map = coerceMapPayload(mapRaw);
  const changelog = await fetchUserChangelog();
  const generatedAt = Math.max(overview.generatedAt, map.generatedAt, changelog.generatedAt, Date.now());
  const summary: SnapshotResponse['userChangelogSummary'] = {
    headline: changelog.headline,
    description: changelog.description,
    entriesCount: changelog.entries.length,
    lastUpdatedAtUtc: changelog.lastUpdatedAtUtc,
    fullChangelogUrl: changelog.fullChangelogUrl
  };
  const composite: SnapshotResponse = {
    schemaVersion: PUBLIC_SCHEMA_VERSION,
    ok: true,
    generatedAt,
    snapshotId: `ws-public-website-snapshot-composite-${generatedAt}`,
    overview,
    map,
    changelog,
    userChangelogSummary: summary,
    privacy: buildFallbackPrivacy()
  };
  return assertSnapshotPayloadUsable(composite, 'Composite snapshot');
}

async function fetchEdgeSnapshot(): Promise<SnapshotResponse> {
  const errors: string[] = [];
  try {
    const payload = await fetchPublicApiJSON('/api/public/website/snapshot');
    return assertSnapshotPayloadUsable(coerceSnapshotPayload(payload), 'Public snapshot route');
  } catch (error) {
    if (error instanceof WorkerUnavailableError && SITE_BACKEND_BASE_URL === PUBLIC_API_BASE_URL) {
      throw new Error(`Failed to load website snapshot: ${toErrorMessage(error)}`);
    }
    errors.push(toErrorMessage(error));
  }

  try {
    // Legacy edge-backend route fallback for environments that still expose this path.
    const payload = await fetchSiteBackendJSON('/api/site/v1/snapshot');
    return assertSnapshotPayloadUsable(coerceSnapshotPayload(payload), 'Legacy site snapshot route');
  } catch (error) {
    errors.push(toErrorMessage(error));
  }

  try {
    return await fetchCompositeSnapshotFromPublicEndpoints();
  } catch (error) {
    errors.push(toErrorMessage(error));
  }

  const uniqueErrors = Array.from(new Set(errors.filter((message) => message.trim().length > 0)));
  const reason = uniqueErrors.length ? ` ${uniqueErrors.join(' | ')}` : '';
  throw new Error(`Failed to load website snapshot from all public routes.${reason}`);
}

async function buildSnapshot(
  snapshotPayload: SnapshotResponse,
  source: WebsiteSnapshot['source'] = 'edge-backend'
): Promise<WebsiteSnapshot> {
  const overview = snapshotPayload.overview;
  const map = snapshotPayload.map;
  // The edge snapshot ships no changelog entries (release notes live in this
  // repo) — merge the source-controlled manual changelog so highlights keep
  // rendering.
  const changelog =
    snapshotPayload.changelog.entries.length > 0
      ? snapshotPayload.changelog
      : await fetchUserChangelog();
  const summary =
    snapshotPayload.userChangelogSummary.headline || snapshotPayload.userChangelogSummary.entriesCount > 0
      ? snapshotPayload.userChangelogSummary
      : {
          headline: changelog.headline,
          description: changelog.description,
          entriesCount: changelog.entries.length,
          lastUpdatedAtUtc: changelog.lastUpdatedAtUtc,
          fullChangelogUrl: changelog.fullChangelogUrl
        };
  const browsersTotal = overview.installs.browsers.reduce((sum, item) => sum + (item.usersCount || 0), 0);
  const normalizedUsersTotal = Math.max(overview.installs.usersTotal, browsersTotal);
  const normalizedOverview: OverviewResponse = {
    ...overview,
    installs: {
      ...overview.installs,
      usersTotal: normalizedUsersTotal
    }
  };

  const now = Date.now();
  return {
    source,
    snapshotId: snapshotPayload.snapshotId || `snapshot-${snapshotPayload.generatedAt || now}`,
    generatedAt: snapshotPayload.generatedAt || now,
    fetchedAtUtc: now,
    nextRefreshAtUtc: now + SNAPSHOT_REFRESH_MS,
    overview: normalizedOverview,
    map,
    changelog,
    userChangelogSummary: summary,
    privacy: snapshotPayload.privacy,
    ...(snapshotPayload.testimonials ? { testimonials: snapshotPayload.testimonials } : {}),
    ...(snapshotPayload.trends ? { trends: snapshotPayload.trends } : {})
  };
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return 'Failed to fetch live site snapshot.';
}

function buildSnapshotFetchResult(
  snapshot: WebsiteSnapshot,
  source: WebsiteSnapshotFetchSource,
  degraded: boolean,
  errorMessage: string | null
): WebsiteSnapshotFetchResult {
  return {
    snapshot,
    source,
    degraded,
    stale: degraded || Date.now() >= snapshot.nextRefreshAtUtc,
    errorMessage
  };
}

export async function fetchWebsiteSnapshotResult(options: { force?: boolean; applyToCurrentSession?: boolean } = {}): Promise<WebsiteSnapshotFetchResult> {
  hydrateSnapshotCacheFromStorage();

  // Respect refresh windows: serve the memory cache until either the cached
  // snapshot expired or (while a session pin is active) the staged "next"
  // snapshot's own window has passed. This keeps long-lived tabs self-healing
  // at most once per window instead of frozen forever.
  if (!options.force && cachedSnapshot) {
    const gateAt = Math.max(cachedSnapshot.nextRefreshAtUtc, stagedNextRefreshAtUtc);
    if (Date.now() < gateAt) {
      return buildSnapshotFetchResult(cachedSnapshot, cachedSnapshotSource, false, null);
    }
  }
  if (!options.force && snapshotResultInFlight) {
    return snapshotResultInFlight;
  }

  const runner = (async () => {
    if (!cachedSnapshot) {
      const bootstrapSnapshot = await fetchBootstrapSnapshot();
      if (bootstrapSnapshot) {
        cachedSnapshot = bootstrapSnapshot;
        cachedSnapshotSource = 'bootstrap-cache';
        writeSnapshotToStorage(bootstrapSnapshot);
        return buildSnapshotFetchResult(bootstrapSnapshot, 'bootstrap-cache', false, null);
      }
    }

    const canonicalPayload = await fetchEdgeSnapshot();
    const snapshot = await buildSnapshot(canonicalPayload, 'edge-backend');

    if (!cachedSnapshot || options.applyToCurrentSession === true) {
      cachedSnapshot = snapshot;
      cachedSnapshotSource = 'memory-cache';
      stagedNextRefreshAtUtc = 0;
      writeSnapshotToStorage(snapshot);
      return buildSnapshotFetchResult(snapshot, 'edge-backend', false, null);
    }

    // Keep current session pinned. New snapshot is stored for next refresh.
    stagedNextRefreshAtUtc = snapshot.nextRefreshAtUtc;
    writeNextSnapshotToStorage(snapshot);
    return buildSnapshotFetchResult(cachedSnapshot, cachedSnapshotSource, false, null);
  })()
    .catch(async (error) => {
      // Worker unreachable: a stored snapshot can be months older than the
      // bootstrap file shipped with the current build. Serve the newer one.
      if (cachedSnapshot && cachedSnapshotSource !== 'bootstrap-cache') {
        const bootstrapSnapshot = await fetchBootstrapSnapshot();
        if (bootstrapSnapshot && bootstrapSnapshot.generatedAt > cachedSnapshot.generatedAt) {
          cachedSnapshot = bootstrapSnapshot;
          cachedSnapshotSource = 'bootstrap-cache';
          writeSnapshotToStorage(bootstrapSnapshot);
        }
      }
      if (cachedSnapshot) {
        return buildSnapshotFetchResult(
          cachedSnapshot,
          cachedSnapshotSource,
          true,
          toErrorMessage(error)
        );
      }
      throw error;
    })
    .finally(() => {
      snapshotInFlight = null;
      snapshotResultInFlight = null;
    });

  snapshotResultInFlight = runner;
  snapshotInFlight = runner.then((result) => result.snapshot);
  // Callers await `runner`; this derived promise must not surface as an
  // unhandled rejection when the worker is down and no cache exists.
  snapshotInFlight.catch(() => undefined);
  return runner;
}

export async function fetchWebsiteSnapshot(options: { force?: boolean; applyToCurrentSession?: boolean } = {}): Promise<WebsiteSnapshot> {
  const result = await fetchWebsiteSnapshotResult(options);
  return result.snapshot;
}

export async function fetchOverview(): Promise<OverviewResponse> {
  const snapshot = await fetchWebsiteSnapshot();
  return snapshot.overview;
}

export async function fetchMapData(): Promise<MapResponse> {
  const snapshot = await fetchWebsiteSnapshot();
  return snapshot.map;
}

export function resetWebsiteSnapshotCacheForTests(): void {
  cachedSnapshot = null;
  cachedSnapshotSource = 'memory-cache';
  stagedNextRefreshAtUtc = 0;
  snapshotInFlight = null;
  snapshotResultInFlight = null;
  snapshotStorageHydrated = false;
  if (canUseBrowserStorage()) {
    try {
      window.localStorage.removeItem(SNAPSHOT_STORAGE_KEY);
      window.localStorage.removeItem(SNAPSHOT_NEXT_KEY);
    } catch {
      // Ignore.
    }
  }
  if (canUseSessionStorage()) {
    try {
      window.sessionStorage.removeItem(SNAPSHOT_SESSION_KEY);
    } catch {
      // Ignore.
    }
  }
}

export async function fetchUserChangelog(): Promise<UserChangelogResponse> {
  const generatedAt = Number(WEBSITE_MANUAL_CHANGELOG.generatedAt) || Date.now();
  const entries = Array.isArray(WEBSITE_MANUAL_CHANGELOG.entries)
    ? WEBSITE_MANUAL_CHANGELOG.entries.map((entry, index) => ({
        id: asString(entry?.id) || `manual-${index + 1}`,
        version: asString(entry?.version).replace(/^v/i, ''),
        title: asString(entry?.title),
        summary: asString(entry?.summary),
        highlights: asStringArray(entry?.highlights, 8),
        releasedAtUtc: asNullableNumber(entry?.releasedAtUtc),
      })).filter((entry) => entry.version.length > 0 && entry.summary.length > 0)
    : [];
  return {
    schemaVersion: '1',
    ok: true,
    generatedAt,
    headline: 'Manual release notes',
    description: 'User changelog is manually maintained in source control.',
    entries,
    fullChangelogUrl: `${STORE_LINKS.github}/blob/main/user-friendly-changelog.md`,
    lastUpdatedAtUtc: generatedAt,
  };
}

export async function fetchUninstallStats(): Promise<UninstallStatsResponse> {
  try {
    const payload = await fetchPublicApiJSON('/api/public/website/uninstall');
    return coerceUninstallStatsPayload(payload);
  } catch {
    return {
      schemaVersion: PUBLIC_SCHEMA_VERSION,
      ok: false,
      generatedAt: Date.now(),
      stats: {
        totalSubmissions: 0,
        lastSubmittedAtUtc: null,
        topReasons: []
      }
    };
  }
}

export async function submitUninstallFeedback(body: UninstallFeedbackRequest): Promise<UninstallFeedbackResponse> {
  const response = await withTimeout(
    (signal) =>
      fetch(`${WORKER_BASE_URL}/api/public/website/uninstall`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify(body),
        signal
      }),
    REQUEST_TIMEOUT_MS
  );
  if (!response.ok) {
    const fallbackMessage = buildRequestErrorMessage(response.status, 'Uninstall feedback');
    throw new Error(await extractResponseErrorMessage(response, fallbackMessage));
  }
  const payload = await response.json();
  return coerceUninstallSubmitPayload(payload);
}

export async function submitWebsiteEvents(body: WebsiteEventRequest): Promise<WebsiteEventIngestResponse> {
  const requestBody: WebsiteEventRequest = {
    ...body,
    schemaVersion: PUBLIC_SCHEMA_VERSION
  };
  // Single canonical ingest endpoint: the worker's edge-buffered route with
  // server-side eventId dedupe, outage-tolerant queueing and a dead-letter
  // path. Both the fetch flush and the sendBeacon fallback MUST target the
  // same endpoint or telemetry splits across backends and can never be
  // reconciled.
  const response = await withTimeout(
    (signal) =>
      fetch(`${WORKER_BASE_URL}/api/public/website/events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify(requestBody),
        signal
      }),
    REQUEST_TIMEOUT_MS
  );
  if (!response.ok) {
    throw new Error(buildRequestErrorMessage(response.status, 'Website events'));
  }
  const responsePayload = await response.json();
  return coerceWebsiteEventIngestPayload(responsePayload);
}

/* NEWSLETTER_CTA_DISABLED_ROLLBACK_START
export async function submitNewsletterSubscription(body: NewsletterSubscribeRequest): Promise<NewsletterSubscribeResponse> {
  const response = await withTimeout(
    (signal) =>
      fetch(`${WORKER_BASE_URL}/api/public/website/newsletter/subscribe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({
          email: body.email,
          name: body.name,
          source: body.source
        }),
        signal
      }),
    REQUEST_TIMEOUT_MS
  );
  if (!response.ok) {
    const fallbackMessage = buildRequestErrorMessage(response.status, 'Newsletter subscription');
    throw new Error(await extractResponseErrorMessage(response, fallbackMessage));
  }
  const payload = await response.json();
  return coerceNewsletterSubscribePayload(payload);
}
NEWSLETTER_CTA_DISABLED_ROLLBACK_END */
