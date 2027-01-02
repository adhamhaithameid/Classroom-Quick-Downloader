// filepath: extension/tests/v2-download-all-controller.test.ts
/**
 * z57 STAGE 3 — the v2 Download All group state machine.
 *
 * Pins the qa-02 UX contract on the v2 pipeline: staggered per-file requests
 * through the single publish path, progress sub-text, cqd-all-success with
 * auto-reset, cqd-all-error when ALL files fail (partial = success by
 * design), click-during-busy cancel via the existing CQD_CANCEL_DOWNLOAD
 * message, and the idle "N files" restore after reset.
 */
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { createEventBus } from '../src/bus/event-bus';
import type { PageTopicMap } from '../src/contracts/topics';
import { EngineV2 } from '../src/engines/v2/engine-v2';
import { engineRegistry } from '../src/engines/engine-registry';
import type { ViewKind } from '../src/engines/types';
import {
  wireDownloadPath,
  ensurePostClickWiring,
  resetDownloadController,
  SETTLE_WATCHDOG_MS,
  type DownloadRuntime,
} from '../src/v2/render/download-controller';
import {
  installDownloadAllController,
  uninstallDownloadAllController,
  resetDownloadAllController,
  handleDownloadAllClickV2,
  handleRunDownloadAllRequest,
  runDownloadAllForActiveMode,
  getRunFor,
  setGroupApiFiles,
  PER_FILE_STAGGER_MS,
  GROUP_FEEDBACK_MS,
  GROUP_CANCELLED_RESET_MS,
} from '../src/v2/render/download-all-controller';
import { createDownloadButton, getDownloadButtonState } from '../src/ui/download-button/button';
import { deliverBumpsTo } from '../src/privacy/daily-bump';

// These tests read the messages of a download. The daily counts are not part of them.
deliverBumpsTo(() => undefined);

const sendMessage = vi.fn();
const runtime: DownloadRuntime & { sendMessage: ReturnType<typeof vi.fn> } = { sendMessage };

interface Fixture {
  group: HTMLButtonElement;
  files: HTMLButtonElement[];
}

function makePost(fileCount: number, postId = 'post-1'): Fixture {
  const post = document.createElement('article');
  post.setAttribute('data-stream-item-id', postId);
  document.body.appendChild(post);

  const files: HTMLButtonElement[] = [];
  for (let i = 0; i < fileCount; i++) {
    const btn = document.createElement('button');
    btn.className = 'cqd-download-btn';
    btn.setAttribute('data-cqd-file-id', `drive-file-${i}`);
    btn.setAttribute('data-cqd-injected', 'true');
    btn.innerHTML =
      '<span class="cqd-download-icon"></span><span class="cqd-label">Download</span><span class="cqd-error-detail"></span>';
    btn.dataset.cqdUrl = `https://drive.usercontent.google.com/download?id=file-${i}&export=download&confirm=t`;
    btn.dataset.cqdName = `f${i}.pdf`;
    btn.dataset.cqdExt = 'pdf';
    post.appendChild(btn);
    files.push(btn);
  }

  const group = document.createElement('button');
  group.className = 'cqd-download-all-btn';
  group.setAttribute('data-cqd-file-id', `download-all:${postId}`);
  group.setAttribute('data-cqd-injected', 'true');
  group.innerHTML =
    '<span class="cqd-icon-wrapper cqd-download-all-icon-wrapper"><span class="cqd-download-all-icon"></span></span>' +
    '<span class="cqd-download-all-main">Download all</span><span class="cqd-download-all-sub"></span>';
  group.dataset.cqdGroupCount = String(fileCount);
  post.appendChild(group);

  return { group, files };
}

/** The staggered run must have started every file. */
function runStarted(count: number): boolean {
  const requested = requestedPayloads();
  return requested.length === count;
}

const requested: Array<PageTopicMap['download:requested']> = [];
function requestedPayloads(): typeof requested {
  return requested;
}

