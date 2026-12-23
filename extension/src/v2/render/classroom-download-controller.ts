// filepath: extension/src/v2/render/classroom-download-controller.ts
/**
 * ============================================================================
 * CLASSROOM DOWNLOAD CONTROLLER — "Download Classroom" (csaa.6, v1)
 * ============================================================================
 *
 * The whole-classroom download button: rendered on classwork routes
 * (CLASSWORK_LIST / CLASSWORK_TOPIC) whenever EngineV3 is active (which by
 * registry construction means API-beta consent #398 + isApiConfigured).
 * One click → enumerate the course's Drive files through the rate-limited
 * inventory (csaa.5) → staggered download:requested publishes over the page
 * bus → the existing bridge relay + worker download machine acquires them
 * exactly like any other CQD download (browser-session Drive fetches — zero
 * Classroom API quota per file).
 *
 * Gating: the orchestrator drives ensureClassroomButton on every view
 * change (bug 2.2 — see orchestrator.syncClassroomButton) for every mode
 * whose DOM engine is EngineV2 (v2 mode; v3 mode whose EngineV3 delegates
 * DOM to V2), gated on isApiConfigured() + the primary engine. The
 * controller itself honors only the route shape: resolveClassroomApiRoute
 * Context supplies the courseId on classwork routes, and the button is
 * removed everywhere else. Firefox/unconfigured installs are gated off by
 * the orchestrator and never see the button.
 *
 * Failure contract (R7): inventory failure → transient "Couldn't list
 * files" state, DOM untouched. A click mid-run is a stop — no new requests
 * are issued; in-flight files settle on their own.
 */

import type { EventBus, Unsubscribe } from '../../bus/event-bus';
import type {
  NameHint,
  PageTopicMap,
  RequestId,
} from '../../contracts/topics';
import {
  createDownloadButton,
  isCancelArmed,
  setDownloadButtonState,
} from '../../ui/download-button/button';
import { placeAfterTitle } from '../../ui/download-button/header-place';
import { detectDarkMode } from './button-renderer';
import { ensureCopyrightReminderAcknowledged } from './copyright-reminder';
import {
  CourseInventoryService,
  GoogleClassroomApiClient,
  InteractiveConsentTokenProvider,
  sharedClassroomRateLimiter,
  ChromeIdentityTokenProvider,
  resolveClassroomApiRouteContext,
} from '../../engines/v3/api';
import type { ClassroomApiTokenProvider } from '../../engines/v3/api';
import { ViewKind } from '../../engines/types';

/** Per-file pacing — v2 group parity (PER_FILE_STAGGER_MS). */
export const CLASSROOM_STAGGER_MS = 1000;
/** How long a terminal state stays visible before resetting (V1 parity). */
export const CLASSROOM_FEEDBACK_MS = 3000;

export interface ClassroomDownloadDeps {
  bus: EventBus<PageTopicMap>;
  /** Clock injection for deterministic tests. */
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
  /** Test seam: override the inventory service (production builds the real one). */
  createInventory?: () => CourseInventoryService;
  /**
   * Test seam: override the token provider the inventory client uses
   * (production wraps the Chrome identity one with the interactive-consent
   * escalation — bug 2.5, user-gesture-scoped).
   */
  createTokenProvider?: () => ClassroomApiTokenProvider;
  /**
   * Legal round 2, surface 04 T1: the one-time copyright gate before the
   * first classroom-wide run (src/v2/render/copyright-reminder.ts). Resolve
   * true to let the run proceed. Test seam — production uses the real gate
   * (flat key copyrightReminderAcknowledged + the in-page dialog).
   */
  copyrightGate?: (anchor: HTMLElement | null) => Promise<boolean>;
}

interface ClassFile {
  driveId: string;
  title: string;
  downloadUrl: string;
}

interface ClassroomRun {
  courseId: string;
  button: HTMLButtonElement;
  stopRequested: boolean;
  total: number;
  settled: number;
  /** R9: the API stopped before listing the whole course. */
  partial: boolean;
  requests: Map<RequestId, ClassFile>;
  failedFiles: ClassFile[];
  resetTimer: ReturnType<typeof setTimeout> | null;
}

const BUTTON_ID = 'cqd-classroom-dl-btn';

let deps: ClassroomDownloadDeps | null = null;
let inventory: CourseInventoryService | null = null;
let run: ClassroomRun | null = null;
let offSettled: Unsubscribe | null = null;
let sequence = 0;

// ============================================================================
// INSTALL / UNINSTALL (bootstrap wiring)
// ============================================================================

