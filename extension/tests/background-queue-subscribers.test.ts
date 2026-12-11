import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addQueueListener,
  queueRequest,
  queueSettled,
  resetQueueForTests,
  setQueuePaused,
} from '../entrypoints/background/queue';

// The popup's queue port subscribes through addQueueListener instead of
// polling every 600 ms. These tests lock the push contract: one call per
// mutation, clean unsubscribe, and isolation from a throwing subscriber.
describe('background queue subscribers (popup push port)', () => {
  afterEach(() => resetQueueForTests());

  it('notifies a subscriber on enqueue, pause and settle', () => {
    const seen: number[] = [];
    addQueueListener((snap) => seen.push(snap.activeIds.length + snap.entries.length));
    queueRequest('a', () => {});
    setQueuePaused(true);
    queueSettled('a');
    expect(seen).toEqual([1, 1, 0]);
  });

  it('stops notifying after unsubscribe', () => {
    const fn = vi.fn();
    const off = addQueueListener(fn);
    queueRequest('a', () => {});
    off();
    queueSettled('a');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('a throwing subscriber does not block the others or the queue', () => {
    const good = vi.fn();
    addQueueListener(() => {
      throw new Error('port closed');
    });
    addQueueListener(good);
    const start = vi.fn();
    expect(() => queueRequest('a', start)).not.toThrow();
    expect(start).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(1);
  });
});
