/**
 * One click, one file. A Chrome Web Store review (2026-12-22) reported "a loop
 * of downloading the same file on repeat". Two ways to get there are pinned
 * here: a saved job started again on every worker start, and one visible
 * browser download per signed-in account.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SavedItemFacts } from '../../src/contracts/download';
import type { PageFacts } from '../../src/core/acquire/page-sort';
import { JOB_STORE_KEY } from '../../src/adapters/download/job-store';
import { MAX_JOB_AGE_MS } from '../../src/core/acquire/job';
import { createDownloadEngine } from '../../entrypoints/background/download-engine/engine';
import { createFakeSavePort } from '../fakes/fake-save-port';
import { createFakeJobStore, memoryStorage } from '../fakes/fake-job-store';

const DRIVE_URL = 'https://drive.google.com/file/d/file-one/view';

const flush = async () => {
  for (let i = 0; i < 400; i += 1) await Promise.resolve();
};

/** Storage whose writes can start to fail, as a full storage.local does. */
function storageThatCanFill() {
  const storage = memoryStorage();
  const write = storage.set.bind(storage);
  const state = { full: false };
  storage.set = async (items) => {
    if (state.full) throw new Error('QUOTA_BYTES quota exceeded');
    await write(items);
  };
  return { storage, state };
}

type Browser = {
  itemFor: (id: number) => SavedItemFacts | null;
  fetchPage?: (url: string) => Promise<PageFacts | null>;
  findStarted?: (url: string, since: number) => Promise<number | undefined>;
};

function worker(storage: ReturnType<typeof memoryStorage>, browser: Browser, clock = { now: 1_000 }) {
  const save = createFakeSavePort(browser.itemFor);
  if (browser.findStarted) save.port.findStarted = browser.findStarted;
  const outcomes: string[] = [];
  const reports: string[] = [];
  const engine = createDownloadEngine({
    store: createFakeJobStore(storage),
    save: save.port,
    now: () => clock.now,
    newId: () => 'job-1',
    template: () => '',
    isAllowedUrl: () => true,
    fetchPage: browser.fetchPage ?? (async () => null),
    retryDelay: () => 0,
    isPaused: () => false,
    report: (_job, _asker, status) => reports.push(status.kind),
    onSettled: (_job, outcome) => outcomes.push(outcome),
    wake: () => undefined,
  });
  return { engine, starts: save.starts, outcomes, reports, clock };
}

const inProgress = (id: number): SavedItemFacts => ({ downloadId: id, state: 'in_progress' });

describe('new engine: one click never repeats a download', () => {
  it('does not start a saved job again when storage cannot record the start', async () => {
    const { storage, state } = storageThatCanFill();
    const first = worker(storage, { itemFor: inProgress });
    await first.engine.ask({ requestId: 'r', url: DRIVE_URL });
    state.full = true;
    await flush();

    let restarts = 0;
    for (let boot = 0; boot < 6; boot += 1) {
      const next = worker(storage, { itemFor: inProgress });
      await next.engine.recover();
      await flush();
      next.clock.now += 5_000;
      await next.engine.tick();
      await flush();
      restarts += next.starts.length;
    }
    expect(restarts).toBe(0);
  });

  it('takes over a download that began just before the worker stopped', async () => {
    const storage = memoryStorage();
    const first = worker(storage, { itemFor: inProgress });
    await first.engine.ask({ requestId: 'r', url: DRIVE_URL });
    await flush();
    const [job] = storage.data[JOB_STORE_KEY] as Array<Record<string, unknown>>;
    storage.data[JOB_STORE_KEY] = [{ ...job, phase: 'starting', downloadId: undefined }];

    const findStarted = vi.fn(async () => 101);
    const next = worker(storage, { itemFor: inProgress, findStarted });
    await next.engine.recover();
    await flush();
    expect(next.starts).toEqual([]);
    expect(next.engine.liveJobs()[0]).toMatchObject({ phase: 'running', downloadId: 101 });
  });

  it('drops a saved job that is too old, so a stale click starts nothing', async () => {
    const storage = memoryStorage();
    const first = worker(storage, { itemFor: inProgress });
    await first.engine.ask({ requestId: 'r', url: DRIVE_URL });
    await flush();
    const [job] = storage.data[JOB_STORE_KEY] as Array<Record<string, unknown>>;
    storage.data[JOB_STORE_KEY] = [{ ...job, phase: 'queued', downloadId: undefined }];

    const next = worker(storage, { itemFor: inProgress }, { now: 1_000 + MAX_JOB_AGE_MS + 1 });
    await next.engine.recover();
    await flush();
    expect(next.starts).toEqual([]);
    expect(storage.data[JOB_STORE_KEY]).toEqual([]);
  });

  it('does not download again when the item left the browser list', async () => {
    const storage = memoryStorage();
    const first = worker(storage, { itemFor: inProgress });
    await first.engine.ask({ requestId: 'r', url: DRIVE_URL });
    await flush();

    const next = worker(storage, { itemFor: () => null });
    await next.engine.recover();
    await flush();
    next.clock.now += 60_000;
    await next.engine.tick();
    await flush();
    expect(next.starts).toEqual([]);
    expect(next.outcomes).toEqual(['cancelled']);
  });

  it('looks for the right account off screen: two browser downloads at most', async () => {
    const page = (id: number): SavedItemFacts =>
      id === 101
        ? { downloadId: id, state: 'complete', mime: 'text/html' }
        : { downloadId: id, state: 'in_progress' };
    const fetchPage = vi.fn(async (url: string): Promise<PageFacts> =>
      url.includes('authuser=4') ? { status: 200, servedFile: true } : { status: 403 },
    );
    const t = worker(memoryStorage(), { itemFor: page, fetchPage });
    await t.engine.ask({ requestId: 'r', url: DRIVE_URL });
    await flush();
    t.clock.now += 1_000;
    await t.engine.tick();
    await flush();
    expect(t.starts.map((s) => new URL(s.url).searchParams.get('authuser'))).toEqual([null, '4']);
  });

  it('shows one browser download, then the reason, when no account has access', async () => {
    const fetchPage = vi.fn(async (): Promise<PageFacts> => ({ status: 403 }));
    const t = worker(memoryStorage(), {
      itemFor: (id) => ({ downloadId: id, state: 'complete', mime: 'text/html' }),
      fetchPage,
    });
    await t.engine.ask({ requestId: 'r', url: DRIVE_URL });
    await flush();
    expect(t.starts).toHaveLength(1);
    expect(t.outcomes).toEqual(['failed']);
    expect(fetchPage.mock.calls.length).toBeLessThanOrEqual(10);
  });
});
