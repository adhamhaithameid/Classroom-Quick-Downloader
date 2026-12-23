// filepath: extension/src/v2/render/download-all-controller.ts
/**
 * ============================================================================
 * DOWNLOAD ALL CONTROLLER (v2) — the group state machine (z57 S3)
 * ============================================================================
 *
 * Ports V1's Download All run machine (entrypoints/download_all.content.ts +
 * src/download-all/*) onto the v2 page-bus pipeline. The UX contract the qa
 * journeys pin (qa-02) is preserved verbatim:
 *
 * - one group per ≥2-file post (rendering) — this module owns the RUN
 * - click starts a staggered run (1 s per-file stagger = V1's
 *   cancelHoldDelayMs window), issuing download:requested per file through
 *   the SAME single-file publish path (one request issuer per file)
 * - progress sub-text during the run ("0 → 3"), success sub-text ("3 / 3"),
 *   error sub-text ("2 failed"), auto-reset after the 3 s GROUP_FEEDBACK
 *   window, per-file buttons carry their own states
 * - cancel: a click while the run is busy engages cancellation — every
 *   in-flight request gets the EXISTING CQD_CANCEL_DOWNLOAD runtime message
 *   (the background machine answers it; V1 parity), files flip to
 *   cqd-cancelled, the group shows cqd-all-cancelled and resets after 1.5 s
 * - hover during a busy run shows the cqd-all-cancel "Cancel All" affordance
 * - partial failure is a SUCCESS state by design ("d ok, f failed"), matching
 *   V1 and the qa-02 error fixture (cqd-all-error needs ALL files failed)
 *
 * cqd-all-* classes are the group's state carriers, exactly like V1's.
 */

import type { RequestId, AcquireOutcome } from '../../contracts/topics';
import { profileOf } from '../../engines/engine-profile';
import { POST_ROOT_SELECTOR } from '../../detect/structure/post-root';
import { engineRegistry } from '../../engines/engine-registry';
import { driveFileKeys } from '../../engines/canonical-id';
import { getButtonStateV2, setButtonStateV2 } from './button-state';
import {
  handleSingleDownloadClickV2,
  isRequestInFlight,
  onSettled,
  setDownloadAllHandler,
  type DownloadRuntime,
} from './download-controller';
import { downloadAllLabel, filesLabel, uiText } from './ui-text';

// ============================================================================
// TIMINGS — V1 parity (entrypoints/content/state.ts + download-all/state.ts)
// ============================================================================

/** Per-file stagger = V1's cancelHoldDelayMs (the cancel-opportunity window). */
export const PER_FILE_STAGGER_MS = 1000;
/** V1's GROUP_FEEDBACK_SUCCESS_MS — how long the terminal state stays visible. */
export const GROUP_FEEDBACK_MS = 3000;
/** V1's post-cancel reset delay. */
export const GROUP_CANCELLED_RESET_MS = 1500;
/** V1 parity (src/download-all/state.ts): minimum attachments for a group. */
export const MIN_FILES_FOR_DOWNLOAD_ALL = 2;

// ============================================================================
// TYPES
// ============================================================================

type GroupFileState = 'pending' | 'loading' | 'success' | 'error' | 'cancelled';

interface GroupFile {
  fileId: string;
  button: HTMLButtonElement;
  url: string;
  name: string;
  ext: string;
  state: GroupFileState;
  requestId: RequestId | null;
}

interface GroupRun {
  root: HTMLElement;
  groupButton: HTMLButtonElement;
  files: GroupFile[];
  cancelPending: boolean;
  resetTimer: ReturnType<typeof setTimeout> | null;
  hoverListeners: Array<() => void>;
  /** Files with no page button (API-only); tracked for the in-flight guard. */
  apiFileIds: Set<string>;
}

const runs = new Map<string, GroupRun>();

/**
 * A file that joins a group run WITHOUT a DOM button (v3-base phase 2): the
 * API union's API-only files have no page anchor, so no single-file button
 * exists for them. The engine hands them over per post; the run downloads
 * them through the same publish path as every DOM button.
 */
