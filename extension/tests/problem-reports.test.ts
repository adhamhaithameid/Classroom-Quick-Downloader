// filepath: extension/tests/problem-reports.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeProblem, readProblem } from '../src/problems/problem';

const OWN = 'chrome-extension://abcdefgh/content-scripts/v2_bootstrap.js:1:2345';
const PRIVATE = ['Homework of Sara.pdf', 'classroom.google.com', 'sara@school.edu', 'NjEyMzQ1Njc4'];

function errorWith(stack: string, message = 'boom'): TypeError {
  return Object.assign(new TypeError(message), { stack });
}

describe('describeProblem', () => {
  it('keeps the place, the kind and our own lines', () => {
    const stack = `TypeError: x\n at a (${OWN})\n at https://classroom.google.com/app.js:9:9\n at b (moz-extension://1-2/background.js:3:4)`;
    expect(describeProblem('engine.start', errorWith(stack))).toEqual({
      place: 'engine.start', name: 'TypeError', at: 'content-scripts/v2_bootstrap.js:1:2345 < background.js:3:4',
    });
  });

  it('never carries text of the page, a file or a person', () => {
    const message = `Cannot save ${PRIVATE[0]} from https://classroom.google.com/u/0/c/NjEyMzQ1Njc4 for sara@school.edu`;
    const error = Object.assign(errorWith(`${message}\n at ${OWN}`, message), { name: 'Homework of Sara.pdf' });
    for (const problem of [describeProblem('engine.start', error), describeProblem('engine.start', message), describeProblem(message, error)]) {
      for (const word of PRIVATE) expect(JSON.stringify(problem)).not.toContain(word);
      expect(readProblem(problem)).toEqual(problem);
    }
  });

  it('refuses a message that has another shape', () => {
    const good = { place: 'engine.start', name: 'Error', at: '' };
    expect(readProblem({ ...good, extra: PRIVATE[0] })).toEqual(good);
    for (const bad of [null, 'x', {}, { ...good, place: 'Homework of Sara' }, { ...good, name: 'a b' }, { ...good, at: 'https://classroom.google.com' }]) {
      expect(readProblem(bad)).toBeNull();
    }
  });
});

describe('reportProblem', () => {
  beforeEach(() => vi.resetModules());

  it('sends a problem once per page, and at most ten', async () => {
    const send = vi.fn();
    chrome.runtime.sendMessage = send as never;
    const { reportProblem } = await import('../src/problems/report-problem');
    reportProblem('engine.start');
    reportProblem('engine.start');
    expect(send).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 30; i += 1) reportProblem(`engine.x${i}`);
    expect(send).toHaveBeenCalledTimes(10);
  });

  it('never throws when the extension was updated under the page', async () => {
    chrome.runtime.sendMessage = (() => { throw new Error('Extension context invalidated.'); }) as never;
    const { reportProblem } = await import('../src/problems/report-problem');
    expect(() => reportProblem('engine.start', new Error('x'))).not.toThrow();
  });

  it('takes uncaught errors of our files, not those of Classroom', async () => {
    const { deliverProblemsTo, watchUncaughtProblems } = await import('../src/problems/report-problem');
    const got: string[] = [];
    deliverProblemsTo((p) => got.push(`${p.place} ${p.name}`));
    const scope = new EventTarget();
    watchUncaughtProblems('page.uncaught', scope as never);
    const fire = (type: string, detail: object) => scope.dispatchEvent(Object.assign(new Event(type), detail));
    fire('error', { error: errorWith('at https://classroom.google.com/app.js:9:9') });
    fire('error', { error: null });
    fire('unhandledrejection', { reason: errorWith(`at ${OWN}`, 'Extension context invalidated.') });
    expect(got).toEqual([]);
    fire('unhandledrejection', { reason: errorWith(`at ${OWN}`) });
    expect(got).toEqual(['page.uncaught TypeError']);
  });
});

describe('problem log', () => {
  const store: Record<string, unknown> = {};
  const problem = (n: number) => ({ place: `engine.p${n}`, name: 'Error', at: '' });
  const DAY = Date.UTC(2026, 11, 26, 12);
  let log: typeof import('../entrypoints/background/problem-log');
  let request: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    for (const key of Object.keys(store)) delete store[key];
    store.usageStatsAnswered = true;
    chrome.storage.local.get = vi.fn((keys: string | string[], cb?: (r: object) => void) => {
      const result = Object.fromEntries([keys].flat().filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
      cb?.(result);
      return Promise.resolve(result);
    }) as never;
    chrome.storage.local.set = vi.fn((items: object, cb?: () => void) => {
      Object.assign(store, structuredClone(items));
      cb?.();
      return Promise.resolve();
    }) as never;
    (chrome as unknown as { alarms: object }).alarms = { get: vi.fn(async () => undefined), create: vi.fn(async () => undefined), onAlarm: { addListener: vi.fn() } };
    request = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal('fetch', request);
    log = await import('../entrypoints/background/problem-log');
  });
  const state = () => store.cqd_problems_v1 as { waiting: unknown[]; recent: Array<{ count: number }>; requests: number };

  it('keeps two problems that arrive together, and counts a repeat', async () => {
    await Promise.all([log.keepProblem(problem(1), DAY), log.keepProblem(problem(2), DAY), log.keepProblem(problem(1), DAY)]);
    expect(state().recent.map((p) => p.count)).toEqual([2, 1]);
  });

  it('sends a problem once a day, without an install id', async () => {
    await log.keepProblem(problem(1), DAY);
    await log.sendProblems(DAY);
    const [url, init] = request.mock.calls[0];
    expect(url).toMatch(/\/problems$/);
    expect(Object.keys(JSON.parse(init.body)).sort()).toEqual(['browser', 'os', 'problems', 'version']);
    expect(JSON.parse(init.body).problems).toEqual([{ ...problem(1), count: 1 }]);
    await log.keepProblem(problem(1), DAY);
    await log.sendProblems(DAY);
    expect(request).toHaveBeenCalledTimes(1);
    await log.keepProblem(problem(1), DAY + 864e5);
    await log.sendProblems(DAY + 864e5);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('stops after three failed requests in a day and keeps the problem', async () => {
    request.mockRejectedValue(new Error('offline'));
    await log.keepProblem(problem(1), DAY);
    for (let i = 0; i < 6; i += 1) await log.sendProblems(DAY);
    expect(request).toHaveBeenCalledTimes(3);
    expect(state().waiting).toHaveLength(1);
  });

  it('never sends a problem from before the yes, and keeps it for Diagnostics', async () => {
    store.usageStatsAnswered = false;
    await log.keepProblem(problem(1), DAY);
    store.usageStatsAnswered = true;
    await log.sendProblems(DAY);
    expect(request).not.toHaveBeenCalled();
    expect(state().recent).toHaveLength(1);
  });
  it('sends nothing when the user turned usage stats off, but keeps the list for Diagnostics', async () => {
    store.usageStatsEnabled = false;
    await log.keepProblem(problem(1), DAY);
    await log.sendProblems(DAY);
    expect(request).not.toHaveBeenCalled();
    expect(state().waiting).toEqual([]);
    expect(state().recent).toHaveLength(1);
  });
});
