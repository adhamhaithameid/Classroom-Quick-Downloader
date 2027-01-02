// filepath: cloudflare-worker/src/index.ts
import { handleProblemReport, problemDatabase, pruneProblems, readProblems, renderProblemsPage } from "./problems";
import { renderDashboard, renderLoginPage, renderWebsiteConsole } from "./dashboard";
import { renderReleaseNotesPage, sanitizeReleaseEntries } from "./release-notes";
import { timingSafeStringEqual } from "./timing";
import { ANALYTICS_CONFIG_KV_KEY, ANALYTICS_CONFIG_KV_TTL_SECONDS } from "./downloads_do";
import { fetchStoreStats } from "./store-stats";
import type { StoreStatsSnapshot } from "./store-stats";
import { computeTrends } from "./archive-trends";
import type { TrendsSeries } from "./archive-trends";
import { readBoard } from "./board/data";
import { handleDaily } from "./board/message";
import { computeReliability } from "./reliability";
import { cachedKvGet, withEdgeCache } from "./cache";
import {
  createEmptyStoreHealthDoc,
  evaluateScrapeHealth,
  mergeScrapeOutcomes,
} from "./store-stats";
import type { StoreHealthDoc } from "./store-stats";
import { fetchStoreReviews, mergeStoreReviews } from "./store-reviews";
import type { StoreReviewsSnapshot } from "./store-reviews";
import { readUptimeSummary, runUptimeSelfCheck, UPTIME_PING_PATH } from "./uptime";
import {
  applyDismissals,
  boundDismissals,
  buildNotifications,
  NOTIFICATION_DISMISSALS_KV_KEY,
  parseDismissals,
  sanitizeNotificationId,
} from "./notifications";
import { readAmoUsersCache, refreshAmoUsersKv } from "./store-stats";
import {
  createLicenseRoutes,
  isLicenseAdminRoute,
  isLicensePublicRoute,
  isLicenseWebhookRoute,
} from "./licensing/routes";
import type { Env as WorkerEnv, StatsResponse } from "./types";

type WorkerLogLevel = "info" | "warn" | "error";

function logEvent(level: WorkerLogLevel, message: string, fields?: Record<string, unknown>): void {
  console.log(
    JSON.stringify({
      level,
      message,
      ts: new Date().toISOString(),
      ...(fields ?? {}),
    }),
  );
}

// ---------------------------------------------------------------------------
// Session Token Utilities (HMAC-SHA256 based)
// ---------------------------------------------------------------------------

const SESSION_DURATION_MS = 60 * 60 * 1000; // 1 hour
const COOKIE_NAME = "cqd_session";
const DANGER_COOKIE_NAME = "cqd_danger_stepup";
const DANGER_SESSION_DURATION_MS = 15 * 60 * 1000; // 15 minutes

interface SessionPayload {
  ip: string;
  fp?: string;
  exp: number; // Expiration timestamp
  iat: number; // Issued at timestamp
}

type SessionBindingMode = "off" | "optional" | "strict";
type SessionBindingMismatchInfo = {
  expectedPrefix: string;
  actualPrefix: string;
};
type VerifySessionTokenOptions = {
  onOptionalBindingMismatch?: (info: SessionBindingMismatchInfo) => void | Promise<void>;
};

function getDashboardSecret(env: WorkerEnv): string | null {
  // Security hardening: require a dedicated dashboard secret.
  // Do not silently fall back to DO_SHARED_SECRET.
  return env.DASHBOARD_PASSWORD || null;
}

function envFlagEnabled(raw: string | undefined): boolean {
  return (raw || "").trim().toLowerCase() === "true";
}

export async function createSessionToken(secret: string, ip: string): Promise<string> {
  return createSessionTokenWithBinding(secret, ip, "", "off");
}

/** Test hook: the bound-token factory stays private otherwise. */
export const __tokenTestInternals = { createSessionTokenWithBinding };

function normalizeSessionBindingMode(raw?: string): SessionBindingMode {
  const mode = (raw || "").trim().toLowerCase();
  if (mode === "strict") return "strict";
  if (mode === "optional") return "optional";
  return "off";
}

function sessionBindingModeFromEnv(env: WorkerEnv): SessionBindingMode {
  return normalizeSessionBindingMode(env.SESSION_BINDING_MODE);
}

function normalizeIPv4Prefix(ip: string): string | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
}

function normalizeIPv6Prefix(ip: string): string | null {
  let cleaned = ip.trim().toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
  if (!cleaned.includes(":")) return null;
  if (cleaned.includes("%")) return null;

  let ipv4Tail: [number, number] | null = null;
  if (cleaned.includes(".")) {
    const lastColon = cleaned.lastIndexOf(":");
    if (lastColon <= 0) return null;
    const tail = cleaned.slice(lastColon + 1);
    ipv4Tail = parseIPv4TailToHextets(tail);
    if (!ipv4Tail) return null;
    cleaned = cleaned.slice(0, lastColon);
  }

  const segments = parseIPv6Segments(cleaned, ipv4Tail);
  if (!segments) return null;

  const prefix = segments
    .slice(0, 4)
    .map((segment) => segment.toString(16))
    .join(":");
  return `${prefix}::/64`;
}

function parseIPv4TailToHextets(raw: string): [number, number] | null {
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
}

function parseIPv6Segments(raw: string, ipv4Tail: [number, number] | null): number[] | null {
  const pieces = raw.split("::");
  if (pieces.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const out: number[] = [];
    for (const token of part.split(":")) {
      if (!token || !/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(parseInt(token, 16));
    }
    return out;
  };

  const left = parsePart(pieces[0]);
  if (!left) return null;
  const right = pieces.length === 2 ? parsePart(pieces[1]) : [];
  if (!right) return null;

  const tailLen = ipv4Tail ? 2 : 0;
  let segments: number[];
  if (pieces.length === 2) {
    const zeros = 8 - (left.length + right.length + tailLen);
    if (zeros < 0) return null;
    segments = [...left, ...Array(zeros).fill(0), ...right];
  } else {
    const expectedLen = ipv4Tail ? 6 : 8;
    if (left.length !== expectedLen) return null;
    segments = [...left];
  }

  if (ipv4Tail) {
    segments.push(ipv4Tail[0], ipv4Tail[1]);
  }
  if (segments.length !== 8) return null;
  return segments;
}

function coarseIPPrefix(ip: string): string {
  const v4 = normalizeIPv4Prefix(ip.trim());
  if (v4) return v4;
  const v6 = normalizeIPv6Prefix(ip.trim());
  if (v6) return v6;
  return "unknown";
}

async function userAgentFingerprintHash(userAgent: string): Promise<string> {
  const value = userAgent.trim();
  if (!value) return "ua:none";
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return `ua:${hash.slice(0, 24)}`;
}

async function buildSessionFingerprint(clientIp: string, userAgent: string): Promise<string> {
  const prefix = coarseIPPrefix(clientIp);
  const uaHash = await userAgentFingerprintHash(userAgent);
  return `${prefix}|${uaHash}`;
}

function fingerprintPrefix(value: string): string {
  const [prefix] = value.split("|", 1);
  return prefix || "unknown";
}

type TokenScope = "session" | "danger";
const SIGNING_KEY_INFO: Record<TokenScope, string> = {
  session: "cqd-session-signing-v1",
  danger: "cqd-danger-signing-v1",
};
const signingKeyCache = new Map<string, Promise<CryptoKey>>();

/**
 * Derive a scope-separated HMAC signing key from the dashboard password
 * (HKDF-SHA-256, fixed salt, per-scope info). The password never signs
 * tokens directly: a leaked token cannot serve as an offline password
 * oracle, and the 15-minute danger credential does not share a key with
 * the session one.
 */
async function deriveSigningKey(secret: string, scope: TokenScope): Promise<CryptoKey> {
  const cacheKey = `${scope}|${secret}`;
  let keyPromise = signingKeyCache.get(cacheKey);
  if (!keyPromise) {
    keyPromise = (async () => {
      const encoder = new TextEncoder();
      const base = await crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        "HKDF",
        false,
        ["deriveBits"],
      );
      const bits = await crypto.subtle.deriveBits(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: encoder.encode("cqd-dashboard-hmac-v1"),
          info: encoder.encode(SIGNING_KEY_INFO[scope]),
        },
        base,
        256,
      );
      return crypto.subtle.importKey("raw", bits, { name: "HMAC", hash: "SHA-256" }, false, [
        "sign",
        "verify",
      ]);
    })();
    signingKeyCache.set(cacheKey, keyPromise);
  }
  return keyPromise;
}

async function createSessionTokenWithBinding(
  secret: string,
  ip: string,
  userAgent: string,
  bindingMode: SessionBindingMode,
  ttlMs = SESSION_DURATION_MS,
  scope: TokenScope = "session",
): Promise<string> {
  const payload: SessionPayload = {
    ip,
    exp: Date.now() + Math.max(1_000, ttlMs),
    iat: Date.now(),
  };
  if (bindingMode !== "off") {
    payload.fp = await buildSessionFingerprint(ip, userAgent);
  }

  const payloadB64 = btoa(JSON.stringify(payload));
  const encoder = new TextEncoder();
  const key = await deriveSigningKey(secret, scope);

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(payloadB64)
  );

  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(signature)));
  return `${payloadB64}.${sigB64}`;
}

async function createDangerStepUpToken(
  secret: string,
  ip: string,
  userAgent: string,
): Promise<string> {
  // Always fingerprint-bound regardless of the session binding mode: the
  // danger cookie is verified strictly (see hasDangerStepUp), so it must
  // carry the fingerprint even when the main session runs "optional".
  return createSessionTokenWithBinding(secret, ip, userAgent, "strict", DANGER_SESSION_DURATION_MS, "danger");
}

export async function verifySessionToken(
  token: string,
  secret: string,
  clientIp: string,
  clientUserAgent = "",
  bindingMode: SessionBindingMode = "off",
  options: VerifySessionTokenOptions = {},
  scope: TokenScope = "session",
): Promise<boolean> {
  try {
    const [payloadB64, sigB64] = token.split(".");
    if (!payloadB64 || !sigB64) return false;

    // Danger-scope tokens are strictly fingerprint-bound no matter what the
    // caller passes — the 15-minute destructive-action credential must never
    // fall back to optional acceptance.
    const effectiveBinding: SessionBindingMode = scope === "danger" ? "strict" : bindingMode;

    const encoder = new TextEncoder();
    const key = await deriveSigningKey(secret, scope);
    
    const signature = Uint8Array.from(atob(sigB64), c => c.charCodeAt(0));
    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      signature,
      encoder.encode(payloadB64)
    );
    
    if (!isValid) return false;
    
    let payload: SessionPayload;
    try {
      payload = JSON.parse(atob(payloadB64));
    } catch {
      return false;
    }
    
    // Check expiration
    if (Date.now() > payload.exp) return false;

    if (effectiveBinding === "off") {
      return true;
    }

    if (!payload.fp) {
      return effectiveBinding !== "strict";
    }

    const expectedFingerprint = await buildSessionFingerprint(clientIp, clientUserAgent);
    if (timingSafeStringEqual(payload.fp, expectedFingerprint)) {
      return true;
    }
    if (effectiveBinding === "strict") {
      return false;
    }
    const mismatch = {
      expectedPrefix: fingerprintPrefix(payload.fp),
      actualPrefix: fingerprintPrefix(expectedFingerprint),
    };
    logEvent("warn", "session_binding_mismatch_optional_accept", mismatch);
    if (options.onOptionalBindingMismatch) {
      await options.onOptionalBindingMismatch(mismatch);
    }
    return true;
  } catch {
    return false;
  }
}
function getCookieValue(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("Cookie") || "";
  const cookies = cookieHeader.split(";").map(c => c.trim());
  for (const cookie of cookies) {
    const eqIndex = cookie.indexOf("=");
    if (eqIndex === -1) continue;
    const key = cookie.substring(0, eqIndex);
    const value = cookie.substring(eqIndex + 1);
    if (key === name) return value;
  }
  return null;
}

function getSessionCookie(request: Request): string | null {
  return getCookieValue(request, COOKIE_NAME);
}

function getDangerStepUpCookie(request: Request): string | null {
  return getCookieValue(request, DANGER_COOKIE_NAME);
}

/**
 * Checks if hostname represents a local development environment.
 * SECURITY: Only loopback addresses disable Secure cookie flag.
 * Private IPs (10.*, 192.168.*, etc.) may serve HTTPS and need Secure flag.
 */
export function isLocalEnvironment(hostname: string): boolean {
  if (!hostname) return false;
  
  // Standard localhost aliases
  if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
  
  // IPv6 loopback
  if (hostname === '::1' || hostname === '[::1]') return true;
  
  // Null/any address (dev servers bound to 0.0.0.0)
  if (hostname === '0.0.0.0') return true;
  
  // IPv4 loopback range (127.0.0.0/8)
  if (hostname.startsWith('127.')) return true;
  
  // NOTE: Private ranges (10.*, 172.16-31.*, 192.168.*) are NOT included
  // They may serve HTTPS and should retain Secure cookie flag
  
  return false;
}

export function createSessionCookieHeader(token: string, url?: URL, env?: WorkerEnv): string {
  // SECURITY: Only disable Secure flag for loopback OR explicit override
  // For production (Cloudflare Workers serve HTTPS), use Secure; SameSite=Strict
  const isLoopback = url && isLocalEnvironment(url.hostname);
  const allowInsecure = envFlagEnabled(env?.ALLOW_INSECURE_COOKIES);
  const isLocalDev = isLoopback || allowInsecure;
  
  if (isLocalDev) {
    // Development: SameSite=Lax without Secure for HTTP compatibility
    return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600`;
  }
  // Production: Full security with Secure flag
  return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Secure; Path=/; Max-Age=3600`;
}

function createDangerStepUpCookieHeader(token: string, url?: URL, env?: WorkerEnv): string {
  const isLoopback = url && isLocalEnvironment(url.hostname);
  const allowInsecure = envFlagEnabled(env?.ALLOW_INSECURE_COOKIES);
  const isLocalDev = isLoopback || allowInsecure;
  if (isLocalDev) {
    return `${DANGER_COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=900`;
  }
  return `${DANGER_COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Secure; Path=/; Max-Age=900`;
}

export function clearSessionCookieHeader(url?: URL, env?: WorkerEnv): string {
  const isLoopback = url && isLocalEnvironment(url.hostname);
  const allowInsecure = envFlagEnabled(env?.ALLOW_INSECURE_COOKIES);
  const isLocalDev = isLoopback || allowInsecure;
  
  if (isLocalDev) {
    return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
  }
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Secure; Path=/; Max-Age=0`;
}

function clearDangerStepUpCookieHeader(url?: URL, env?: WorkerEnv): string {
  const isLoopback = url && isLocalEnvironment(url.hostname);
  const allowInsecure = envFlagEnabled(env?.ALLOW_INSECURE_COOKIES);
  const isLocalDev = isLoopback || allowInsecure;
  if (isLocalDev) {
    return `${DANGER_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
  }
  return `${DANGER_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Secure; Path=/; Max-Age=0`;
}

function redirectWithCookies(location: string, cookies: string[]): Response {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(null, { status: 302, headers });
}

const HTML_SECURITY_HEADERS = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
} as const;

function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

