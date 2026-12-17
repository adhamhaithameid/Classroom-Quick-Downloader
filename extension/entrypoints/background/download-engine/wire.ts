// filepath: extension/entrypoints/background/download-engine/wire.ts
/**
 * ============================================================================
 * DOWNLOAD ENGINE WIRING — the browser-facing half of the new engine
 * ============================================================================
 *
 * Builds the engine with real adapters and connects it to the worker:
 *   - the classic/new switch (settings key downloadEngine, classic default);
 *   - downloads.onChanged, the tick alarm and a short timer for the poll;
 *   - status to each asker: CQD_DOWNLOAD_STATUS to a tab, or the V2 bridge;
 *   - history, analytics, the download counter and the toolbar icon when a
 *     job ends, the same bookkeeping the classic settle does.
 *
 * Nothing here runs until startDownloadEngine is called from the background
 * entry, and nothing routes to the engine while the switch is on classic.
 */

import type { DownloadAsk, DownloadJob, EngineStatus, JobAsker } from '../../../src/contracts/download';
import type { BridgePort } from '../../../src/contracts/ports';
import type { DownloadStatus } from '../types';
import { createBrowserSave, type DownloadsApiLike } from '../../../src/adapters/download/browser-save';
import { createJobStore } from '../../../src/adapters/download/job-store';
import { createDownloadEngine, type DownloadEngine } from './engine';
import { fetchFailurePage } from './fetch-page';
import { validateDownloadUrl } from '../../../src/v2/decision/download-validator';
import { composeFailureMessage } from '../../../src/core/acquire/failure-copy';
import { delayForMs, DEFAULT_RETRY_POLICY } from '../../../src/retry/backoff';
import { loadSettings, watchSettings, type DownloadEngineChoice } from '../../../src/ui/settings/store';
import { getNamingTemplateSync } from '../name-template';
import { getQueueSnapshot } from '../queue';
import { mapStatusToOutcome } from '../bridge-download-service';
import { recordDownloadEvent } from '../../utils/analytics';
import { recordDownloadHistory } from '../../../src/history/history-store';
import { countCompletedDownload } from '../../../src/history/download-stats';
import { reportDownloadCount } from '../../utils/analytics/count-reporter';
import { recentDownloads } from '../state';
import { ignoreRejection } from '../../../src/shared/ignore-rejection';

export const ENGINE_TICK_ALARM = 'CQD_DOWNLOAD_ENGINE_TICK';
/** chrome.alarms will not fire sooner than this (Chrome 120+). */
const MIN_ALARM_DELAY_MS = 30_000;
const FAILED_FALLBACK = 'The download failed. Try again.';

let choice: DownloadEngineChoice | null = null;
let choiceLoad: Promise<DownloadEngineChoice> | null = null;

/** The switch if already read this worker life, else null. */
export function peekEngineChoice(): DownloadEngineChoice | null {
  return choice;
}

/** The classic/new switch, read once and then kept fresh by the watcher. */
export function getEngineChoice(): Promise<DownloadEngineChoice> {
  if (choice) return Promise.resolve(choice);
  choiceLoad ??= loadSettings()
    .then((settings) => (choice = settings.downloadEngine as DownloadEngineChoice))
    .catch(() => (choice = 'classic'));
  return choiceLoad;
}

export interface EngineWiring {
  engine: DownloadEngine;
  /** Live-job count for the toolbar spinner. */
  activeCount(): number;
}

export interface StartOptions {
  bridge: BridgePort;
  /** Toolbar flash on each end. */
  notifySettled(outcome: 'success' | 'fail'): void;
  /** Called whenever the set of live jobs changes. */
  onChange(): void;
}