export function installClassroomDownloadController(
  injectedDeps: ClassroomDownloadDeps,
): () => void {
  deps = injectedDeps;
  // Bug 2.5: the click is a user gesture, so the inventory client's token
  // provider may escalate a non-interactive miss to ONE interactive consent
  // prompt. Scoped to this client only — student-work discovery keeps the
  // strictly non-interactive provider.
  const tokenProvider: ClassroomApiTokenProvider = injectedDeps.createTokenProvider
    ? injectedDeps.createTokenProvider()
    : new InteractiveConsentTokenProvider(new ChromeIdentityTokenProvider());
  inventory = injectedDeps.createInventory
    ? injectedDeps.createInventory()
    : new CourseInventoryService(
        new GoogleClassroomApiClient(tokenProvider, {
          beforeCall: () => limiter.acquire(),
        }),
      );
  offSettled = injectedDeps.bus.subscribe('download:settled', handleSettled);
  return uninstallClassroomDownloadController;
}

export function uninstallClassroomDownloadController(): void {
  offSettled?.();
  offSettled = null;
  deps = null;
  inventory = null;
  run = null;
  removeClassroomButton();
}

/** Test hook: drop module state without touching the DOM. */
export function resetClassroomDownloadController(): void {
  if (run?.resetTimer && deps) deps.clearTimeoutFn!(run.resetTimer);
  run = null;
}

// ============================================================================
// BUTTON LIFECYCLE — driven by the orchestrator (syncClassroomButton on view change)
// ============================================================================

/** The shared csaa.5 budget — one window for every v3 API caller. */
const limiter = sharedClassroomRateLimiter;

/**
 * Ensure the button exists on the current classwork page, and remove it when
 * the route is no longer classwork. Idempotent; safe to call every scan.
 * Called ONLY by the orchestrator (syncClassroomButton: on a view change, and
 * on page changes, because the top bar can come later than the route). The href parameter is a test
 * seam — production resolves the live location.
 */
export function ensureClassroomButton(href: string = window.location.href): void {
  if (!deps) return;
  const context = resolveClassroomApiRouteContext(href);
  if (!context || !CLASS_VIEWS.includes(context.viewKind)) {
    removeClassroomButton();
    return;
  }

  const existing = document.getElementById(BUTTON_ID) as HTMLButtonElement | null;
  if (existing) {
    if (existing.dataset.cqdCourseId !== context.courseId) {
      // Navigated between classes — a stale run's button dies with the page.
      existing.dataset.cqdCourseId = context.courseId;
    }
    return;
  }

  const title = findClassTitle(context.courseId);
  if (!title) return;

  const button = createDownloadButton('class', { dark: detectDarkMode() });
  button.id = BUTTON_ID;
  button.dataset.cqdCourseId = context.courseId;
  button.addEventListener('click', () => {
    void handleClassroomClick();
  });

  placeAfterTitle(button, title);
}

const CLASS_VIEWS: readonly ViewKind[] = [ViewKind.CLASSWORK_LIST, ViewKind.CLASSWORK_TOPIC];

/** The class name in the top bar: the heading that links to this class. */
function findClassTitle(courseId: string): HTMLElement | null {
  const bar = 'nav, header, [role="banner"]';
  for (const link of document.querySelectorAll<HTMLElement>(`a[href*="/c/${courseId}"]`)) {
    const title = link.closest<HTMLElement>('h1, [role="heading"]');
    if (title?.closest(bar)) return title;
  }
  return null;
}

export function removeClassroomButton(): void {
  document.getElementById(BUTTON_ID)?.remove();
}

// ============================================================================
// CLICK FLOW
// ============================================================================