describe('v2 Download All group machine (z57 S3)', () => {
  let bus: ReturnType<typeof createEventBus<PageTopicMap>>;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    requested.length = 0;
    sendMessage.mockClear();
    resetDownloadController();
    resetDownloadAllController();
    uninstallDownloadAllController();
    bus = createEventBus<PageTopicMap>();
    wireDownloadPath(bus, runtime);
    installDownloadAllController(runtime);
    bus.subscribe('download:requested', (p) => requested.push(p));
  });

  afterEach(() => {
    uninstallDownloadAllController();
    resetDownloadController();
    vi.useRealTimers();
  });

  it('runs from the page header, outside the post, with only the files of that post', () => {
    makePost(3, 'earlier-page');
    const { group, files } = makePost(2, 'details');
    const post = files[0].parentElement!;
    const main = document.createElement('main');
    const header = document.createElement('header');
    header.append(group);
    main.append(header, post);
    document.body.append(main);

    ensurePostClickWiring(post, 'details');
    ensurePostClickWiring(post, 'details');
    group.click();
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 6);
    expect(requested).toHaveLength(2);
  });

  it('starts a staggered run: one download:requested per file, one after the other', () => {
    const { group } = makePost(3);
    handleDownloadAllClickV2('post-1', group);

    expect(requested).toHaveLength(1); // first file enters on the click
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS);
    expect(requested).toHaveLength(2);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS);
    expect(runStarted(3)).toBe(true);
    expect(getRunFor('post-1')).toBeDefined();
  });

  it('shows progress sub-text during the run and success with auto-reset', () => {
    const { group, files } = makePost(2);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(2);
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('0 / 2');
    // Busy carries the water-fill hook (Stillwater D3) — no terminal class yet.
    expect(group.classList.contains('cqd-all-busy')).toBe(true);
    expect(group.className).not.toContain('cqd-all-success');
    expect(group.className).not.toContain('cqd-all-error');
    expect(group.className).not.toContain('cqd-all-cancel');

    // Both settle saved.
    for (const p of requestedPayloads()) {
      bus.publish('download:settled', { requestId: p.requestId, outcome: { status: 'saved' } });
    }
    expect(group.classList.contains('cqd-all-success')).toBe(true);
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('2 / 2');
    expect(group.querySelector('.cqd-download-all-main')?.textContent).toBe('Downloaded');
    expect(getDownloadButtonState(files[0])).toBe('success');

    // Auto-reset after the GROUP_FEEDBACK window.
    vi.advanceTimersByTime(GROUP_FEEDBACK_MS + 10);
    expect(group.classList.contains('cqd-all-success')).toBe(false);
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('2 files');
  });

  it('fills with green: cqd-all-busy + --cqd-progress = done ÷ total, reset on settle', () => {
    const { group } = makePost(2, 'post-ring');
    handleDownloadAllClickV2('post-ring', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);

    // Busy: the tank level starts at zero and the busy class is on.
    expect(group.classList.contains('cqd-all-busy')).toBe(true);
    expect(group.getAttribute('aria-busy')).toBe('true');
    expect(group.style.getPropertyValue('--cqd-progress')).toBe('0');

    // One of two saved → the green reaches 50%.
    const payloads = requestedPayloads();
    bus.publish('download:settled', {
      requestId: payloads[0].requestId,
      outcome: { status: 'saved' },
    });
    expect(group.style.getPropertyValue('--cqd-progress')).toBe('50');
    expect(group.classList.contains('cqd-all-busy')).toBe(true);

    // Terminal: the water leaves with the busy class and the level resets.
    bus.publish('download:settled', {
      requestId: payloads[1].requestId,
      outcome: { status: 'saved' },
    });
    expect(group.classList.contains('cqd-all-busy')).toBe(false);
    expect(group.hasAttribute('aria-busy')).toBe(false);
    expect(group.style.getPropertyValue('--cqd-progress')).toBe('0');

    // Post-feedback reset restores the idle button with the level still at 0.
    vi.advanceTimersByTime(GROUP_FEEDBACK_MS + 10);
    expect(group.style.getPropertyValue('--cqd-progress')).toBe('0');
  });

  it('drives cqd-all-error only when ALL files fail; partial failure is a success state', () => {
    const { group } = makePost(2, 'post-err');
    handleDownloadAllClickV2('post-err', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);

    const payloads = requestedPayloads();
    bus.publish('download:settled', {
      requestId: payloads[0].requestId,
      outcome: { status: 'failed', detail: '403' },
    });
    // One still loading — group stays busy (no terminal class yet).
    expect(group.classList.contains('cqd-all-error')).toBe(false);
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('0 / 2');

    bus.publish('download:settled', {
      requestId: payloads[1].requestId,
      outcome: { status: 'failed', detail: '403' },
    });
    expect(group.classList.contains('cqd-all-error')).toBe(true);
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('2 files');

    // Partial: one ok, one failed → success state (V1 design parity).
    const { group: g2 } = makePost(2, 'post-partial');
    handleDownloadAllClickV2('post-partial', g2);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    const p2 = requestedPayloads().slice(-2);
    bus.publish('download:settled', { requestId: p2[0].requestId, outcome: { status: 'saved' } });
    bus.publish('download:settled', { requestId: p2[1].requestId, outcome: { status: 'failed' } });
    expect(g2.classList.contains('cqd-all-success')).toBe(true);
    expect(g2.querySelector('.cqd-download-all-sub')?.textContent).toBe('1 file');
  });

  it('U1: failed files stay on the button and a click retries only them', () => {
    const { group } = makePost(3, 'post-retry');
    handleDownloadAllClickV2('post-retry', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 4);
    const [a, b, c] = requestedPayloads();
    bus.publish('download:settled', { requestId: a.requestId, outcome: { status: 'saved' } });
    bus.publish('download:settled', { requestId: b.requestId, outcome: { status: 'failed', detail: '403' } });
    bus.publish('download:settled', { requestId: c.requestId, outcome: { status: 'saved' } });

    expect(group.classList.contains('cqd-all-partial')).toBe(true);
    expect(group.querySelector('.cqd-download-all-main')?.textContent).toBe('Try again');
    expect(group.getAttribute('aria-label')).toBe('Try again, 1 file');

    // No auto-reset: the failure is still there long after the old 3 s window.
    vi.advanceTimersByTime(GROUP_FEEDBACK_MS * 10);
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('1 file');

    // The click retries only the failed file.
    const before = requested.length;
    expect(handleDownloadAllClickV2('post-retry', group)).toBe(true);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 4);
    expect(requested.length).toBe(before + 1);
    const retried = requested[requested.length - 1];
    expect(retried.file.fileId).toBe(b.file.fileId);
    expect(group.classList.contains('cqd-all-partial')).toBe(false);

    bus.publish('download:settled', { requestId: retried.requestId, outcome: { status: 'saved' } });
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('3 / 3');
    vi.advanceTimersByTime(GROUP_FEEDBACK_MS + 10);
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('3 files');
    expect(group.getAttribute('aria-label')).toBe('Download post, 3 files');
  });

  it('U1: an all-failed group offers the retry too', () => {
    const { group } = makePost(2, 'post-allfail');
    handleDownloadAllClickV2('post-allfail', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    for (const p of requestedPayloads().slice(-2)) {
      bus.publish('download:settled', { requestId: p.requestId, outcome: { status: 'failed' } });
    }
    expect(group.classList.contains('cqd-all-error')).toBe(true);
    expect(group.querySelector('.cqd-download-all-main')?.textContent).toBe('Try again');
  });

  it('click during a busy run cancels: CQD_CANCEL_DOWNLOAD per in-flight file + cqd-all-cancelled', () => {
    const { group, files } = makePost(2);
    handleDownloadAllClickV2('post-1', group);
    expect(getDownloadButtonState(files[0])).toBe('loading'); // first file on the click

    // Click again mid-run → cancel path.
    group.dataset.cqdCancelable = 'true'; // past the double-click window
    handleDownloadAllClickV2('post-1', group);

    expect(group.classList.contains('cqd-all-cancelled')).toBe(true);
    expect(group.querySelector('.cqd-download-all-main')?.textContent).toBe('Cancelled');
    expect(getDownloadButtonState(files[0])).toBe('cancelled');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'CQD_CANCEL_DOWNLOAD',
      requestId: requestedPayloads()[0].requestId,
    }, expect.any(Function));

    // Cancelled group resets after the short window.
    vi.advanceTimersByTime(GROUP_CANCELLED_RESET_MS + 10);
    expect(group.classList.contains('cqd-all-cancelled')).toBe(false);
  });

  it('never double-publishes: a busy group click cancels instead of re-requesting', () => {
    const { group } = makePost(3);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(3);

    group.dataset.cqdCancelable = 'true'; // past the double-click window
    handleDownloadAllClickV2('post-1', group); // busy → cancel, not more requests
    expect(requested).toHaveLength(3);
  });

  it('a cancelled run leaves not-yet-started files unpublished and accounted for', () => {
    const { group, files } = makePost(3);
    handleDownloadAllClickV2('post-1', group); // file 0 started on the click

    group.dataset.cqdCancelable = 'true'; // past the double-click window
    handleDownloadAllClickV2('post-1', group); // cancel
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 5 + GROUP_CANCELLED_RESET_MS); // the other starts, and the reset

    expect(requested).toHaveLength(1); // files 1 and 2 never published
    // Every file in a cancelled run is accounted for: the in-flight file got
    // the CQD_CANCEL_DOWNLOAD message, never-started ones flipped cancelled.
    expect(getDownloadButtonState(files[1])).toBe('cancelled');
    expect(getDownloadButtonState(files[2])).toBe('cancelled');
    expect(group.classList.contains('cqd-all-cancelled')).toBe(false); // reset already landed
  });

  it('a fresh click after the reset starts a clean new run', () => {
    const { group } = makePost(2);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    for (const p of requestedPayloads()) {
      bus.publish('download:settled', { requestId: p.requestId, outcome: { status: 'saved' } });
    }
    vi.advanceTimersByTime(GROUP_FEEDBACK_MS + 10); // reset

    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(4); // 2 from the first run + 2 from the second
  });

  it('deduplicates per-file buttons by canonical id when enumerating the group', () => {
    const { group, files } = makePost(2);
    // Simulate the same file appearing twice (duplicate button).
    const dup = files[0].cloneNode(true) as HTMLButtonElement;
    files[0].parentElement!.appendChild(dup);

    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(2); // one per unique file id
  });

  it('cancel reaches the background with NO injected runtime (lazy chrome.runtime fallback)', () => {
    // Production bootstrap installs the group controller WITHOUT a runtime
    // (v2_bootstrap.content.ts) — cancel must fall back to chrome.runtime
    // .sendMessage exactly like the single-file controller does.
    const chromeSend = vi.fn();
    const g = globalThis as { chrome?: { runtime?: Record<string, unknown> } };
    (globalThis as unknown as { chrome: unknown }).chrome = {
      ...g.chrome,
      runtime: {
        ...g.chrome?.runtime,
        sendMessage: chromeSend,
        lastError: undefined,
      },
    };
    installDownloadAllController(null); // explicit NO runtime, as in production

    const { group } = makePost(2);
    handleDownloadAllClickV2('post-1', group); // file 0 enters the pipeline
    group.dataset.cqdCancelable = 'true'; // past the double-click window
    handleDownloadAllClickV2('post-1', group); // Cancel All

    expect(group.classList.contains('cqd-all-cancelled')).toBe(true);
    // The lazy wrapper mirrors chrome.runtime.sendMessage(message, callback);
    // the MESSAGE shape is the contract under test.
    expect(chromeSend.mock.calls[0]?.[0]).toEqual({
      type: 'CQD_CANCEL_DOWNLOAD',
      requestId: requestedPayloads()[0].requestId,
    });
  });

  it('the group machine survives an init→destroy→init cycle (orchestrator navigation)', async () => {
    // EngineV2.destroy() runs on EVERY view change; the group machine's run
    // state dies with the page, but the machine itself (click handler +
    // settled listener + bus) is wired once per document and must survive.
    const initEngine = async (): Promise<void> => {
      const engine = new EngineV2();
      const controller = new AbortController();
      controller.abort(); // skip waitForContentReady
      await engine.init('stream' as ViewKind, controller.signal);
      engine.destroy();
    };

    await initEngine(); // first navigation
    await initEngine(); // a second one — the very next Classroom view

    const { group, files } = makePost(2);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(2);
    expect(getDownloadButtonState(files[0])).toBe('loading');

    for (const p of requestedPayloads()) {
      bus.publish('download:settled', { requestId: p.requestId, outcome: { status: 'saved' } });
    }
    expect(group.classList.contains('cqd-all-success')).toBe(true);
    expect(group.querySelector('.cqd-download-all-main')?.textContent).toBe('Downloaded');
  });
});