function tabStatus(job: DownloadJob, status: EngineStatus): {
  status: DownloadStatus;
  userMessage?: string;
  errorCode?: string;
  progress?: { received: number; total: number };
} {
  switch (status.kind) {
    case 'queued':
      return { status: 'trying', userMessage: 'Waiting in queue…', errorCode: 'QUEUED' };
    case 'trying':
      return status.note === 'account'
        ? { status: 'trying', userMessage: 'Trying your other Google account…', errorCode: 'ACCOUNT_RETRY' }
        : { status: 'trying', userMessage: 'Retrying…', errorCode: 'TRANSIENT_RETRY' };
    case 'progress':
      return { status: 'progress', progress: { received: status.received, total: status.total } };
    case 'done':
      return { status: 'success' };
    case 'cancelled':
      return { status: 'cancelled' };
    case 'failed':
      return {
        status: 'error',
        userMessage: composeFailureMessage(job.errorCode) || FAILED_FALLBACK,
        errorCode: job.errorCode,
      };
  }
}

function report(bridge: BridgePort, job: DownloadJob, asker: JobAsker, status: EngineStatus): void {
  const mapped = tabStatus(job, status);
  if (asker.via === 'bridge') {
    // The V2 page bus hears only the end of a job.
    if (mapped.status === 'trying' || mapped.status === 'progress') return;
    bridge.respond(asker.requestId, mapStatusToOutcome(mapped.status, mapped.userMessage, mapped.errorCode));
    return;
  }
  if (asker.tabId == null) return;
  try {
    chrome.tabs.sendMessage(
      asker.tabId,
      {
        type: 'CQD_DOWNLOAD_STATUS',
        requestId: asker.requestId,
        status: mapped.status,
        errorCode: mapped.errorCode,
        userMessage: mapped.userMessage,
        ...(mapped.progress ? { progress: mapped.progress } : {}),
      },
      () => {
        void chrome.runtime.lastError;
      },
    );
  } catch {
    // Tab closed.
  }
}

function settle(job: DownloadJob, outcome: 'done' | 'failed' | 'cancelled', notify: StartOptions['notifySettled']): void {
  const ext = job.savedAs?.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase() || job.target.expectedExt || 'unknown';
  recordDownloadEvent({
    pageType: job.ask.pageType,
    engineMode: job.ask.engineMode,
    strategy: `new-${job.target.source}`,
    type: ext,
    status: outcome === 'done' ? 'success' : outcome === 'failed' ? 'fail' : 'cancelled',
    duration_ms: Date.now() - job.createdAt,
    bypass_used: false,
    retries: job.retries,
    ...(outcome === 'failed' && job.errorCode ? { error_type: job.errorCode } : {}),
  });
  if (outcome === 'cancelled') return;
  const historyRow = {
    requestId: job.ask.requestId,
    baseUrl: job.target.baseUrl,
    originalUrl: job.ask.url,
    fileMeta: { name: job.filename.split('/').pop(), ext },
    totalBytes: job.totalBytes,
  };
  void recordDownloadHistory(historyRow, outcome === 'done' ? 'success' : 'failed', job.errorCode);
  notify(outcome === 'done' ? 'success' : 'fail');
  if (outcome !== 'done') return;
  if (job.ask.name) recentDownloads.set(job.ask.name, Date.now());
  void countCompletedDownload(job.ask.requestId).then((result) => {
    if (!result.changed) return;
    if (result.crossed.length > 0 || result.stats.lifetimeCount % 100 === 0) {
      void reportDownloadCount({
        installId: result.stats.installId,
        lifetimeCount: result.stats.lifetimeCount,
      });
    }
  });
}

function storageArea() {
  const local = chrome.storage.local;
  return {
    get: (key: string) =>
      new Promise<Record<string, unknown>>((resolve) =>
        local.get(key, (items) => {
          void chrome.runtime.lastError;
          resolve(items ?? {});
        }),
      ),
    set: (items: Record<string, unknown>) =>
      new Promise<void>((resolve) =>
        local.set(items, () => {
          void chrome.runtime.lastError;
          resolve();
        }),
      ),
  };
}

/** Firefox/Zen containers need the cookies permission; ask the browser. */
function hasCookiesPermission(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      if (!chrome.permissions?.contains) {
        resolve(false);
        return;
      }
      chrome.permissions.contains({ permissions: ['cookies'] }, (granted) => {
        void chrome.runtime.lastError;
        resolve(!!granted);
      });
    } catch {
      resolve(false);
    }
  });
}