function buildHtmlCsp(nonce?: string): string {
  const scriptSrc = nonce
    ? `script-src 'self' 'nonce-${nonce}'`
    : "script-src 'self'";
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "connect-src 'self' https:",
    "font-src 'self' data:",
  ].join("; ");
}

function withHtmlSecurityHeaders(init?: HeadersInit, nonce?: string): Headers {
  const headers = new Headers(init);
  headers.set("content-type", headers.get("content-type") || "text/html; charset=utf-8");
  if (!headers.has("content-security-policy")) {
    headers.set("content-security-policy", buildHtmlCsp(nonce));
  }
  for (const [key, value] of Object.entries(HTML_SECURITY_HEADERS)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  return headers;
}

// ---------------------------------------------------------------------------
// Core Helpers
// ---------------------------------------------------------------------------

function getDownloadsStub(env: WorkerEnv): DurableObjectStub {
  const id = env.DOWNLOADS_DO.idFromName("downloads");
  return env.DOWNLOADS_DO.get(id);
}

// --- CORS helpers -----------------------------------------------------------

const WEBSITE_EVENTS_SCHEMA_VERSION = "1" as const;
const SITE_SNAPSHOT_KV_KEY = "site:v1:snapshot";
// Freshness is timestamp-based (SITE_CACHE_REVALIDATE_AFTER_MS); the KV entry
// itself is kept for a year so the last-good snapshot survives long DO outages
// instead of expiring exactly when it would be needed most.
const SITE_KV_RETENTION_SECONDS = 365 * 24 * 60 * 60;
const SITE_CACHE_REVALIDATE_AFTER_MS = 6 * 60 * 60 * 1000;
const SITE_SNAPSHOT_REFRESH_HOURS_UTC = new Set([0, 3, 6, 9, 12, 15, 18, 21]);
const SITE_EXPORT_HOURS_UTC = new Set([1, 4, 7, 10, 13, 16, 19, 22]);
const STORE_STATS_KV_KEY = "site:v1:store-stats";
const STORE_STATS_REFRESH_MS = 6 * 60 * 60 * 1000;
const STORE_HEALTH_KV_KEY = "site:v1:scrape-health";
const TRENDS_KV_KEY = "site:v1:trends";
const TRENDS_ARCHIVE_ROW_LIMIT = 400;
const SCRAPE_FAIL_THRESHOLD = 3;
const SCRAPE_STALE_OK_MS = 48 * 60 * 60 * 1000;
const SCRAPE_ALERT_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;
const STORE_REVIEWS_KV_KEY = "site:v1:store-reviews";
const STORE_REVIEWS_REFRESH_MS = 12 * 60 * 60 * 1000;
const PUBLIC_WEBSITE_DATA_PATHS = new Set<string>([
  "/api/public/website/snapshot",
  "/api/public/website/overview",
  "/api/public/website/map",
  "/api/public/website/status",
  "/api/public/website/changelog",
  "/api/public/website/uninstall",
  // NEWSLETTER_CTA_DISABLED_ROLLBACK_START
  // "/api/public/website/newsletter/subscribe",
  // NEWSLETTER_CTA_DISABLED_ROLLBACK_END
]);

const PUBLIC_DATA_CIRCUIT_TTL_MS = 60_000;
let publicDataCircuitOpenUntilMs = 0;

function isPublicWebsiteDataRoute(pathname: string): boolean {
  return PUBLIC_WEBSITE_DATA_PATHS.has(pathname);
}

function isLegacyChangelogAdminRoute(pathname: string): boolean {
  return (
    pathname === "/admin/changelog" ||
    pathname === "/admin/changelog/parse" ||
    pathname === "/admin/changelog/history" ||
    pathname === "/admin/changelog/rules" ||
    pathname === "/admin/changelog/draft" ||
    pathname === "/admin/changelog/publish" ||
    pathname === "/admin/changelog/mode" ||
    pathname === "/admin/changelog/sync-now"
  );
}

function websiteEventsErrorBody(code: string, message: string, retryable: boolean): Record<string, unknown> {
  return {
    ok: false,
    schemaVersion: WEBSITE_EVENTS_SCHEMA_VERSION,
    error: {
      code,
      message,
      retryable,
    },
  };
}

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  if (!raw) return new Set<string>();
  const cacheKey = raw.trim();
  if (!cacheKey) return new Set<string>();

  const allowed = new Set<string>();
  for (const item of cacheKey.split(",")) {
    const candidate = item.trim();
    if (!candidate) continue;
    try {
      const origin = new URL(candidate).origin;
      if (origin !== "null") {
        allowed.add(origin);
      }
    } catch {
      // Ignore malformed values to fail safely.
    }
  }
  return allowed;
}

function parseAllowedEmails(raw: string | undefined): Set<string> {
  if (!raw) return new Set<string>();
  const cacheKey = raw.trim().toLowerCase();
  if (!cacheKey) return new Set<string>();
  const emails = new Set<string>();
  for (const item of cacheKey.split(",")) {
    const value = item.trim().toLowerCase();
    if (!value) continue;
    emails.add(value);
  }
  return emails;
}

/** What an extension sends by itself, after a yes. */
const REPORTS: Record<string, ((request: Request, env: WorkerEnv, ctx: ExecutionContext) => Promise<Response>) | undefined> = {
  "/daily": (request, env) => handleDaily(request, env),
  "/problems": (request, env, ctx) => handleProblemReport(request, env, (work) => ctx.waitUntil(work)),
};

function isPublicCorsRoute(pathname: string): boolean {
  return (
    pathname === "/config" ||
    pathname === "/health" ||
    pathname === UPTIME_PING_PATH ||
    pathname === "/pipeline-health" ||
    pathname === "/public/site-metrics" ||
    pathname === "/changelog" ||
    pathname === "/track" ||
    pathname in REPORTS ||
    pathname === "/api/site/v1/snapshot" ||
    pathname === "/api/site/v1/privacy" ||
    isLicensePublicRoute(pathname) ||
    isPublicWebsiteDataRoute(pathname)
  );
}

function isAdminCorsRoute(pathname: string): boolean {
  return pathname.startsWith("/admin/") || pathname.startsWith("/debug/");
}

function isDashboardRoute(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/dashboard" ||
    pathname === "/dashboard/website" ||
    pathname === "/dashboard/problems" ||
    pathname === "/logout" ||
    pathname === "/stats" ||
    pathname === "/auth/verify-danger" ||
    isAdminCorsRoute(pathname)
  );
}

function isProtectedCorsRoute(pathname: string): boolean {
  return (
    pathname === "/stats" ||
    pathname === "/auth/verify-danger" ||
    pathname === "/api/public/website/events" ||
    pathname === "/api/site/v1/events" ||
    isAdminCorsRoute(pathname)
  );
}

function isKnownCorsRoute(pathname: string): boolean {
  return isPublicCorsRoute(pathname) || isProtectedCorsRoute(pathname);
}

function isOriginRequiredForPath(pathname: string): boolean {
  return pathname === "/api/public/website/events" || pathname === "/api/site/v1/events";
}

function normalizeRequestOrigin(request: Request): string | null {
  try {
    return new URL(request.url).origin;
  } catch {
    return null;
  }
}

function normalizeHeaderOrigin(rawOrigin: string | null): string | null {
  if (!rawOrigin) return null;
  try {
    const origin = new URL(rawOrigin).origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

function normalizeRefererOrigin(rawReferer: string | null): string | null {
  if (!rawReferer) return null;
  try {
    const refererOrigin = new URL(rawReferer).origin;
    return refererOrigin === "null" ? null : refererOrigin;
  } catch {
    return null;
  }
}

function isCloudflareAccessRequired(env: WorkerEnv): boolean {
  if ((env.CLOUDFLARE_ACCESS_REQUIRED || "").trim().toLowerCase() === "true") {
    return true;
  }
  return parseAllowedEmails(env.CLOUDFLARE_ACCESS_EMAIL_ALLOWLIST).size > 0;
}

function hasCloudflareAccessIdentity(request: Request): boolean {
  const email = (request.headers.get("CF-Access-Authenticated-User-Email") || "").trim();
  const jwt = (request.headers.get("CF-Access-Jwt-Assertion") || "").trim();
  return email !== "" || jwt !== "";
}

function isCloudflareAccessIdentityAllowed(request: Request, env: WorkerEnv): boolean {
  if (!isCloudflareAccessRequired(env)) return true;
  if (!hasCloudflareAccessIdentity(request)) return false;
  const allowedEmails = parseAllowedEmails(env.CLOUDFLARE_ACCESS_EMAIL_ALLOWLIST);
  if (allowedEmails.size === 0) {
    return true;
  }
  const email = (request.headers.get("CF-Access-Authenticated-User-Email") || "").trim().toLowerCase();
  if (!email) return false;
  return allowedEmails.has(email);
}

function cloudflareAccessDeniedResponse(request: Request, env: WorkerEnv, pathname: string): Response {
  if (pathname === "/" || pathname === "/dashboard" || pathname === "/dashboard/website" || pathname === "/dashboard/problems" || pathname === "/logout") {
    return new Response("Access denied: Cloudflare Access identity required.", {
      status: 403,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return withCors(
    request,
    new Response(
      JSON.stringify({
        ok: false,
        error: "access_identity_required",
      }),
      { status: 403, headers: { "content-type": "application/json; charset=utf-8" } },
    ),
    env,
  );
}

// Fixed internal origin for all Worker->DO remote procedure calls. The stub
// is binding-routed (no DNS), so the origin is a placeholder — but it must
// never derive from request input, or a client-controlled Host could aim
// DO RPCs elsewhere.
const DO_RPC_ORIGIN = "https://do";

function doRpcUrl(pathname: string, search = ""): string {
  return `${DO_RPC_ORIGIN}${pathname}${search}`;
}

/**
 * Forwarding URL for passthrough DO RPCs: the incoming request's path and
 * query ride along, but the origin is always the fixed internal placeholder.
 * The stub is binding-routed (no DNS), so origin choice carries no network
 * meaning — keeping it request-independent just means a client-controlled
 * Host header can never aim a DO RPC anywhere else.
 */
function buildDoRpcForwardUrl(request: Request): string {
  const url = new URL(request.url);
  return doRpcUrl(url.pathname, url.search);
}

async function recordOptionalSessionBindingMismatch(
  stub: DurableObjectStub,
  adminSecret: string,
  mismatch: SessionBindingMismatchInfo,
): Promise<void> {
  const auditReq = new Request(doRpcUrl("/auth/session-binding-mismatch"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Secret": adminSecret,
    },
    body: JSON.stringify(mismatch),
  });
  const res = await stub.fetch(auditReq);
  if (!res.ok) {
    throw new Error(`session-binding-mismatch endpoint returned ${res.status}`);
  }
}

function makeSessionVerificationOptions(
  env: WorkerEnv,
  request: Request,
  stub: DurableObjectStub,
  bindingMode: SessionBindingMode,
): VerifySessionTokenOptions {
  if (bindingMode !== "optional" || !env.DO_SHARED_SECRET) {
    return {};
  }
  return {
    onOptionalBindingMismatch: async (mismatch) => {
      try {
        await recordOptionalSessionBindingMismatch(stub, env.DO_SHARED_SECRET, mismatch);
      } catch (error) {
        logEvent("warn", "session_binding_mismatch_audit_failed", {
          error: String(error),
          expectedPrefix: mismatch.expectedPrefix,
          actualPrefix: mismatch.actualPrefix,
        });
      }
    },
  };
}

function isCorsOriginAllowedForPath(request: Request, env: WorkerEnv, pathname: string): boolean {
  const headerOrigin = normalizeHeaderOrigin(request.headers.get("Origin"));
  if (!headerOrigin) return !isOriginRequiredForPath(pathname);
  const requestOrigin = normalizeRequestOrigin(request);
  if (requestOrigin && headerOrigin === requestOrigin) {
    return true;
  }
  if (isAdminCorsRoute(pathname)) {
    const adminAllowlist = parseAllowedOrigins(env.ADMIN_CORS_ALLOWED_ORIGINS);
    return adminAllowlist.has(headerOrigin);
  }
  if (pathname === "/stats" || pathname === "/auth/verify-danger") {
    const protectedAllowlist = parseAllowedOrigins(env.CORS_ALLOWED_ORIGINS);
    return protectedAllowlist.has(headerOrigin);
  }
  if (pathname === "/api/public/website/events" || pathname === "/api/site/v1/events") {
    const websiteIngestAllowlist = parseAllowedOrigins(env.CORS_ALLOWED_ORIGINS);
    return websiteIngestAllowlist.has(headerOrigin);
  }
  return false;
}

function corsAllowedHeadersForPath(pathname: string): string {
  if (
    isPublicWebsiteDataRoute(pathname) ||
    pathname === "/api/public/website/events" ||
    pathname === "/api/site/v1/events" ||
    pathname === "/api/site/v1/snapshot" ||
    pathname === "/api/site/v1/privacy"
  ) {
    return "Content-Type, X-Requested-With";
  }
  if (isPublicCorsRoute(pathname)) {
    return "Content-Type";
  }
  if (pathname === "/stats" || pathname === "/auth/verify-danger" || isAdminCorsRoute(pathname)) {
    return "Content-Type, X-Admin-Secret, X-Requested-With";
  }
  return "Content-Type";
}

function corsHeaders(request: Request, env: WorkerEnv): Headers {
  const pathname = new URL(request.url).pathname;
  const headerOrigin = normalizeHeaderOrigin(request.headers.get("Origin"));
  const h = new Headers();

  if (isPublicCorsRoute(pathname)) {
    h.set("Access-Control-Allow-Origin", "*");
    h.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    h.set("Access-Control-Allow-Headers", corsAllowedHeadersForPath(pathname));
    h.set("Access-Control-Max-Age", "86400");
    return h;
  }

  if (!isKnownCorsRoute(pathname)) {
    return h;
  }

  if (headerOrigin && isCorsOriginAllowedForPath(request, env, pathname)) {
    h.set("Access-Control-Allow-Origin", headerOrigin);
    h.set("Vary", "Origin");
  }

  h.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  h.set("Access-Control-Allow-Headers", corsAllowedHeadersForPath(pathname));
  h.set("Access-Control-Max-Age", "86400");
  return h;
}

function withCors(request: Request, res: Response, env: WorkerEnv): Response {
  const headers = new Headers(res.headers);
  const ch = corsHeaders(request, env);
  ch.forEach((v, k) => headers.set(k, v));

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function handleOptions(request: Request, env: WorkerEnv): Response {
  const pathname = new URL(request.url).pathname;
  if (!isKnownCorsRoute(pathname)) {
    return new Response("CORS not enabled for route", { status: 403 });
  }
  if (isProtectedCorsRoute(pathname) && !isCorsOriginAllowedForPath(request, env, pathname)) {
    return new Response("CORS origin not allowed", { status: 403 });
  }
  return new Response(null, { status: 204, headers: corsHeaders(request, env) });
}

type LoginAllowlistCheck = {
  ok: boolean;
  allowed: boolean;
  enabled: boolean;
  stepUpBypassEnabled: boolean;
};

type DangerStepUpResult = {
  ok: boolean;
  status: number;
  error?: string;
  blockedForSeconds?: number;
};

async function checkLoginAllowlist(
  stub: DurableObjectStub,
  doSecret: string,
  clientIp: string,
): Promise<LoginAllowlistCheck> {
  const checkReq = new Request(doRpcUrl("/auth/check-ip-allowlist"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Secret": doSecret,
    },
    body: JSON.stringify({ ip: clientIp }),
  });
  const checkRes = await stub.fetch(checkReq);
  if (!checkRes.ok) {
    throw new Error(`ip-allowlist endpoint returned ${checkRes.status}`);
  }
  let checkData: {
    allowed?: unknown;
    enabled?: unknown;
    stepUpBypassEnabled?: unknown;
  };
  try {
    checkData = await checkRes.json();
  } catch {
    throw new Error("ip-allowlist returned invalid JSON");
  }
  if (typeof checkData.allowed !== "boolean") {
    throw new Error("ip-allowlist payload missing allowed boolean");
  }
  return {
    ok: true,
    allowed: checkData.allowed,
    enabled: checkData.enabled === true,
    stepUpBypassEnabled: checkData.stepUpBypassEnabled === true,
  };
}

async function verifyDangerStepUpPassword(
  stub: DurableObjectStub,
  env: WorkerEnv,
  clientIp: string,
  password: string,
): Promise<DangerStepUpResult> {
  const rateLimitReq = new Request("https://do/auth/login-attempt", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Secret": env.DO_SHARED_SECRET,
    },
    body: JSON.stringify({ ip: `danger:${clientIp}`, success: false, checkOnly: true }),
  });
  const rateLimitRes = await stub.fetch(rateLimitReq);
  if (!rateLimitRes.ok) {
    return {
      ok: false,
      status: 503,
      error: "Rate limit service unavailable. Try again later.",
    };
  }

  let rateLimitData: { allowed?: unknown; blockedForSeconds?: unknown };
  try {
    rateLimitData = await rateLimitRes.json() as { allowed?: unknown; blockedForSeconds?: unknown };
  } catch {
    return {
      ok: false,
      status: 503,
      error: "Rate limit service unavailable. Try again later.",
    };
  }
  if (rateLimitData.allowed !== true) {
    return {
      ok: false,
      status: 429,
      error: "Too many failed step-up attempts. Try again later.",
      blockedForSeconds:
        typeof rateLimitData.blockedForSeconds === "number" ? rateLimitData.blockedForSeconds : undefined,
    };
  }

  if (!password || !env.DANGER_PASSWORD || !timingSafeStringEqual(password, env.DANGER_PASSWORD)) {
    await stub.fetch(new Request("https://do/auth/login-attempt", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Admin-Secret": env.DO_SHARED_SECRET,
      },
      body: JSON.stringify({ ip: `danger:${clientIp}`, success: false }),
    }));
    return { ok: false, status: 401, error: "Invalid danger password" };
  }

  await stub.fetch(new Request("https://do/auth/login-attempt", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Secret": env.DO_SHARED_SECRET,
    },
    body: JSON.stringify({ ip: `danger:${clientIp}`, success: true }),
  }));
  return { ok: true, status: 200 };
}