// ===========================================================================
// Bug 2.1 — the Alt+Shift+D keyboard path. The background relays
// CQD_RUN_DOWNLOAD_ALL to the tab; in v2 mode the group controller runs the
// first eligible (≥2 files, not busy) group — V1's download_all.content.ts
// handler keeps owning legacy/shadow modes.
// ===========================================================================
describe('CQD_RUN_DOWNLOAD_ALL shortcut (v2 hotkey path)', () => {
  let bus: ReturnType<typeof createEventBus<PageTopicMap>>;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    requested.length = 0;
    sendMessage.mockClear();
    resetDownloadController();
    resetDownloadAllController();
    uninstallDownloadAllController();
    bus = createEventBus<PageTopicMap>();
    wireDownloadPath(bus, runtime);
    installDownloadAllController(runtime);
    bus.subscribe('download:requested', (p) => requested.push(p));
  });

  afterEach(() => {
    uninstallDownloadAllController();
    resetDownloadController();
    vi.useRealTimers();
  });

  it('runs the first eligible group (≥2 files, idle)', () => {
    makePost(3, 'post-1');
    makePost(2, 'post-2');

    expect(handleRunDownloadAllRequest()).toBe(true);
    expect(getRunFor('post-1')).toBeDefined();
    expect(requested).toHaveLength(1); // first file enters on the run start
  });

  it('returns false (and starts nothing) when no group is eligible', () => {
    makePost(1, 'post-1'); // below the ≥2-files threshold

    expect(handleRunDownloadAllRequest()).toBe(false);
    expect(requested).toHaveLength(0);
    expect(getRunFor('post-1')).toBeUndefined();
  });

  it('runs a group with fewer single buttons than the decision count (eligibility is not a DOM census)', () => {
    // The button's eligibility comes from the placement DECISION (recorded
    // on the group button as data-cqd-group-count), not from counting
    // .cqd-download-btn nodes — a collapsed or mid-render post can hold a
    // placed group button while its single buttons are absent, and the
    // hotkey must reach the same run path the button click uses.
    const { group, files } = makePost(2, 'post-1');
    files[1].remove(); // only ONE single button reachable now

    expect(handleRunDownloadAllRequest()).toBe(true);
    expect(getRunFor('post-1')).toBeDefined();
    expect(requested).toHaveLength(1); // the reachable file enters the run
    expect(group.isConnected).toBe(true);
  });

  it('skips a group whose decision count is below the threshold (mixed-post regression)', () => {
    // A post whose downloadable-attachment count is 1 never gets a group
    // decision in production; a stale/hand-made count="1" button must not
    // be hotkey-runnable (V1: 1 registered file < MIN_FILES_FOR_DOWNLOAD_ALL).
    makePost(1, 'post-1');

    expect(handleRunDownloadAllRequest()).toBe(false);
    expect(requested).toHaveLength(0);
    expect(getRunFor('post-1')).toBeUndefined();
  });

  it('skips a busy group and does not restart it', () => {
    const { group } = makePost(2, 'post-1');
    handleDownloadAllClickV2('post-1', group);
    const started = requestedPayloads().length;
    expect(started).toBe(1);

    expect(handleRunDownloadAllRequest()).toBe(false);
    expect(requestedPayloads().length).toBe(1); // no new request issued
    expect(getRunFor('post-1')).toBeDefined();
  });
});

