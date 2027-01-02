// filepath: extension/entrypoints/background/index.ts
/**
 * Main background script entry point.
 * Wires together all modules and sets up Chrome API listeners.
 *
 * This is the unified background script that works across browsers.
 * The download flow is tab-free: Drive downloads target the usercontent
 * byte-serving endpoint natively on every browser; browser differences are
 * limited to the filename hooks (onDeterminingFilename vs onCreated).
 */

import { resolveTarget } from '../../src/core/acquire/resolve-target';
import { PAGE_WORDS, pickPageWords } from '../../src/ui/page-words';
import { findWords } from '../../src/ui/words';
import {
  pendingByRequestId,
  pendingByUrl,
  bindDownloadId,
  unbindDownloadId,
  getPendingByRequestId,
  getPendingByDownloadId,
  getUnclaimedPendingByUrl,
  setPendingExpiredHook,
  setRegistryListener,
  isRegistered,
  rearmDeadline,
  hasBoundDownloads,
  cancelledByUs,
  CLEANUP_INTERVAL_MS,
  IS_FIREFOX,
} from './state';
import { createStoragePersistence, reconcilePersistedJobs } from './job-persistence';
import {
  queueSettled,
  queueRecoverActive,
  getQueueSnapshot,
  setQueuePaused,
  setQueueListener,
  addQueueListener,
} from './queue';
import { QUEUE_PORT_NAME, type QueueView } from '../../src/ui/popup/queue-port';
import { createIconAnimationController } from './icon-animation';
import { missingAccess } from '../../src/permissions/missing';
import { createUpdateDotController, ensureUpdateCheckAlarm } from './update-dot';
import { createIconUpdaters, isClassroomUrl, setActionIcon, GRAY_ICON_PATHS } from './icon-manager';
import { extractDriveFileId } from './auth-utils';
import { loadEngineBase } from '../../src/engines/engine-base';
import { getFilenameExt, buildUrlWithAuthUser } from './url-helpers';
import { sanitizeFileName } from '../../src/core/name/sanitize';
import { loadSettings, watchSettings, type Settings } from '../../src/ui/settings/store';
import { cachedSettings, settingsReady, resolveDownloadFilename, startNameTemplateWatcher } from './name-template';
import { cleanup, cleanupOrphanedPendingDownloads } from './cleanup';
import { createProgressPoller, isTruncatedDownload } from './progress-poll';
import { ensureAnalyticsAlarm } from './analytics-alarm';
import { sendStatusToTab } from './message-sender';
import { discardDownload } from './discard-download';
import { installClassZip, zipNameFor } from './class-zip';
import {
  handleDownloadRequest,
  handleStartTimeout,
  startNextDriveAttempt,
  startSingleAttempt,
  startDownloadWithTimeout,
  restartPending,
  eventContextFor,
} from './download-handler';
import { Analytics, recordDownloadEvent } from '../utils/analytics';
import { installProblemLog } from './problem-log';
import { reportProblem } from '../../src/problems/report-problem';
import { buildUninstallUrl } from '../utils/analytics/flush';
import { loadStats } from '../utils/analytics/storage';
import { downloadSuccessCount } from '../utils/analytics/download-counts';
import { createWorkerRuntimeBridge } from '../../src/adapters/bridge/runtime-bridge';
import { hasDeterminingFilename } from '../../src/adapters/download/browser-save';
import { startBridgeDownloadService } from './bridge-download-service';
import {
  askFromBridge,
  askFromMessage,
  getEngineChoice,
  peekEngineChoice,
  startDownloadEngine,
  type EngineWiring,
} from './download-engine/wire';
import { bridgeRefusal, clickReply, routeToEngine, staysClassic, type EngineRoute } from './download-engine/route';
import { handleApiTokenRequest } from './api-token';
import { EXTENSION_PAGE_ONLY_MESSAGES, isExtensionPageSender } from './sender-guard';
import { UNINSTALL_SITE_URL } from '../utils/analytics/constants';
import { isUsageStatsAllowed, USAGE_STATS_ANSWERED_KEY, USAGE_STATS_SETTING_KEY } from '../../src/privacy/usage-stats-consent';
import { t } from '../content/i18n';
import { adoptV4Once } from '../../src/engines/adopt-v4';
import { canRetry, delayForMs, DEFAULT_RETRY_POLICY } from '../../src/retry/backoff';
import { composeFailureMessage, isTransientInterrupt } from '../../src/core/acquire/failure-copy';
import {
  recordDownloadHistory,
  getHistory as getHistoryEntries,
  clearHistory as clearHistoryEntries,
  searchEntries,
} from '../../src/history/history-store';
import {
  countCompletedDownload,
  clearMilestonePending,
  claimMilestonePending,
  ensureDownloadStatsSeeded,
  setLegacyLifetimeCountProvider,
  CQD_STATS_CLAIM_CELEBRATION,
} from '../../src/history/download-stats';
import { reportDownloadCount, reportLifetimeCountIfDue } from '../utils/analytics/count-reporter';
import { ignoreRejection } from '../../src/shared/ignore-rejection';
import { runStartupEntitlementCheck } from './entitlement';
import {
  STUDENT_WORK_RESOLVE_PUBLISH_TYPE,
  STUDENT_WORK_RESOLVE_RELAY_TYPE,
} from '../../src/student_work/constants';
import { isStudentWorkViewerPath } from '../../src/student_work/url-classifier';

// =====================================================
// MAIN ENTRYPOINT
// =====================================================

function detectRuntimeBrowser(): 'chrome' | 'firefox' | 'edge' {
  if (IS_FIREFOX) return 'firefox';
  if (typeof navigator !== 'undefined' && /Edg\//i.test(navigator.userAgent)) {
    return 'edge';
  }
  return 'chrome';
}

/**
 * W3: the uninstall URL now carries compact download totals (d/a) alongside
 * source/browser/version, so they survive uninstall via the website's
 * uninstall page. The totals are usage data: none when the user said no.
 * URL assembly (including the 500-char cap that drops d/a
 * first) lives in the pure buildUninstallUrl; this stays a thin chrome caller.
 */