// ---------------------------------------------------------------------------
// Dashboard Login (POST / validates password, sets session cookie)
// ---------------------------------------------------------------------------

async function handleRoot(request: Request, env: WorkerEnv): Promise<Response> {
  const method = request.method.toUpperCase();
  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
  const userAgent = request.headers.get("User-Agent") || "";
  const sessionBindingMode = sessionBindingModeFromEnv(env);
  const stub = getDownloadsStub(env);
  const dashboardSecret = getDashboardSecret(env);
  const sessionVerifyOptions = makeSessionVerificationOptions(env, request, stub, sessionBindingMode);

  // GET: Show login page OR redirect to dashboard if valid session
  if (method === "GET") {
    const sessionToken = getSessionCookie(request);
    if (
      sessionToken &&
      dashboardSecret &&
      await verifySessionToken(sessionToken, dashboardSecret, clientIp, userAgent, sessionBindingMode, sessionVerifyOptions)
    ) {
      // Valid session - redirect to dashboard
      return Response.redirect(new URL("/dashboard", request.url).toString(), 302);
    }
    const nonce = generateCspNonce();
    return new Response(renderLoginPage(undefined, nonce), {
      status: 200,
      headers: withHtmlSecurityHeaders(undefined, nonce),
    });
  }

  // POST: Handle login
  if (method === "POST") {
    const contentType = request.headers.get("content-type") || "";
    if (
      !contentType.includes("application/x-www-form-urlencoded") &&
      !contentType.includes("multipart/form-data")
    ) {
      return new Response("Unsupported content type", { status: 400 });
    }

    if (!dashboardSecret) {
      const nonce = generateCspNonce();
      return new Response(
        renderLoginPage("Server misconfigured: DASHBOARD_PASSWORD missing.", nonce),
        { status: 500, headers: withHtmlSecurityHeaders(undefined, nonce) },
      );
    }
    if (!env.DO_SHARED_SECRET) {
      const nonce = generateCspNonce();
      return new Response(
        renderLoginPage("Server misconfigured: DO_SHARED_SECRET missing.", nonce),
        { status: 500, headers: withHtmlSecurityHeaders(undefined, nonce) },
      );
    }

    const form = await request.formData();
    const password = (form.get("password") || "").toString();

    let allowlistDecision: LoginAllowlistCheck;
    try {
      allowlistDecision = await checkLoginAllowlist(stub, env.DO_SHARED_SECRET, clientIp);
    } catch {
      const nonce = generateCspNonce();
      return new Response(
        renderLoginPage("Access policy service temporarily unavailable. Please try again shortly.", nonce),
        {
          status: 503,
          headers: withHtmlSecurityHeaders({
            "Retry-After": "30",
            "X-Dependency-Error": "durable-object-unavailable",
          }, nonce),
        },
      );
    }

    if (!allowlistDecision.allowed) {
      if (!allowlistDecision.stepUpBypassEnabled) {
        const nonce = generateCspNonce();
        return new Response(
          renderLoginPage("This device is not allowlisted. Ask an admin to add your IP before trying again.", nonce),
          { status: 403, headers: withHtmlSecurityHeaders(undefined, nonce) },
        );
      }
      if (!env.DANGER_PASSWORD) {
        const nonce = generateCspNonce();
        return new Response(
          renderLoginPage("Server misconfigured: DANGER_PASSWORD missing.", nonce),
          { status: 500, headers: withHtmlSecurityHeaders(undefined, nonce) },
        );
      }
      const stepUpResult = await verifyDangerStepUpPassword(stub, env, clientIp, password);
      if (!stepUpResult.ok) {
        if (stepUpResult.status === 429) {
          const mins = Math.ceil((stepUpResult.blockedForSeconds || 900) / 60);
          const nonce = generateCspNonce();
          return new Response(
            renderLoginPage(`Too many failed step-up attempts. Please try again in ${mins} minutes.`, nonce),
            { status: 429, headers: withHtmlSecurityHeaders(undefined, nonce) },
          );
        }
        if (stepUpResult.status === 503) {
          const nonce = generateCspNonce();
          return new Response(
            renderLoginPage("Step-up verification service is temporarily unavailable. Please try again.", nonce),
            {
              status: 503,
              headers: withHtmlSecurityHeaders({
                "Retry-After": "30",
                "X-Dependency-Error": "durable-object-unavailable",
              }, nonce),
            },
          );
        }
        const nonce = generateCspNonce();
        return new Response(
          renderLoginPage("This device is not allowlisted. Enter the admin danger password to continue.", nonce),
          { status: 401, headers: withHtmlSecurityHeaders(undefined, nonce) },
        );
      }
    } else if (!timingSafeStringEqual(password, dashboardSecret)) {
      // Rate limit: record failed attempt
      const rateLimitReq = new Request(doRpcUrl("/auth/login-attempt"), {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "X-Admin-Secret": env.DO_SHARED_SECRET,
        },
        body: JSON.stringify({ ip: clientIp, success: false }),
      });
      let rateLimitData: {
        allowed: boolean;
        attemptsRemaining?: number;
        blockedForSeconds?: number;
      };
      try {
        const rateLimitRes = await stub.fetch(rateLimitReq);
        if (!rateLimitRes.ok) {
          throw new Error(`login-attempt endpoint returned ${rateLimitRes.status}`);
        }
        rateLimitData = await rateLimitRes.json() as {
          allowed: boolean;
          attemptsRemaining?: number;
          blockedForSeconds?: number;
        };
        if (typeof rateLimitData.allowed !== "boolean") {
          throw new Error("login-attempt payload missing allowed boolean");
        }
      } catch {
        const nonce = generateCspNonce();
        return new Response(
          renderLoginPage("Login service temporarily unavailable. Please try again shortly.", nonce),
          {
            status: 503,
            headers: withHtmlSecurityHeaders({
              "Retry-After": "30",
              "X-Dependency-Error": "durable-object-unavailable",
            }, nonce),
          },
        );
      }

      if (!rateLimitData.allowed) {
        const mins = Math.ceil((rateLimitData.blockedForSeconds || 900) / 60);
        const nonce = generateCspNonce();
        return new Response(
          renderLoginPage(`Too many failed attempts. Please try again in ${mins} minutes.`, nonce),
          { status: 429, headers: withHtmlSecurityHeaders(undefined, nonce) }
        );
      }

      const remaining = rateLimitData.attemptsRemaining ?? 4;
      const nonce = generateCspNonce();
      return new Response(
        renderLoginPage(`Invalid password. ${remaining} attempts remaining.`, nonce),
        { status: 401, headers: withHtmlSecurityHeaders(undefined, nonce) }
      );
    }

    // Successful login - clear rate limit and create session
    const successReq = new Request(doRpcUrl("/auth/login-attempt"), {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        "X-Admin-Secret": env.DO_SHARED_SECRET,
      },
      body: JSON.stringify({ ip: clientIp, success: true }),
    });
    try {
      const successRes = await stub.fetch(successReq);
      if (!successRes.ok) {
        console.warn("[handleRoot] failed to clear login attempts after successful login", successRes.status);
      }
    } catch (err) {
      console.warn("[handleRoot] failed to clear login attempts after successful login", err);
    }

    // Create session token and set cookie
    const sessionToken = await createSessionTokenWithBinding(dashboardSecret, clientIp, userAgent, sessionBindingMode);

    // Redirect to dashboard with session cookie
    const loginUrl = new URL(request.url);
    return new Response(null, {
      status: 302,
      headers: {
        "Location": "/dashboard",
        "Set-Cookie": createSessionCookieHeader(sessionToken, loginUrl, env),
      },
    });
  }

  return new Response("Method Not Allowed", { status: 405 });
}

// ---------------------------------------------------------------------------
// Dashboard View (requires valid session)
// ---------------------------------------------------------------------------

async function handleDashboard(request: Request, env: WorkerEnv): Promise<Response> {
  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
  const userAgent = request.headers.get("User-Agent") || "";
  const sessionBindingMode = sessionBindingModeFromEnv(env);
  const sessionToken = getSessionCookie(request);
  const dashboardSecret = getDashboardSecret(env);
  const stub = getDownloadsStub(env);
  const sessionVerifyOptions = makeSessionVerificationOptions(env, request, stub, sessionBindingMode);

  if (
    !dashboardSecret ||
    !sessionToken ||
    !await verifySessionToken(sessionToken, dashboardSecret, clientIp, userAgent, sessionBindingMode, sessionVerifyOptions)
  ) {
    // Invalid or missing session - redirect to login
    const logoutUrl = new URL(request.url);
    return redirectWithCookies("/", [
      clearSessionCookieHeader(logoutUrl, env),
      clearDangerStepUpCookieHeader(logoutUrl, env),
    ]);
  }
  const statsRes = await stub.fetch(doRpcUrl("/stats"), { method: "GET" });
  if (!statsRes.ok) {
    const text = await statsRes.text().catch(() => "");
    return new Response(
      `Failed to load stats from Durable Object.\n\n${statsRes.status} ${statsRes.statusText}\n${text}`,
      { status: 500 }
    );
  }

  let stats: StatsResponse;
  try {
    stats = await statsRes.json() as StatsResponse;
  } catch {
    return new Response(
      "Failed to load stats from Durable Object (Invalid JSON).",
      { status: 500 }
    );
  }
  // Shared admin JSON: one bundle every card reads from (uptime, AMO user
  // counts, notifications; later slices reuse this seam). No per-card
  // fetching anywhere.
  const scrapeHealthDoc = await readStoreHealth(env);
  const scrapeAlerts = evaluateScrapeHealth(scrapeHealthDoc, {
    now: Date.now(),
    failThreshold: SCRAPE_FAIL_THRESHOLD,
    staleOkMs: SCRAPE_STALE_OK_MS,
  });
  const uptimeSummary = await readUptimeSummary(env);
  const notifications = buildNotifications({
    stats,
    pipelineHealth: await fetchPipelineHealthForNotifications(env),
    scrapeAlerts,
    uptime: uptimeSummary,
  });
  const dismissalState = applyDismissals(notifications, await readNotificationDismissals(env));
  const adminData = {
    uptime: uptimeSummary,
    amoUsers: await readAmoUsersCache(env),
    notifications: {
      visible: dismissalState.visible,
      dismissedIds: dismissalState.dismissedIds,
    },
    generatedAt: Date.now(),
  };
  const nonce = generateCspNonce();
  const html = renderDashboard(stats, nonce, adminData);

  return new Response(html, {
    status: 200,
    headers: withHtmlSecurityHeaders(undefined, nonce),
  });
}

async function handleSignedInPage(
  request: Request,
  env: WorkerEnv,
  render: (nonce: string) => string | Promise<string>,
): Promise<Response> {
  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
  const userAgent = request.headers.get("User-Agent") || "";
  const sessionBindingMode = sessionBindingModeFromEnv(env);
  const sessionToken = getSessionCookie(request);
  const dashboardSecret = getDashboardSecret(env);
  const stub = getDownloadsStub(env);
  const sessionVerifyOptions = makeSessionVerificationOptions(env, request, stub, sessionBindingMode);

  if (
    !dashboardSecret ||
    !sessionToken ||
    !await verifySessionToken(sessionToken, dashboardSecret, clientIp, userAgent, sessionBindingMode, sessionVerifyOptions)
  ) {
    const logoutUrl = new URL(request.url);
    return redirectWithCookies("/", [
      clearSessionCookieHeader(logoutUrl, env),
      clearDangerStepUpCookieHeader(logoutUrl, env),
    ]);
  }

  const nonce = generateCspNonce();
  return new Response(await render(nonce), {
    status: 200,
    headers: withHtmlSecurityHeaders(undefined, nonce),
  });
}

// ---------------------------------------------------------------------------
// Logout Handler
// ---------------------------------------------------------------------------

function handleLogout(request: Request, env: WorkerEnv): Response {
  const logoutUrl = new URL(request.url);
  return redirectWithCookies("/", [
    clearSessionCookieHeader(logoutUrl, env),
    clearDangerStepUpCookieHeader(logoutUrl, env),
  ]);
}

// ---------------------------------------------------------------------------
// Danger Password Verification (separate from login password)
// ---------------------------------------------------------------------------

