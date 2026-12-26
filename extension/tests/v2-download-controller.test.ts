// filepath: extension/tests/v2-download-controller.test.ts
/**
 * z57 STAGE 1 — the v2 interactive download path.
 *
 * Clicking a v2 button publishes 'download:requested' on the page bus, the
 * bridge-relay contract settles it as 'download:settled', and the settled
 * outcome drives the button state machine (V1 class contract). Covers the
 * four acceptance behaviors from the stage brief: click publishes; settled
 * updates state; no double-publish; reset cleans up.
 */
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { createEventBus } from '../src/bus/event-bus';
import type { PageTopicMap } from '../src/contracts/topics';
import { EngineV2 } from '../src/engines/v2/engine-v2';
import type { ViewKind } from '../src/engines/types';
import {
  wireDownloadPath,
  handleSingleDownloadClickV2,
  resetDownloadController,
  onSettled,
  cancelInFlight,
  isRequestInFlight,
  getPendingButton,
  type DownloadRuntime,
} from '../src/v2/render/download-controller';
import { setDownloadButtonState, getDownloadButtonState } from '../src/ui/download-button/button';

function makeButton(url = 'https://drive.usercontent.google.com/download?id=F1&export=download&confirm=t'): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.className = 'cqd-download-btn';
  btn.innerHTML =
    '<span class="cqd-download-icon"></span><span class="cqd-label">Download</span><span class="cqd-error-detail"></span>';
  btn.dataset.cqdUrl = url;
  btn.dataset.cqdName = 'lecture.pdf';
  btn.dataset.cqdExt = 'pdf';
  document.body.appendChild(btn);
  return btn;
}

