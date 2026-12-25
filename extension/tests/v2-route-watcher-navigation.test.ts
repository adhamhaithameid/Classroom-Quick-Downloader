// filepath: extension/tests/v2-route-watcher-navigation.test.ts
/**
 * Plan P1: navigation inside Classroom is detected on purpose.
 *  - course A to course B (same view kind, new path) re-scans,
 *  - a query or hash change on the same page does not,
 *  - the Navigation API event (shared with the page's world) is a trigger.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteWatcher } from '../src/v2/context/route-classifier';

describe('RouteWatcher (plan P1)', () => {
  let watcher: RouteWatcher | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/c/COURSE_A');
  });

  afterEach(() => {
    watcher?.stop();
    watcher = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('fires again when the course changes but the view kind does not', () => {
    const calls: string[] = [];
    watcher = new RouteWatcher((_k, _p, url) => calls.push(new URL(url).pathname));
    watcher.start();
    vi.advanceTimersByTime(400);
    expect(calls).toEqual(['/c/COURSE_A']);

    window.history.pushState({}, '', '/c/COURSE_B');
    vi.advanceTimersByTime(400);
    expect(calls).toEqual(['/c/COURSE_A', '/c/COURSE_B']);
  });

  it('ignores a query or hash change on the same page', () => {
    const calls: string[] = [];
    watcher = new RouteWatcher((_k, _p, url) => calls.push(url));
    watcher.start();
    vi.advanceTimersByTime(400);

    window.history.pushState({}, '', '/c/COURSE_A?authuser=1#top');
    vi.advanceTimersByTime(400);
    expect(calls).toHaveLength(1);
  });

  it('listens to the Navigation API, which sees the page’s own navigations', () => {
    const nav = new EventTarget();
    vi.stubGlobal('navigation', nav);
    const calls: string[] = [];
    watcher = new RouteWatcher((_k, _p, url) => calls.push(new URL(url).pathname));
    watcher.start();
    vi.advanceTimersByTime(400);

    // Simulate the page (another world) changing the URL without our patch
    // seeing it: restore the original method for this call.
    const original = Object.getPrototypeOf(window.history).pushState as History['pushState'];
    original.call(window.history, {}, '', '/c/COURSE_C');
    vi.advanceTimersByTime(400);
    expect(calls).toEqual(['/c/COURSE_A']);

    nav.dispatchEvent(new Event('currententrychange'));
    vi.advanceTimersByTime(400);
    expect(calls).toEqual(['/c/COURSE_A', '/c/COURSE_C']);
  });

  it('a page that never stops changing does not hold the route back', async () => {
    document.head.innerHTML = '<title>Class</title>';
    const calls: string[] = [];
    watcher = new RouteWatcher((_k, _p, url) => calls.push(new URL(url).pathname));
    watcher.start();
    expect(calls).toEqual(['/c/COURSE_A']);

    window.history.pushState({}, '', '/c/COURSE_B');
    for (let ms = 0; ms < 600; ms += 100) {
      document.body.append(document.createElement('i'));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(calls).toEqual(['/c/COURSE_A', '/c/COURSE_B']);
  });
});