async function handleVerifyDangerPassword(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  // Require authenticated context (session or X-Admin-Secret)
  const auth = await resolveAuthContext(request, env);
  if (!auth.hasValidSecret && !auth.hasValidSession) {
    return unauthorizedResponse(request, env);
  }

  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
  const userAgent = request.headers.get("User-Agent") || "";
  const dashboardSecret = getDashboardSecret(env);

  const stub = getDownloadsStub(env);

  try {
    const { password } = await request.json() as { password: string };
    const result = await verifyDangerStepUpPassword(stub, env, clientIp, password || "");
    if (!result.ok) {
      if (result.status === 429) {
        return withCors(request, new Response(
          JSON.stringify({
            ok: false,
            error: "Too many failed attempts. Try again later.",
            blockedForSeconds: result.blockedForSeconds,
          }),
          { status: 429, headers: { "content-type": "application/json" } },
        ), env);
      }
      return withCors(request, new Response(
        JSON.stringify({ ok: false, error: result.error || "Invalid danger password" }),
        { status: result.status, headers: { "content-type": "application/json" } },
      ), env);
    }

    const responseHeaders = new Headers({ "content-type": "application/json" });
    if (dashboardSecret) {
      const token = await createDangerStepUpToken(
        dashboardSecret,
        clientIp,
        userAgent,
      );
      responseHeaders.set(
        "Set-Cookie",
        createDangerStepUpCookieHeader(token, new URL(request.url), env),
      );
    }

    return withCors(request, new Response(
      JSON.stringify({ ok: true }),
      { status: 200, headers: responseHeaders }
    ), env);
  } catch {
    return withCors(request, new Response(
      JSON.stringify({ ok: false, error: "Invalid request body" }),
      { status: 400, headers: { "content-type": "application/json" } }
    ), env);
  }
}


// ---------------------------------------------------------------------------
// Shared Auth Context (session OR X-Admin-Secret)
// ---------------------------------------------------------------------------

type AuthContext = { hasValidSecret: boolean; hasValidSession: boolean; hasDangerStepUp: boolean };

async function resolveAuthContext(request: Request, env: WorkerEnv): Promise<AuthContext> {
  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
  const userAgent = request.headers.get("User-Agent") || "";
  const adminSecret = request.headers.get("X-Admin-Secret");
  const sessionToken = getSessionCookie(request);
  const dangerToken = getDangerStepUpCookie(request);
  const dashboardSecret = getDashboardSecret(env);
  const bindingMode = sessionBindingModeFromEnv(env);
  const stub = getDownloadsStub(env);
  const sessionVerifyOptions = makeSessionVerificationOptions(env, request, stub, bindingMode);
  const hasValidSecret = !!adminSecret && timingSafeStringEqual(adminSecret, env.DO_SHARED_SECRET);
  const hasValidSession =
    !!dashboardSecret &&
    !!sessionToken &&
    await verifySessionToken(sessionToken, dashboardSecret, clientIp, userAgent, bindingMode, sessionVerifyOptions);
  const hasDangerStepUp =
    hasValidSecret ||
    (
      !!dashboardSecret &&
      !!dangerToken &&
      // The 15-minute danger credential is always fingerprint-bound and
      // verified strictly (review 2026-11-03): a stolen danger cookie from a
      // different network cannot trigger destructive actions. The main
      // session keeps the env-configured mode — strict there would log
      // mobile admins out on every carrier hand-off.
      await verifySessionToken(dangerToken, dashboardSecret, clientIp, userAgent, "strict", sessionVerifyOptions, "danger")
    );

  return {
    hasValidSecret,
    hasValidSession,
    hasDangerStepUp,
  };
}

function unauthorizedResponse(request: Request, env: WorkerEnv): Response {
  return withCors(request, new Response(
    JSON.stringify({ ok: false, error: "unauthorized", message: "Valid session or X-Admin-Secret required" }),
    { status: 401, headers: { "content-type": "application/json" } }
  ), env);
}

function isMutatingMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper !== "GET" && upper !== "HEAD" && upper !== "OPTIONS";
}

function isAdminMutationCsrfAllowed(request: Request, env: WorkerEnv): {
  ok: boolean;
  code?: string;
  message?: string;
} {
  const pathname = new URL(request.url).pathname;
  if (!isAdminCorsRoute(pathname) || !isMutatingMethod(request.method)) {
    return { ok: true };
  }

  const requestedWith = (request.headers.get("X-Requested-With") || "").trim();
  if (requestedWith !== "XMLHttpRequest") {
    return {
      ok: false,
      code: "csrf_missing_x_requested_with",
      message: "Mutating admin requests require X-Requested-With: XMLHttpRequest.",
    };
  }

  const origin = normalizeHeaderOrigin(request.headers.get("Origin"));
  if (origin) {
    if (isCorsOriginAllowedForPath(request, env, pathname)) {
      return { ok: true };
    }
    return {
      ok: false,
      code: "invalid_origin",
      message: "Origin is not allowed for mutating admin requests.",
    };
  }

  const refererOrigin = normalizeRefererOrigin(request.headers.get("Referer"));
  if (!refererOrigin) {
    return {
      ok: false,
      code: "origin_required",
      message: "Origin or Referer is required for mutating admin requests.",
    };
  }

  const requestOrigin = normalizeRequestOrigin(request);
  if (requestOrigin && refererOrigin === requestOrigin) {
    return { ok: true };
  }

  const adminAllowlist = parseAllowedOrigins(env.ADMIN_CORS_ALLOWED_ORIGINS);
  if (adminAllowlist.has(refererOrigin)) {
    return { ok: true };
  }

  return {
    ok: false,
    code: "invalid_origin",
    message: "Referer origin is not allowed for mutating admin requests.",
  };
}

// ---------------------------------------------------------------------------
// Protected Stats Endpoint (requires session or X-Admin-Secret)
// ---------------------------------------------------------------------------

async function handleProtectedStats(request: Request, env: WorkerEnv): Promise<Response> {
  const auth = await resolveAuthContext(request, env);
  if (!auth.hasValidSecret && !auth.hasValidSession) {
    return unauthorizedResponse(request, env);
  }

  return proxyToDO(request, env);
}

type ConsoleErrorShape = {
  ok: false;
  code: string;
  message: string;
  generatedAtUtc: number;
  details?: Record<string, unknown>;
};

type D1PreparedStatementLike = {
  bind(...args: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ success?: boolean; results?: T[]; error?: string }>;
};

function buildConsoleError(
  code: string,
  message: string,
  details?: Record<string, unknown>,
): ConsoleErrorShape {
  return {
    ok: false,
    code,
    message,
    generatedAtUtc: Date.now(),
    ...(details ? { details } : {}),
  };
}

function consoleErrorResponse(
  request: Request,
  env: WorkerEnv,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): Response {
  return withCors(
    request,
    new Response(
      JSON.stringify(buildConsoleError(code, message, details)),
      { status, headers: { "content-type": "application/json; charset=utf-8" } },
    ),
    env,
  );
}

const WEBSITE_CONSOLE_ADMIN_PATHS = new Set<string>([
  "/admin/website/console/summary",
  "/admin/website/console/kv",
  "/admin/website/console/d1/tables",
  "/admin/website/console/d1/query",
  "/admin/website/console/telemetry",
  "/admin/website/console/snapshot/raw",
  "/admin/website/console/archive-trends",
  "/admin/website/reliability",
]);

const WEBSITE_CONSOLE_RAW_PATHS = new Set<string>([
  "/admin/website/console/kv",
  "/admin/website/console/d1/tables",
  "/admin/website/console/d1/query",
  "/admin/website/console/snapshot/raw",
]);

// Full-state dumps leak login-attempt IPs, free-text feedback, and telemetry
// queues; they demand the same danger step-up as the raw console readers.
// The literal X-Admin-Secret header (CI backups) still satisfies the gate.
const DANGER_STEP_UP_PATHS = new Set<string>([...WEBSITE_CONSOLE_RAW_PATHS, "/admin/storage-export"]);

const MAX_D1_QUERY_ROWS = 500;
const D1_BLOCKED_KEYWORDS = /\b(insert|update|delete|alter|drop|attach|detach|pragma|vacuum|replace|create|truncate|reindex)\b/i;

function isWebsiteConsoleAdminPath(pathname: string): boolean {
  return WEBSITE_CONSOLE_ADMIN_PATHS.has(pathname);
}

function requiresDangerStepUp(pathname: string): boolean {
  return DANGER_STEP_UP_PATHS.has(pathname);
}

async function fetchDoWebsiteStatus(env: WorkerEnv): Promise<Record<string, unknown>> {
  const stub = getDownloadsStub(env);
  const res = await stub.fetch(new Request("https://do/admin/website/status", {
    method: "GET",
    headers: {
      "X-Admin-Secret": env.DO_SHARED_SECRET,
    },
  }));

  if (!res.ok) {
    throw new Error(`do_status_http_${res.status}`);
  }
  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    throw new Error("do_status_invalid_json");
  }
  if (!payload || typeof payload !== "object") {
    throw new Error("do_status_invalid_payload");
  }
  return payload as Record<string, unknown>;
}

async function executeD1All(
  env: WorkerEnv,
  query: string,
  params: unknown[] = [],
): Promise<Record<string, unknown>[]> {
  if (!env.SITE_CACHE_DB || typeof env.SITE_CACHE_DB.prepare !== "function") {
    throw new Error("d1_not_configured");
  }
  const baseStatement = env.SITE_CACHE_DB.prepare(query) as D1PreparedStatementLike;
  const prepared = (params.length > 0
    ? baseStatement.bind(...params)
    : baseStatement) as D1PreparedStatementLike;
  const result = await prepared.all<Record<string, unknown>>();
  if (result && result.success === false) {
    throw new Error(result.error || "d1_query_failed");
  }
  return Array.isArray(result?.results) ? result.results : [];
}

function extractTableNames(rows: Record<string, unknown>[]): string[] {
  const names: string[] = [];
  for (const row of rows) {
    const raw = row.name;
    if (typeof raw !== "string") continue;
    const table = raw.trim();
    if (!table || table.startsWith("sqlite_")) continue;
    names.push(table);
  }
  names.sort((a, b) => a.localeCompare(b));
  return names;
}

function extractReferencedTables(query: string): string[] {
  const refs = new Set<string>();
  const regex = /\b(?:from|join)\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(query)) !== null) {
    refs.add(match[1]);
  }
  return [...refs];
}

async function guardConsoleD1Query(
  env: WorkerEnv,
  queryRaw: string,
  maxRowsRaw: unknown,
): Promise<{ ok: true; query: string; maxRows: number } | { ok: false; code: string; message: string }> {
  const query = queryRaw.trim();
  if (!query) {
    return { ok: false, code: "query_required", message: "SQL query is required." };
  }
  if (query.includes(";")) {
    return { ok: false, code: "query_multiple_statements", message: "Only a single read-only statement is allowed." };
  }
  if (!/^(select|with)\b/i.test(query)) {
    return { ok: false, code: "query_read_only_required", message: "Only SELECT/WITH read-only queries are allowed." };
  }
  if (D1_BLOCKED_KEYWORDS.test(query)) {
    return { ok: false, code: "query_keyword_blocked", message: "Mutating SQL keywords are blocked." };
  }
  if (/\bjoin\b/i.test(query)) {
    return { ok: false, code: "query_join_blocked", message: "Cross-table JOIN queries are blocked in console mode." };
  }
  if (/\bselect\s+\*/i.test(query) && !/\bfrom\s+sqlite_master\b/i.test(query)) {
    return { ok: false, code: "query_wildcard_blocked", message: "SELECT * is blocked. Select explicit columns instead." };
  }

  const tableRows = await executeD1All(
    env,
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name ASC",
  );
  const allowedTables = new Set(extractTableNames(tableRows).map((name) => name.toLowerCase()));
  const refs = extractReferencedTables(query.toLowerCase());
  for (const table of refs) {
    if (!allowedTables.has(table)) {
      return {
        ok: false,
        code: "query_table_not_allowed",
        message: `Table '${table}' is not available in SITE_CACHE_DB.`,
      };
    }
  }

  let maxRows = Number(maxRowsRaw);
  if (!Number.isFinite(maxRows) || maxRows <= 0) maxRows = 200;
  maxRows = Math.min(Math.floor(maxRows), MAX_D1_QUERY_ROWS);
  if (!/\blimit\s+\d+\b/i.test(query)) {
    return { ok: true, query: `${query} LIMIT ${maxRows}`, maxRows };
  }
  return { ok: true, query, maxRows };
}