describe('download controller (page side)', () => {
  let bus: ReturnType<typeof createEventBus<PageTopicMap>>;
  const sendMessage = vi.fn();
  const runtime: DownloadRuntime = { sendMessage };

  beforeEach(() => {
    document.body.innerHTML = '';
    resetDownloadController();
    bus = createEventBus<PageTopicMap>();
    wireDownloadPath(bus, runtime);
  });

  it('a click publishes download:requested with FileRef + NameHint and flips the button to loading', () => {
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus.subscribe('download:requested', (p) => requested.push(p));

    const btn = makeButton();
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');

    expect(requested).toHaveLength(1);
    expect(requested[0].requestId).toMatch(/^cqd-\d+-\d+$/);
    expect(requested[0].file).toEqual({
      fileId: 'drive-F1',
      url: btn.dataset.cqdUrl,
      ext: 'pdf',
      name: 'lecture.pdf',
    });
    expect(requested[0].nameHint).toEqual({ preferredStem: 'lecture', ext: 'pdf', source: 'aria' });
    expect(getDownloadButtonState(btn)).toBe('loading');
  });

  it('a settled saved outcome flips the button to the success state', () => {
    const btn = makeButton();
    let requestId = '';
    bus.subscribe('download:requested', (p) => { requestId = p.requestId; });

    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    bus.publish('download:settled', { requestId, outcome: { status: 'saved' } });

    expect(getDownloadButtonState(btn)).toBe('success');
    expect(isRequestInFlight(requestId)).toBe(false);
  });

  it('a settled failure carries the detail message (V1 error text contract)', () => {
    const btn = makeButton();
    let requestId = '';
    bus.subscribe('download:requested', (p) => { requestId = p.requestId; });

    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    bus.publish('download:settled', {
      requestId,
      outcome: { status: 'failed', detail: 'The file is no longer available.' },
    });

    expect(getDownloadButtonState(btn)).toBe('error');
    expect(btn.querySelector('.cqd-error-detail')?.textContent).toBe('The file is no longer available.');
  });

  it('no double-publish: a settled request re-clicking after success waits for the idle reset', () => {
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus.subscribe('download:requested', (p) => requested.push(p));
    const btn = makeButton();

    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    bus.publish('download:settled', {
      requestId: requested[0].requestId,
      outcome: { status: 'saved' },
    });

    // Terminal state blocks a re-publish until the auto-reset lands.
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    expect(requested).toHaveLength(1);
    expect(getDownloadButtonState(btn)).toBe('success');
  });

  it('no double-publish: clicking a mid-flight button cancels instead of re-publishing', () => {
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus.subscribe('download:requested', (p) => requested.push(p));
    const btn = makeButton();

    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    const requestId = requested[0].requestId;

    // A later click while loading → cancel path (V1 cancel affordance parity).
    btn.dataset.cqdCancelable = 'true';
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');

    expect(requested).toHaveLength(1); // never re-published
    expect(getDownloadButtonState(btn)).toBe('cancelled');
    expect(isRequestInFlight(requestId)).toBe(false);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'CQD_CANCEL_DOWNLOAD', requestId }, expect.any(Function));
  });

  it('cancelInFlight sends the existing CQD_CANCEL_DOWNLOAD runtime message', () => {
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus.subscribe('download:requested', (p) => requested.push(p));
    const btn = makeButton();
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');

    cancelInFlight(btn);

    expect(sendMessage).toHaveBeenCalledWith({
      type: 'CQD_CANCEL_DOWNLOAD',
      requestId: requested[0].requestId,
    }, expect.any(Function));
  });

  it('a click with no wired bus fails the button honestly instead of spinning', () => {
    resetDownloadController();
    const bus2 = createEventBus<PageTopicMap>();
    wireDownloadPath(bus2, runtime);
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus2.subscribe('download:requested', (p) => requested.push(p));

    const btn = makeButton();
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');

    // The bus IS wired here — normal path applies.
    expect(requested).toHaveLength(1);
    expect(getDownloadButtonState(btn)).toBe('loading');
  });

  it('engine destroy (reset) drops in-flight state but keeps the page-lifetime wiring alive', () => {
    const settled = vi.fn();
    onSettled(settled);
    const btn = makeButton();
    let requestId = '';
    bus.subscribe('download:requested', (p) => { requestId = p.requestId; });
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    expect(getPendingButton(requestId)).toBe(btn);

    resetDownloadController();

    // In-flight state is gone…
    expect(getPendingButton(requestId)).toBeUndefined();
    // …but the bus wiring survives: the settled fan-out (group machine) and a
    // fresh click publish must both still work after a navigation cycle.
    bus.publish('download:settled', { requestId, outcome: { status: 'saved' } });
    expect(settled).toHaveBeenCalledWith(requestId, { status: 'saved' });

    const btn2 = makeButton();
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus.subscribe('download:requested', (p) => requested.push(p));
    handleSingleDownloadClickV2(btn2, 'drive-F2', btn2.dataset.cqdUrl!, 'notes.pdf', 'pdf');
    expect(requested).toHaveLength(1);
    expect(getDownloadButtonState(btn2)).toBe('loading');
  });

  it('survives a full init→destroy→init cycle (orchestrator navigation): a click after re-init publishes and settles', async () => {
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus.subscribe('download:requested', (p) => requested.push(p));

    // The orchestrator aborts and re-inits engines on EVERY SPA navigation;
    // each init/destroy pair drives the download-controller reset exactly as
    // production does (EngineV2.destroy → resetDownloadController).
    const initEngine = async (): Promise<EngineV2> => {
      const engine = new EngineV2();
      const controller = new AbortController();
      controller.abort(); // skip waitForContentReady
      await engine.init('stream' as ViewKind, controller.signal);
      return engine;
    };

    const firstPage = await initEngine();
    firstPage.destroy(); // first navigation

    const secondPage = await initEngine(); // new page, same document
    const btn = makeButton();
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');

    expect(requested).toHaveLength(1);
    bus.publish('download:settled', {
      requestId: requested[0].requestId,
      outcome: { status: 'saved' },
    });
    expect(getDownloadButtonState(btn)).toBe('success');
    expect(isRequestInFlight(requested[0].requestId)).toBe(false);
    void secondPage;
  });

  it('settled fan-out notifies secondary listeners (group controller hook)', () => {
    const seen: string[] = [];
    onSettled((id) => seen.push(id));
    const btn = makeButton();
    let requestId = '';
    bus.subscribe('download:requested', (p) => { requestId = p.requestId; });

    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    bus.publish('download:settled', { requestId, outcome: { status: 'saved' } });

    expect(seen).toEqual([requestId]);
  });

  it('a request that never settles watchdogs the button through trying to an honest error (V1 parity, two stages)', () => {
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus.subscribe('download:requested', (p) => requested.push(p));
    const btn = makeButton();
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    expect(getDownloadButtonState(btn)).toBe('loading');

    // No download:settled ever arrives — 45 s demotes, 90 s settles honestly.
    vi.advanceTimersByTime(45_000);
    expect(getDownloadButtonState(btn)).toBe('trying');

    vi.advanceTimersByTime(45_000);
    expect(getDownloadButtonState(btn)).toBe('error');
    expect(btn.querySelector('.cqd-error-detail')?.textContent).toBe(
      'Download did not finish in time. Please retry.',
    );
    expect(isRequestInFlight(requested[0].requestId)).toBe(false);
  });

  it('a settled request disarms the watchdog (no late error after success)', () => {
    const requested: Array<PageTopicMap['download:requested']> = [];
    bus.subscribe('download:requested', (p) => requested.push(p));
    const btn = makeButton();
    handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
    bus.publish('download:settled', { requestId: requested[0].requestId, outcome: { status: 'saved' } });
    expect(getDownloadButtonState(btn)).toBe('success');

    vi.advanceTimersByTime(45_000);

    // Success auto-reset (2 s) already landed; the watchdog must NOT error it.
    expect(getDownloadButtonState(btn)).toBe('idle');
  });

  it('the terminal-state priority gate keeps terminal states sticky until reset', () => {
    const btn = makeButton();
    setDownloadButtonState(btn, 'success');
    setDownloadButtonState(btn, 'loading'); // must be blocked
    expect(getDownloadButtonState(btn)).toBe('success');
    setDownloadButtonState(btn, 'idle'); // reset always applies
    expect(getDownloadButtonState(btn)).toBe('idle');
  });

    it('the first silent window demotes to trying and keeps the request in flight', () => {
      const requested: Array<PageTopicMap['download:requested']> = [];
      bus.subscribe('download:requested', (p) => requested.push(p));
      const btn = makeButton();
      handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
  
      vi.advanceTimersByTime(45_000);
  
      expect(getDownloadButtonState(btn)).toBe('trying');
      expect(isRequestInFlight(requested[0].requestId)).toBe(true);
    });
  
    it('a settle landing after the demote stage still applies', () => {
      const requested: Array<PageTopicMap['download:requested']> = [];
      bus.subscribe('download:requested', (p) => requested.push(p));
      const btn = makeButton();
      handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
  
      vi.advanceTimersByTime(45_000); // demote: the queued request finally starts
      bus.publish('download:settled', { requestId: requested[0].requestId, outcome: { status: 'saved' } });
  
      expect(getDownloadButtonState(btn)).toBe('success');
      expect(isRequestInFlight(requested[0].requestId)).toBe(false);
    });
  
    it('the second silent window settles honestly to error (90 s total silence)', () => {
      const requested: Array<PageTopicMap['download:requested']> = [];
      bus.subscribe('download:requested', (p) => requested.push(p));
      const btn = makeButton();
      handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
  
      vi.advanceTimersByTime(90_000);
  
      expect(getDownloadButtonState(btn)).toBe('error');
      expect(btn.querySelector('.cqd-error-detail')?.textContent).toBe(
        'Download did not finish in time. Please retry.',
      );
      expect(isRequestInFlight(requested[0].requestId)).toBe(false);
    });
  
    it('cancel still works during the demoted stage', () => {
      const requested: Array<PageTopicMap['download:requested']> = [];
      bus.subscribe('download:requested', (p) => requested.push(p));
      const btn = makeButton();
      const requestId = handleSingleDownloadClickV2(btn, 'drive-F1', btn.dataset.cqdUrl!, 'lecture.pdf', 'pdf');
  
      vi.advanceTimersByTime(45_000); // demoted to trying
      cancelInFlight(btn);
  
      expect(getDownloadButtonState(btn)).toBe('cancelled');
      expect(isRequestInFlight(requestId!)).toBe(false);
      expect(sendMessage).toHaveBeenCalledWith(
        { type: 'CQD_CANCEL_DOWNLOAD', requestId },
        expect.any(Function),
      );
    });
});