// ===========================================================================
// Follow-up — v3 hotkey parity. EngineV3 (API beta) delegates ALL DOM to
// EngineV2, so v3 renders the same group buttons — but the bootstrap's
// CQD_RUN_DOWNLOAD_ALL listener was mode-gated to 'v2' only, leaving the
// hotkey dead in v3. The mode gate now lives in the controller
// (runDownloadAllForActiveMode): modes whose DOM engine is EngineV2 — 'v2'
// AND 'v3' — run the same first-eligible-group path; legacy/shadow return
// null so the V1 entrypoint handler keeps owning those modes.
// ===========================================================================
describe('CQD_RUN_DOWNLOAD_ALL shortcut (v3 mode parity)', () => {
  let bus: ReturnType<typeof createEventBus<PageTopicMap>>;
  const registryMode = () =>
    (engineRegistry as unknown as { getMode: () => string }).getMode();

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    requested.length = 0;
    sendMessage.mockClear();
    resetDownloadController();
    resetDownloadAllController();
    uninstallDownloadAllController();
    bus = createEventBus<PageTopicMap>();
    wireDownloadPath(bus, runtime);
    installDownloadAllController(runtime);
    bus.subscribe('download:requested', (p) => requested.push(p));
  });

  afterEach(() => {
    uninstallDownloadAllController();
    resetDownloadController();
    engineRegistry.setMode('legacy'); // the singleton must not leak modes
    vi.useRealTimers();
  });

  it('v3 mode: the hotkey reaches the group controller', () => {
    makePost(2, 'post-v3');
    engineRegistry.setMode('v3');

    expect(runDownloadAllForActiveMode()).toBe(true);
    expect(getRunFor('post-v3')).toBeDefined();
    expect(requested).toHaveLength(1);
    expect(registryMode()).toBe('v3');
  });

  it('v2 mode: unchanged gate through the same seam', () => {
    makePost(2, 'post-v2');
    engineRegistry.setMode('v2');

    expect(runDownloadAllForActiveMode()).toBe(true);
    expect(getRunFor('post-v2')).toBeDefined();
  });

  it('legacy and shadow modes return null (the V1 entrypoint owns them)', () => {
    makePost(2, 'post-legacy');

    engineRegistry.setMode('legacy');
    expect(runDownloadAllForActiveMode()).toBeNull();

    engineRegistry.setMode('shadow');
    expect(runDownloadAllForActiveMode()).toBeNull();

    expect(requested).toHaveLength(0);
    expect(getRunFor('post-legacy')).toBeUndefined();
  });

  it('v3 mode with no eligible group reports no-group (false, not null)', () => {
    makePost(1, 'post-v3-empty');
    engineRegistry.setMode('v3');

    expect(runDownloadAllForActiveMode()).toBe(false);
  });
  it('API-only files join the run through the same publish path (v3-base phase 2)', () => {
    const { group } = makePost(2);
    setGroupApiFiles('post-1', [
      {
        fileId: 'API_DRIVE_ID_0000000001',
        url: 'https://drive.google.com/uc?export=download&id=API_DRIVE_ID_0000000001',
        name: 'hidden.pdf',
        ext: 'pdf',
      },
    ]);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);

    expect(requested).toHaveLength(3);
    expect(requested[2]!.file.fileId).toBe('API_DRIVE_ID_0000000001');
    expect(requested[2]!.file.url).toContain('API_DRIVE_ID_0000000001');
    expect(requested[2]!.file.ext).toBe('pdf');
    // No DOM node joined the page for it.
    expect(document.querySelectorAll('.cqd-download-btn')).toHaveLength(2);
  });

  it('API files already covered by a DOM button are not requested twice', () => {
    const { group } = makePost(2);
    setGroupApiFiles('post-1', [
      { fileId: 'drive-file-0', url: 'https://x/dup', name: 'f0.pdf', ext: 'pdf' },
    ]);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(2);
  });

  it('with no API files the run is exactly the DOM buttons (flag OFF pin)', () => {
    const { group } = makePost(2);
    setGroupApiFiles('post-1', []);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(2);
  });

  it('collapsed post: API files + anchored files but no DOM buttons → no partial run (finding 1)', () => {
    // Collapsed accordion post: placement emits no single buttons, yet the
    // label counts 2 anchored + 1 API = 3. A run of only the API file would
    // download 1 of the 3 the label promises — bail instead.
    const { group } = makePost(0);
    group.dataset.cqdGroupCount = '3';
    setGroupApiFiles('post-1', [
      { fileId: 'API_ONLY_0000000000001', url: 'https://drive.google.com/uc?export=download&id=API_ONLY_0000000000001', name: 'a.pdf', ext: 'pdf' },
    ]);
    expect(handleRunDownloadAllRequest()).toBe(false);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(0);
    expect(getRunFor('post-1')).toBeUndefined();
  });

  it('d2li: the collapsed-post bail shows a visible status on the group button, then resets', () => {
    const { group } = makePost(0);
    group.dataset.cqdGroupCount = '3';
    setGroupApiFiles('post-1', [
      { fileId: 'API_ONLY_0000000000001', url: 'https://drive.google.com/uc?export=download&id=API_ONLY_0000000000001', name: 'a.pdf', ext: 'pdf' },
    ]);
    expect(handleDownloadAllClickV2('post-1', group)).toBe(false);
    expect(requested).toHaveLength(0);
    expect(group.classList.contains('cqd-all-error')).toBe(true);
    expect(group.querySelector('.cqd-download-all-main')?.textContent).toBe('Try again');
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('Open the post first');
    vi.advanceTimersByTime(GROUP_FEEDBACK_MS + 10);
    expect(group.classList.contains('cqd-all-error')).toBe(false);
    expect(group.querySelector('.cqd-download-all-main')?.textContent).toBe('Download post');
    expect(group.querySelector('.cqd-download-all-sub')?.textContent).toBe('3 files');
  });

  it('d2li: an API file whose Drive id a dataid-/url- DOM button already carries is not requested twice', () => {
    const { group, files } = makePost(2);
    files[0].setAttribute('data-cqd-file-id', 'dataid-9-3');
    files[0].dataset.cqdUrl = 'https://drive.usercontent.google.com/download?id=FILE_SHARED_0001&export=download&confirm=t';
    files[1].setAttribute('data-cqd-file-id', 'url-https://example.com/other');
    files[1].dataset.cqdUrl = 'https://drive.usercontent.google.com/download?id=FILE_OTHER_0002&export=download&confirm=t';
    setGroupApiFiles('post-1', [
      { fileId: 'drive-FILE_SHARED_0001', url: 'https://drive.google.com/uc?export=download&id=FILE_SHARED_0001', name: 'a.pdf', ext: 'pdf' },
      { fileId: 'drive-FILE_OTHER_0002', url: 'https://drive.google.com/uc?export=download&id=FILE_OTHER_0002', name: 'b.pdf', ext: 'pdf' },
      { fileId: 'drive-FILE_NEW_0003', url: 'https://drive.google.com/uc?export=download&id=FILE_NEW_0003', name: 'c.pdf', ext: 'pdf' },
    ]);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 5);
    expect(requested.map((r) => r.file.fileId).sort()).toEqual(
      ['dataid-9-3', 'drive-FILE_NEW_0003', 'url-https://example.com/other'].sort(),
    );
  });

  it('API-only post (no anchored files, no DOM buttons) still runs (details-page shape)', () => {
    const { group } = makePost(0);
    group.dataset.cqdGroupCount = '2';
    setGroupApiFiles('post-1', [
      { fileId: 'API_A_00000000000000001', url: 'https://drive.google.com/uc?export=download&id=API_A_00000000000000001', name: 'a.pdf', ext: 'pdf' },
      { fileId: 'API_B_00000000000000001', url: 'https://drive.google.com/uc?export=download&id=API_B_00000000000000001', name: 'b.pdf', ext: 'pdf' },
    ]);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(2);
  });

  const API_ONE = {
    fileId: 'API_ONLY_0000000000009',
    url: 'https://drive.google.com/uc?export=download&id=API_ONLY_0000000000009',
    name: 'a.pdf',
    ext: 'pdf',
  };

  it('review 6 #3: a reset while an API-only request is in flight does not let a re-click re-request it', () => {
    const { group } = makePost(2);
    setGroupApiFiles('post-1', [API_ONE]);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(3);

    resetDownloadAllController(); // destroy/init drops the live run
    setGroupApiFiles('post-1', [API_ONE]);
    handleDownloadAllClickV2('post-1', group);
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested).toHaveLength(3); // API file NOT requested again
  });

  it('review 6 #3: once the API request settles it can be requested again', () => {
    const { group } = makePost(0);
    group.dataset.cqdGroupCount = '1';
    setGroupApiFiles('post-1', [API_ONE]);
    handleDownloadAllClickV2('post-1', group);
    expect(requested).toHaveLength(1);
    bus.publish('download:settled', {
      requestId: requested[0]!.requestId,
      outcome: { status: 'saved' },
    });
    vi.advanceTimersByTime(GROUP_FEEDBACK_MS + 100);
    handleDownloadAllClickV2('post-1', group);
    expect(requested).toHaveLength(2);
  });

  it('review 6 #4: an untrusted (script-made) click does not download API-only files', () => {
    const { group } = makePost(2);
    setGroupApiFiles('post-1', [API_ONE]);
    ensurePostClickWiring(group.closest<HTMLElement>('[data-stream-item-id]')!);
    group.click(); // element.click() from script: isTrusted === false
    vi.advanceTimersByTime(PER_FILE_STAGGER_MS * 3);
    expect(requested.map((r) => r.file.fileId)).not.toContain(API_ONE.fileId);
    expect(requested).toHaveLength(2); // DOM files only
  });

  it('review final #1: an API file whose request the watchdog dropped can be requested again', () => {
    const { group } = makePost(0);
    group.dataset.cqdGroupCount = '1';
    setGroupApiFiles('post-1', [API_ONE]);
    handleDownloadAllClickV2('post-1', group);
    expect(requested).toHaveLength(1);
    // The background never answers: both watchdog stages fire, nothing settles.
    vi.advanceTimersByTime(SETTLE_WATCHDOG_MS * 3);
    resetDownloadAllController();
    setGroupApiFiles('post-1', [API_ONE]);
    handleDownloadAllClickV2('post-1', group);
    expect(requested).toHaveLength(2);
  });

  it('v2qe: a request the watchdog drops still settles its group run (no hang on Downloading)', () => {
    const { group, files } = makePost(1);
    handleDownloadAllClickV2('post-1', group);
    expect(requested).toHaveLength(1);
    expect(group.classList.contains('cqd-all-busy')).toBe(true);
    // The background never answers: both watchdog stages fire.
    vi.advanceTimersByTime(SETTLE_WATCHDOG_MS * 2 + 10);
    expect(getDownloadButtonState(files[0])).toBe('error');
    expect(group.classList.contains('cqd-all-busy')).toBe(false);
    expect(group.classList.contains('cqd-all-error')).toBe(true);
  });

  it('review final #1: a genuinely in-flight API request is still skipped by the next run', () => {
    const { group } = makePost(0);
    group.dataset.cqdGroupCount = '1';
    setGroupApiFiles('post-1', [API_ONE]);
    handleDownloadAllClickV2('post-1', group);
    expect(requested).toHaveLength(1);
    resetDownloadAllController();
    setGroupApiFiles('post-1', [API_ONE]);
    handleDownloadAllClickV2('post-1', group);
    expect(requested).toHaveLength(1);
  });

  it('review final #3: reset drops the remembered click so it cannot taint a later run', () => {
    const { group } = makePost(0);
    group.dataset.cqdGroupCount = '1';
    setGroupApiFiles('post-1', [API_ONE]);
    group.click(); // untrusted click; no wired handler consumes it
    resetDownloadAllController();
    setGroupApiFiles('post-1', [API_ONE]);
    handleDownloadAllClickV2('post-1', group); // direct call, no click event
    expect(requested.map((r) => r.file.fileId)).toContain(API_ONE.fileId);
  });

  /** A row of the To-do page: the button stands alone, and the files are not on the page. */
  function lonelyRow(): HTMLButtonElement {
    const box = document.createElement('span');
    box.setAttribute('data-stream-item-id', 'todo-1');
    const button = createDownloadButton('post');
    box.append(button);
    document.body.append(box);
    setGroupApiFiles('todo-1', [{ fileId: 'drive-todo', url: 'https://drive.usercontent.google.com/download?id=drive-todo', name: 'a.pdf', ext: 'pdf' }]);
    return button;
  }
  const fail = (detail: string): void => {
    for (const p of requestedPayloads().splice(0)) {
      bus.publish('download:settled', { requestId: p.requestId, outcome: { status: 'failed', detail } });
    }
  };

  it('a failed run whose button is gone: a click on the new button starts a new run', () => {
    const old = lonelyRow();
    handleDownloadAllClickV2('todo-1', old);
    fail('no');
    old.parentElement!.remove();
    const button = lonelyRow();
    expect(handleDownloadAllClickV2('todo-1', button)).toBe(true);
    expect(requestedPayloads()).toHaveLength(1);
    expect(getDownloadButtonState(button)).toBe('loading');
  });

  it('shows why a file that has no button of its own failed', () => {
    const button = lonelyRow();
    handleDownloadAllClickV2('todo-1', button);
    fail('The teacher locked downloads for this file.');
    expect(button.querySelector('.cqd-download-all-sub')?.textContent).toBe('The teacher locked downloads for this file.');
    expect(button.getAttribute('aria-label')).toContain('locked downloads');
  });
});