async function handleWebsiteConsoleAdminEndpoint(
  request: Request,
  env: WorkerEnv,
  auth: AuthContext,
): Promise<Response | null> {
  const pathname = new URL(request.url).pathname;
  if (!isWebsiteConsoleAdminPath(pathname)) {
    return null;
  }

  const expectedMethod =
    pathname === "/admin/website/console/d1/query" ? "POST" : "GET";
  if (request.method !== expectedMethod) {
    return consoleErrorResponse(
      request,
      env,
      405,
      "method_not_allowed",
      `Only ${expectedMethod} is allowed for this endpoint.`,
      { path: pathname },
    );
  }

  if (requiresDangerStepUp(pathname) && !auth.hasValidSecret && !auth.hasDangerStepUp) {
    return consoleErrorResponse(
      request,
      env,
      403,
      "step_up_required",
      "Danger step-up is required for raw website console data.",
      { path: pathname },
    );
  }

  try {
    if (pathname === "/admin/website/reliability") {
      // 0h4d.1.10: serve the cached reliability metric; recompute on miss so
      // the first admin visit after deploy is not an empty payload.
      let raw = env.SITE_SNAPSHOT_KV ? await env.SITE_SNAPSHOT_KV.get(RELIABILITY_KV_KEY) : null;
      if (!raw) {
        await refreshReliabilityKv(env);
        raw = env.SITE_SNAPSHOT_KV ? await env.SITE_SNAPSHOT_KV.get(RELIABILITY_KV_KEY) : null;
      }
      let reliability: unknown = null;
      try {
        reliability = raw ? JSON.parse(raw) : null;
      } catch {
        reliability = null;
      }
      return withCors(
        request,
        new Response(
          JSON.stringify({
            ok: true,
            code: "ok",
            message: "website_reliability",
            generatedAtUtc: Date.now(),
            reliability,
          }),
          { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
        ),
        env,
      );
    }

    if (pathname === "/admin/website/console/summary") {
      const doStatus = await fetchDoWebsiteStatus(env);
      const cachedRaw = await readSiteSnapshotCache(env);
      let cachedSnapshot: Record<string, unknown> | null = null;
      if (cachedRaw) {
        try {
          const parsed = JSON.parse(cachedRaw);
          if (parsed && typeof parsed === "object") {
            cachedSnapshot = parsed as Record<string, unknown>;
          }
        } catch {
          cachedSnapshot = null;
        }
      }

      const payload = {
        ok: true,
        code: "ok",
        message: "website_console_summary",
        generatedAtUtc: Date.now(),
        runtime: {
          kvConfigured: !!env.SITE_SNAPSHOT_KV,
          d1Configured: !!env.SITE_CACHE_DB,
          d1ArchiveConfigured: !!env.SITE_CACHE_DB,
        },
        snapshot: {
          snapshotId: typeof cachedSnapshot?.snapshotId === "string" ? cachedSnapshot.snapshotId : null,
          generatedAtUtc: typeof cachedSnapshot?.generatedAtUtc === "number" ? cachedSnapshot.generatedAtUtc : null,
          totals: (cachedSnapshot?.totals && typeof cachedSnapshot.totals === "object")
            ? cachedSnapshot.totals
            : { downloads: 0, countries: 0 },
          cacheState: cachedRaw ? "hit" : "miss",
        },
        telemetry: (doStatus.telemetry && typeof doStatus.telemetry === "object") ? doStatus.telemetry : {},
        doWebsite: (doStatus.website && typeof doStatus.website === "object") ? doStatus.website : {},
        archive: (doStatus.archive && typeof doStatus.archive === "object")
          ? doStatus.archive
          : { mirrorConfigured: false, mirrorForwards: 0, mirrorFailures: 0, mirrorLastOkAtUtc: null, mirrorLastError: null, totalBatches: 0, lastArchivedAtUtc: null },
        scrapeHealth: await readStoreHealth(env),
      };
      return withCors(
        request,
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
        env,
      );
    }

    if (pathname === "/admin/website/console/telemetry") {
      const doStatus = await fetchDoWebsiteStatus(env);
      const payload = {
        ok: true,
        code: "ok",
        message: "website_console_telemetry",
        generatedAtUtc: Date.now(),
        telemetry: (doStatus.telemetry && typeof doStatus.telemetry === "object") ? doStatus.telemetry : {},
        publicSnapshot: (doStatus.publicSnapshot && typeof doStatus.publicSnapshot === "object")
          ? doStatus.publicSnapshot
          : {},
      };
      return withCors(
        request,
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
        env,
      );
    }

    if (pathname === "/admin/website/console/archive-trends") {
      const trends = await readTrendsKv(env);
      let totalBatches = 0;
      let lastArchivedAtUtc: number | null = null;
      try {
        const rows = await executeD1All(
          env,
          "SELECT COUNT(*) AS total_batches, MAX(archived_at_utc) AS last_archived_at_utc FROM event_archive",
        );
        const row = rows[0] ?? {};
        totalBatches = typeof row.total_batches === "number" ? row.total_batches : 0;
        lastArchivedAtUtc = typeof row.last_archived_at_utc === "number" ? row.last_archived_at_utc : null;
      } catch {
        // Archive introspection is best-effort.
      }
      const payload = {
        ok: true,
        code: "ok",
        message: "website_console_archive_trends",
        generatedAtUtc: Date.now(),
        archive: { totalBatches, lastArchivedAtUtc },
        trends,
      };
      return withCors(
        request,
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
        env,
      );
    }

    if (pathname === "/admin/website/console/kv") {
      const key = new URL(request.url).searchParams.get("key") || SITE_SNAPSHOT_KV_KEY;
      if (!env.SITE_SNAPSHOT_KV) {
        return consoleErrorResponse(request, env, 503, "kv_not_configured", "SITE_SNAPSHOT_KV binding is not configured.");
      }
      const value = await env.SITE_SNAPSHOT_KV.get(key);
      let parsed: unknown = null;
      if (value) {
        try {
          parsed = JSON.parse(value);
        } catch {
          parsed = null;
        }
      }
      const payload = {
        ok: true,
        code: "ok",
        message: "website_console_kv",
        generatedAtUtc: Date.now(),
        key,
        sizeBytes: value ? value.length : 0,
        exists: value !== null,
        valueRaw: value,
        valueJson: parsed,
      };
      return withCors(
        request,
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
        env,
      );
    }

    if (pathname === "/admin/website/console/d1/tables") {
      const rows = await executeD1All(
        env,
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name ASC",
      );
      const tables = extractTableNames(rows);
      return withCors(
        request,
        new Response(
          JSON.stringify({
            ok: true,
            code: "ok",
            message: "website_console_d1_tables",
            generatedAtUtc: Date.now(),
            tables,
          }),
          { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
        ),
        env,
      );
    }

    if (pathname === "/admin/website/console/d1/query") {
      if (request.method !== "POST") {
        return consoleErrorResponse(
          request,
          env,
          405,
          "method_not_allowed",
          "Only POST is allowed for D1 query endpoint.",
        );
      }

      const body = await request.json().catch(() => null) as {
        query?: unknown;
        maxRows?: unknown;
      } | null;
      const query = typeof body?.query === "string" ? body.query : "";
      const guard = await guardConsoleD1Query(env, query, body?.maxRows);
      if (!guard.ok) {
        return consoleErrorResponse(request, env, 400, guard.code, guard.message);
      }
      const rows = await executeD1All(env, guard.query);
      return withCors(
        request,
        new Response(
          JSON.stringify({
            ok: true,
            code: "ok",
            message: "website_console_d1_query",
            generatedAtUtc: Date.now(),
            maxRows: guard.maxRows,
            rowCount: rows.length,
            rows,
            query: guard.query,
          }),
          { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
        ),
        env,
      );
    }

    if (pathname === "/admin/website/console/snapshot/raw") {
      const doStatus = await fetchDoWebsiteStatus(env);
      const kvRaw = await readSiteSnapshotCache(env);
      let kvParsed: Record<string, unknown> | null = null;
      if (kvRaw) {
        try {
          const parsed = JSON.parse(kvRaw);
          if (parsed && typeof parsed === "object") kvParsed = parsed as Record<string, unknown>;
        } catch {
          kvParsed = null;
        }
      }
      return withCors(
        request,
        new Response(
          JSON.stringify({
            ok: true,
            code: "ok",
            message: "website_console_snapshot_raw",
            generatedAtUtc: Date.now(),
            kvSnapshotRaw: kvRaw,
            kvSnapshotJson: kvParsed,
            doPublicSnapshot: (doStatus.publicSnapshot && typeof doStatus.publicSnapshot === "object")
              ? doStatus.publicSnapshot
              : null,
          }),
          { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
        ),
        env,
      );
    }

    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "website_console_failed";
    return consoleErrorResponse(
      request,
      env,
      500,
      "website_console_error",
      "Failed to load website console data.",
      { cause: message },
    );
  }
}



// ---------------------------------------------------------------------------
// Protected Admin Endpoint (requires session, injects X-Admin-Secret for DO)
// Used by dashboard to call admin endpoints without exposing the secret
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Live Stats Websocket Proxy (session-gated upgrade; 101 passthrough)
// ---------------------------------------------------------------------------

/**
 * Proxy the /admin/live websocket upgrade to the Durable Object after the
 * EXISTING admin session check (session cookie or X-Admin-Secret — same
 * resolveAuthContext as every other /admin route). Unauthenticated upgrades
 * are rejected with 401 before any upgrade is attempted.
 *
 * The DO's 101 response carries the upgraded socket and is returned
 * verbatim: rebuilding the Response (as withCors does) would drop the
 * webSocket attachment and break the handshake. Browsers cannot send custom
 * headers on websocket connects, so session-cookie auth is the path the
 * dashboard uses; the worker injects the DO secret server-side below.
 */
async function handleLiveSocketProxy(request: Request, env: WorkerEnv): Promise<Response> {
  const auth = await resolveAuthContext(request, env);
  if (!auth.hasValidSecret && !auth.hasValidSession) {
    return unauthorizedResponse(request, env);
  }

  const headers = new Headers(request.headers);
  // CRITICAL: inject the real admin secret for DO authorization (same
  // pattern as handleProtectedAdminEndpoint).
  if (!auth.hasValidSecret) {
    headers.set("X-Admin-Secret", env.DO_SHARED_SECRET);
  }

  const stub = getDownloadsStub(env);
  const upgradeReq = new Request(buildDoRpcForwardUrl(request), {
    method: "GET",
    headers,
    redirect: request.redirect,
  });

  try {
    return await stub.fetch(upgradeReq);
  } catch {
    return new Response(
      JSON.stringify({ ok: false, error: "upstream_unavailable" }),
      { status: 502, headers: { "content-type": "application/json; charset=utf-8" } },
    );
  }
}

async function handleProtectedAdminEndpoint(request: Request, env: WorkerEnv): Promise<Response> {
  const pathname = new URL(request.url).pathname;
  const auth = await resolveAuthContext(request, env);
  if (!auth.hasValidSecret && !auth.hasValidSession) {
    return unauthorizedResponse(request, env);
  }

  // Session-authenticated mutating admin routes must pass CSRF/origin checks.
  if (!auth.hasValidSecret) {
    const csrf = isAdminMutationCsrfAllowed(request, env);
    if (!csrf.ok) {
      return withCors(
        request,
        new Response(
          JSON.stringify({
            ok: false,
            error: "csrf_validation_failed",
            code: csrf.code || "csrf_invalid",
            message: csrf.message || "Mutating admin request failed CSRF validation.",
          }),
          { status: 403, headers: { "content-type": "application/json; charset=utf-8" } },
        ),
        env,
      );
    }
  }

  if (pathname === "/admin/website/snapshot/refresh" && request.method === "POST") {
    await refreshSiteSnapshotSelfServe(env);
    const cachedRaw = await readSiteSnapshotCache(env);
    let refreshedVersion: string | null = null;
    if (cachedRaw) {
      try {
        const parsed = JSON.parse(cachedRaw) as {
          changelog?: { entries?: Array<{ version?: unknown }> };
        };
        const firstVersion = parsed?.changelog?.entries?.[0]?.version;
        if (typeof firstVersion === "string" && firstVersion.trim().length > 0) {
          refreshedVersion = firstVersion.trim();
        }
      } catch {
        refreshedVersion = null;
      }
    }
    return withCors(
      request,
      new Response(
        JSON.stringify({
          ok: true,
          refreshed: cachedRaw !== null,
          generatedAtUtc: Date.now(),
          latestVersion: refreshedVersion,
        }),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
      ),
      env,
    );
  }

  if (pathname === "/admin/notifications/dismiss" && request.method === "POST") {
    let id: string;
    try {
      const body = (await request.json()) as { id?: unknown };
      id = sanitizeNotificationId(body.id);
    } catch {
      id = "";
    }
    if (!id) {
      return withCors(
        request,
        new Response(
          JSON.stringify({ ok: false, error: "invalid_notification_id" }),
          { status: 400, headers: { "content-type": "application/json; charset=utf-8" } },
        ),
        env,
      );
    }
    await dismissNotification(env, id);
    return withCors(
      request,
      new Response(JSON.stringify({ ok: true, dismissed: id }), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
      env,
    );
  }

  if (pathname === "/admin/notifications/reset" && request.method === "POST") {
    await resetNotificationDismissals(env);
    return withCors(
      request,
      new Response(JSON.stringify({ ok: true, reset: true }), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
      env,
    );
  }

  const websiteConsoleResponse = await handleWebsiteConsoleAdminEndpoint(request, env, auth);
  if (websiteConsoleResponse) {
    return websiteConsoleResponse;
  }

  // If session-based auth but no secret header, inject the secret for DO
  const stub = getDownloadsStub(env);
  const country = (request.cf as unknown as { country?: string })?.country;
  const headers = new Headers(request.headers);
  
  // CRITICAL: Inject the real admin secret for DO authorization
  if (!auth.hasValidSecret) {
    headers.set("X-Admin-Secret", env.DO_SHARED_SECRET);
  }
  
  if (country) {
    headers.set("CF-IPCountry", country);
    headers.set("X-Geo-Country", country);
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const requestInit: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers: headers,
    redirect: request.redirect,
  };
  if (hasBody) {
    requestInit.body = request.body;
    // Node fetch in tests requires duplex for streamed request bodies.
    requestInit.duplex = "half";
  }
  const newReq = new Request(buildDoRpcForwardUrl(request), requestInit);

  try {
    const res = await stub.fetch(newReq);
    return withCors(request, res, env);
  } catch {
    return withCors(request, new Response(
      JSON.stringify({ ok: false, error: "upstream_unavailable" }),
      { status: 502, headers: { "content-type": "application/json; charset=utf-8" } }
    ), env);
  }
}

// ---------------------------------------------------------------------------
// Proxy to Durable Object
// ---------------------------------------------------------------------------

// ── GET /changelog quota shield ─────────────────────────────────────────
// Installed extensions poll GET /changelog. In 2026-12 the Durable Object hit
// its free-tier request cap, /changelog failed, and old extension builds
// retried on every service-worker wake: that storm used the worker's whole
// 100k/day quota by 03:00 UTC. So: one DO call per isolate per TTL, the last
// good body on DO failure, and an empty-but-ok body as the floor. A 200 ok
// answer makes every extension build wait its normal 12h before the next try.
const CHANGELOG_MEMO_TTL_MS = 10 * 60 * 1000;
// 12 h: the extension's own check interval. Its browser cache then absorbs
// retries, so they never reach the worker.
const CHANGELOG_BROWSER_MAX_AGE_S = 43200;
let changelogMemo: { body: string; at: number } | null = null;
/** After a DO failure, skip the DO until this time (one try per minute). */
const CHANGELOG_FAILURE_BACKOFF_MS = 60 * 1000;
let changelogDoBlockedUntil = 0;
const DEGRADED_CHANGELOG_BODY = JSON.stringify({ ok: true, entries: [], meta: { degraded: true } });

export function clearChangelogMemoForTests(opts: { keepLastGood?: boolean } = {}): void {
  changelogDoBlockedUntil = 0;
  if (opts.keepLastGood && changelogMemo) changelogMemo = { ...changelogMemo, at: 0 };
  else changelogMemo = null;
}

function changelogResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": `public, max-age=${CHANGELOG_BROWSER_MAX_AGE_S}`,
    },
  });
}

async function handleChangelogShielded(request: Request, env: WorkerEnv): Promise<Response> {
  const respond = (body: string) => withCors(request, changelogResponse(body), env);
  const now = Date.now();
  if (changelogMemo && now - changelogMemo.at < CHANGELOG_MEMO_TTL_MS) {
    return respond(changelogMemo.body);
  }
  if (now < changelogDoBlockedUntil) {
    return respond(changelogMemo?.body ?? DEGRADED_CHANGELOG_BODY);
  }
  try {
    const res = await proxyToDO(request, env);
    if (res.ok) {
      const body = await res.text();
      const parsed = JSON.parse(body) as { ok?: unknown; entries?: unknown };
      if (parsed?.ok === true && Array.isArray(parsed.entries)) {
        changelogMemo = { body, at: now };
        return respond(body);
      }
    }
  } catch {
    // DO over quota or unreachable: fall through to the last good body.
  }
  changelogDoBlockedUntil = now + CHANGELOG_FAILURE_BACKOFF_MS;
  if (changelogMemo) return respond(changelogMemo.body);
  return respond(DEGRADED_CHANGELOG_BODY);
}

async function proxyToDO(request: Request, env: WorkerEnv): Promise<Response> {
  const stub = getDownloadsStub(env);
  
  // Extract country from Cloudflare's incoming request properties
  const country = (request.cf as unknown as { country?: string })?.country;
  
  // Create a new request based on the original, but with the added header
  const headers = new Headers(request.headers);
  if (country) {
    headers.set("CF-IPCountry", country);
    headers.set("X-Geo-Country", country);
  }

  // We need to create a new Request object to modify headers locally before fetching the Stub
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const requestInit: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers: headers,
    redirect: request.redirect,
  };
  if (hasBody) {
    requestInit.body = request.body;
    requestInit.duplex = "half";
  }
  const newReq = new Request(buildDoRpcForwardUrl(request), requestInit);

  try {
    const res = await stub.fetch(newReq);
    return withCors(request, res, env);
  } catch {
    const pathname = new URL(request.url).pathname;
    if (pathname === "/api/public/website/events") {
      return withCors(
        request,
        new Response(
          JSON.stringify(
            websiteEventsErrorBody(
              "upstream_unavailable",
              "Telemetry gateway is temporarily unavailable.",
              true,
            ),
          ),
          { status: 502, headers: { "content-type": "application/json; charset=utf-8" } },
        ),
        env,
      );
    }
    return withCors(request, new Response(
      JSON.stringify({ ok: false, error: "upstream_unavailable" }),
      { status: 502, headers: { "content-type": "application/json; charset=utf-8" } }
    ), env);
  }
}

// ---------------------------------------------------------------------------
// Edge /config serving (KV-backed, DO fallback)
// ---------------------------------------------------------------------------

/**
 * Serve GET /config from the KV snapshot when possible. 0h4d quota shield:
 * the read is memory-cached (60s TTL, stale-on-error) — this endpoint is
 * polled by every extension install and was the largest KV-get consumer.
 * On cache miss, absent binding, or invalid JSON, fall back to proxying the
 * Durable Object, which stays the source of truth.
 */
async function handleEdgeConfig(request: Request, env: WorkerEnv): Promise<Response> {
  let snapshot: Record<string, unknown> | null = null;
  try {
    const raw = await cachedKvGet(env.SITE_SNAPSHOT_KV, ANALYTICS_CONFIG_KV_KEY, 60_000);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        snapshot = parsed as Record<string, unknown>;
      }
    }
  } catch {
    snapshot = null; // KV read failure or invalid JSON: fall back to the DO.
  }

  if (snapshot) {
    // Inject a fresh clock for the extension's drift correction; the stored
    // snapshot itself must never carry serverTimeUtc.
    return withCors(
      request,
      new Response(
        JSON.stringify({ ...snapshot, serverTimeUtc: Date.now() }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            // Quota shield: a short browser max-age absorbs rapid per-install
            // polls; serverTimeUtc drift correction tolerates 2 minutes.
            "cache-control": "public, max-age=120",
          },
        },
      ),
      env,
    );
  }

  return proxyToDO(request, env);
}