export interface GroupApiFile {
  /** Drive file id (the pipeline's fileId). */
  fileId: string;
  url: string;
  name: string;
  ext: string;
}

/** postId -> API-only files. Empty/absent = DOM buttons only (flag OFF). */
const apiFilesByPost = new Map<string, GroupApiFile[]>();

/**
 * Record the API-only files a post's group run must include. An empty list
 * clears the post's entry. Called by the engine's render seam after every
 * scan so the run set always equals the set the label counts.
 */
export function setGroupApiFiles(postId: string, files: GroupApiFile[]): void {
  if (files.length === 0) {
    apiFilesByPost.delete(postId);
    return;
  }
  apiFilesByPost.set(postId, files);
}

/**
 * Drive ids of API-only files whose request is in flight. Their state carrier
 * is a detached button recreated per run, so (unlike DOM buttons, which hold
 * 'loading') nothing else stops a re-click, or a re-run after a reset dropped
 * the live run, from requesting the same file again. Entries leave on settle.
 */
const apiInFlight = new Map<RequestId, string>();

/**
 * The most recent click seen in the capture phase. The delegated handler does
 * not pass the event on, so this is how a group start learns whether a human
 * made the click: a page script can forge a group button and call .click().
 */
let lastClick: Event | null = null;
const trackClick = (e: Event): void => {
  lastClick = e;
};

const decoratedButtons = new WeakSet<HTMLButtonElement>();

/** Minimal runtime surface, injectable for tests. */
export interface GroupRuntime {
  sendMessage(message: unknown, callback?: () => void): void;
}

let runtime: GroupRuntime | null = null;
let offSettled: (() => void) | null = null;

/**
 * Install the group controller: registers the Download All click handler and
 * the settled listener. Returns the uninstall fn (tests, engine destroy).
 * Passing `null` explicitly installs with NO runtime — production bootstrap
 * does this and cancel falls back to chrome.runtime (see getRuntime).
 */
export function installDownloadAllController(injectRuntime?: GroupRuntime | null): () => void {
  if (injectRuntime !== undefined) runtime = injectRuntime;
  setDownloadAllHandler(handleDownloadAllClickV2);
  offSettled = onSettled(handleFileSettled);
  document.addEventListener('click', trackClick, true);
  return uninstallDownloadAllController;
}

export function uninstallDownloadAllController(): void {
  setDownloadAllHandler(() => {});
  offSettled?.();
  offSettled = null;
  document.removeEventListener('click', trackClick, true);
  lastClick = null;
  for (const run of runs.values()) teardownRun(run);
  runs.clear();
  apiFilesByPost.clear();
  // The settled listener is gone, so no entry could ever leave: drop them.
  apiInFlight.clear();
}

/**
 * Test/destroy hook: drop every run (buttons die with the page anyway).
 * apiInFlight survives on purpose: those requests are still running and the
 * settled listener removes each entry when its request ends.
 */
export function resetDownloadAllController(): void {
  lastClick = null;
  for (const run of runs.values()) teardownRun(run);
  runs.clear();
  apiFilesByPost.clear();
}

// ============================================================================
// RUN LIFECYCLE
// ============================================================================

/**
 * The delegated Download All click. Busy run → cancel; otherwise start.
 * (V1's ensureDownloadAllButton click semantics.)
 *
 * @returns true when a run actually started — false for a cancel click and
 *   for a post with no runnable single buttons (startRun's empty bail, e.g.
 *   a never-expanded collapsed post). The hotkey scan uses this to move on
 *   to the next eligible group instead of claiming a run it did not start.
 */
export function handleDownloadAllClickV2(postId: string, groupButton: HTMLButtonElement): boolean {
  const run = runs.get(postId);
  if (run && !isRunSettled(run)) {
    cancelRun(run);
    return false;
  }
  // U1: a finished run with failed files waits on the button. The next
  // click downloads only the files that failed, not the whole post again.
  if (run && !run.cancelPending && failedFiles(run).length > 0) {
    return retryFailedFiles(postId, run);
  }
  if (run) {
    // Previous run finished and reset — restart clean.
    teardownRun(run);
    runs.delete(postId);
  }
  return startRun(postId, groupButton);
}

