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
import { findHeaderContainer } from '../../download-all/button-controller';
import { CLASSROOM_ACTION_LABEL } from './classroom-action-label';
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

interface ClassroomRun {
  courseId: string;
  button: HTMLButtonElement;
  stopRequested: boolean;
  total: number;
  settled: number;
  failed: number;
  /** R9: the API stopped before listing the whole course. */
  partial: boolean;
  requestIds: Set<RequestId>;
  resetTimer: ReturnType<typeof setTimeout> | null;
}

const BUTTON_ID = 'cqd-classroom-dl-btn';
const STYLE_ID = 'cqd-classroom-dl-style';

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
  ensureStyle();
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
 * Called ONLY by the orchestrator (syncClassroomButton on the view-change
 * path — see the gating note in the header). The href parameter is a test
 * seam — production resolves the live location.
 */
export function ensureClassroomButton(href: string = window.location.href): void {
  if (!deps) return;
  const context = resolveClassroomApiRouteContext(href);
  const isClasswork =
    context !== null &&
    (context.viewKind === ViewKind.CLASSWORK_LIST ||
      context.viewKind === ViewKind.CLASSWORK_TOPIC);
  if (!isClasswork || !context) {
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

  const header = findHeaderContainer(document.body);
  if (!header) return;

  const button = document.createElement('button');
  button.id = BUTTON_ID;
  button.type = 'button';
  button.className = 'cqd-classroom-dl';
  button.dataset.cqdCourseId = context.courseId;
  button.setAttribute('aria-live', 'polite');
  button.textContent = CLASSROOM_ACTION_LABEL;
  button.addEventListener('click', () => {
    void handleClassroomClick();
  });

  header.appendChild(button);
}

export function removeClassroomButton(): void {
  document.getElementById(BUTTON_ID)?.remove();
  const style = document.getElementById(STYLE_ID);
  if (style) style.remove();
}

// ============================================================================
// CLICK FLOW
// ============================================================================

export async function handleClassroomClick(href: string = window.location.href): Promise<void> {
  if (!deps || !inventory) return;
  const context = resolveClassroomApiRouteContext(href);
  if (!context) return;

  // Mid-run click = stop issuing new requests.
  if (run && !run.stopRequested) {
    run.stopRequested = true;
    setLabel(`Stopping… (${run.settled}/${run.total})`);
    return;
  }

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
    failed: 0,
    partial: false,
    requestIds: new Set(),
    resetTimer: null,
  };
  if (!nextRun.button) return;
  run = nextRun;
  nextRun.button.classList.add('cqd-classroom-dl-busy');
  setLabel('Listing classroom files…');

  const snapshot = await inventory.getInventory(
    context.courseId,
    context.authUser,
  );
  const currentButton = document.getElementById(BUTTON_ID);
  if (!currentButton || currentButton !== nextRun.button) return;

  if (!snapshot || snapshot.files.length === 0) {
    nextRun.button.classList.remove('cqd-classroom-dl-busy');
    setLabel(snapshot ? 'No downloadable files found' : "Couldn't list files");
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
    nextRun.button.classList.remove('cqd-classroom-dl-busy');
    setLabel(`Stopped (${nextRun.settled}/${nextRun.total})`);
    scheduleReset(nextRun);
  }
}

function publishDownload(
  currentRun: ClassroomRun,
  file: { driveId: string; title: string; downloadUrl: string },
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
  currentRun.requestIds.add(requestId);
  deps.bus.publish('download:requested', {
    requestId,
    file: { fileId: file.driveId, url: file.downloadUrl, name: file.title },
    nameHint,
  });
  setLabel(`Downloading… (${currentRun.settled}/${currentRun.total})`);
}

function handleSettled(payload: PageTopicMap['download:settled']): void {
  if (!run || !run.requestIds.has(payload.requestId)) return;
  run.requestIds.delete(payload.requestId);
  run.settled += 1;
  if (payload.outcome.status !== 'saved') run.failed += 1;

  if (run.settled >= run.total) {
    run.button.classList.remove('cqd-classroom-dl-busy');
    const counted = run.failed > 0 ? `${run.settled - run.failed}/${run.total} downloaded` : `All ${run.total} files downloaded`;
    // R9: say so when Google stopped listing before the whole course was seen.
    const summary = run.partial ? `${counted}. Some files could not be listed` : counted;
    setLabel(summary);
    scheduleReset(run);
  } else if (!run.stopRequested) {
    setLabel(`Downloading… (${run.settled}/${run.total})`);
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
      currentRun.button.classList.remove('cqd-classroom-dl-busy');
      setLabel(CLASSROOM_ACTION_LABEL);
      run = null;
    }
  }, CLASSROOM_FEEDBACK_MS);
}

function resetRun(currentRun: ClassroomRun): void {
  const clearTimeoutFn = deps?.clearTimeoutFn ?? clearTimeout;
  if (currentRun.resetTimer) clearTimeoutFn(currentRun.resetTimer);
  run = null;
}

function setLabel(text: string): void {
  const button = document.getElementById(BUTTON_ID);
  if (button) button.textContent = text;
}

function delay(ms: number): Promise<void> {
  const setTimeoutFn = deps?.setTimeoutFn ?? setTimeout;
  return new Promise((resolve) => setTimeoutFn(resolve, ms));
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.cqd-classroom-dl {
  display: inline-flex; align-items: center; gap: 6px;
  margin-inline-start: 12px; padding: 8px 16px; /* U9: mirrors in RTL */
  border: none; border-radius: 999px; cursor: pointer;
  background: #15803d; color: #fff; /* U7: 5.0:1 with white text */
  font: 600 13px/1.2 'Google Sans', Roboto, Arial, sans-serif;
  box-shadow: 0 1px 3px rgba(13, 12, 34, 0.25);
  transition: transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}
.cqd-classroom-dl:hover {
  background: #166534; transform: translateY(-1px);
  box-shadow: 0 4px 10px rgba(13, 12, 34, 0.28);
}
.cqd-classroom-dl:focus-visible { outline: 2px solid #0d0c22; outline-offset: 2px; }
.cqd-classroom-dl-busy { opacity: 0.85; cursor: progress; }
`;
  document.head.appendChild(style);
}