/**
 * Cron helper: refresh the KV /config snapshot from the DO on every scheduled
 * tick. Best effort — a DO failure keeps the previous KV value.
 */
async function refreshAnalyticsConfigKvFromDo(env: WorkerEnv): Promise<void> {
  try {
    if (!env.SITE_SNAPSHOT_KV) return;
    const stub = getDownloadsStub(env);
    const res = await stub.fetch(new Request("https://do/config", { method: "GET" }));
    if (!res.ok) return;
    const payload = await res.json() as unknown;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
    const snapshot = { ...(payload as Record<string, unknown>) };
    // Per-request fields never belong in the snapshot: serverTimeUtc is
    // injected fresh at serve time; committedSeq/quota are DO-internal.
    delete snapshot.serverTimeUtc;
    delete snapshot.committedSeq;
    delete snapshot.quota;
    await env.SITE_SNAPSHOT_KV.put(ANALYTICS_CONFIG_KV_KEY, JSON.stringify(snapshot), {
      expirationTtl: ANALYTICS_CONFIG_KV_TTL_SECONDS,
    });
  } catch {
    // Best effort only.
  }
}

/**
 * Cron helper: hit the DO's pipeline-health endpoint with admin credentials
 * so its stateful webhook notifier (rate-limited warn/critical + recovery
 * notifications) actually evaluates. Best effort only.
 */
async function pingPipelineHealthAlerts(env: WorkerEnv): Promise<void> {
  try {
    if (!env.DO_SHARED_SECRET) return;
    const stub = getDownloadsStub(env);
    await stub.fetch(new Request("https://do/pipeline-health", {
      method: "GET",
      headers: { "X-Admin-Secret": env.DO_SHARED_SECRET },
    }));
  } catch {
    // Alerting must never break the cron.
  }
}

async function handleReleaseNotes(request: Request, env: WorkerEnv): Promise<Response> {
  const stub = getDownloadsStub(env);
  let entries: unknown[] = [];

  try {
    const upstream = await stub.fetch(new Request("https://do/changelog", { method: "GET" }));
    if (upstream.ok) {
      const payload = await upstream.json() as { entries?: unknown[] };
      if (Array.isArray(payload.entries)) {
        entries = payload.entries;
      }
    }
  } catch (error) {
    console.warn("[release-notes] Failed to load changelog entries:", error);
  }

  const safeEntries = sanitizeReleaseEntries(entries);
  const html = renderReleaseNotesPage(safeEntries, new URL(request.url).origin);

  return new Response(html, {
    status: 200,
    headers: withHtmlSecurityHeaders({
      "cache-control": "public, max-age=300",
      "referrer-policy": "no-referrer",
    }),
  });
}

/**
 * Self-serve public website data routes (overview/map/status/changelog).
 * Payloads are sliced from the edge-built snapshot; on build failure the
 * last-good KV snapshot answers instead. Oracle is no longer consulted.
 */
async function handlePublicWebsiteDataRoute(request: Request, env: WorkerEnv): Promise<Response> {
  const pathname = new URL(request.url).pathname;

  if (request.method !== "GET") {
    return withCors(
      request,
      new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
      env,
    );
  }

  if (Date.now() >= publicDataCircuitOpenUntilMs) {
    try {
      const cachedRaw = await readSiteSnapshotCache(env);
      let prevSnapshot: Record<string, unknown> | null = null;
      if (cachedRaw) {
        try {
          prevSnapshot = asRecord(JSON.parse(cachedRaw));
        } catch {
          prevSnapshot = null;
        }
      }
      const built = await buildSelfServeSiteSnapshot(env, prevSnapshot);
      const payload = buildSnapshotFallbackPayload(pathname, built);
      if (payload) {
        publicDataCircuitOpenUntilMs = 0;
        return withCors(
          request,
          new Response(JSON.stringify({ ...payload, ok: true }), {
            status: 200,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "public, max-age=120, s-maxage=300",
              "x-site-source": "cloudflare-selfserve",
            },
          }),
          env,
        );
      }
    } catch {
      publicDataCircuitOpenUntilMs = Date.now() + PUBLIC_DATA_CIRCUIT_TTL_MS;
    }
  }

  const fallbackPayload = await getSnapshotFallbackPayload(pathname, env);
  if (fallbackPayload) {
    return withCors(
      request,
      new Response(JSON.stringify(fallbackPayload), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=120, s-maxage=300",
          "x-site-fallback": "snapshot-cache",
        },
      }),
      env,
    );
  }

  return withCors(
    request,
    new Response(JSON.stringify({ ok: false, error: "upstream_unavailable" }), {
      status: 502,
      headers: { "content-type": "application/json; charset=utf-8" },
    }),
    env,
  );
}

async function readSiteSnapshotCache(env: WorkerEnv): Promise<string | null> {
  // 0h4d quota shield: memory-cached (60s TTL, stale-on-error) — this read
  // sat on every site-visitor request and burned the daily KV budget.
  return cachedKvGet(env.SITE_SNAPSHOT_KV, SITE_SNAPSHOT_KV_KEY, 60_000);
}

async function writeSiteSnapshotCache(env: WorkerEnv, payloadText: string): Promise<void> {
  try {
    if (!env.SITE_SNAPSHOT_KV) return;
    await env.SITE_SNAPSHOT_KV.put(SITE_SNAPSHOT_KV_KEY, payloadText, {
      expirationTtl: SITE_KV_RETENTION_SECONDS,
    });
  } catch {
    // Best-effort cache write only.
  }
}

function readSiteSnapshotTimestamp(snapshot: Record<string, unknown>): number {
  const cacheWrittenAtUtc = Number(snapshot.cacheWrittenAtUtc);
  if (Number.isFinite(cacheWrittenAtUtc) && cacheWrittenAtUtc > 0) return cacheWrittenAtUtc;

  const generatedAtUtc = Number(snapshot.generatedAtUtc ?? snapshot.generatedAt);
  if (Number.isFinite(generatedAtUtc) && generatedAtUtc > 0) return generatedAtUtc;

  return 0;
}

function isCachedSiteSnapshotStale(cachedRaw: string): boolean {
  try {
    const parsed = JSON.parse(cachedRaw);
    if (!parsed || typeof parsed !== "object") return true;

    const snapshotTs = readSiteSnapshotTimestamp(parsed as Record<string, unknown>);
    if (snapshotTs <= 0) return true;

    return Date.now() - snapshotTs >= SITE_CACHE_REVALIDATE_AFTER_MS;
  } catch {
    return true;
  }
}

function buildSiteSnapshotEnvelope(input: Record<string, unknown>): Record<string, unknown> {
  const now = Date.now();
  const generatedAtUtc = Number(input.generatedAtUtc ?? input.generatedAt) || now;
  const snapshotId = typeof input.snapshotId === "string" && input.snapshotId.trim().length > 0
    ? input.snapshotId
    : `edge-${generatedAtUtc}`;
  return {
    ...input,
    snapshotId,
    generatedAtUtc,
    cacheWrittenAtUtc: now,
    sessionPinned: true,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function buildSnapshotFallbackPayload(
  pathname: string,
  snapshot: Record<string, unknown>,
): Record<string, unknown> | null {
  const overview = asRecord(snapshot.overview);
  const map = asRecord(snapshot.map);
  const changelog = asRecord(snapshot.changelog);

  if (pathname === "/api/public/website/overview") {
    return overview;
  }
  if (pathname === "/api/public/website/map") {
    return map;
  }
  if (pathname === "/api/public/website/changelog") {
    return changelog;
  }
  if (pathname === "/api/public/website/status") {
    const overviewStatus = asRecord(overview?.status);
    return {
      schemaVersion: "1",
      ok: true,
      generatedAt: Number(snapshot.generatedAtUtc ?? snapshot.generatedAt ?? Date.now()),
      systemLive: overviewStatus?.systemLive === true,
      liveSinceUtc:
        typeof overviewStatus?.liveSinceUtc === "number" && Number.isFinite(overviewStatus.liveSinceUtc)
          ? overviewStatus.liveSinceUtc
          : null,
      workerHealth:
        overviewStatus?.workerHealth === "up" ||
        overviewStatus?.workerHealth === "degraded" ||
        overviewStatus?.workerHealth === "down"
          ? overviewStatus.workerHealth
          : "degraded",
      fallbackSource: "snapshot-cache",
    };
  }

  return null;
}

async function getSnapshotFallbackPayload(
  pathname: string,
  env: WorkerEnv,
): Promise<Record<string, unknown> | null> {
  const cachedRaw = await readSiteSnapshotCache(env);
  if (!cachedRaw) return null;

  try {
    const parsed = JSON.parse(cachedRaw);
    const snapshot = asRecord(parsed);
    if (!snapshot) return null;
    return buildSnapshotFallbackPayload(pathname, snapshot);
  } catch {
    return null;
  }
}

const PUBLIC_STORE_LINKS = {
  chrome:
    "https://chromewebstore.google.com/detail/classroom-quick-downloade/oemoongiefmpmomjikcjmkkkhffcbdid",
  firefox: "https://addons.mozilla.org/en-US/firefox/addon/classroom-quick-downloader/",
  edge:
    "https://microsoftedge.microsoft.com/addons/detail/classroom-quick-downloade/ecojbijjkcjdolpeoiemnccgmaeomcmn",
  github: "https://github.com/adhamhaithameid/Classroom-Quick-Downloader",
} as const;

const SITE_PRIVACY_URL = "https://classroom-quick-downloader.adhamhaithameid.is-a.dev/privacy";
const SITE_FULL_PRIVACY_URL = `${PUBLIC_STORE_LINKS.github}/blob/main/PRIVACY.md`;

async function readStoreStatsCache(env: WorkerEnv): Promise<StoreStatsSnapshot | null> {
  // Quota shield: 5-minute memory cache (stats refresh on a 3-hour cron).
  const raw = await cachedKvGet(env.SITE_SNAPSHOT_KV, STORE_STATS_KV_KEY, 300_000);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoreStatsSnapshot | null;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.browsers)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeStoreStatsCache(env: WorkerEnv, stats: StoreStatsSnapshot): Promise<void> {
  try {
    if (!env.SITE_SNAPSHOT_KV) return;
    // One-year TTL: last-known store numbers persist even if a store changes
    // its page structure for months; they refresh whenever scraping works.
    await env.SITE_SNAPSHOT_KV.put(STORE_STATS_KV_KEY, JSON.stringify(stats), {
      expirationTtl: SITE_KV_RETENTION_SECONDS,
    });
  } catch {
    // Best-effort cache write only.
  }
}

async function readStoreHealth(env: WorkerEnv): Promise<StoreHealthDoc> {
  // Quota shield: 5-minute memory cache.
  const raw = await cachedKvGet(env.SITE_SNAPSHOT_KV, STORE_HEALTH_KV_KEY, 300_000);
  if (!raw) return createEmptyStoreHealthDoc();
  try {
    const parsed = JSON.parse(raw) as StoreHealthDoc;
    if (!parsed || typeof parsed !== "object" || typeof parsed.stores !== "object") {
      return createEmptyStoreHealthDoc();
    }
    return parsed;
  } catch {
    return createEmptyStoreHealthDoc();
  }
}

async function writeStoreHealth(env: WorkerEnv, doc: StoreHealthDoc): Promise<void> {
  try {
    if (!env.SITE_SNAPSHOT_KV) return;
    await env.SITE_SNAPSHOT_KV.put(STORE_HEALTH_KV_KEY, JSON.stringify(doc), {
      expirationTtl: SITE_KV_RETENTION_SECONDS,
    });
  } catch {
    // Best-effort health bookkeeping only.
  }
}

// --- Notification dismissals (bounded KV ring keyed by notification id) ----

async function readNotificationDismissals(env: WorkerEnv): Promise<Array<{ id: string; ts: number }>> {
  if (!env.SITE_SNAPSHOT_KV) return [];
  try {
    return parseDismissals(await env.SITE_SNAPSHOT_KV.get(NOTIFICATION_DISMISSALS_KV_KEY));
  } catch {
    return [];
  }
}

async function dismissNotification(env: WorkerEnv, id: string): Promise<void> {
  if (!env.SITE_SNAPSHOT_KV) return;
  try {
    const existing = await readNotificationDismissals(env);
    existing.push({ id, ts: Date.now() });
    await env.SITE_SNAPSHOT_KV.put(
      NOTIFICATION_DISMISSALS_KV_KEY,
      JSON.stringify(boundDismissals(existing)),
    );
  } catch {
    // Best-effort: losing a dismissal must not error the dashboard.
  }
}

async function resetNotificationDismissals(env: WorkerEnv): Promise<void> {
  if (!env.SITE_SNAPSHOT_KV) return;
  try {
    await env.SITE_SNAPSHOT_KV.put(NOTIFICATION_DISMISSALS_KV_KEY, JSON.stringify([]));
  } catch {
    // Best-effort.
  }
}

/**
 * Fetch the DO's pipeline-health once per dashboard load (render-time only —
 * this is not polling; the client keeps its own pre-existing 60s refresh).
 */
async function fetchPipelineHealthForNotifications(env: WorkerEnv): Promise<{ status?: string; reasons?: string[] } | null> {
  try {
    if (!env.DO_SHARED_SECRET) return null;
    const stub = getDownloadsStub(env);
    const res = await stub.fetch(new Request("https://do/pipeline-health", {
      method: "GET",
      headers: { "X-Admin-Secret": env.DO_SHARED_SECRET },
    }));
    if (!res.ok) return null;
    const payload = (await res.json()) as { status?: unknown; reasons?: unknown };
    return {
      status: typeof payload.status === "string" ? payload.status : undefined,
      reasons: Array.isArray(payload.reasons)
        ? payload.reasons.filter((reason): reason is string => typeof reason === "string")
        : undefined,
    };
  } catch {
    return null;
  }
}

async function readTrendsKv(env: WorkerEnv): Promise<TrendsSeries | null> {
  // Quota shield: 5-minute memory cache.
  const raw = await cachedKvGet(env.SITE_SNAPSHOT_KV, TRENDS_KV_KEY, 300_000);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as TrendsSeries | null;
    if (!parsed || !Array.isArray(parsed.daily)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** One `daily` total in the row shape that computeTrends reads. */
function dailyAsArchiveRow(row: Record<string, unknown>) {
  const bucketStart = `${String(row.day)}T00:00:00Z`;
  const totals = { totalDownloads: Number(row.downloads), totalEvents: Number(row.downloads) };
  return { created_at_utc: Date.parse(bucketStart), payload: JSON.stringify({ timeBuckets: [{ bucketStart, totals }] }) };
}

/**
 * Numbers for the new dashboard. Signed-in owner only, read-only.
 * `?days=30` (1 to 400, default all) or `?since=today`.
 */
async function handleBoard(request: Request, env: WorkerEnv): Promise<Response> {
  const auth = await resolveAuthContext(request, env);
  if (!auth.hasValidSecret && !auth.hasValidSession) {
    return unauthorizedResponse(request, env);
  }
  const url = new URL(request.url);
  const asked = Math.floor(Number(url.searchParams.get("days") || 0));
  const days = url.searchParams.get("since") === "today" ? 1 : asked > 0 ? Math.min(asked, 400) : 0;
  // A missing table means the first fill has not run: answer "no data".
  const board = env.SITE_CACHE_DB ? await readBoard(env.SITE_CACHE_DB as unknown as D1Database, days).catch(() => null) : null;
  const stores = await readStoreStatsCache(env);
  return withCors(
    request,
    new Response(JSON.stringify({ ...(board ?? { noData: true }), stores, generatedAtUtc: Date.now() }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    }),
    env,
  );
}

/**
 * Cron-side trends computation: folds recent archived extension batches into
 * a per-day downloads series and caches it for the public snapshot.
 */
async function refreshTrendsKv(env: WorkerEnv): Promise<void> {
  try {
    if (!env.SITE_CACHE_DB) return;
    const since = Date.now() - 31 * 24 * 60 * 60 * 1000;
    // The daily table has one row a day, so no row limit can drop a day.
    // Before its first fill, read the archive: newest rows first.
    const days = await executeD1All(
      env,
      "SELECT day, ok + fail + COALESCE((SELECT ok FROM daily c WHERE c.day = d.day AND c.kind = 'total' AND c.key = 'cancel'), 0) AS downloads FROM daily d WHERE day >= ?1 AND kind = 'total' AND key = 'files'",
      [new Date(since).toISOString().slice(0, 10)],
    ).catch(() => []);
    const trends = days.length
      ? computeTrends(days.map(dailyAsArchiveRow), { now: Date.now(), windowDays: 28 })
      : computeTrends(
          await executeD1All(
            env,
            "SELECT created_at_utc, payload FROM event_archive WHERE kind = ?1 AND created_at_utc >= ?2 ORDER BY created_at_utc DESC LIMIT " + TRENDS_ARCHIVE_ROW_LIMIT,
            ["extension-batch", since],
          ),
          { now: Date.now(), windowDays: 28 },
        );
    if (!env.SITE_SNAPSHOT_KV) return;
    await env.SITE_SNAPSHOT_KV.put(TRENDS_KV_KEY, JSON.stringify(trends), {
      expirationTtl: SITE_KV_RETENTION_SECONDS,
    });
  } catch {
    // Trends are additive; failures never break the snapshot pipeline.
  }
}

async function recordScrapeOutcomes(env: WorkerEnv, outcomes: Record<string, "ok" | "fail">): Promise<void> {
  const prev = await readStoreHealth(env);
  const doc = mergeScrapeOutcomes(prev, outcomes, Date.now());
  await writeStoreHealth(env, doc);
}

/**
 * Cron-side scrape-freshness watchdog. Alerts when a store failed several
 * consecutive attempts or its last success is stale (frozen numbers case).
 * Alerts are rate-limited per distinct status via the health doc.
 */
async function maybeAlertScrapeHealth(env: WorkerEnv): Promise<void> {
  const doc = await readStoreHealth(env);
  const alerts = evaluateScrapeHealth(doc, {
    now: Date.now(),
    failThreshold: SCRAPE_FAIL_THRESHOLD,
    staleOkMs: SCRAPE_STALE_OK_MS,
  });
  const status = alerts.length > 0 ? alerts.map((a) => `${a.store}:${a.reason}`).sort().join(",") : "ok";
  const webhook = env.ALERT_WEBHOOK_URL;

  if (alerts.length === 0) {
    if (doc.lastAlertStatus !== null) {
      // Recovery notification (once).
      doc.lastAlertStatus = null;
      doc.lastAlertAtUtc = Date.now();
      await writeStoreHealth(env, doc);
      if (webhook) {
        try {
          await fetch(webhook, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ok: true, status: "ok", source: "scrape-health", recoveredAtUtc: Date.now() }),
          });
        } catch {
          // Best-effort recovery notice.
        }
      }
    }
    return;
  }

  const sameStatus = doc.lastAlertStatus === status;
  const lastAlertAt = doc.lastAlertAtUtc ?? 0;
  if (sameStatus && Date.now() - lastAlertAt < SCRAPE_ALERT_MIN_INTERVAL_MS) {
    return;
  }
  doc.lastAlertStatus = status;
  doc.lastAlertAtUtc = Date.now();
  await writeStoreHealth(env, doc);

  logEvent("warn", "scrape_health_degraded", { status });
  if (!webhook) return;
  try {
    await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ok: false,
        status: "warn",
        source: "scrape-health",
        alerts,
        thresholds: { failThreshold: SCRAPE_FAIL_THRESHOLD, staleOkMs: SCRAPE_STALE_OK_MS },
        notifiedAtUtc: Date.now(),
      }),
    });
  } catch {
    // Webhook must never break the cron.
  }
}

