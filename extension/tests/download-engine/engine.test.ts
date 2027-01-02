import { describe, expect, it, vi } from 'vitest';
import type { DownloadJob, EngineStatus, JobAsker, SavedItemFacts, SaveRequest, SaveStartResult } from '../../src/contracts/download';
import { JOB_STORE_KEY } from '../../src/adapters/download/job-store';
import { createFakeSavePort } from '../fakes/fake-save-port';
import { createFakeJobStore, memoryStorage } from '../fakes/fake-job-store';
import { createDownloadEngine } from '../../entrypoints/background/download-engine/engine';
import { DEFAULT_SLOTS, DEFAULT_START_GAP_MS } from '../../src/core/acquire/schedule';

// Microtasks only: tests/setup.ts turns on fake timers for every file, so a
// setTimeout here would never fire.
const flush = async () => {
  for (let i = 0; i < 200; i += 1) await Promise.resolve();
};

function setup(
  itemFor: (id: number) => SavedItemFacts | null,
  storage = memoryStorage(),
  onChange?: () => void,
  refuse?: (request: SaveRequest) => SaveStartResult | undefined,
) {
  const save = createFakeSavePort(itemFor, refuse);
  const refusals: string[] = [];
  const reports: Array<{ asker: JobAsker; status: EngineStatus }> = [];
  const settled: Array<{ job: DownloadJob; outcome: string }> = [];
  let clock = 1_000;
  let seq = 0;
  const engine = createDownloadEngine({
    store: createFakeJobStore(storage),
    save: save.port,
    now: () => clock,
    newId: () => `job-${clock}-${(seq += 1)}`,
    template: () => '{course}/{filename}',
    isAllowedUrl: (url) => url.startsWith('https://'),
    fetchPage: vi.fn(async () => ({ status: 403 })),
    retryDelay: () => 0,
    isPaused: () => false,
    report: (_job, asker, status) => reports.push({ asker, status }),
    onSettled: (job, outcome) => settled.push({ job, outcome }),
    wake: () => undefined,
    onChange,
    onRefused: (why) => refusals.push(why),
  });
  return { engine, save, refusals, reports, settled, storage, advance: (ms: number) => (clock += ms) };
}