/**
 * CQD_RUN_DOWNLOAD_ALL entry (bug 2.1): the Alt+Shift+D keyboard path.
 *
 * The background relays the command to the active tab; in v2 mode the V1
 * entrypoint's handler has no V1 groups to run (the v2 engine renders), so
 * the v2 controller answers instead — mirroring V1's eligibility: the first
 * group in document order that is NOT busy and holds ≥2 files wins.
 *
 * Runs from the v2 bootstrap's onMessage listener (mode-gated to 'v2');
 * legacy/shadow modes keep the V1 entrypoint handler.
 *
 * Eligibility is the group button's OWN decision record, not a census of
 * `.cqd-download-btn` nodes: the button exists only where the placement
 * decision emitted (downloadable attachments ≥ threshold), and
 * data-cqd-group-count carries that decision's count. Counting single
 * buttons instead made the hotkey skip posts the button serves — collapsed
 * classwork items keep their header-anchored group button while their
 * single-file buttons stay unplaced (bug 2.1's collapse contract).
 *
 * @returns true when a group was started (the caller answers the runtime
 *   message with { ok: true }); false when no group was eligible.
 */
export function handleRunDownloadAllRequest(): boolean {
  lastClick = null; // the hotkey is not a click: forget any earlier one
  const buttons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.cqd-download-all-btn'),
  );

  for (const button of buttons) {
    const fileId = button.getAttribute('data-cqd-file-id') || '';
    if (!fileId.startsWith('download-all:')) continue;
    const postId = fileId.slice('download-all:'.length);

    // Busy group — skip it (V1 parity: only idle groups are eligible).
    const run = runs.get(postId);
    if (run && !isRunSettled(run)) continue;

    // Decision-recorded downloadable count (absent attribute = the decision
    // guarantees the threshold held when the button was placed).
    const count = Number(button.getAttribute('data-cqd-group-count') ?? MIN_FILES_FOR_DOWNLOAD_ALL);
    if (count < MIN_FILES_FOR_DOWNLOAD_ALL) continue;

    if (handleDownloadAllClickV2(postId, button)) return true;
    // The run could not start (no runnable single buttons in this post —
    // e.g. a never-expanded collapsed post): fall through to the next
    // eligible group, exactly like V1's first-eligible scan.
  }
  return false;
}

/**
 * CQD_RUN_DOWNLOAD_ALL for the ACTIVE engine mode — the bootstrap's
 * onMessage listener delegates here so the mode gate is testable.
 *
 * Modes whose DOM engine is EngineV2 answer the hotkey: 'v2', and 'v3' too
 * (EngineV3 delegates all DOM work to EngineV2, so v3 renders the very same
 * group buttons and this same controller drives them — the old v2-only gate
 * left Alt+Shift+D dead in v3). 'legacy'/'shadow' return null: the V1
 * entrypoint's own CQD_RUN_DOWNLOAD_ALL handler owns those modes.
 *
 * @returns true when a group was started, false when the mode is ours but
 *   no group was eligible, null when the mode is not ours.
 */
export function runDownloadAllForActiveMode(): boolean | null {
  const mode = engineRegistry.getMode();
  if (profileOf(mode).renderer !== 'v2') return null;
  return handleRunDownloadAllRequest();
}