async function refreshStoreStats(
  env: WorkerEnv,
  maxAgeMs: number,
): Promise<StoreStatsSnapshot | null> {
  const cached = await readStoreStatsCache(env);
  if (cached && Date.now() - cached.fetchedAtUtc < maxAgeMs) return cached;

  try {
    const { snapshot, outcomes } = await fetchStoreStats();
    await recordScrapeOutcomes(env, outcomes);
    if (snapshot && snapshot.browsers.length > 0) {
      await writeStoreStatsCache(env, snapshot);
      return snapshot;
    }
  } catch {
    // Fall through to the cached numbers.
  }
  return cached;
}

async function readStoreReviewsCache(env: WorkerEnv): Promise<StoreReviewsSnapshot | null> {
  // Quota shield: 5-minute memory cache.
  const raw = await cachedKvGet(env.SITE_SNAPSHOT_KV, STORE_REVIEWS_KV_KEY, 300_000);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoreReviewsSnapshot | null;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.reviews)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeStoreReviewsCache(env: WorkerEnv, snapshot: StoreReviewsSnapshot): Promise<void> {
  try {
    if (!env.SITE_SNAPSHOT_KV) return;
    // 30-day TTL: reviews survive long scraping outages as last-good.
    await env.SITE_SNAPSHOT_KV.put(STORE_REVIEWS_KV_KEY, JSON.stringify(snapshot), {
      expirationTtl: 30 * 24 * 60 * 60,
    });
  } catch {
    // Best-effort cache write only.
  }
}

/**
 * Refresh the live store reviews. Merges fresh scrapes over the previous KV
 * snapshot (union by id) so a partial scrape can never drop known reviews.
 */
async function refreshStoreReviews(
  env: WorkerEnv,
  maxAgeMs: number,
): Promise<StoreReviewsSnapshot | null> {
  const cached = await readStoreReviewsCache(env);
  if (cached && Date.now() - cached.fetchedAtUtc < maxAgeMs) return cached;

  try {
    const fresh = await fetchStoreReviews();
    if (fresh && fresh.reviews.length > 0) {
      const merged: StoreReviewsSnapshot = {
        fetchedAtUtc: fresh.fetchedAtUtc,
        reviews: mergeStoreReviews(cached?.reviews ?? [], fresh.reviews),
      };
      await writeStoreReviewsCache(env, merged);
      return merged;
    }
  } catch {
    // Fall through to the cached reviews.
  }
  return cached;
}

type DoPublicSiteMetrics = {
  downloads: number;
  success: number;
  fail: number;
  countries: Array<{ countryCode: string; count: number }>;
  successByRetries?: Record<string, number>;
};

async function fetchDoPublicSiteMetrics(env: WorkerEnv): Promise<DoPublicSiteMetrics | null> {
  try {
    const stub = getDownloadsStub(env);
    const res = await stub.fetch(new Request("https://do/public/site-metrics", { method: "GET" }));
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      totals?: { downloads?: unknown; success?: unknown; fail?: unknown };
      countries?: unknown;
      successByRetries?: unknown;
    };
    const asCount = (value: unknown): number =>
      typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    const countries = Array.isArray(payload.countries)
      ? payload.countries
          .map((row) => {
            const item = (row ?? {}) as { countryCode?: unknown; count?: unknown };
            return {
              countryCode:
                typeof item.countryCode === "string" ? item.countryCode.trim().toUpperCase() : "",
              count: asCount(item.count),
            };
          })
          .filter((row) => /^[A-Z]{2}$/.test(row.countryCode) && row.count > 0)
      : [];
    return {
      downloads: asCount(payload.totals?.downloads),
      success: asCount(payload.totals?.success),
      fail: asCount(payload.totals?.fail),
      countries,
      successByRetries:
        payload.successByRetries && typeof payload.successByRetries === "object"
          ? (payload.successByRetries as Record<string, number>)
          : undefined,
    };
  } catch {
    return null;
  }
}

const RELIABILITY_KV_KEY = "site:v1:reliability";

/**
 * 0h4d.1.10: compute the reliability metric from the DO counters and cache
 * it in KV for the admin surface. Best-effort: a DO hiccup leaves the
 * previous snapshot in place.
 */
async function refreshReliabilityKv(env: WorkerEnv): Promise<void> {
  if (!env.SITE_SNAPSHOT_KV) return;
  const metrics = await fetchDoPublicSiteMetrics(env);
  if (!metrics) return;
  const reliability = computeReliability(
    {
      totalSuccess: metrics.success,
      totalFail: metrics.fail,
      successByRetries: metrics.successByRetries ?? {},
    },
    { now: Date.now() },
  );
  await env.SITE_SNAPSHOT_KV.put(RELIABILITY_KV_KEY, JSON.stringify(reliability));
}

function readPrevLiveSinceUtc(prevSnapshot: Record<string, unknown> | null): number | null {
  const overview = asRecord(prevSnapshot?.overview);
  const status = asRecord(overview?.status);
  const liveSinceUtc = Number(status?.liveSinceUtc);
  return Number.isFinite(liveSinceUtc) && liveSinceUtc > 0 ? liveSinceUtc : null;
}

/**
 * Build the public website snapshot entirely on the edge: download totals and
 * country counts come from the durable object's live counters, while install
 * numbers, ratings, and versions come from the store-stats scraper (KV-cached).
 * Throws when the DO metrics are unavailable so callers can serve the
 * last-good KV snapshot instead of a hollow payload.
 */
async function buildSelfServeSiteSnapshot(
  env: WorkerEnv,
  prevSnapshot: Record<string, unknown> | null,
): Promise<Record<string, unknown>> {
  // Metrics first: a DO failure aborts the build before any store scraping.
  const metrics = await fetchDoPublicSiteMetrics(env);
  if (!metrics || (metrics.downloads <= 0 && metrics.countries.length === 0)) {
    throw new Error("do_site_metrics_unavailable");
  }
  const storeStats = await refreshStoreStats(env, STORE_STATS_REFRESH_MS);
  const storeReviews = await refreshStoreReviews(env, STORE_REVIEWS_REFRESH_MS);
  const trends = await readTrendsKv(env);

  const now = Date.now();
  const browsers = storeStats?.browsers ?? [];
  const usersTotal = browsers.reduce(
    (sum, browser) => sum + (browser.usersCount > 0 ? browser.usersCount : 0),
    0,
  );
  const fullChangelogUrl = `${PUBLIC_STORE_LINKS.github}/blob/main/user-friendly-changelog.md`;

  const overview = {
    schemaVersion: "1",
    ok: true,
    generatedAt: now,
    totals: {
      downloads: metrics.downloads,
      success: metrics.success,
      fail: metrics.fail,
    },
    installs: {
      usersTotal,
      lastSyncedAtUtc: storeStats?.fetchedAtUtc ?? now,
      browsers,
    },
    versions: storeStats?.versions ?? { chrome: null, firefox: null, edge: null, github: null },
    status: {
      systemLive: true,
      liveSinceUtc: readPrevLiveSinceUtc(prevSnapshot) ?? now,
      workerHealth: "up",
    },
    links: { ...PUBLIC_STORE_LINKS },
  };

  const mapTotalDownloads = metrics.countries.reduce((sum, row) => sum + row.count, 0);
  const map = {
    schemaVersion: "1",
    ok: true,
    generatedAt: now,
    granularity: "country",
    countries: metrics.countries,
    totals: { countries: metrics.countries.length, downloads: mapTotalDownloads },
    privacyNote: "Country-level usage is aggregated without storing raw IP addresses.",
  };

  // Changelog entries are intentionally empty: the website renders release
  // notes from its source-controlled manual changelog and merges them
  // client-side when the snapshot ships none.
  const changelog = {
    schemaVersion: "1",
    ok: true,
    generatedAt: now,
    headline: "Release notes",
    description: "Release highlights are maintained in source control.",
    entries: [] as unknown[],
    fullChangelogUrl,
    lastUpdatedAtUtc: null,
  };

  return {
    schemaVersion: "1",
    ok: true,
    generatedAt: now,
    snapshotId: `ws-cf-selfserve-${now}`,
    overview,
    map,
    changelog,
    userChangelogSummary: {
      headline: changelog.headline,
      description: changelog.description,
      entriesCount: 0,
      lastUpdatedAtUtc: null,
      fullChangelogUrl,
    },
    privacy: {
      headline: "Privacy-first",
      description: "Telemetry is minimized and public metrics are aggregated only.",
      userPrivacyUrl: SITE_PRIVACY_URL,
      fullPrivacyUrl: SITE_FULL_PRIVACY_URL,
    },
    testimonials: {
      schemaVersion: "1",
      ok: true,
      generatedAt: now,
      fetchedAtUtc: storeReviews?.fetchedAtUtc ?? now,
      reviews: storeReviews?.reviews ?? [],
    },
    ...(trends ? { trends } : {}),
  };
}

async function refreshSiteSnapshotSelfServe(env: WorkerEnv): Promise<void> {
  try {
    const cachedRaw = await readSiteSnapshotCache(env);
    let prevSnapshot: Record<string, unknown> | null = null;
    if (cachedRaw) {
      try {
        prevSnapshot = asRecord(JSON.parse(cachedRaw));
      } catch {
        prevSnapshot = null;
      }
    }
    const built = await buildSelfServeSiteSnapshot(env, prevSnapshot);
    await writeSiteSnapshotCache(env, JSON.stringify(buildSiteSnapshotEnvelope(built)));
  } catch {
    // Best effort. Failures are surfaced through existing health endpoints.
  }
}

