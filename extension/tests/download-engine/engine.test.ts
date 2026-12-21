import { describe, expect, it, vi } from 'vitest';
import type { DownloadJob, EngineStatus, JobAsker, SavedItemFacts } from '../../src/contracts/download';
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

function setup(itemFor: (id: number) => SavedItemFacts | null, storage = memoryStorage()) {
  const save = createFakeSavePort(itemFor);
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
  });
  return { engine, save, reports, settled, storage, advance: (ms: number) => (clock += ms) };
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
});
