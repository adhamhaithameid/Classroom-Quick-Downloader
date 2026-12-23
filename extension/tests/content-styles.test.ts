import { beforeEach, describe, expect, it } from 'vitest';
import { injectStyles } from '../entrypoints/content/styles';

describe('content/styles', () => {
  beforeEach(() => document.getElementById('cqd-style')?.remove());

  it('injects its sheet once', () => {
    injectStyles();
    injectStyles();
    expect(document.querySelectorAll('#cqd-style')).toHaveLength(1);
  });

  it('styles the flags and leaves the download buttons to the shared sheet', () => {
    injectStyles();
    const css = document.getElementById('cqd-style')!.textContent!;
    expect(css).toContain('.cqd-overlay-container');
    expect(css).toContain('.cqd-comment-badge');
    expect(css).not.toMatch(/\.cqd-download-btn|cqd-spinner|cqd-loading/);
  });
});