export async function handleClassroomClick(href: string = window.location.href): Promise<void> {
  if (!deps || !inventory) return;
  const context = resolveClassroomApiRouteContext(href);
  if (!context) return;

  // Mid-run click = stop issuing new requests.
  if (run && isRunning(run) && !run.stopRequested) {
    if (!isCancelArmed(run.button)) return;
    run.stopRequested = true;
    show(run, 'loading', 'Stopping…');
    return;
  }

  // Files of the last run that failed: this click is for them alone.
  const retry = run && !isRunning(run) && run.courseId === context.courseId ? run.failedFiles : [];
  if (run) resetRun(run);

  // Legal round 2, surface 04 T1: the one-time copyright gate. Shown before
  // the FIRST classroom-wide run; "Not now"/Escape blocks the run and writes
  // nothing; the acknowledgement is the flat copyrightReminderAcknowledged
  // key and the dialog never shows again once true. Placement: the controller
  // click path — the controller owns this page's DOM and the popup never
  // triggers classroom-wide runs (see copyright-reminder.ts).
  const gateAnchor = document.getElementById(BUTTON_ID);
  const gate = deps.copyrightGate ?? ensureCopyrightReminderAcknowledged;
  const allowed = await gate(gateAnchor);
  if (!allowed) return;

  const nextRun: ClassroomRun = {
    courseId: context.courseId,
    button: document.getElementById(BUTTON_ID) as HTMLButtonElement,
    stopRequested: false,
    total: 0,
    settled: 0,
    partial: false,
    requests: new Map(),
    failedFiles: [],
    resetTimer: null,
  };
  if (!nextRun.button) return;
  run = nextRun;
  show(nextRun, 'loading', 'Finding files…');

  const snapshot =
    retry.length > 0
      ? { files: retry, partial: false }
      : await inventory.getInventory(context.courseId, context.authUser);
  const currentButton = document.getElementById(BUTTON_ID);
  if (!currentButton || currentButton !== nextRun.button) return;

  if (!snapshot || snapshot.files.length === 0) {
    show(nextRun, 'error', snapshot ? 'No files in this class' : 'Could not list the files');
    scheduleReset(nextRun);
    return;
  }

  nextRun.total = snapshot.files.length;
  nextRun.partial = snapshot.partial === true;
  for (const file of snapshot.files) {
    if (nextRun.stopRequested) break;
    publishDownload(nextRun, file);
    await delay(CLASSROOM_STAGGER_MS);
    // The button (or the page) may have died during the stagger wait.
    if (!document.getElementById(BUTTON_ID)) return;
  }

  if (nextRun.stopRequested) {
    show(nextRun, 'cancelled', `${nextRun.settled} / ${nextRun.total}`);
    scheduleReset(nextRun);
  }
}

function publishDownload(
  currentRun: ClassroomRun,
  file: ClassFile,
): void {
  if (!deps) return;
  sequence += 1;
  const requestId: RequestId = `cqd-classroom-${sequence}-${Date.now()}`;
  const extMatch = file.title.match(/\.([a-zA-Z0-9]{2,10})$/);
  const ext = extMatch?.[1]?.toLowerCase() ?? '';
  const nameHint: NameHint = {
    preferredStem: file.title.replace(/\.[a-zA-Z0-9]{2,10}$/, '') || file.title,
    ext,
    source: 'drive-meta',
  };
  currentRun.requests.set(requestId, file);
  deps.bus.publish('download:requested', {
    requestId,
    file: { fileId: file.driveId, url: file.downloadUrl, name: file.title },
    nameHint,
  });
  show(currentRun, 'loading');
}

function handleSettled(payload: PageTopicMap['download:settled']): void {
  const file = run?.requests.get(payload.requestId);
  if (!run || !file) return;
  run.requests.delete(payload.requestId);
  run.settled += 1;
  if (payload.outcome.status !== 'saved') run.failedFiles.push(file);

  if (run.settled >= run.total) {
    const failed = run.failedFiles.length;
    // R9: say so when Google stopped listing before the whole class was seen.
    const note = run.partial ? `${run.settled} / ${run.total}. Some files could not be listed` : undefined;
    show(run, failed > 0 ? 'error' : 'success', failed > 0 ? undefined : note);
    // Failed files wait on the button for a click.
    if (failed === 0) scheduleReset(run);
  } else if (!run.stopRequested) {
    show(run, 'loading');
  }
}

// ============================================================================
// HELPERS
// ============================================================================

function scheduleReset(currentRun: ClassroomRun): void {
  const setTimeoutFn = deps?.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = deps?.clearTimeoutFn ?? clearTimeout;
  if (currentRun.resetTimer) clearTimeoutFn(currentRun.resetTimer);
  currentRun.resetTimer = setTimeoutFn(() => {
    if (run === currentRun) {
      setDownloadButtonState(currentRun.button, 'idle');
      run = null;
    }
  }, CLASSROOM_FEEDBACK_MS);
}

function resetRun(currentRun: ClassroomRun): void {
  const clearTimeoutFn = deps?.clearTimeoutFn ?? clearTimeout;
  if (currentRun.resetTimer) clearTimeoutFn(currentRun.resetTimer);
  run = null;
}

function isRunning(currentRun: ClassroomRun): boolean {
  return currentRun.button.getAttribute('aria-busy') === 'true';
}

function show(currentRun: ClassroomRun, state: 'loading' | 'success' | 'error' | 'cancelled', message?: string): void {
  setDownloadButtonState(currentRun.button, state, {
    message,
    done: currentRun.settled - currentRun.failedFiles.length,
    failed: currentRun.failedFiles.length,
    total: currentRun.total,
  });
}

function delay(ms: number): Promise<void> {
  const setTimeoutFn = deps?.setTimeoutFn ?? setTimeout;
  return new Promise((resolve) => setTimeoutFn(resolve, ms));
}