function startRun(postId: string, groupButton: HTMLButtonElement): boolean {
  // Details views (bead bs7c): the synthetic post is document.body and
  // carries no data-stream-item-id, so closest() misses and the old
  // parentElement fallback scoped the enumeration to the button's own
  // wrapper — zero files, no run. Body is the correct scope there ("the
  // post is the entire page content"); closest() still wins in post views.
  const root =
    groupButton.closest<HTMLElement>(POST_ROOT_SELECTOR) ?? document.body;

  // Enumerate the group's single-file buttons from the DOM (self-contained —
  // no engine coupling), deduped by canonical file id.
  const seen = new Set<string>();
  const domDriveKeys = new Set<string>();
  const files: GroupFile[] = [];
  const apiFileIds = new Set<string>();
  for (const btn of root.querySelectorAll<HTMLButtonElement>('.cqd-download-btn')) {
    const fileId = btn.getAttribute('data-cqd-file-id') || '';
    if (!fileId || seen.has(fileId)) continue;
    seen.add(fileId);
    // A dataid-/url- button still names a Drive file through its URL: keep
    // that Drive key so the API twin of the same file is not run twice.
    for (const key of driveFileKeys({ canonicalId: fileId, downloadUrl: btn.dataset.cqdUrl || '' })) {
      domDriveKeys.add(key);
    }
    files.push({
      fileId,
      button: btn,
      url: btn.dataset.cqdUrl || '',
      name: btn.dataset.cqdName || '',
      ext: btn.dataset.cqdExt || '',
      state: 'pending',
      requestId: null,
    });
  }
  // v3-base phase 2: API-only files join the run. They have no DOM button,
  // so each gets a DETACHED button as its state carrier (never inserted into
  // the page — no UI is created). Dedup by file id against the DOM set.
  // A script-made click (isTrusted false) on this button never pulls in the
  // API-only files: only DOM files run. Files already in flight are skipped.
  const click = lastClick;
  lastClick = null;
  const forged =
    click !== null && !click.isTrusted && click.target instanceof Node && groupButton.contains(click.target);
  const apiList = forged ? [] : (apiFilesByPost.get(postId) ?? []);
  // Count/run guard: a collapsed post emits NO single buttons, so the label's
  // count (anchored + API) can exceed what this run could download. With API
  // files but zero DOM buttons, the label count minus the API files is the
  // anchored share; if it is > 0 a run of only the API files would be partial.
  if (apiList.length > 0 && files.length === 0) {
    const labelCount = Number(groupButton.dataset.cqdGroupCount);
    if (Number.isFinite(labelCount) && labelCount - apiList.length > 0) {
      showBailFeedback(groupButton);
      return false;
    }
  }
  // A request the watchdog dropped never settles: forget it so its file can run again.
  for (const rid of [...apiInFlight.keys()]) if (!isRequestInFlight(rid)) apiInFlight.delete(rid);
  for (const api of apiList) {
    if (!api.fileId || !api.url || seen.has(api.fileId)) continue;
    if (driveFileKeys({ canonicalId: api.fileId, downloadUrl: api.url }).some((k) => domDriveKeys.has(k))) continue;
    if ([...apiInFlight.values()].includes(api.fileId)) continue;
    seen.add(api.fileId);
    apiFileIds.add(api.fileId);
    files.push({
      fileId: api.fileId,
      button: document.createElement('button'),
      url: api.url,
      name: api.name,
      ext: api.ext,
      state: 'pending',
      requestId: null,
    });
  }
  // Nothing runnable (single buttons not placed yet — collapsed classwork
  // post): no run to start. The caller reports that instead of claiming one.
  if (files.length === 0) return false;

  const run: GroupRun = {
    root,
    groupButton,
    files,
    cancelPending: false,
    resetTimer: null,
    hoverListeners: [],
    apiFileIds,
  };
  runs.set(postId, run);
  decorateGroupButton(run);

  launchFiles(postId, run, files);
  updateRunUI(run);
  return true;
}

/**
 * Staggered starts — the first file enters the pipeline on the click
 * itself; each subsequent file follows PER_FILE_STAGGER_MS later (V1's
 * cancel-window rhythm: the group stays busy right after the click).
 */
function launchFiles(postId: string, run: GroupRun, files: GroupFile[]): void {
  const startFile = (file: GroupFile): void => {
    if (run.cancelPending || runs.get(postId) !== run) return;
    if (getButtonStateV2(file.button) !== 'idle') {
      // Another actor owns this button — count it as-is.
      file.state = stateOfButton(file.button);
      updateRunUI(run);
      return;
    }
    const requestId = handleSingleDownloadClickV2(
      file.button,
      file.fileId,
      file.url,
      file.name,
      file.ext,
    );
    if (requestId) {
      file.requestId = requestId;
      file.state = 'loading';
      if (run.apiFileIds.has(file.fileId)) apiInFlight.set(requestId, file.fileId);
    } else {
      file.state = stateOfButton(file.button);
    }
    updateRunUI(run);
  };

  files.forEach((file, index) => {
    if (index === 0) {
      startFile(file);
      return;
    }
    setTimeout(() => startFile(file), index * PER_FILE_STAGGER_MS);
  });
}