async function handleSiteV1Snapshot(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method !== "GET") {
    return withCors(
      request,
      new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
      env,
    );
  }

  const cachedRaw = await readSiteSnapshotCache(env);
  if (cachedRaw) {
    if (!isCachedSiteSnapshotStale(cachedRaw)) {
      return withCors(
        request,
        new Response(cachedRaw, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=120, s-maxage=300",
            "x-site-cache": "hit",
          },
        }),
        env,
      );
    }

    try {
      const prevSnapshot = asRecord(JSON.parse(cachedRaw));
      const refreshedSnapshot = await buildSelfServeSiteSnapshot(env, prevSnapshot);
      const refreshedPayloadText = JSON.stringify(buildSiteSnapshotEnvelope(refreshedSnapshot));
      await writeSiteSnapshotCache(env, refreshedPayloadText);
      return withCors(
        request,
        new Response(refreshedPayloadText, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=120, s-maxage=300",
            "x-site-cache": "revalidated",
          },
        }),
        env,
      );
    } catch {
      // Self-heal: re-put the stale payload verbatim so its KV TTL extends.
      // Without this, a long self-serve outage (DO + stores unreachable) lets
      // the snapshot expire and the website loses its last-good fallback.
      await writeSiteSnapshotCache(env, cachedRaw);
      return withCors(
        request,
        new Response(cachedRaw, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=120, s-maxage=300",
            "x-site-cache": "stale",
          },
        }),
        env,
      );
    }
  }

  try {
    const builtSnapshot = await buildSelfServeSiteSnapshot(env, null);
    const enveloped = buildSiteSnapshotEnvelope(builtSnapshot);
    const payloadText = JSON.stringify(enveloped);
    await writeSiteSnapshotCache(env, payloadText);
    return withCors(
      request,
      new Response(payloadText, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=120, s-maxage=300",
          "x-site-cache": "miss",
        },
      }),
      env,
    );
  } catch {
    return withCors(
      request,
      new Response(JSON.stringify({ ok: false, error: "upstream_unavailable" }), {
        status: 502,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
      env,
    );
  }
}

async function handleSiteV1Privacy(request: Request, _env: WorkerEnv): Promise<Response> {
  if (request.method !== "GET") {
    return withCors(
      request,
      new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
      _env,
    );
  }

  const payload = {
    ok: true,
    schemaVersion: "1",
    generatedAtUtc: Date.now(),
    sessionPinned: true,
    privacy: {
      headline: "Privacy-first by design",
      summary: "Classroom Quick Downloader keeps telemetry minimal and avoids raw IP storage in public payloads.",
      userPrivacyUrl: SITE_PRIVACY_URL,
      fullPrivacyUrl: SITE_FULL_PRIVACY_URL,
    },
  };
  return withCors(
    request,
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=120, s-maxage=300",
      },
    }),
    _env,
  );
}

async function handleSiteV1Events(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method !== "POST") {
    return withCors(
      request,
      new Response(
        JSON.stringify(
          websiteEventsErrorBody(
            "method_not_allowed",
            "Only POST is allowed for this endpoint.",
            false,
          ),
        ),
        { status: 405, headers: { "content-type": "application/json; charset=utf-8" } },
      ),
      env,
    );
  }

  const body = await request.text();
  const proxied = new Request(doRpcUrl("/api/public/website/events"), {
    method: "POST",
    headers: new Headers(request.headers),
    body,
  });
  return proxyToDO(proxied, env);
}

function currentHourUtc(ts = Date.now()): number {
  return new Date(ts).getUTCHours();
}

async function flushWebsiteTelemetryViaDo(env: WorkerEnv): Promise<void> {
  try {
    if (!env.DO_SHARED_SECRET) return;
    const stub = getDownloadsStub(env);
    await stub.fetch(
      new Request("https://do/admin/website/flush-now", {
        method: "POST",
        headers: {
          "x-admin-secret": env.DO_SHARED_SECRET,
          "content-type": "application/json; charset=utf-8",
        },
      }),
    );
  } catch {
    // Best effort. DO keeps retry semantics internally.
  }
}

// Licensing routes (bead 0h4d.2.2): wired with the worker's shared helpers
// so CORS, admin auth, and CSRF behavior stay single-sourced in this file.
const licenseRoutes = createLicenseRoutes({
  withCors,
  resolveAuthContext,
  unauthorized: unauthorizedResponse,
  csrfAllowed: isAdminMutationCsrfAllowed,
  getDownloadsStub,
});

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // Preflight for all routes
    if (request.method === "OPTIONS") {
      return handleOptions(request, env);
    }

    const enforceProtectedCors =
      !(
        (pathname === "/api/public/website/events" && request.method !== "POST") ||
        (pathname === "/api/site/v1/events" && request.method !== "POST")
      );
    if (
      isProtectedCorsRoute(pathname) &&
      enforceProtectedCors &&
      !isCorsOriginAllowedForPath(request, env, pathname)
    ) {
      if (pathname === "/api/public/website/events" || pathname === "/api/site/v1/events") {
        const hasOrigin = normalizeHeaderOrigin(request.headers.get("Origin")) !== null;
        const errorCode = hasOrigin ? "cors_origin_not_allowed" : "origin_required";
        const errorMessage = hasOrigin
          ? "Origin is not allowed for this endpoint."
          : "Origin header is required for this endpoint.";
        return withCors(
          request,
          new Response(
            JSON.stringify(
              websiteEventsErrorBody(
                errorCode,
                errorMessage,
                false,
              ),
            ),
            { status: 403, headers: { "content-type": "application/json" } },
          ),
          env,
        );
      }
      return withCors(
        request,
        new Response(
          JSON.stringify({ ok: false, error: "cors_origin_not_allowed" }),
          { status: 403, headers: { "content-type": "application/json" } },
        ),
        env,
      );
    }

    // Optional Cloudflare Access enforcement for dashboard/admin routes.
    if (isDashboardRoute(pathname) && !isCloudflareAccessIdentityAllowed(request, env)) {
      return cloudflareAccessDeniedResponse(request, env, pathname);
    }

    // Login page
    if (pathname === "/") {
      return handleRoot(request, env);
    }

    // Public changelog website
    if (pathname === "/release-notes" && request.method === "GET") {
      return handleReleaseNotes(request, env);
    }

    if (pathname === "/api/public/website/events") {
      if (request.method !== "POST") {
        return withCors(
          request,
          new Response(
            JSON.stringify(
              websiteEventsErrorBody(
                "method_not_allowed",
                "Only POST is allowed for this endpoint.",
                false,
              ),
            ),
            {
            status: 405,
            headers: { "content-type": "application/json; charset=utf-8" },
            },
          ),
          env,
        );
      }
      return proxyToDO(request, env);
    }

    if (pathname === "/api/site/v1/snapshot") {
      return handleSiteV1Snapshot(request, env);
    }
    if (pathname === "/api/public/website/snapshot") {
      // Quota shield: edge-cached 120s — every site visitor hits this.
      return withEdgeCache(request, 120, () => handleSiteV1Snapshot(request, env));
    }

    if (pathname === "/api/site/v1/privacy") {
      return handleSiteV1Privacy(request, env);
    }

    if (pathname === "/api/site/v1/events") {
      return handleSiteV1Events(request, env);
    }

    if (pathname === "/api/public/website/uninstall") {
      // Uninstall feedback (POST submit / GET stats) is buffered in the DO.
      return proxyToDO(request, env);
    }

    if (isPublicWebsiteDataRoute(pathname)) {
      return handlePublicWebsiteDataRoute(request, env);
    }

    if (pathname === "/admin/board" && request.method === "GET") {
      return handleBoard(request, env);
    }

    // Dashboard (requires session)
    if (pathname === "/dashboard") {
      return handleDashboard(request, env);
    }
    if (pathname === "/dashboard/website") {
      return handleSignedInPage(request, env, renderWebsiteConsole);
    }
    if (pathname === "/dashboard/problems") {
      const db = problemDatabase(env);
      return handleSignedInPage(request, env, async (nonce) =>
        renderProblemsPage(db ? await readProblems(db, 14, Date.now()) : [], 14, nonce),
      );
    }

    // Live stats websocket (dashboard "Go live" toggle). Same admin session
    // check as other /admin routes; the upgrade must fail closed with 401
    // before any 101. The DO's 101 response is returned verbatim — wrapping
    // it (withCors) would drop the upgraded socket.
    if (pathname === "/admin/live" && request.method === "GET") {
      return handleLiveSocketProxy(request, env);
    }

    // Logout
    if (pathname === "/logout") {
      return handleLogout(request, env);
    }

    // Danger password verification
    if (pathname === "/auth/verify-danger") {
      return handleVerifyDangerPassword(request, env);
    }

    // Protected stats endpoint (requires session or X-Admin-Secret)
    if (pathname === "/stats" && request.method === "GET") {
      return handleProtectedStats(request, env);
    }

    // LEGACY_CHANGELOG_DISABLED_START
    // Changelog customization is now manual and source-controlled.
    // Keep legacy Cloudflare admin routes disabled but present for rollback visibility.
    if (isLegacyChangelogAdminRoute(pathname)) {
      return withCors(
        request,
        new Response(
          JSON.stringify({
            ok: false,
            error: "legacy_changelog_disabled",
            message: "Cloudflare changelog customization endpoints are disabled. Use data/changelog sources.",
          }),
          { status: 410, headers: { "content-type": "application/json; charset=utf-8" } },
        ),
        env,
      );
    }
    // LEGACY_CHANGELOG_DISABLED_END

    // Public endpoints (no auth required)
    const report = request.method === "POST" && REPORTS[pathname];
    if (report) return withCors(request, await report(request, env, ctx), env);
    if (pathname === "/changelog" && request.method === "GET") {
      return handleChangelogShielded(request, env);
    }
    if (pathname === "/config" && request.method === "GET") {
      // Quota shield: edge-cached 120s (public CORS = ACAO *, safe to share);
      // browser max-age lets each install's fetch cache absorb rapid polls.
      return withEdgeCache(request, 120, () => handleEdgeConfig(request, env));
    }
    if (
      (pathname === "/health" && request.method === "GET") ||
      (pathname === UPTIME_PING_PATH && request.method === "GET") ||
      (pathname === "/pipeline-health" && request.method === "GET") ||
      (pathname === "/track" && request.method === "POST")
    ) {
      if (pathname === UPTIME_PING_PATH) {
        // Lightweight worker-only liveness probe for the 5-minute uptime
        // self-check. Never cached: a cached hit would fake the latency.
        return new Response(JSON.stringify({ ok: true, ts: Date.now() }), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      }
      return proxyToDO(request, env);
    }
    if (pathname === "/public/site-metrics" && request.method === "GET") {
      // Quota shield: edge-cached 300s — this is the website's hottest poll.
      return withEdgeCache(request, 300, () => proxyToDO(request, env));
    }

    // Licensing endpoints (bead 0h4d.2.2): public validate/activate are
    // license-key authenticated and rate-limited via the DO limiter; the
    // webhook is HMAC-verified server-to-server; admin ops reuse the
    // dashboard auth context.
    if (pathname === "/license/validate") {
      return licenseRoutes.handleValidate(request, env);
    }
    if (pathname === "/license/activate") {
      return licenseRoutes.handleActivate(request, env);
    }
    if (isLicenseWebhookRoute(pathname)) {
      return licenseRoutes.handleWebhook(request, env);
    }
    if (isLicenseAdminRoute(pathname)) {
      return licenseRoutes.handleAdmin(request, env);
    }

    // Admin endpoints (require session OR X-Admin-Secret - session injects secret for DO)
    if (
      (pathname === "/admin/changelog" && (request.method === "POST" || request.method === "GET")) ||
      (pathname === "/admin/changelog/parse" && request.method === "POST") ||
      (pathname === "/admin/changelog/history" && request.method === "GET") ||
      (pathname === "/admin/changelog/rules" && request.method === "POST") ||
      (pathname === "/admin/changelog/draft" && request.method === "POST") ||
      (pathname === "/admin/changelog/publish" && request.method === "POST") ||
      (pathname === "/admin/changelog/mode" && request.method === "POST") ||
      (pathname === "/admin/changelog/sync-now" && request.method === "POST") ||
      (pathname === "/debug/flush" && request.method === "POST") ||
      (pathname === "/debug/reset" && request.method === "POST") ||
      pathname === "/admin/force-flush" ||
      pathname === "/admin/cut-power" ||
      pathname === "/admin/restore-power" ||
      pathname === "/admin/full-sync" ||
      pathname === "/admin/storage-export" ||
      pathname === "/admin/update-config" ||
      pathname === "/admin/ip-allowlist" ||
      pathname === "/admin/notifications/dismiss" ||
      pathname === "/admin/notifications/reset" ||
      pathname === "/admin/website/status" ||
      pathname === "/admin/website/error-rollup" ||
      pathname === "/admin/website/flush-now" ||
      pathname === "/admin/website/replay-dlq" ||
      pathname === "/admin/website/override" ||
      pathname === "/admin/website/refresh-toggle" ||
      pathname === "/admin/website/snapshot/refresh" ||
      pathname === "/admin/website/console/summary" ||
      pathname === "/admin/website/console/kv" ||
      pathname === "/admin/website/console/d1/tables" ||
      pathname === "/admin/website/console/d1/query" ||
      pathname === "/admin/website/console/telemetry" ||
      pathname === "/admin/website/console/snapshot/raw"
    ) {
      return handleProtectedAdminEndpoint(request, env);
    }

    return new Response("Not found (worker)", { status: 404 });
  },
  async scheduled(controller: ScheduledController, env: WorkerEnv, _ctx: ExecutionContext): Promise<void> {
    const now = controller.scheduledTime || Date.now();
    const hour = currentHourUtc(now);

    // Free plan allows 5 cron triggers; the worker uses exactly two.
    // "*/5 * * * *" exists only for the uptime self-check — dispatch on
    // controller.cron so the hourly jobs below keep their original cadence.
    if (controller.cron === "*/5 * * * *") {
      await runUptimeSelfCheck(env, now);
      return;
    }

    // Refresh the KV-backed /config snapshot on every tick (best effort) so
    // extension polls are served from the edge instead of the DO.
    await refreshAnalyticsConfigKvFromDo(env);

    // Ping pipeline health with admin credentials so the DO's webhook
    // notifier fires on warn/critical (e.g. archive writes failing). Without
    // this, alerts only trigger when an authorized admin polls by hand.
    await pingPipelineHealthAlerts(env);

    // 0h4d.1.10: refresh the reliability metric cache (best effort).
    await refreshReliabilityKv(env);

    // Firefox user counts from the AMO API, TTL-gated to one call per 24h.
    await refreshAmoUsersKv(env);

    if (SITE_SNAPSHOT_REFRESH_HOURS_UTC.has(hour)) {
      await refreshTrendsKv(env);
      await refreshSiteSnapshotSelfServe(env);
      await maybeAlertScrapeHealth(env);
    }

    const problemDb = hour === 2 && problemDatabase(env);
    if (problemDb) {
      await pruneProblems(problemDb, now).catch(() => undefined);
    }

    if (SITE_EXPORT_HOURS_UTC.has(hour)) {
      await flushWebsiteTelemetryViaDo(env);
    }
  },
};

export { DownloadsDurable } from "./downloads_do";
