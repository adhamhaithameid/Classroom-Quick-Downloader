import { describe, expect, it, vi } from 'vitest';
import type {
  DownloadJob,
  EngineStatus,
  JobAsker,
  SavedItemFacts,
  SavePort,
  SaveRequest,
} from '../../src/contracts/download';
import { createJobStore, JOB_STORE_KEY } from '../../src/adapters/download/job-store';
import { createDownloadEngine } from '../../entrypoints/background/download-engine/engine';

function memoryStorage(seed: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...seed };
  return {
    data,
    get: async (key: string) => ({ [key]: data[key] }),
    set: async (items: Record<string, unknown>) => {
      Object.assign(data, JSON.parse(JSON.stringify(items)));
    },
  };
}

function fakeSave(itemFor: (id: number) => SavedItemFacts | null) {
  const starts: SaveRequest[] = [];
  const discarded: number[] = [];
  let next = 100;
  const port: SavePort = {
    capabilities: { determiningFilename: true, containers: false, resume: true },
    start: async (request) => {
      starts.push(request);
      next += 1;
      return { ok: true, downloadId: next };
    },
    read: async (id) => itemFor(id),
    discard: async (id) => {
      discarded.push(id);
    },
    resume: async () => true,
  };
  return { port, starts, discarded };
}

// Microtasks only: tests/setup.ts turns on fake timers for every file, so a
// setTimeout here would never fire.
const flush = async () => {
  for (let i = 0; i < 200; i += 1) await Promise.resolve();
};

function setup(itemFor: (id: number) => SavedItemFacts | null, storage = memoryStorage()) {
  const save = fakeSave(itemFor);
  const reports: Array<{ asker: JobAsker; status: EngineStatus }> = [];
  const settled: Array<{ job: DownloadJob; outcome: string }> = [];
  let clock = 1_000;
  const engine = createDownloadEngine({
    store: createJobStore(storage),
    save: save.port,
    now: () => clock,
    newId: () => `job-${clock}`,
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
});