/** Files of a finished run that failed (a file the user cancelled is not retried). */
function failedFiles(run: GroupRun): GroupFile[] {
  return run.files.filter((f) => f.state === 'error');
}

/** U1: run only the failed files again, keeping the files already saved. */
function retryFailedFiles(postId: string, run: GroupRun): boolean {
  if (!run.groupButton.isConnected) return false;
  const retry = failedFiles(run);
  if (run.resetTimer) {
    clearTimeout(run.resetTimer);
    run.resetTimer = null;
  }
  run.groupButton.classList.remove('cqd-all-success', 'cqd-all-error', 'cqd-all-partial');
  for (const file of retry) {
    if (getButtonStateV2(file.button) === 'error') setButtonStateV2(file.button, 'idle');
    file.state = 'pending';
    file.requestId = null;
  }
  launchFiles(postId, run, retry);
  updateRunUI(run);
  return true;
}

/** One file's request settled — promote the group machine. */
function handleFileSettled(requestId: RequestId, outcome: AcquireOutcome): void {
  apiInFlight.delete(requestId);
  for (const run of runs.values()) {
    const file = run.files.find((f) => f.requestId === requestId);
    if (!file) continue;

    switch (outcome.status) {
      case 'saved':
        file.state = 'success';
        break;
      case 'cancelled':
        file.state = 'cancelled';
        break;
      default:
        file.state = 'error';
        break;
    }
    updateRunUI(run);
    return;
  }
}

// ============================================================================
// CANCEL
// ============================================================================

/** Cancel a busy run: CQD_CANCEL_DOWNLOAD per in-flight file (V1 parity). */
export function cancelRun(run: GroupRun): void {
  if (run.cancelPending) return;
  run.cancelPending = true;

  for (const file of run.files) {
    // Loading files get the cancel message; not-yet-started ones simply never
    // start (startFile checks cancelPending). Both end up cancelled — every
    // file in a cancelled run is accounted for immediately.
    if (file.state !== 'loading' && file.state !== 'pending') continue;
    file.state = 'cancelled';
    if (file.requestId) {
      getRuntime()?.sendMessage({ type: 'CQD_CANCEL_DOWNLOAD', requestId: file.requestId }, () => { void chrome.runtime.lastError; });
    }
    setButtonStateV2(file.button, 'cancelled');
  }

  updateRunUI(run);

  // V1: the cancelled group resets after 1.5 s.
  scheduleRunReset(run, GROUP_CANCELLED_RESET_MS);
}

// ============================================================================
// GROUP UI — the cqd-all-* contract
// ============================================================================

