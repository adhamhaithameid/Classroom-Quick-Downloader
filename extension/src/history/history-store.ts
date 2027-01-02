/**
 * ============================================================================
 * DOWNLOAD HISTORY — local-only, per-file, persisted
 * (bead 0h4d.1.6, plan docs/superpowers/plans/2026-09-28-download-history.md)
 * ============================================================================
 *
 * Checksummed like the analytics queue (computeChecksum below mirrors
 * entrypoints/utils/analytics/storage.ts): corrupt payloads sanitize to an
 * empty history with valid:false — never crash, never block the UI.
 *
 * Privacy posture: history is LOCAL-only (chrome.storage.local) and never
 * transmitted; the visible schema is PII-free (host, filename, size, date,
 * status). The full url and the class, topic and post of the file ride the
 * entry solely so popup re-download works; any future export path must strip
 * them.
 */

import type { DownloadAsk } from '../contracts/download';
import { fileKeyOf, resolveTarget } from '../core/acquire/resolve-target';

export interface HistoryEntry {
  /** The download's requestId — dedupe key (one settle = one row). */
  id: string;
  ts: number;
  filename: string;
  ext?: string;
  bytes?: number;
  status: 'success' | 'failed';
  errorCode?: string;
  host: string;
  url: string;
  /** What the page said, so a later download gets the same name and folder. */
  ask?: HistoryAsk;
}

export type HistoryAsk = Pick<DownloadAsk, 'name' | 'kind' | 'course' | 'topic' | 'post'>;

/** The same Drive file has many addresses. */
const fileOf = (url: string): string => fileKeyOf(resolveTarget(url));

export const HISTORY_KEY = 'cqd_history_v1';
export const HISTORY_INTEGRITY_KEY = 'cqd_history_integrity_v1';
export const HISTORY_CAP = 500;

