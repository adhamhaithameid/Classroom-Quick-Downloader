// filepath: extension/entrypoints/background/download-engine/wire.ts
/**
 * ============================================================================
 * DOWNLOAD ENGINE WIRING — the browser-facing half of the new engine
 * ============================================================================
 *
 * Builds the engine with real adapters and connects it to the worker:
 *   - which engine saves: V4 always this one, older modes by the classic/new
 *     switch (settings key downloadEngine, classic default);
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
import { createBrowserSave, type DownloadsApiLike } from '../../../src/adapters/download/browser-save';
import { createJobStore } from '../../../src/adapters/download/job-store';
import { createAndroidDownloads, isAndroid } from '../android-downloads';
import { createDownloadEngine, type DownloadDelta, type DownloadEngine } from './engine';
import { fetchFailurePage } from './fetch-page';
import { validateDownloadUrl } from '../../../src/v2/decision/download-validator';
import { settlePlan, statusDelivery, type SettleOutcome } from './status';
import { DEFAULT_SLOTS } from '../../../src/core/acquire/schedule';
import { delayForMs, DEFAULT_RETRY_POLICY } from '../../../src/retry/backoff';
import { ARCHIVED_ENGINES_RUN, profileOf, resolveStoredMode } from '../../../src/engines/engine-profile';
import { MODE_STORAGE_KEY } from '../../../src/engines/engine-mode-key';
import { loadSettings, type DownloadEngineChoice } from '../../../src/ui/settings/store';
import { cachedSettings, settingsReady } from '../name-template';
import { getQueueSnapshot } from '../queue';
import { mapStatusToOutcome } from '../bridge-download-service';
import { recordDownloadEvent } from '../../utils/analytics';
import { recordDownloadHistory } from '../../../src/history/history-store';
import { countCompletedDownload } from '../../../src/history/download-stats';
import { reportDownloadCount } from '../../utils/analytics/count-reporter';
import { reportProblem } from '../../../src/problems/report-problem';
import { ignoreRejection } from '../../../src/shared/ignore-rejection';

export const ENGINE_TICK_ALARM = 'CQD_DOWNLOAD_ENGINE_TICK';
/** chrome.alarms will not fire sooner than this (Chrome 120+). */
const MIN_ALARM_DELAY_MS = 30_000;

let choice: DownloadEngineChoice | null = null;
let choiceLoad: Promise<DownloadEngineChoice> | null = null;

/** The switch if already read this worker life, else null. */
export function peekEngineChoice(): DownloadEngineChoice | null {
  return choice;
}

/** The classic/new switch, read once and then kept fresh by the watcher. */
export function getEngineChoice(): Promise<DownloadEngineChoice> {
  if (choice) return Promise.resolve(choice);
  choiceLoad ??= readChoice()
    .then((read) => (choice = read))
    .catch(() => (choice = 'classic'));
  return choiceLoad;
}

/**
 * V4 is one engine from page to disk, so its saves always use the new engine.
 * The older page engines follow the classic/new switch in Options.
 */
async function readChoice(): Promise<DownloadEngineChoice> {
  if (!ARCHIVED_ENGINES_RUN) return 'new';
  const stored = await chrome.storage.local.get(MODE_STORAGE_KEY);
  if (profileOf(resolveStoredMode(stored?.[MODE_STORAGE_KEY])).save === 'new') return 'new';
  return (await loadSettings()).downloadEngine as DownloadEngineChoice;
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
  /**
   * Called with the wiring before recover() runs, so a job saved by an
   * earlier worker can start without the caller missing its naming hook.
   */
  onReady?(wiring: EngineWiring): void;
}

