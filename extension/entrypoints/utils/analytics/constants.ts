/**
 * Storage keys and addresses.
 */

// --- Storage Keys ---

export const STORAGE_KEYS = {
  STATS: 'local_stats',
} as const;

// --- Worker URLs ---

const DEFAULT_WORKER_URL = 'https://cqd-analytics.adhamhaithameid.workers.dev';
// An old setting ends in /track: the base is before it.
const WORKER_URL = (import.meta.env.VITE_WORKER_URL as string) || DEFAULT_WORKER_URL;
export const WORKER_BASE_URL = WORKER_URL.replace(/\/+(track)?$/, '');
export const CHANGELOG_URL = WORKER_BASE_URL ? `${WORKER_BASE_URL}/changelog` : '';

const DEFAULT_WEBSITE_BASE_URL = 'https://classroom-quick-downloader-website.pages.dev';
const WEBSITE_URL = (import.meta.env.VITE_PUBLIC_SITE_URL as string) || resolveManifestHomepageUrl() || DEFAULT_WEBSITE_BASE_URL;

function resolveManifestHomepageUrl(): string {
  try {
    const runtime = globalThis.chrome?.runtime;
    const manifest = runtime?.getManifest?.();
    return typeof manifest?.homepage_url === 'string' ? manifest.homepage_url : '';
  } catch {
    return '';
  }
}

function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export const WEBSITE_BASE_URL = normalizeBaseUrl(WEBSITE_URL) || DEFAULT_WEBSITE_BASE_URL;
export const CHANGELOG_SITE_URL = `${WEBSITE_BASE_URL}/changelog`;
export const UNINSTALL_SITE_URL = `${WEBSITE_BASE_URL}/uninstall`;