async function initializeUninstallUrl(): Promise<void> {
  const setUninstallURL = chrome?.runtime?.setUninstallURL;
  if (typeof setUninstallURL !== 'function') return;

  try {
    const extensionVersion = chrome.runtime?.getManifest?.().version || 'unknown';
    const stats = (await isUsageStatsAllowed()) ? await loadStats() : undefined;
    const uninstallUrl = buildUninstallUrl(UNINSTALL_SITE_URL, {
      source: 'extension',
      browser: detectRuntimeBrowser(),
      version: extensionVersion,
      stats: stats ? { total: stats.total, attempts: stats.attempts } : null,
    });

    setUninstallURL(uninstallUrl, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // Ignore uninstall URL initialization failures in unsupported runtimes.
  }
}

interface StudentWorkResolveResultPayload {
  type: 'CQD_SW_RESOLVE_RESULT';
  requestId: string;
  ok: boolean;
  resolvedUrl?: string;
  reason?: string;
  source?: string;
}

interface StudentWorkResolvePublishMessage {
  type: typeof STUDENT_WORK_RESOLVE_PUBLISH_TYPE;
  payload: StudentWorkResolveResultPayload;
}

/** Only the viewer of a student file may answer a resolve request. */
function isStudentWorkViewerUrl(url: string): boolean {
  try {
    const { origin, pathname } = new URL(url);
    return origin === 'https://classroom.google.com' && isStudentWorkViewerPath(pathname);
  } catch {
    return false;
  }
}

function isStudentWorkResolvePublishMessage(value: unknown): value is StudentWorkResolvePublishMessage {
  if (!value || typeof value !== 'object') return false;
  const msg = value as Record<string, unknown>;
  if (msg.type !== STUDENT_WORK_RESOLVE_PUBLISH_TYPE) return false;
  if (!msg.payload || typeof msg.payload !== 'object') return false;

  const payload = msg.payload as Record<string, unknown>;
  if (payload.type !== 'CQD_SW_RESOLVE_RESULT') return false;
  if (typeof payload.requestId !== 'string') return false;
  if (typeof payload.ok !== 'boolean') return false;
  if (payload.resolvedUrl != null && typeof payload.resolvedUrl !== 'string') return false;
  if (payload.reason != null && typeof payload.reason !== 'string') return false;
  if (payload.source != null && typeof payload.source !== 'string') return false;
  return true;
}

export default defineBackground(() => {
  // 82gr: load the persisted engineBase flag first (never rejects).
  void loadEngineBase();
  // Initialize analytics alarms
  ensureAnalyticsAlarm();
  // Levels + confetti must start from the real history, not from zero: a
  // missing stats record (first wake after updating from pre-1.9.0) is
  // seeded from the legacy analytics success counter. Runs on every wake;
  // a valid record makes it a no-op read.
  // downloadSuccessCount leaves out router decisions and entitlement checks,
  // which older versions counted as successful downloads.
  setLegacyLifetimeCountProvider(async () => downloadSuccessCount(await loadStats()));
  void ensureDownloadStatsSeeded().catch(() => undefined);
  // Entitlement check (0h4d.2.3): cache-first and offline-tolerant; a
  // locked state never disables a free feature — it only flips isPro().
  void runStartupEntitlementCheck();
  // Naming templates (0h4d.3.1): keep the settings cache warm so the
  // onDeterminingFilename listener can suggest synchronously.
  startNameTemplateWatcher();
  // Keep and report what goes wrong, without user content (docs/ERROR_REPORTS.md).
  installProblemLog();
  // Free model: no remote-config fetch. /config dominated the Worker's API
  // traffic (~95%) and exhausted its free-plan quota daily. Re-introduce
  // refreshRemoteAnalyticsConfig() behind a Pro entitlement gate.
  // Startup catch-up: the flush decision gates everything, so this is safe and
  // idempotent (no-op unless a trigger is due, e.g. weekly slot catch-up).
  // W3: once the flush resolves, rebuild the uninstall URL so it carries the
  // post-flush local stats (last setUninstallURL call wins).
  Analytics.flush()
    .then(() => initializeUninstallUrl())
    .catch(() => {});
  void initializeUninstallUrl();
  // The browser keeps the address: rebuild it at once when the user says no.
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && (USAGE_STATS_SETTING_KEY in changes || USAGE_STATS_ANSWERED_KEY in changes)) void initializeUninstallUrl();
  });
  chrome.permissions?.onRemoved?.addListener(() => void initializeUninstallUrl());
  chrome.runtime.onInstalled?.addListener(() => {
    void adoptV4Once().catch(() => undefined);
    void initializeUninstallUrl();
  });

  // Memory leak prevention: periodic cleanup
  // Plan R3: queued requests are never swept, and an expired request
  // settles with a TIMEOUT status, so its page button never stays loading.
  const sweepOrphans = (): void =>
    cleanupOrphanedPendingDownloads({
      isWaiting: (requestId) =>
        getQueueSnapshot().entries.some((entry) => entry.requestId === requestId),
      onExpired: (pending) => expirePending(pending),
    });
  setInterval(sweepOrphans, CLEANUP_INTERVAL_MS);
  setTimeout(sweepOrphans, 60 * 1000);

  // MV3 restarts wipe the in-memory registry; mirror it into storage and
  // reconcile persisted job records on every worker boot (bead 0h4d.1.1).
  // The queue (0h4d.1.2) shares the single registry-listener slot: every
  // unregister (success/fail/cancel/TTL) frees its admission slot.
  const persistence = createStoragePersistence();
  setRegistryListener({
    onRegister: (pending) => persistence.onRegister?.(pending),
    onBind: (pending) => persistence.onBind?.(pending),
    onUnregister: (requestId) => {
      persistence.onUnregister?.(requestId);
      queueSettled(requestId);
    },
  });
  // D6: reconcile now settles what happened while the worker was dead —
  // downloads that completed are reported (status + history + stats), and
  // never-started (queued) records re-enter the queue instead of vanishing.
  void reconcilePersistedJobs({
    onRecovered: queueRecoverActive,
    onComplete: settleReconciledComplete,
    onRequeue: restartPending,
  }).catch((e) => reportProblem('background.reconcile', e));

  // Create icon update closures
  const { updateTabIcon, updateGlobalIcon } = createIconUpdaters();

  // Toolbar download animation (bead 08fg.1): spinner while the queue holds
  // active items, success/error flash on drain, fed by queue mutations,
  // terminal outcomes, and the global enable toggle.
  const iconAnimation = createIconAnimationController();
  // A "!" on the icon while the user took a site away.
  const showAccessAlert = (): void => void missingAccess().then((missing) => iconAnimation.setAlert(missing.length > 0));
  // At start only when something is missing. A grant wakes this worker and runs the listener.
  void missingAccess().then((missing) => missing.length > 0 && iconAnimation.setAlert(true));
  chrome.permissions?.onAdded?.addListener(showAccessAlert);
  chrome.permissions?.onRemoved?.addListener(showAccessAlert);
  // The spinner counts both engines' live downloads.
  let classicActive = 0;
  let newEngine: EngineWiring | null = null;
  const engineChangeListeners = new Set<() => void>();
  const refreshActiveCount = (): void =>
    iconAnimation.setActiveCount(classicActive + (newEngine?.activeCount() ?? 0));
  setQueueListener((qs) => {
    classicActive = qs.activeIds.length;
    refreshActiveCount();
  });

  // Update-available dot (bead 08fg.3): every update signal — live
  // /changelog check (12h-gated), browser-applied updates, and browser-
  // scheduled updates; dismissal rides the changelog seen map.
  const updateDot = createUpdateDotController();
  ensureUpdateCheckAlarm();
  chrome.alarms.onAlarm.addListener((alarm) => {
    void updateDot.onAlarm(alarm.name);
  });
  chrome.runtime.onInstalled.addListener((details) => {
    void updateDot.onInstalled({ reason: details.reason, previousVersion: details.previousVersion });
  });
  if (chrome.runtime.onUpdateAvailable) {
    chrome.runtime.onUpdateAvailable.addListener((details) => {
      void updateDot.onRuntimeUpdateAvailable(details?.version);
    });
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.cqd_changelog_seen_v1) {
      void updateDot.onStorageChanged('cqd_changelog_seen_v1');
    }
  });
  void updateDot.checkNow();
  // Per-install lifetime total, at most once a week (consent-gated).
  void reportLifetimeCountIfDue();

  // Initial extension state check
  const showIcon = ({ extensionEnabled, liveIconEnabled }: Settings): void => {
    iconAnimation.setEnabled(extensionEnabled && liveIconEnabled); // clears any frame override first
    updateGlobalIcon(extensionEnabled); // then the gray walk repaints from a clean state
  };
  void loadSettings().then(showIcon);

  // Listen for global toggle changes
  watchSettings((changed) => {
    if ('extensionEnabled' in changed || 'liveIconEnabled' in changed) void loadSettings().then(showIcon);
  });

  // Tab updates: switch icon based on URL
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'loading' || changeInfo.status === 'complete' || changeInfo.url) {
      updateTabIcon(tabId, tab.url);
    }
  });

  chrome.tabs.onActivated.addListener((activeInfo) => {
    chrome.tabs.get(activeInfo.tabId, (tab) => {
      updateTabIcon(activeInfo.tabId, tab.url);
    });
  });

  // -------------------------------------------------------
  // Message Listeners
  // -------------------------------------------------------

  // 0) Icon update from content scripts
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === 'CQD_UPDATE_ICON' && sender.tab?.id != null) {
      updateTabIcon(sender.tab.id, sender.tab.url);
      return false;
    }
  });

  // 0b) Student Work resolver bridge relay (runtime-authenticated, tab-scoped)
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (!isStudentWorkResolvePublishMessage(message)) return false;
    if (sender.tab?.id == null) return false;

    const senderUrl = sender.url || sender.tab.url || '';
    if (!isStudentWorkViewerUrl(senderUrl)) return false;

    try {
      chrome.tabs.sendMessage(sender.tab.id, {
        type: STUDENT_WORK_RESOLVE_RELAY_TYPE,
        payload: message.payload,
      }, () => { void chrome.runtime.lastError; });
    } catch {
      // Ignore send failures when tab/frame is gone.
    }
    return false;
  });

  /**
   * No-dead-ends: retry the SAME attempt (same URL, same account) once for
   * transient server/network failures. Used by the onChanged taxonomy.
   */
  function retrySameAttempt(pending: PendingDownloadLike): void {
    if (pending.isDrive) {
      const url =
        typeof pending.currentAuthUser === 'number'
          ? buildUrlWithAuthUser(pending.baseUrl, pending.currentAuthUser)
          : pending.baseUrl;
      // S2: same start-timeout contract as the primary attempt paths.
      startDownloadWithTimeout(
        url,
        pending,
        (downloadId, hadError) => {
          if (hadError || downloadId == null) {
            sendStatusToTab(pending, 'error', t('downloadInterrupted'), 'RETRY_START_FAIL');
            cleanup(pending);
            return;
          }
          bindDownloadId(pending, downloadId);
        },
        () => handleStartTimeout(pending),
      );
    } else {
      startSingleAttempt(pending);
    }
  }

  /**
   * Stall deadline: a pending that never settles must not leave the user's
   * button in "trying" until the silent TTL reap. The registry fires this
   * hook after PENDING_DEADLINE_MS.
   */
  function expirePending(pending: PendingDownloadLike): void {
    if (pending.currentDownloadId != null) {
      discardDownload(pending.currentDownloadId);
    }
    sendStatusToTab(pending, 'error', 'This download timed out. Try again.', 'TIMEOUT');
    cleanup(pending);
  }
  setPendingExpiredHook(expirePending);

  /**
   * A forbidden-family failure (403/HTML response) for a Drive pending:
   * cycle to the next signed-in account. Failure reasons are indistinguishable
   * across accounts — a later account may hold access even when earlier ones
   * got 403s — so the sweep always runs to its 10-account bound (invisible to
   * the user, a few seconds) before the honest terminal. Finalized pendings
   * (success already reported) are never resurrected.
   */
  function handleForbiddenFailure(pending: PendingDownloadLike): void {
    if (pending.finalized) return;
    if (!pending.htmlSeen) {
      pending.htmlSeen = true;
      sendStatusToTab(pending, 'trying', 'Trying your other Google accounts…', 'AUTH_LOOP');
    }
    startNextDriveAttempt(pending);
  }

  /**
   * The response is an HTML page, not the file. Cancel and erase the
   * download (R10: no "Canceled" row stays behind), then fail honestly.
   * Drive: an HTML response is a forbidden/interstitial page, a
   * forbidden-family failure. Zero-tab contract: no bypass tab; retry under
   * the next signed-in account until the sweep exhausts. Non-Drive (sign-in
   * page, error page): never save garbage.
   */
  function handleHtmlResponse(pending: PendingDownloadLike, downloadId: number): void {
    cancelledByUs.add(downloadId);
    discardDownload(downloadId, () => {
      unbindDownloadId(downloadId);
      if (pending.isDrive) {
        handleForbiddenFailure(pending);
      } else {
        sendStatusToTab(
          pending,
          'error',
          'This link requires signing in — open it in a browser tab and try again.',
          'HTML_RESPONSE',
        );
        cleanup(pending, downloadId);
      }
    });
  }

  /**
   * 0h4d.1.5: the finished file's byte count does not match its declared
   * size — a truncated download. Erase already handled by the caller; retry
   * within the backoff policy (same engine as transient interrupts), then
   * settle honestly. detail 'SIZE_MISMATCH' rides the machine's
   * transient-failed class, so pure and production agree by construction.
   */
  function handleSizeMismatch(pending: PendingDownloadLike): void {
    if (pending.finalized) return;
    if (canRetry(DEFAULT_RETRY_POLICY, pending.retryCount ?? 0)) {
      pending.retryCount = (pending.retryCount ?? 0) + 1;
      const delay = delayForMs(pending.retryCount, DEFAULT_RETRY_POLICY);
      sendStatusToTab(pending, 'trying', 'The file arrived incomplete — retrying…', 'SIZE_RETRY');
      setTimeout(() => {
        if (!isRegistered(pending.requestId) || pending.finalized) return;
        retrySameAttempt(pending);
      }, delay);
      return;
    }
    recordDownloadEvent({
      ...eventContextFor(pending),
      type: pending.finalExtension || pending.fileMeta?.ext || 'unknown',
      status: 'fail',
      duration_ms: Date.now() - pending.startTime,
      bypass_used: false,
      retries: pending.retryCount ?? 0,
      error_type: 'SIZE_MISMATCH',
    });
    void recordDownloadHistory(pending, 'failed', 'SIZE_MISMATCH');
    iconAnimation.notifySettled('fail');
    sendStatusToTab(
      pending,
      'error',
      'The download arrived incomplete and retrying did not fix it. Try again.',
      'SIZE_MISMATCH',
    );
    cleanup(pending);
  }

  type PendingDownloadLike = NonNullable<ReturnType<typeof getPendingByDownloadId>>;

  /**
   * D6: the one success settle, shared by the onChanged 'complete' path and
   * the restart reconcile. One body means analytics, history, stats, the
   * status message, and cleanup can never drift between the two entries.
   */
  function settleSuccess(pending: PendingDownloadLike, finalFilename?: string, downloadId?: number): void {
    const duration = Date.now() - pending.startTime;
    const ext =
      pending.finalExtension ||
      (finalFilename ? getFilenameExt(finalFilename) : undefined) ||
      pending.fileMeta?.ext ||
      'unknown';
    sendStatusToTab(pending, 'success');
    recordDownloadEvent({
      ...eventContextFor(pending),
      type: ext,
      status: 'success',
      duration_ms: duration,
      bypass_used: false,
      retries: pending.retryCount ?? 0,
    });
    // 0h4d.1.6: one history row per terminal settle.
    void recordDownloadHistory(pending, 'success');
    iconAnimation.notifySettled('success');
    // 1.9.0 confetti: one lifetime increment per download id (idempotent,
    // restart-safe); milestone detection rides the same transaction.
    void countCompletedDownload(pending.requestId).then((settle) => {
      if (!settle.changed) return;
      // Count reporting: milestone crossings plus a cheap every-100 drift
      // beacon (consent-gated in sendCountReport).
      if (settle.crossed.length > 0 || settle.stats.lifetimeCount % 100 === 0) {
        void reportDownloadCount({
          installId: settle.stats.installId,
          lifetimeCount: settle.stats.lifetimeCount,
        });
      }
    });
    cleanup(pending, downloadId);
  }

  /**
   * D6: reconcile host for a download that completed while the worker was
   * dead. The finalized guard is the double-settle fuse: if the completion
   * event path already reported success, this is a no-op.
   */
  function settleReconciledComplete(pending: PendingDownloadLike): void {
    if (pending.finalized) return;
    settleSuccess(pending, pending.finalExtension);
  }

  // 0) Bridge download service (S6/G2): serves CQD_BRIDGE_REQUEST messages
  //    from the page bus over the worker runtime bridge. Inert until the page
  //    side sends one; the legacy message flow is untouched.
  // New download engine (classic/new switch in settings, classic by
  // default). It is built at every start so jobs from a worker that stopped
  // mid-download finish; asks reach it only while the switch is on new.
  void getEngineChoice();
  const workerBridge = createWorkerRuntimeBridge();
  const engineReady = startDownloadEngine({
    bridge: workerBridge,
    notifySettled: (outcome) => iconAnimation.notifySettled(outcome),
    onChange: () => {
      refreshActiveCount();
      for (const listener of engineChangeListeners) listener();
    },
    // Set before the engine recovers saved jobs, so the naming hook below
    // never misses a download it started.
    onReady: (wiring) => {
      newEngine = wiring;
      addQueueListener(() => void wiring.engine.tick());
    },
  })
    // No downloads API (tests, exotic hosts): every ask stays classic.
    .catch(() => null);
  const engineRoute: EngineRoute = { choice: getEngineChoice, ready: engineReady };
  startBridgeDownloadService(workerBridge, {
    route: async (request) => {
      const routed = await routeToEngine(engineRoute, () =>
        askFromBridge(request.requestId, request.payload, request.origin),
      );
      if (!routed) return false;
      const refusal = bridgeRefusal(routed.result);
      if (refusal) workerBridge.respond(request.requestId, refusal);
      return true;
    },
  });

  // 1) onDeterminingFilename: registered by feature test, not by user agent,
  // so any browser with the hook gives the new engine its naming step.
  if (hasDeterminingFilename(chrome.downloads)) {
    chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
      // New engine downloads: the name was set before the start; only an
      // extension from the response type may still be added.
      const engineName = newEngine?.engine.nameFor(item) ?? zipNameFor(item);
      if (engineName) {
        suggest({ filename: engineName, conflictAction: 'uniquify' });
        return;
      }
      // The classic engine names Firefox downloads in onCreated (below):
      // leave its Firefox path as it was.
      if (IS_FIREFOX) {
        suggest();
        return;
      }
      let pending = getPendingByDownloadId(item.id);
      if (!pending) {
        pending = getUnclaimedPendingByUrl(item.url) ?? getUnclaimedPendingByUrl(item.finalUrl || item.url);
        if (pending) {
          bindDownloadId(pending, item.id);
        }
      }
      if (!pending) {
        suggest();
        return;
      }
      // ADR-0010: the filename handshake is transfer activity.
      rearmDeadline(pending);

      const actualMime = (item.mime || '').toLowerCase();
      const actualExt = getFilenameExt(item.filename);
      if (actualExt) pending.finalExtension = actualExt;

      const expectedKind = pending.fileMeta?.kind;
      const expectedExt = pending.fileMeta?.ext?.toLowerCase();
      const looksLikeHtml =
        actualMime.includes('html') || actualExt === 'html' || actualExt === 'htm';
      const userWantedHtml =
        expectedKind === 'html' || expectedExt === 'html' || expectedExt === 'htm';

      if (looksLikeHtml && !userWantedHtml) {
        handleHtmlResponse(pending, item.id);
        return;
      }

      // D1 honesty fix: the filename handshake means only that response
      // headers arrived — bytes are NOT on disk. Success is reported once,
      // by the onChanged 'complete' path after item verification, exactly
      // like the Firefox onCreated correlation path. A mid-transfer failure
      // then reaches the transient-retry taxonomy instead of vanishing
      // behind a premature 'success'.
      // Survey #821: a Classroom title without an extension used to land on
      // disk without one. Compose with the wire-known extension or the
      // response MIME before suggesting. D8: with no title (history
      // re-download), the browser's own suggested name is the honest stem —
      // sanitized at the same S1 boundary as page-supplied names.
      // 0h4d.3.1: the flat base name stays byte-identical; an active
      // template only adds the folder shape around it. Template-off users
      // (the default, and every free user until they pick one) see zero
      // change.
      suggest({
        filename: resolveDownloadFilename(
          {
            name: pending.fileMeta?.name,
            ext: pending.fileMeta?.ext,
            finalExtension: pending.finalExtension,
            courseTitle: pending.fileMeta?.courseTitle,
            kind: pending.fileMeta?.kind,
          },
          { fallbackName: item.filename ? sanitizeFileName(item.filename) : undefined, mime: actualMime },
        ),
        conflictAction: 'uniquify',
      });
    });
  }

  // 2) onCreated (Firefox)
  if (IS_FIREFOX && chrome.downloads && chrome.downloads.onCreated) {
    chrome.downloads.onCreated.addListener((item) => {
      let pending = getPendingByDownloadId(item.id);

      if (!pending && item.url) {
        const downloadFileId = extractDriveFileId(item.url);
        if (downloadFileId) {
          // Check URL map (each URL may have multiple pending downloads)
          if (!pending) {
            outer: for (const [url, bucket] of pendingByUrl.entries()) {
              const urlFileId = extractDriveFileId(url);
              for (const p of bucket) {
                const pendingFileId =
                  urlFileId ||
                  extractDriveFileId(p.baseUrl) ||
                  extractDriveFileId(p.originalUrl);
                if (pendingFileId === downloadFileId) {
                  pending = p;
                  break outer;
                }
              }
            }
          }
          // Check request ID map
          if (!pending) {
            for (const [reqId, p] of pendingByRequestId.entries()) {
              const pendingFileId =
                extractDriveFileId(p.baseUrl) || extractDriveFileId(p.originalUrl);
              if (pendingFileId === downloadFileId) {
                pending = p;
                break;
              }
            }
          }
        }
        // Fallback: URL map exact match (prefer entry without a download ID yet)
        if (!pending) {
          pending = getUnclaimedPendingByUrl(item.url);
        }
      }

      if (!pending) return;

      // Firefox has no onDeterminingFilename: an HTML "download" is Drive's
      // interstitial or an error page, not the file. Cancel + erase it and
      // treat it as a forbidden-family failure (zero-tab contract).
      const mime = (item.mime || '').toLowerCase();
      const looksLikeHtml =
        mime.includes('html') ||
        getFilenameExt(item.filename) === 'html' ||
        getFilenameExt(item.filename) === 'htm';
      if (looksLikeHtml) {
        handleHtmlResponse(pending, item.id);
        return;
      }

      // Correlate only: success is reported by the onChanged 'complete'
      // event, like Chromium — a download that has merely STARTED is not a
      // download that finished (Firefox-honesty fix).
      bindDownloadId(pending, item.id);
      const ext = getFilenameExt(item.filename);
      if (ext) pending.finalExtension = ext;
    });
  }

  // 3) onChanged: settle + analytics
  const progressThrottle = new WeakMap<PendingDownloadLike, { at: number; pct: number }>();
  /** 0h4d.1.2: throttled byte-level progress relay (the pill renders it). */
  function relayProgress(pending: PendingDownloadLike, received: number): void {
    const total = pending.totalBytes ?? 0;
    if (total <= 0) return;
    const prev = progressThrottle.get(pending);
    const pct = received / total;
    const now = Date.now();
    if (!prev || (now - prev.at >= 500 && Math.abs(pct - prev.pct) >= 0.02) || pct >= 1) {
      progressThrottle.set(pending, { at: now, pct });
      sendStatusToTab(pending, 'progress', undefined, undefined, { received, total });
    }
  }

  // Plan R2: Chrome's onChanged does not report byte counts, so a large file
  // on a slow link looked silent and hit the stall deadline mid-transfer.
  // Poll the byte counters of tracked downloads while any are in flight.
  const progressPoller = createProgressPoller({
    search: (query, callback) => chrome.downloads.search(query, callback),
    findPending: (downloadId) => getPendingByDownloadId(downloadId),
    hasBound: () => hasBoundDownloads(),
    onActivity: (pending, received) => {
      rearmDeadline(pending);
      relayProgress(pending, received);
    },
  });
  progressPoller.start();

  /**
   * Plan R4: continue an interrupted download in place when the browser says
   * it can (keeps the bytes already received); otherwise start it again.
   * The download id stays bound while we ask, so its next deltas still find
   * this request.
   */
  function resumeOrRestart(pending: PendingDownloadLike, downloadId: number): void {
    const restart = (): void => {
      unbindDownloadId(downloadId);
      if (!isRegistered(pending.requestId) || pending.finalized) return;
      retrySameAttempt(pending);
    };
    try {
      chrome.downloads.search({ id: downloadId }, (items) => {
        const _ = chrome.runtime.lastError;
        const item = items?.[0] as { canResume?: boolean; state?: string } | undefined;
        if (!item?.canResume || item.state !== 'interrupted' || typeof chrome.downloads.resume !== 'function') {
          restart();
          return;
        }
        chrome.downloads.resume(downloadId, () => {
          if (chrome.runtime.lastError) restart();
          else rearmDeadline(pending);
        });
      });
    } catch {
      restart();
    }
  }

  chrome.downloads.onChanged.addListener((delta) => {
    const pending = getPendingByDownloadId(delta.id);
    if (!pending) return;
    // ADR-0010: any delta for a tracked download is transfer activity —
    // progress bytes, state transitions — so the stall clock restarts.
    rearmDeadline(pending);

    // 0h4d.1.2: byte-level progress relay (throttled; pill renders it).
    // bytesReceived rides every progress delta but is missing from the
    // installed DownloadDelta type — cast to the documented runtime shape.
    const received = (delta as { bytesReceived?: { current?: number } }).bytesReceived?.current;
    if (typeof received === 'number') {
      relayProgress(pending, received);
      return;
    }

    if (delta.state && delta.state.current === 'complete') {
      // No-dead-ends: verify what actually landed. Chromium does NOT always
      // fire onDeterminingFilename (a text/html response with no
      // Content-Disposition completes silently), so read the finished
      // DownloadItem: an HTML "download" of a Drive file is an error page —
      // erase it and walk the forbidden path instead of reporting a fake
      // success.
      const reportSuccess = (finalFilename?: string): void => {
        settleSuccess(pending, finalFilename, delta.id);
      };
      try {
        chrome.downloads.search({ id: delta.id }, (items) => {
          const _ = chrome.runtime.lastError;
          const item = items?.[0];
          const itemMime = (item?.mime || '').toLowerCase();
          if (pending.isDrive && !pending.finalized && itemMime.includes('html')) {
            cancelledByUs.add(delta.id);
            chrome.downloads.cancel(delta.id, () => {
              const _e = chrome.runtime.lastError;
              // #878 (oso5): erase drops the LIST entry only — the completed
              // HTML body stays on disk and accumulates as download(1..9)
              // junk. removeFile first (valid on completed downloads), then
              // erase the entry.
              chrome.downloads.removeFile(delta.id, () => {
                const _eRem = chrome.runtime.lastError;
                chrome.downloads.erase({ id: delta.id }, () => {
                  const _e2 = chrome.runtime.lastError;
                });
              });
              unbindDownloadId(delta.id);
              handleForbiddenFailure(pending);
            });
            return;
          }
          // 0h4d.1.5: never report a truncated file as success. A known
          // declared size with a short byte count erases the partial and
          // retries within the policy; unknown size (0) skips honestly.
          if (!pending.finalized && isTruncatedDownload(item)) {
            cancelledByUs.add(delta.id);
            chrome.downloads.cancel(delta.id, () => {
              const _e3 = chrome.runtime.lastError;
              // #878 (oso5): same disk hygiene as the HTML path — the
              // truncated partial must leave the disk, not only the list.
              chrome.downloads.removeFile(delta.id, () => {
                const _eRem = chrome.runtime.lastError;
                chrome.downloads.erase({ id: delta.id }, () => {
                  const _e4 = chrome.runtime.lastError;
                });
              });
              unbindDownloadId(delta.id);
              handleSizeMismatch(pending);
            });
            return;
          }
          reportSuccess(item?.filename);
        });
      } catch {
        // Search unavailable — report the completion without verification.
        reportSuccess(undefined);
      }
      return;
    }

    if (delta.state && delta.state.current === 'interrupted') {
      if (cancelledByUs.has(delta.id)) {
        cancelledByUs.delete(delta.id);
        unbindDownloadId(delta.id);
        return;
      }
      const errorType = delta.error?.current || 'UNKNOWN_INTERRUPT';

      if (pending.finalized) {
        // Success was already reported (Firefox onCreated correlation path);
        // the pending must still settle NOW, event-driven — not linger to the
        // TTL sweep.
        cleanup(pending, delta.id);
        return;
      }

      // USER_CANCELED from the browser's own download shelf is the USER's
      // cancellation — report it as cancelled, never as an error.
      if (errorType === 'USER_CANCELED') {
        sendStatusToTab(pending, 'cancelled');
        cleanup(pending, delta.id);
        return;
      }

      const forbiddenFamily =
        errorType === 'SERVER_FORBIDDEN' || errorType === 'ACCESS_DENIED';
      if (pending.isDrive && forbiddenFamily) {
        unbindDownloadId(delta.id);
        handleForbiddenFailure(pending);
        return;
      }

      // No-dead-ends taxonomy: transient server/network failures get ONE
      // in-place retry (same URL, same account) before the honest terminal;
      // permanent failures fail fast with a message that names the cause.
      // 0h4d.1.3: transient interrupts back off exponentially (bounded by the
      // policy); the delay is jittered so simultaneous failures spread out.
      // Plan R4: the browsers' real class names count (NETWORK_TIMEOUT,
      // NETWORK_DISCONNECTED, ...), and a download the browser can resume
      // continues from its received bytes instead of starting over.
      if (isTransientInterrupt(errorType) && canRetry(DEFAULT_RETRY_POLICY, pending.retryCount ?? 0)) {
        pending.retryCount = (pending.retryCount ?? 0) + 1;
        const delay = delayForMs(pending.retryCount, DEFAULT_RETRY_POLICY);
        const interruptedId = delta.id;
        setTimeout(() => {
          if (!isRegistered(pending.requestId) || pending.finalized) {
            unbindDownloadId(interruptedId);
            return;
          }
          resumeOrRestart(pending, interruptedId);
        }, delay);
        sendStatusToTab(pending, 'trying', 'Retrying…', 'TRANSIENT_RETRY');
        return;
      }

      const duration = Date.now() - pending.startTime;
      const ext = pending.finalExtension || pending.fileMeta?.ext || 'unknown';
      recordDownloadEvent({
        ...eventContextFor(pending),
        type: ext,
        status: 'fail',
        duration_ms: duration,
        bypass_used: false,
        retries: pending.retryCount ?? 0,
        error_type: errorType,
      });
      // 0h4d.1.4: copy comes from the canonical registry (one entry per
      // classified failure; tests/failure-copy.test.ts guarantees coverage —
      // transient classes too, since their copy shows when retries exhaust).
      const guidance = composeFailureMessage(errorType);
      // 0h4d.1.6: one history row per terminal settle.
      void recordDownloadHistory(pending, 'failed', errorType);
      iconAnimation.notifySettled('fail');
      sendStatusToTab(pending, 'error', guidance || t('downloadInterrupted'), errorType);
      cleanup(pending, delta.id);
    }
  });

  // 4) CQD_DOWNLOAD handler
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (!message || message.type !== 'CQD_DOWNLOAD') return false;
    // Classic stays synchronous. The switch is read at start-up; a click that
    // wakes the worker carries the content script's own read of it, and only
    // a click that says 'new' waits for the worker's read to land.
    if (staysClassic(peekEngineChoice(), message.downloadEngine)) {
      return handleDownloadRequest(message, sender, sendResponse);
    }
    void routeToEngine(engineRoute, () => askFromMessage(message, sender)).then((routed) => {
      if (!routed) return void handleDownloadRequest(message, sender, sendResponse);
      sendResponse(clickReply(routed.ask, routed.result));
    });
    return true;
  });

  // 4b) "Download all" of a class, as one zip.
  installClassZip();

  // 5) CQD_CANCEL_DOWNLOAD handler
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (!message || message.type !== 'CQD_CANCEL_DOWNLOAD') return false;
    const requestId = message.requestId as string | undefined;
    if (!requestId) return false;

    if (newEngine?.engine.hasRequest(requestId)) {
      void newEngine.engine.cancel(requestId);
      return false;
    }

    const pending = getPendingByRequestId(requestId);
    if (!pending) return false;

    pending.isCancelled = true;

    if (pending.currentDownloadId != null) {
      const downloadId = pending.currentDownloadId;
      cancelledByUs.add(downloadId);
      try {
        chrome.downloads.cancel(downloadId, () => {
          const _ = chrome.runtime.lastError;
          chrome.downloads.erase({ id: downloadId }, () => { const _2 = chrome.runtime.lastError; });
        });
      } catch {
        // downloads API unavailable; nothing to cancel
      }
    } else {
      // Cancelled before download ID assigned
    }

    // D5: the page's button must hear the terminal. The cancel may come from
    // the popup (no tab affinity) — the originating tab is pending.tabId;
    // sendStatusToTab also settles bridge requesters via the status seam.
    sendStatusToTab(pending, 'cancelled');

    recordDownloadEvent({
      ...eventContextFor(pending),
      type: pending.fileMeta?.ext || 'unknown',
      status: 'cancelled',
      duration_ms: Date.now() - pending.startTime,
      bypass_used: false,
      retries: pending.retryCount ?? 0,
    });

    cleanup(pending);
    return false;
  });

  // 6) Queue surface (0h4d.1.2): the popup's queue panel.
  // The popup used to poll CQD_QUEUE_SNAPSHOT every 600 ms, which kept this
  // worker awake. It now opens a QUEUE_PORT_NAME port: we push one view on
  // connect and one per queue mutation, and stop when the popup closes.
  const buildQueueView = (): QueueView => {
    const snap = getQueueSnapshot();
    const ids = [...snap.activeIds, ...snap.entries.map((e) => e.requestId)];
    const rows = ids.map((requestId) => {
      const p = getPendingByRequestId(requestId);
      const fallbackName = p?.originalUrl ? p.originalUrl.split('/').pop() : undefined;
      return {
        requestId,
        queued: snap.entries.some((e) => e.requestId === requestId),
        filename: p?.fileMeta?.name || fallbackName || requestId,
        ext: p?.fileMeta?.ext,
      };
    });
    // New engine jobs join the same panel.
    for (const job of newEngine?.engine.liveJobs() ?? []) {
      rows.push({
        requestId: job.askers[0]?.requestId ?? job.id,
        queued: job.phase === 'queued' || job.phase === 'waiting-retry',
        filename: job.filename.split('/').pop() || job.filename,
        ext: job.target.expectedExt,
      });
    }
    return { ok: true, paused: snap.paused, rows };
  };
  chrome.runtime.onConnect?.addListener((port) => {
    if (port.name !== QUEUE_PORT_NAME) return;
    // Same guard as CQD_QUEUE_SNAPSHOT: a content script shares sender.id,
    // so only the extension's own pages may stream active filenames.
    if (!isExtensionPageSender(port.sender)) {
      port.disconnect();
      return;
    }
    const push = () => port.postMessage(buildQueueView());
    push();
    const unsubscribe = addQueueListener(push);
    engineChangeListeners.add(push);
    port.onDisconnect.addListener(() => {
      unsubscribe();
      engineChangeListeners.delete(push);
      void chrome.runtime.lastError;
    });
  });
  // 6) Queue surface (0h4d.1.2): the popup's queue panel.
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (!message) return false;
    // History and queue control are popup/options/diagnostics surfaces: a
    // content script (same sender.id, but a classroom.google.com URL) may not
    // read every past download URL, clear history, pause the queue or start
    // a re-download.
    if (EXTENSION_PAGE_ONLY_MESSAGES.has(message.type) && !isExtensionPageSender(sender)) {
      return false;
    }

    if (message.type === 'CQD_QUEUE_SNAPSHOT') {
      sendResponse(buildQueueView());
      return false;
    }

    if (message.type === 'CQD_QUEUE_PAUSE') {
      setQueuePaused(!!message.paused);
      sendResponse({ ok: true, paused: !!message.paused });
      return false;
    }

    // 0h4d.1.6: history surface for the popup (search + clear + re-download).
    // Rows carry the full entry: the popup is the extension's own local UI
    // (the url never leaves the machine — any future EXPORT path strips it).
    if (message.type === 'CQD_HISTORY_GET') {
      void (async () => {
        const entries = await getHistoryEntries();
        const query = typeof message.query === 'string' ? message.query : '';
        // An old re-download named some rows after the address: "download?id=...".
        const named = entries.filter((row) => !row.filename.startsWith('download?'));
        const rows = searchEntries(named, query).slice(-50).reverse();
        sendResponse({ ok: true, rows });
      })();
      return true; // async ack (cr9w): false closed the channel before sendResponse ran
    }

    if (message.type === 'CQD_HISTORY_CLEAR') {
      void (async () => {
        await clearHistoryEntries();
        sendResponse({ ok: true });
      })();
      return true; // async ack (cr9w)
    }

    // Fix round 1: the popup never writes the stats record directly. Every
    // milestone clear rides this message into the service worker's
    // serialized settle chain, so a settle saving in flight cannot be
    // overwritten by a stale popup write (lost update during batch storms).
    // Fix round 2: return true — the ack is async, and in MV3 the response
    // channel closes when every listener returns false, which would make
    // every real clear fall back to the popup-context write. Mirrors
    // handleDownloadRequest below.
    if (message.type === 'CQD_STATS_CLEAR_MILESTONE') {
      void (async () => {
        await clearMilestonePending();
        sendResponse({ ok: true });
      })();
      return true;
    }

    // Celebration fix round: the single atomic arbiter of who plays a
    // milestone. A surface (popup or the Classroom page) claims before it
    // plays; claimMilestonePending runs read-and-clear in ONE turn of the
    // serialized settle chain, so exactly one claimant gets
    // { claimed: true, milestone } and the loser gets { claimed: false } —
    // there is no read-clear window to lose. Async ack: return true, same
    // MV3 contract as the clear branch above.
    if (message.type === CQD_STATS_CLAIM_CELEBRATION) {
      void (async () => {
        const milestone = await claimMilestonePending();
        sendResponse({ ok: true, claimed: milestone !== null, milestone });
      })();
      return true;
    }

    // 0h4d.1.6: re-download straight from a history row.
    if (message.type === 'CQD_HISTORY_REDOWNLOAD') {
      void (async () => {
        const row = (await getHistoryEntries()).find((entry) => entry.id === message.id);
        if (!row) return sendResponse({ ok: false });
        const requestId = `redownload-${Date.now()}`;
        // An old row of a Google file holds the file name. The new export adds its own ending.
        const saved = resolveTarget(row.url).source === 'docs' ? row.filename.replace(/\.(docx|xlsx|pptx|pdf|png)$/i, '') : row.filename;
        const name = row.ask?.name || (saved.startsWith('download?') ? undefined : saved);
        const ext = row.ext === 'unknown' ? undefined : row.ext;
        const routed = await routeToEngine(engineRoute, () => ({
          ...row.ask, requestId, url: row.url, name, ext, via: 'message',
        }));
        if (routed) return sendResponse(clickReply(routed.ask, routed.result));
        handleDownloadRequest(
          { url: row.url, requestId, fileMeta: { name, ext } },
          { tab: { id: undefined } } as chrome.runtime.MessageSender,
          sendResponse,
        );
      })();
      return true;
    }
    return false;
  });

  // 7) API token relay (csaa.7): chrome.identity does not exist in content
  // scripts, and the v3 engine runs in one. handleApiTokenRequest answers
  // only a classroom.google.com sender; see ./api-token.ts for the contract.
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    return handleApiTokenRequest(message, sender, sendResponse);
  });

  // A Classroom page asks for the words of its panels, in its own language.
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.type !== PAGE_WORDS) return false;
    void settingsReady().then(() => findWords([cachedSettings().language, String(message.language ?? ''), ...navigator.languages])).then(({ words }) => sendResponse(pickPageWords(words)));
    return true;
  });

  // 0h4d.1.9: keyboard shortcut (Alt+Shift+D) — route to the active tab's
  // Download All flow. Non-Classroom tabs get a transient badge hint instead;
  // the content script answers and runs the same path the button uses.
  chrome.commands?.onCommand?.addListener((command: string) => {
    if (command !== 'download-all-classroom') return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs?.[0];
      if (!tab?.id) return;
      if (!isClassroomUrl(tab.url)) {
        try {
          ignoreRejection(chrome.action.setBadgeText({ tabId: tab.id, text: '⤓' }));
          setTimeout(() => {
            try {
              ignoreRejection(chrome.action.setBadgeText({ tabId: tab.id, text: '' }));
            } catch {
              // tab gone — nothing to clear
            }
          }, 1_500);
        } catch {
          // badge API unavailable — silent
        }
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: 'CQD_RUN_DOWNLOAD_ALL' }, () => {
        void chrome.runtime.lastError;
      });
    });
  });
});