describe('new engine: shell', () => {
  it('names the file before the start and reports done', async () => {
    const t = setup(() => ({ downloadId: 101, state: 'in_progress' }));
    const result = await t.engine.ask({
      requestId: 'r1',
      url: 'https://docs.google.com/document/d/d1/edit',
      name: 'Essay',
      course: 'English',
      tabId: 3,
      via: 'message',
    });
    expect(result.accepted).toBe(true);
    await flush();
    expect(t.save.starts[0]).toMatchObject({
      url: 'https://docs.google.com/document/d/d1/export?format=docx',
      filename: 'English/Essay.docx',
    });

    await t.engine.onDownloadChanged({ id: 101, state: { current: 'complete' } });
    await flush();
    expect(t.reports.at(-1)?.status).toEqual({ kind: 'done', savedAs: undefined });
    expect(t.settled.map((s) => s.outcome)).toEqual(['done']);
    expect(t.engine.liveJobs()).toEqual([]);
  });

  it('runs one transfer for two buttons on the same Drive file', async () => {
    const t = setup(() => ({ downloadId: 101, state: 'in_progress' }));
    await t.engine.ask({ requestId: 'a', url: 'https://drive.google.com/file/d/same/view', via: 'message', tabId: 1 });
    const second = await t.engine.ask({ requestId: 'b', url: 'https://drive.google.com/open?id=same', via: 'bridge' });
    expect(second.joined).toBe(true);
    await flush();
    expect(t.save.starts).toHaveLength(1);
    await t.engine.onDownloadChanged({ id: 101, state: { current: 'complete' } });
    await flush();
    const doneFor = t.reports.filter((r) => r.status.kind === 'done').map((r) => r.asker.requestId);
    expect(doneFor).toEqual(['a', 'b']);
  });

  it('refuses a URL the validator rejects', async () => {
    const t = setup(() => null);
    const result = await t.engine.ask({ requestId: 'x', url: 'http://example.com/a.pdf' });
    expect(result).toEqual({ accepted: false, errorCode: 'INVALID_URL' });
  });

  it('picks up a download that finished while the worker was stopped', async () => {
    const first = setup(() => ({ downloadId: 101, state: 'in_progress' }));
    await first.engine.ask({ requestId: 'r', url: 'https://drive.google.com/file/d/f/view', via: 'message' });
    await flush();
    expect(first.storage.data[JOB_STORE_KEY]).toHaveLength(1);

    const restarted = setup(
      () => ({ downloadId: 101, state: 'complete', mime: 'application/pdf', totalBytes: 5, bytesReceived: 5 }),
      first.storage,
    );
    await restarted.engine.recover();
    await flush();
    expect(restarted.settled.map((s) => s.outcome)).toEqual(['done']);
  });

  it('cancels one asker without stopping the other', async () => {
    const t = setup(() => ({ downloadId: 101, state: 'in_progress' }));
    await t.engine.ask({ requestId: 'a', url: 'https://drive.google.com/file/d/s/view', via: 'message' });
    await t.engine.ask({ requestId: 'b', url: 'https://drive.google.com/file/d/s/view', via: 'message' });
    await flush();
    expect(await t.engine.cancel('a')).toBe(true);
    expect(t.engine.liveJobs()[0]?.askers.map((a) => a.requestId)).toEqual(['b']);
    expect(await t.engine.cancel('b')).toBe(true);
    await flush();
    expect(t.engine.liveJobs()).toEqual([]);
    expect(t.save.discarded).toContain(101);
  });

  it('gives the Chromium hook the planned name, with a type extension only when missing', async () => {
    const t = setup(() => ({ downloadId: 101, state: 'in_progress' }));
    await t.engine.ask({ requestId: 'r', url: 'https://drive.google.com/file/d/n/view', name: 'Slides', via: 'message' });
    await flush();
    expect(t.engine.nameFor({ id: 101, mime: 'application/pdf' })).toBe('Slides.pdf');
    expect(t.engine.nameFor({ id: 999 })).toBeUndefined();
  });

  // Chrome can ask for the name while another file of the post is still being
  // written to storage. The id of this file is not stored then.
  it('knows the name by URL until the download id is stored', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const t = setup(() => null);
    const read = t.save.port.read;
    t.save.port.read = async (id) => (id === 101 ? (await held, null) : read(id));
    const starts: Array<() => void> = [];
    const start = t.save.port.start;
    const urls: string[] = [];
    t.save.port.start = (request) =>
      new Promise((resolve) => {
        urls.push(request.url);
        starts.push(() => resolve(start(request)));
      });

    await t.engine.ask({ requestId: 'a', url: 'https://drive.google.com/file/d/one/view', name: 'one.pdf' });
    await flush();
    t.advance(DEFAULT_START_GAP_MS);
    await t.engine.ask({ requestId: 'b', url: 'https://drive.google.com/file/d/two/view', name: 'two.pdf' });
    await flush();
    starts[0]!();
    await flush(); // file one now holds the line
    starts[1]!();
    await flush();

    expect(t.engine.nameFor({ id: 102, url: urls[1] })).toBe('two.pdf');
    release();
    await flush();
    expect(t.engine.nameFor({ id: 102 })).toBe('two.pdf');
  });

  it('forgets the address when storing the id throws', async () => {
    const t = setup(() => null, memoryStorage(), () => {
      if (t.engine.liveJobs()[0]?.phase === 'running') throw new Error('boom');
    });
    const listeners = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    const rejected: unknown[] = [];
    process.on('unhandledRejection', (error) => rejected.push(error));
    try {
      await t.engine.ask({ requestId: 'a', url: 'https://drive.google.com/file/d/x/view', name: 'x.pdf' });
      await flush();
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 10));
      vi.useFakeTimers();
    } finally {
      process.removeAllListeners('unhandledRejection');
      for (const listener of listeners) process.on('unhandledRejection', listener);
    }
    expect(rejected).toHaveLength(1);
    const url = t.save.starts[0]!.url;
    expect(t.engine.nameFor({ id: 999, url })).toBeUndefined();
  });

  it('passes on saved bytes at each tick and gives up on a stalled transfer', async () => {
    let received = 0;
    const t = setup(() => ({ downloadId: 101, state: 'in_progress', bytesReceived: received, totalBytes: 100 }));
    await t.engine.ask({ requestId: 'r', url: 'https://drive.google.com/file/d/t/view', via: 'message', tabId: 1 });
    await flush();
    received = 40;
    await t.engine.tick();
    await flush();
    expect(t.reports.at(-1)?.status).toEqual({ kind: 'progress', received: 40, total: 100 });

    const before = t.reports.length;
    await t.engine.tick();
    await flush();
    expect(t.reports.length).toBe(before);

    t.advance(150_001);
    await t.engine.tick();
    await flush();
    expect(t.save.discarded).toContain(101);
    expect(t.engine.liveJobs()[0]?.phase).not.toBe('running');
  });

  it('keeps a healthy transfer alive across a worker restart', async () => {
    const first = setup(() => ({ downloadId: 101, state: 'in_progress', bytesReceived: 10, totalBytes: 100 }));
    await first.engine.ask({ requestId: 'r', url: 'https://drive.google.com/file/d/rs/view', via: 'message', tabId: 1 });
    await flush();
    // The worker slept longer than the stall limit, the transfer kept going.
    const restarted = setup(
      () => ({ downloadId: 101, state: 'in_progress', bytesReceived: 50, totalBytes: 100 }),
      first.storage,
    );
    restarted.advance(200_000);
    await restarted.engine.recover();
    await flush();
    await restarted.engine.tick();
    await flush();
    expect(restarted.save.discarded).toEqual([]);
    expect(restarted.engine.liveJobs()[0]?.phase).toBe('running');
  });

  it('still stalls a flat transfer after a worker restart', async () => {
    const first = setup(() => ({ downloadId: 101, state: 'in_progress', bytesReceived: 10, totalBytes: 100 }));
    await first.engine.ask({ requestId: 'r', url: 'https://drive.google.com/file/d/rf/view', via: 'message', tabId: 1 });
    await flush();
    // Same byte count after the restart: no progress, so the old deadline stands.
    const restarted = setup(
      () => ({ downloadId: 101, state: 'in_progress', bytesReceived: 10, totalBytes: 100 }),
      first.storage,
    );
    restarted.advance(200_000);
    await restarted.engine.recover();
    await flush();
    await restarted.engine.tick();
    await flush();
    expect(restarted.save.discarded).toContain(101);
    expect(restarted.engine.liveJobs()[0]?.phase).not.toBe('running');
  });

  it('says "waiting" only when running transfers fill every slot', async () => {
    const t = setup(() => ({ downloadId: 101, state: 'in_progress' }));
    // The clock stands still, so the start gap lets one job run and keeps
    // two queued. Queued jobs hold no slot: a fourth is not behind a full house.
    for (const id of ['a', 'b', 'c']) {
      await t.engine.ask({ requestId: id, url: `https://drive.google.com/file/d/${id}/view`, via: 'message' });
      await flush();
    }
    expect(t.engine.liveJobs().map((j) => j.phase)).toEqual(['running', 'queued', 'queued']);
    t.reports.length = 0;
    await t.engine.ask({ requestId: 'd', url: 'https://drive.google.com/file/d/d/view', via: 'message' });
    expect(t.reports.filter((r) => r.asker.requestId === 'd')).toEqual([]);
  });

  it('says "waiting" when DEFAULT_SLOTS running transfers fill every slot', async () => {
    const t = setup((id) => ({ downloadId: id, state: 'in_progress' }));
    // Move the clock past the start gap before each ask, so every job starts.
    for (const id of ['a', 'b', 'c']) {
      t.advance(DEFAULT_START_GAP_MS);
      await t.engine.ask({ requestId: id, url: `https://drive.google.com/file/d/${id}/view`, via: 'message' });
      await flush();
    }
    expect(t.engine.liveJobs().map((j) => j.phase)).toEqual(Array(DEFAULT_SLOTS).fill('running'));
    t.reports.length = 0;
    t.advance(DEFAULT_START_GAP_MS);
    await t.engine.ask({ requestId: 'd', url: 'https://drive.google.com/file/d/d/view', via: 'message' });
    expect(t.reports.filter((r) => r.asker.requestId === 'd').map((r) => r.status)).toEqual([{ kind: 'queued' }]);
  });

  it('tells a button that joins a queued job that it is waiting', async () => {
    const t = setup(() => null);
    const paused = { value: true };
    const reports: Array<{ asker: JobAsker; status: EngineStatus }> = [];
    const engine = createDownloadEngine({
      store: createFakeJobStore(memoryStorage()),
      save: t.save.port,
      now: () => 1_000,
      newId: () => 'j1',
      template: () => '',
      isAllowedUrl: () => true,
      fetchPage: vi.fn(async () => null),
      retryDelay: () => 0,
      isPaused: () => paused.value,
      report: (_job, asker, status) => reports.push({ asker, status }),
      onSettled: () => undefined,
      wake: () => undefined,
    });
    await engine.ask({ requestId: 'a', url: 'https://drive.google.com/file/d/q/view', via: 'message' });
    reports.length = 0;
    const second = await engine.ask({ requestId: 'b', url: 'https://drive.google.com/open?id=q', via: 'bridge' });
    expect(second.joined).toBe(true);
    expect(reports).toEqual([{ asker: expect.objectContaining({ requestId: 'b' }), status: { kind: 'queued' } }]);
  });

  it('stops a file that starts after the user cancelled', async () => {
    const { engine, save, settled } = setup(() => null);
    let answer: (result: SaveStartResult) => void = () => undefined;
    save.port.start = () => new Promise((resolve) => (answer = resolve));
    await engine.ask({ requestId: 'r1', url: 'https://drive.google.com/file/d/F1/view', name: 'Essay.pdf' });
    await flush();
    await engine.cancel('r1');
    answer({ ok: true, downloadId: 77 });
    await flush();
    expect(settled.map(({ outcome }) => outcome)).toEqual(['cancelled']);
    expect(save.discarded).toEqual([77]);
  });

  describe('a start that the browser refuses', () => {
    const ask = { requestId: 'r1', url: 'https://drive.google.com/file/d/F1/view', name: 'Essay.pdf', course: 'Bio', tabId: 1 };
    const afterTheWait = async (s: ReturnType<typeof setup>) => {
      await s.engine.ask(ask);
      await flush();
      s.advance(1_001);
      await s.engine.tick();
      await flush();
    };

    it('starts again without the name, so a name the browser hates never loses the file', async () => {
      const s = setup(
        () => ({ downloadId: 101, state: 'complete', mime: 'application/pdf', filename: '/d/Essay.pdf' }),
        undefined,
        undefined,
        (request) => (request.filename ? { ok: false, reason: 'refused', why: 'NAME' } : undefined),
      );
      await afterTheWait(s);
      expect(s.save.starts.map((start) => start.filename)).toEqual(['Bio/Essay.pdf', undefined]);
      expect(s.settled[0]?.outcome).toBe('done');
      expect(s.refusals).toEqual(['NAME']);
    });

    it('gives Firefox a plain name, because Firefox reads none from the answer', async () => {
      const s = setup(
        () => null,
        undefined,
        undefined,
        (request) => (request.filename?.includes('Essay') ? { ok: false, reason: 'refused', why: 'NAME' } : undefined),
      );
      s.save.port.capabilities.determiningFilename = false;
      await afterTheWait(s);
      expect(s.save.starts[1]?.filename).toBe('classroom_download.pdf');
    });

    it.each(['NETWORK', 'URL'] as const)('keeps the name in Firefox when the refusal is not about the name: %s', async (why) => {
      let tries = 0;
      const s = setup(() => null, undefined, undefined, () => ((tries += 1) === 1 ? { ok: false, reason: 'refused', why } : undefined));
      s.save.port.capabilities.determiningFilename = false;
      await afterTheWait(s);
      expect(s.save.starts.map((start) => start.filename)).toEqual(['Bio/Essay.pdf', 'Bio/Essay.pdf']);
    });

    it('fails with the reason of the last refusal', async () => {
      const s = setup(() => null, undefined, undefined, () => ({ ok: false, reason: 'refused', why: 'CANCELED' }));
      await afterTheWait(s);
      expect(s.settled[0]?.outcome).toBe('failed');
      expect(s.settled[0]?.job.errorCode).toBe('BROWSER_START_FAIL_CANCELED');
    });
  });
});
