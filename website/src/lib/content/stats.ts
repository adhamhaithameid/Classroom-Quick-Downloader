// Build-time product telemetry for first-party stats blocks (GEO principle:
// original, verifiable numbers outrank marketing claims). Numbers come from
// the checked-in bootstrap snapshot — the same public dataset the live site
// API serves — so every rendered figure is reproducible from the repo.
import bootstrap from '../../../static/data/bootstrap-snapshot.json';

type BootstrapSnapshot = {
  overview?: {
    totals?: { downloads?: number; success?: number; fail?: number };
    installs?: { usersTotal?: number; lastSyncedAtUtc?: number };
  };
};

const snapshot = bootstrap as BootstrapSnapshot;

const downloads = Number(snapshot.overview?.totals?.downloads ?? 0);
const successful = Number(snapshot.overview?.totals?.success ?? 0);
const failed = Number(snapshot.overview?.totals?.fail ?? 0);
const syncedAtUtc = Number(snapshot.overview?.installs?.lastSyncedAtUtc ?? 0);
const installs = Number(snapshot.overview?.installs?.usersTotal ?? 0);

function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

function formatUtcDate(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return 'unknown';
  return new Date(epochMs).toISOString().slice(0, 10);
}

export const PRODUCT_STATS = {
  downloadsLabel: formatCount(downloads),
  // Rate over finished download attempts (success + fail): the downloads
  // total also counts other events, which would understate the rate.
  successRateLabel:
    successful + failed > 0 ? `${((successful / (successful + failed)) * 100).toFixed(1)}%` : 'n/a',
  syncedLabel: formatUtcDate(syncedAtUtc),
  installsLabel: formatCount(installs)
} as const;
