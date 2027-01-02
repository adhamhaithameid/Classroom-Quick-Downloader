/** The page of the popup when it can not draw: a line icon, and no emoji. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import ErrorBoundary from '../entrypoints/popup/ErrorBoundary';

const Broken = (): never => {
  throw new Error('no draw');
};

describe('the error page of the popup', () => {
  afterEach(() => vi.restoreAllMocks());
  it('shows an icon and no emoji', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    await act(async () => createRoot(host).render(createElement(ErrorBoundary, null, createElement(Broken))));
    expect(host.textContent).toContain('Something went wrong');
    expect(host.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(host.querySelector('svg.cqd-icon')).not.toBeNull();
  });
});