function updateRunUI(run: GroupRun): void {
  const btn = run.groupButton;
  if (!btn.isConnected) {
    teardownRun(run);
    return;
  }

  const total = run.files.length;
  const done = run.files.filter((f) => f.state === 'success').length;
  const failed = run.files.filter(
    (f) => f.state === 'error' || f.state === 'cancelled',
  ).length;
  const busy = run.files.some((f) => f.state === 'loading' || f.state === 'pending');

  const main = btn.querySelector<HTMLElement>('.cqd-download-all-main');
  const sub = btn.querySelector<HTMLElement>('.cqd-download-all-sub');

  // Terminal: every file reached an end state.
  if (!busy) {
    // The water leaves with the busy gate; terminal visuals are unchanged
    // (Stillwater D3: the fill is the LOADING state only).
    btn.classList.remove('cqd-all-busy');
    btn.removeAttribute('aria-busy');
    btn.style.setProperty('--cqd-progress', '0%');

    if (run.cancelPending) {
      btn.classList.remove('cqd-all-success', 'cqd-all-error', 'cqd-all-cancel');
      btn.classList.add('cqd-all-cancelled');
      if (main) main.textContent = uiText.cancelled();
      if (sub) sub.textContent = '';
      if (!run.resetTimer) scheduleRunReset(run, GROUP_CANCELLED_RESET_MS);
      return;
    }

    btn.classList.remove('cqd-all-cancel');
    // U1: failed files stay on the button until the user acts. The click
    // then retries only those files (handleDownloadAllClickV2).
    const retryable = failedFiles(run).length > 0;
    if (failed === 0) {
      btn.classList.add('cqd-all-success');
      if (main) main.textContent = uiText.downloaded();
      if (sub) sub.textContent = `${done} / ${total}`;
    } else if (done === 0) {
      btn.classList.add('cqd-all-error');
      if (main) main.textContent = retryable ? 'Retry failed' : uiText.error();
      if (sub) sub.textContent = `${failed} failed`;
    } else {
      // Partial failure keeps the success class (V1 + qa-02 fixture), with
      // cqd-all-partial so it no longer looks like everything worked.
      btn.classList.add('cqd-all-success', 'cqd-all-partial');
      if (main) main.textContent = retryable ? 'Retry failed' : uiText.downloaded();
      if (sub) sub.textContent = `${done} ok, ${failed} failed`;
    }
    if (retryable) {
      btn.setAttribute('aria-label', `Retry ${failedFiles(run).length} failed downloads`);
    } else {
      scheduleRunReset(run, GROUP_FEEDBACK_MS);
    }
    return;
  }

  // Busy: progress sub-text, cancel affordance on hover, and the water
  // feed — .cqd-all-busy gates the sheet's tank layers; --cqd-progress is
  // the fill level (files done ÷ files total, the effects.html A3 math).
  btn.classList.remove('cqd-all-success', 'cqd-all-error', 'cqd-all-partial');
  btn.classList.add('cqd-all-busy');
  // U7: tell assistive tech the control is working on something.
  btn.setAttribute('aria-busy', 'true');
  restoreGroupAriaLabel(btn);
  btn.style.setProperty(
    '--cqd-progress',
    total > 0 ? `${Math.round((done / total) * 100)}%` : '0%',
  );
  if (main) main.textContent = uiText.downloading();
  if (sub) {
    sub.textContent =
      failed > 0 ? `${done} → ${total} (${failed} failed)` : `${done} → ${total}`;
  }
}

/** Busy-run hover shows the Cancel All affordance (V1 mouseenter parity). */
function decorateGroupButton(run: GroupRun): void {
  const btn = run.groupButton;
  if (decoratedButtons.has(btn)) return;
  decoratedButtons.add(btn);

  const enter = () => {
    const busy = run.files.some((f) => f.state === 'loading' || f.state === 'pending');
    if (!busy || run.cancelPending) return;
    btn.classList.add('cqd-all-cancel');
    const main = btn.querySelector<HTMLElement>('.cqd-download-all-main');
    const sub = btn.querySelector<HTMLElement>('.cqd-download-all-sub');
    if (main) main.textContent = uiText.cancelAll();
    if (sub) sub.textContent = '';
  };
  const leave = () => {
    if (run.cancelPending) return;
    if (btn.classList.contains('cqd-all-cancel')) {
      btn.classList.remove('cqd-all-cancel');
      updateRunUI(run);
    }
  };
  btn.addEventListener('mouseenter', enter);
  btn.addEventListener('mouseleave', leave);
  run.hoverListeners.push(
    () => btn.removeEventListener('mouseenter', enter),
    () => btn.removeEventListener('mouseleave', leave),
  );
}

function scheduleRunReset(run: GroupRun, delayMs: number): void {
  if (run.resetTimer) clearTimeout(run.resetTimer);
  run.resetTimer = setTimeout(() => {
    run.resetTimer = null;
    if (!isRunSettled(run) && !run.cancelPending) {
      // A new run started while the timer was pending — ignore.
      return;
    }
    const postId = [...runs.entries()].find(([, r]) => r === run)?.[0];
    teardownRun(run);
    if (postId) runs.delete(postId);
  }, delayMs);
}

function teardownRun(run: GroupRun): void {
  if (run.resetTimer) {
    clearTimeout(run.resetTimer);
    run.resetTimer = null;
  }
  for (const off of run.hoverListeners) off();
  run.hoverListeners = [];
  resetGroupButtonVisual(run.groupButton);
}

const bailResetTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

