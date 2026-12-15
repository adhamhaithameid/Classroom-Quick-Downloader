import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createProgressPoller,
  isTruncatedDownload,
} from '../entrypoints/background/progress-poll';

type Pending = { requestId: string };
type Item = { id: number; bytesReceived?: number };

function setup(items: Item[], tracked: Record<number, Pending>) {
  const search = vi.fn((_q: unknown, cb: (found: Item[]) => void) => cb(items));
  const onActivity = vi.fn();
  const poller = createProgressPoller<Pending>({
    search,
    findPending: (id) => tracked[id],
    hasBound: () => Object.keys(tracked).length > 0,
    onActivity,
  });
  return { search, onActivity, poller, items };
}

describe('progress poller (plan R2)', () => {
  afterEach(() => vi.useRealTimers());

  it('makes no browser call while nothing is tracked', () => {
    const { search, poller } = setup([], {});
    poller.tick();
    expect(search).not.toHaveBeenCalled();
  });

  it('reports growth of a tracked download as activity', () => {
    const a = { requestId: 'a' };
    const { onActivity, poller, items } = setup([{ id: 7, bytesReceived: 100 }], { 7: a });
    poller.tick();
    expect(onActivity).toHaveBeenLastCalledWith(a, 100);
    items[0].bytesReceived = 100;
    poller.tick();
    expect(onActivity).toHaveBeenCalledTimes(1);
    items[0].bytesReceived = 250;
    poller.tick();
    expect(onActivity).toHaveBeenLastCalledWith(a, 250);
    expect(onActivity).toHaveBeenCalledTimes(2);
  });

  it('ignores downloads the extension does not track', () => {
    const { onActivity, poller } = setup([{ id: 9, bytesReceived: 500 }], { 7: { requestId: 'a' } });
    poller.tick();
    expect(onActivity).not.toHaveBeenCalled();
  });

  it('does not count a download that has received nothing yet', () => {
    const { onActivity, poller } = setup([{ id: 7, bytesReceived: 0 }], { 7: { requestId: 'a' } });
    poller.tick();
    expect(onActivity).not.toHaveBeenCalled();
  });

  it('runs on its interval after start and stops cleanly', () => {
    vi.useFakeTimers();
    const { search, poller } = setup([], { 7: { requestId: 'a' } });
    poller.start();
    vi.advanceTimersByTime(9_000);
    expect(search).toHaveBeenCalledTimes(3);
    poller.stop();
    vi.advanceTimersByTime(9_000);
    expect(search).toHaveBeenCalledTimes(3);
  });

  it('a throwing search never breaks the next tick', () => {
    const search = vi.fn(() => {
      throw new Error('gone');
    });
    const poller = createProgressPoller({
      search,
      findPending: () => ({ requestId: 'a' }),
      hasBound: () => true,
      onActivity: vi.fn(),
    });
    expect(() => poller.tick()).not.toThrow();
    expect(() => poller.tick()).not.toThrow();
    expect(search).toHaveBeenCalledTimes(2);
  });
});

describe('truncation check (plan R11)', () => {
  it('flags fewer bytes than declared', () => {
    expect(isTruncatedDownload({ totalBytes: 1000, bytesReceived: 400 })).toBe(true);
  });
  it('accepts a matching size, an unknown size, and more bytes than declared', () => {
    expect(isTruncatedDownload({ totalBytes: 1000, bytesReceived: 1000 })).toBe(false);
    expect(isTruncatedDownload({ totalBytes: 0, bytesReceived: 400 })).toBe(false);
    expect(isTruncatedDownload({ totalBytes: -1, bytesReceived: 400 })).toBe(false);
    expect(isTruncatedDownload({ totalBytes: 1000, bytesReceived: 1400 })).toBe(false);
    expect(isTruncatedDownload(undefined)).toBe(false);
  });
  it('accepts a decoded file that is at least the declared size on disk', () => {
    expect(isTruncatedDownload({ totalBytes: 1000, bytesReceived: 300, fileSize: 1000 })).toBe(false);
    expect(isTruncatedDownload({ totalBytes: 1000, bytesReceived: 300, fileSize: 900 })).toBe(true);
  });
});
