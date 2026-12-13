import { describe, expect, it, vi } from 'vitest';
import { ignoreRejection } from '../src/shared/ignore-rejection';

describe('ignoreRejection', () => {
  it('turns a rejection into a resolved promise', async () => {
    const rejected = Promise.reject(new Error('No tab with id: 7'));
    const then = vi.spyOn(rejected, 'then');
    ignoreRejection(rejected);
    const [, onRejected] = then.mock.calls[0];
    expect(typeof onRejected).toBe('function');
    // The handler swallows the error instead of rethrowing it.
    expect((onRejected as (e: unknown) => unknown)(new Error('x'))).toBeUndefined();
    await expect(then.mock.results[0].value).resolves.toBeUndefined();
  });

  it('accepts the undefined that callback-style doubles return', () => {
    expect(() => ignoreRejection(undefined)).not.toThrow();
    expect(() => ignoreRejection(null)).not.toThrow();
    expect(() => ignoreRejection(42)).not.toThrow();
  });

  it('attaches a rejection handler to any thenable', () => {
    const then = vi.fn();
    ignoreRejection({ then });
    expect(then).toHaveBeenCalledWith(undefined, expect.any(Function));
  });
});