/**
 * Collapsed post: the label counts anchored files that have no button yet, so
 * a run would be partial. Say so on the group button instead of staying silent,
 * then restore the idle visuals.
 */
function showBailFeedback(button: HTMLButtonElement): void {
  const pendingReset = bailResetTimers.get(button);
  if (pendingReset) clearTimeout(pendingReset);
  button.classList.add('cqd-all-error');
  const main = button.querySelector<HTMLElement>('.cqd-download-all-main');
  const sub = button.querySelector<HTMLElement>('.cqd-download-all-sub');
  if (main) main.textContent = 'Expand post';
  if (sub) sub.textContent = 'to download all';
  bailResetTimers.set(
    button,
    setTimeout(() => {
      bailResetTimers.delete(button);
      if (!isGroupBusyButton(button)) resetGroupButtonVisual(button);
    }, GROUP_FEEDBACK_MS),
  );
}

function isGroupBusyButton(button: HTMLButtonElement): boolean {
  return [...runs.values()].some((run) => run.groupButton === button && !isRunSettled(run));
}

/** Restore the group button's idle visuals ("N files" sub-text). */
export function resetGroupButtonVisual(button: HTMLButtonElement): void {
  button.classList.remove(
    'cqd-all-success',
    'cqd-all-error',
    'cqd-all-partial',
    'cqd-all-cancel',
    'cqd-all-cancelled',
    'cqd-all-busy',
  );
  button.style.setProperty('--cqd-progress', '0%');
  button.removeAttribute('aria-busy');
  restoreGroupAriaLabel(button);
  const main = button.querySelector<HTMLElement>('.cqd-download-all-main');
  const sub = button.querySelector<HTMLElement>('.cqd-download-all-sub');
  const count = button.getAttribute('data-cqd-group-count');
  if (main) main.textContent = uiText.downloadAll();
  if (sub) sub.textContent = count ? filesLabel(Number(count)) : '';
}

// ============================================================================
// HELPERS
// ============================================================================

/** Undo the U1 "Retry failed" label once the button leaves that state. */
function restoreGroupAriaLabel(button: HTMLButtonElement): void {
  if (!button.getAttribute('aria-label')?.startsWith('Retry ')) return;
  const count = button.getAttribute('data-cqd-group-count');
  if (count) button.setAttribute('aria-label', downloadAllLabel(Number(count)));
  else button.removeAttribute('aria-label');
}

function stateOfButton(button: HTMLButtonElement): GroupFileState {
  const s = getButtonStateV2(button);
  if (s === 'success') return 'success';
  if (s === 'error') return 'error';
  if (s === 'cancelled' || s === 'cancel') return 'cancelled';
  if (s === 'loading' || s === 'trying') return 'loading';
  return 'pending';
}

function isRunSettled(run: GroupRun): boolean {
  return !run.files.some((f) => f.state === 'loading' || f.state === 'pending');
}

function getRuntime(): GroupRuntime | null {
  // Lazy chrome.runtime fallback — same idiom as download-controller.ts.
  // The bootstrap installs this controller with no runtime; without the
  // fallback, CQD_CANCEL_DOWNLOAD messages were silently dropped (UI flipped
  // to cancelled while the background kept downloading).
  if (runtime) return runtime;
  if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
    runtime = {
      sendMessage: (message: unknown, callback?: () => void) => {
        try {
          chrome.runtime.sendMessage(message, callback ?? (() => void chrome.runtime.lastError));
        } catch { /* channel down — nothing to cancel */ }
      },
    };
  }
  return runtime;
}

/** Test hook: the live run for a post (read-only view). */
export function getRunFor(postId: string): Readonly<GroupRun> | undefined {
  return runs.get(postId);
}

/**
 * Whether a group run for this post is mid-flight (started, not settled).
 *
 * The render seam consults this before rewriting the group button's
 * sub-text: during a run that text is the run machine's progress display
 * (updateRunUI), so a stale-count sync must defer to it — the dataset
 * update alone keeps the post-run reset truthful.
 */
export function isGroupRunBusy(postId: string): boolean {
  const run = runs.get(postId);
  return run !== undefined && !isRunSettled(run);
}