function report(bridge: BridgePort, job: DownloadJob, asker: JobAsker, status: EngineStatus): void {
  const delivery = statusDelivery(job, asker, status);
  if (!delivery) return;
  if (delivery.via === 'bridge') {
    const mapped = delivery.status;
    bridge.respond(delivery.requestId, mapStatusToOutcome(mapped.status, mapped.userMessage, mapped.errorCode));
    return;
  }
  try {
    chrome.tabs.sendMessage(delivery.tabId, delivery.message, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // Tab closed.
  }
}

function countDownload(requestId: string): void {
  void countCompletedDownload(requestId).then((result) => {
    if (!result.changed) return;
    if (result.crossed.length > 0 || result.stats.lifetimeCount % 100 === 0) {
      void reportDownloadCount({ installId: result.stats.installId, lifetimeCount: result.stats.lifetimeCount });
    }
  });
}

function settle(job: DownloadJob, outcome: SettleOutcome, notify: StartOptions['notifySettled']): void {
  const now = Date.now();
  const plan = settlePlan(job, outcome, now);
  recordDownloadEvent(plan.event);
  if (plan.history) void recordDownloadHistory(plan.history.row, plan.history.status, plan.history.errorCode);
  if (plan.notify) notify(plan.notify);
  if (plan.count) countDownload(job.ask.requestId);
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
      new Promise<void>((resolve, reject) =>
        local.set(items, () => {
          // A failed write must be known: the engine never restarts a saved
          // job when it cannot record that restart.
          const error = chrome.runtime.lastError;
          if (error) reject(new Error(error.message));
          else resolve();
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

/**
 * Read the cookies permission now and again whenever it is granted or
 * removed (Options asks for it after start-up, issue #1005).
 */
async function watchCookiesPermission(): Promise<() => boolean> {
  let granted = await hasCookiesPermission();
  const recheck = (): void => {
    void hasCookiesPermission().then((value) => (granted = value));
  };
  try {
    chrome.permissions?.onAdded?.addListener(recheck);
    chrome.permissions?.onRemoved?.addListener(recheck);
  } catch {
    // No permission events: the value is read again on the next worker start.
  }
  return () => granted;
}

/** Build the engine and connect it to the worker's events. */
export async function startDownloadEngine(options: StartOptions): Promise<EngineWiring> {
  if (!chrome.downloads || !chrome.storage?.local) throw new Error('downloads API unavailable');
  await settingsReady();
  const own = (await isAndroid()) ? createAndroidDownloads() : null;
  const store = createJobStore(storageArea());
  const save = createBrowserSave({
    downloads: own ?? (chrome.downloads as unknown as DownloadsApiLike),
    runtime: chrome.runtime,
    useContainers: await watchCookiesPermission(),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let counter = 0;

  const engine: DownloadEngine = createDownloadEngine({
    store,
    save,
    now: () => Date.now(),
    newId: () => `job-${Date.now().toString(36)}-${(counter += 1)}`,
    template: () => cachedSettings().namingTemplate,
    folder: () => cachedSettings().downloadFolder,
    asPdf: () => cachedSettings().googleFileFormat === 'pdf',
    slots: () => Number(cachedSettings().filesAtOnce) || DEFAULT_SLOTS,
    isAllowedUrl: (url) => validateDownloadUrl(url).valid,
    fetchPage: fetchFailurePage,
    retryDelay: (n) => delayForMs(n, DEFAULT_RETRY_POLICY),
    isPaused: () => getQueueSnapshot().paused,
    report: (job, asker, status) => report(options.bridge, job, asker, status),
    onSettled: (job, outcome) => settle(job, outcome, options.notifySettled),
    onRefused: (why) => reportProblem('download.refused', { name: why }),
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
  const onChanged = (delta: DownloadDelta): void => void engine.onDownloadChanged(delta);
  if (own) own.onChanged.addListener(onChanged);
  else chrome.downloads.onChanged?.addListener(onChanged);
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !(MODE_STORAGE_KEY in changes || 'downloadEngine' in changes)) return;
      void readChoice().then((read) => (choice = read));
    });
  } catch {
    // No storage events: the switch is read again on the next worker start.
  }
  const wiring: EngineWiring = { engine, activeCount: () => engine.liveJobs().length };
  // Hand over the engine first: recover() may start a saved job at once, and
  // the naming hook must find the engine when that download is announced.
  options.onReady?.(wiring);
  void engine.recover();

  return wiring;
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

interface AskFields {
  requestId: string;
  url: unknown;
  name?: unknown;
  ext?: unknown;
  kind?: unknown;
  course?: unknown;
  post?: unknown;
  topic?: unknown;
}

/** The one place a request becomes an ask: no URL, no ask. */
function askFromFields(
  fields: AskFields,
  origin: { tabId?: number; cookieStoreId?: string } | undefined,
  rest: Pick<DownloadAsk, 'via' | 'pageType' | 'engineMode'>,
): DownloadAsk | null {
  const url = typeof fields.url === 'string' ? fields.url : '';
  if (!url) return null;
  return {
    requestId: fields.requestId,
    url,
    name: text(fields.name),
    ext: text(fields.ext),
    kind: text(fields.kind),
    course: text(fields.course),
    post: text(fields.post),
    topic: text(fields.topic),
    tabId: origin?.tabId,
    cookieStoreId: origin?.cookieStoreId,
    ...rest,
  };
}

/** Turn a CQD_DOWNLOAD message into an engine ask. */
export function askFromMessage(message: Record<string, unknown>, sender: chrome.runtime.MessageSender): DownloadAsk | null {
  const meta = (message.fileMeta ?? {}) as Record<string, unknown>;
  const tab = sender.tab as (chrome.tabs.Tab & { cookieStoreId?: string }) | undefined;
  return askFromFields(
    {
      requestId: text(message.requestId) ?? `req-${Date.now()}`,
      url: message.url,
      name: meta.name,
      ext: meta.ext,
      kind: meta.kind,
      course: meta.courseTitle,
    },
    { tabId: tab?.id, cookieStoreId: tab?.cookieStoreId },
    { via: 'message', pageType: text(message.pageType), engineMode: text(message.engineMode) },
  );
}

/** Turn a bridge request (V2 page bus) into an engine ask. */
export function askFromBridge(
  requestId: string,
  payload: unknown,
  origin: { tabId?: number; cookieStoreId?: string } | undefined,
): DownloadAsk | null {
  const file = ((payload as { file?: Record<string, unknown> } | undefined)?.file ?? {}) as Record<string, unknown>;
  return askFromFields(
    { requestId, url: file.url, name: file.name, ext: file.ext, kind: file.kind, course: file.course, post: file.post, topic: file.topic },
    origin,
    { via: 'bridge' },
  );
}