/** Build the engine and connect it to the worker's events. */
export async function startDownloadEngine(options: StartOptions): Promise<EngineWiring> {
  if (!chrome.downloads || !chrome.storage?.local) throw new Error('downloads API unavailable');
  const store = createJobStore(storageArea());
  const save = createBrowserSave({
    downloads: chrome.downloads as unknown as DownloadsApiLike,
    runtime: chrome.runtime,
    useContainers: await hasCookiesPermission(),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let counter = 0;

  const engine: DownloadEngine = createDownloadEngine({
    store,
    save,
    now: () => Date.now(),
    newId: () => `job-${Date.now().toString(36)}-${(counter += 1)}`,
    template: getNamingTemplateSync,
    isAllowedUrl: (url) => validateDownloadUrl(url).valid,
    fetchPage: fetchFailurePage,
    retryDelay: (n) => delayForMs(n, DEFAULT_RETRY_POLICY),
    isPaused: () => getQueueSnapshot().paused,
    report: (job, asker, status) => report(options.bridge, job, asker, status),
    onSettled: (job, outcome) => settle(job, outcome, options.notifySettled),
    wake: (at) => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (at === undefined) {
        ignoreRejection(chrome.alarms?.clear?.(ENGINE_TICK_ALARM));
        return;
      }
      const delay = Math.max(0, at - Date.now());
      // A timer while the worker is awake, and an alarm in case it stops.
      timer = setTimeout(() => void engine.tick(), delay);
      ignoreRejection(
        chrome.alarms?.create?.(ENGINE_TICK_ALARM, { when: Date.now() + Math.max(delay, MIN_ALARM_DELAY_MS) }),
      );
    },
    onChange: options.onChange,
  });

  chrome.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm.name === ENGINE_TICK_ALARM) void engine.tick();
  });
  chrome.downloads.onChanged?.addListener((delta) => {
    void engine.onDownloadChanged(delta);
  });
  try {
    watchSettings((settings) => {
      choice = settings.downloadEngine as DownloadEngineChoice;
    });
  } catch {
    // No storage events: the switch is read again on the next worker start.
  }
  void engine.recover();

  return { engine, activeCount: () => engine.liveJobs().length };
}

/** Turn a CQD_DOWNLOAD message into an engine ask. */
export function askFromMessage(message: Record<string, unknown>, sender: chrome.runtime.MessageSender): DownloadAsk | null {
  const url = typeof message.url === 'string' ? message.url : '';
  if (!url) return null;
  const meta = (message.fileMeta ?? {}) as Record<string, unknown>;
  const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);
  const tab = sender.tab as (chrome.tabs.Tab & { cookieStoreId?: string }) | undefined;
  return {
    requestId: text(message.requestId) ?? `req-${Date.now()}`,
    url,
    name: text(meta.name),
    ext: text(meta.ext),
    kind: text(meta.kind),
    course: text(meta.courseTitle),
    tabId: tab?.id,
    cookieStoreId: tab?.cookieStoreId,
    via: 'message',
    pageType: text(message.pageType),
    engineMode: text(message.engineMode),
  };
}

/** Turn a bridge request (V2 page bus) into an engine ask. */
export function askFromBridge(
  requestId: string,
  payload: unknown,
  origin: { tabId?: number; cookieStoreId?: string } | undefined,
): DownloadAsk | null {
  const file = (payload as { file?: Record<string, unknown> } | undefined)?.file;
  const url = typeof file?.url === 'string' ? file.url : '';
  if (!url) return null;
  const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);
  return {
    requestId,
    url,
    name: text(file?.name),
    ext: text(file?.ext),
    kind: text(file?.kind),
    course: text(file?.course),
    tabId: origin?.tabId,
    cookieStoreId: origin?.cookieStoreId,
    via: 'bridge',
  };
}
