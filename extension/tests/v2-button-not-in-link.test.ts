/**
 * Plan U7: an injected button must never sit inside an <a>. A button inside a
 * link is invalid HTML, screen readers read it as part of the link, and a
 * click can follow the link.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { PlacementDecision } from '../src/engines/types';
import type { ScannedFile } from '../src/v2/model/dom-scanner';
import { renderButton } from '../src/v2/render/button-renderer';

function file(id: string): ScannedFile {
  const el = document.createElement('a');
  el.href = `https://drive.google.com/file/d/${id}/view`;
  return {
    canonicalId: `drive:${id}`,
    element: el,
    idSource: 'url-parse' as const,
    name: 'notes.pdf',
    ext: 'pdf',
    downloadUrl: el.href,
  };
}

function decide(
  f: ScannedFile,
  target: HTMLElement,
  insertionPoint: PlacementDecision['insertionPoint'],
): PlacementDecision {
  return {
    fileId: f.canonicalId,
    targetElement: target,
    insertionPoint,
    anchorSelector: 'test',
    confidence: 90,
    reasonCodes: ['SINGLE_FILE_BUTTON'],
    fallbackUsed: false,
  };
}

describe('U7: buttons are never placed inside a link', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  for (const point of ['append', 'prepend', 'before', 'after'] as const) {
    it(`places the button after the link for "${point}"`, () => {
      document.body.innerHTML =
        '<div id="card"><a id="link" href="#"><span id="inner">notes.pdf</span></a><p id="next">x</p></div>';
      const f = file(`link_${point}_padding_chars`);
      const target = document.getElementById('inner') as HTMLElement;
      const btn = renderButton(decide(f, target, point), f)!;
      expect(btn.closest('a')).toBeNull();
      expect(document.getElementById('link')!.nextElementSibling).toBe(btn);
    });
  }

  it('keeps ordinary placement when no link is involved', () => {
    document.body.innerHTML = '<div id="card"><span id="t">notes.pdf</span></div>';
    const f = file('plain_append_padding_chr');
    const target = document.getElementById('t') as HTMLElement;
    const btn = renderButton(decide(f, target, 'after'), f)!;
    expect(target.nextElementSibling).toBe(btn);
  });
});

describe('U7: busy buttons say so', () => {
  it('sets aria-busy while a single download runs and clears it after', async () => {
    const { setDownloadButtonState } = await import('../src/ui/download-button/button');
    const btn = document.createElement('button');
    btn.innerHTML = '<span class="cqd-label"></span><span class="cqd-error-detail"></span>';
    setDownloadButtonState(btn, 'loading');
    expect(btn.getAttribute('aria-busy')).toBe('true');
    setDownloadButtonState(btn, 'trying');
    expect(btn.getAttribute('aria-busy')).toBe('true');
    setDownloadButtonState(btn, 'success');
    expect(btn.hasAttribute('aria-busy')).toBe(false);
    setDownloadButtonState(btn, 'idle');
    setDownloadButtonState(btn, 'error', { message: 'x' });
    expect(btn.hasAttribute('aria-busy')).toBe(false);
  });
});