/** Mirrors the analytics queue's djb2-style checksum. */
export function computeChecksum(data: string): string {
  let hash = 0;
  for (let i = 0; i < data.length; i++) {
    const char = data.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}

/**
 * JSON with object keys sorted at every level. Chrome's storage API hands
 * objects back with their keys in sorted order, not the order they were
 * written in, so a checksum over plain JSON.stringify of the written value
 * never matched the value read back: every read of the history and of the
 * lifetime stats failed its integrity check and came back empty (the popup
 * showed 0 downloads and an empty history in Chrome while Firefox, which
 * keeps key order, worked). Hashing this form makes the checksum
 * independent of key order.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        sorted[k] = (v as Record<string, unknown>)[k];
      }
      return sorted;
    }
    return v;
  });
}

/** Checksum written next to a stored record (key-order independent). */
export function recordChecksum(value: unknown): string {
  return computeChecksum(canonicalJson(value));
}

/**
 * True when a stored checksum belongs to the value read back. Accepts the
 * key-order-independent checksum, and the older plain-JSON one so records
 * that verified before (Firefox keeps key order) keep their data.
 */
export function checksumMatches(stored: unknown, value: unknown): boolean {
  if (typeof stored !== 'string') return false;
  if (stored === recordChecksum(value)) return true;
  const legacyJsonChecksum = computeChecksum(JSON.stringify(value));
  return stored === legacyJsonChecksum;
}

/** Append (idempotent per id) and trim oldest-first to HISTORY_CAP. */
export function appendEntry(
  entries: HistoryEntry[],
  entry: HistoryEntry,
  cap: number = HISTORY_CAP,
): HistoryEntry[] {
  if (entries.some((e) => e.id === entry.id)) return entries;
  const next = [...entries, entry];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** Case-insensitive filename substring search; empty query = everything. */
export function searchEntries(entries: HistoryEntry[], query: string): HistoryEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((e) => e.filename.toLowerCase().includes(q));
}

function storage(): chrome.storage.LocalStorageArea | undefined {
  return (globalThis as { chrome?: { storage?: { local?: chrome.storage.LocalStorageArea } } })
    .chrome?.storage?.local;
}

function storageGet(keys: string[]): Promise<Record<string, unknown>> {
  const s = storage();
  return new Promise((resolve) => {
    if (!s) return resolve({});
    try {
      s.get(keys, (res) => {
        void (globalThis as { chrome?: { runtime?: { lastError?: unknown } } }).chrome?.runtime
          ?.lastError;
        resolve((res ?? {}));
      });
    } catch {
      resolve({});
    }
  });
}

function storageSet(kv: Record<string, unknown>): Promise<void> {
  const s = storage();
  return new Promise((resolve) => {
    if (!s) return resolve();
    try {
      s.set(kv, () => {
        void (globalThis as { chrome?: { runtime?: { lastError?: unknown } } }).chrome?.runtime
          ?.lastError;
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

export async function loadHistory(): Promise<{ entries: HistoryEntry[]; valid: boolean }> {
  const raw = await storageGet([HISTORY_KEY, HISTORY_INTEGRITY_KEY]);
  const entries = raw[HISTORY_KEY];
  const checksum = raw[HISTORY_INTEGRITY_KEY];
  if (!Array.isArray(entries)) return { entries: [], valid: false };
  if (!checksumMatches(checksum, entries)) {
    return { entries: [], valid: false };
  }
  return { entries: entries as HistoryEntry[], valid: true };
}

async function saveHistory(entries: HistoryEntry[]): Promise<void> {
  await storageSet({
    [HISTORY_KEY]: entries,
    [HISTORY_INTEGRITY_KEY]: recordChecksum(entries),
  });
}

export async function getHistory(): Promise<HistoryEntry[]> {
  return (await loadHistory()).entries;
}

export async function clearHistory(): Promise<void> {
  await saveHistory([]);
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

// Serialized writes: two settles in the same tick used to load the same
// entries and the second save dropped the first row (census live issue).
// Same pattern as download-stats' countChain — per-context only.
let historyChain: Promise<unknown> = Promise.resolve();

/**
 * Record a terminal download outcome. Only success/failed terminals record —
 * cancelled and in-flight statuses are ignored. Safe to call on every settle;
 * the id-dedupe keeps one row per download.
 */
export async function recordDownloadHistory(
  pending: {
    requestId: string;
    baseUrl: string;
    originalUrl: string;
    fileMeta?: { name?: string; ext?: string };
    totalBytes?: number;
    ask?: HistoryAsk;
  },
  status: string,
  errorCode?: string,
): Promise<void> {
  const run = historyChain.then(async () => {
    if (status !== 'success' && status !== 'failed') return;
    if ((await storageGet(['historyEnabled'])).historyEnabled === false) return;
    const { entries } = await loadHistory();
    const entry: HistoryEntry = {
      id: pending.requestId,
      ts: Date.now(),
      filename: pending.fileMeta?.name || pending.originalUrl.split('/').pop() || pending.requestId,
      ...(pending.fileMeta?.ext ? { ext: pending.fileMeta.ext } : {}),
      ...(typeof pending.totalBytes === 'number' && pending.totalBytes > 0
        ? { bytes: pending.totalBytes }
        : {}),
      status,
      ...(errorCode ? { errorCode } : {}),
      host: hostOf(pending.baseUrl || pending.originalUrl),
      url: pending.originalUrl,
      ...(pending.ask ? { ask: pending.ask } : {}),
    };
    // One row for each file, the newest on top. A failed try does not hide
    // that the file is saved already.
    const file = fileOf(entry.url);
    const isSame = (e: HistoryEntry): boolean => fileOf(e.url) === file;
    if (status === 'failed' && entries.some((e) => isSame(e) && e.status === 'success')) return;
    await saveHistory(appendEntry(entries.filter((e) => !isSame(e)), entry));
  });
  historyChain = run.catch(() => undefined);
  await run;
}
