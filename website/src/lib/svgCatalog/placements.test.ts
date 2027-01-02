import { describe, expect, it } from 'vitest';
import { isSafeSvgMarkup, resolvePlacementSvg } from './placements';

describe('custom SVG safety filter', () => {
  it.each([
    '<script>alert(1)</script>',
    '<path onload="alert(1)" d="M0 0"/>',
    '<a href="javas&#99;ript:alert(1)"><path d="M0 0"/></a>',
    '<animate attributeName="href" values="javascript:alert(1)"/>',
    '<path fill="url(&#x23;payload)" d="M0 0"/>'
  ])('rejects unsafe custom SVG markup: %s', (customSvg) => {
    expect(isSafeSvgMarkup(customSvg)).toBe(false);
  });

  it('keeps custom SVG fragments that only use allowlisted elements and attributes', () => {
    expect(isSafeSvgMarkup('<g opacity="0.7"><path d="M0 0 L10 10" fill="none" stroke="currentColor"/></g>')).toBe(true);
  });
});

describe('resolvePlacementSvg sink re-validation', () => {
  it('returns safe custom SVG as-is', () => {
    const safe = '<circle cx="5" cy="5" r="4" fill="#22c55e"/>';
    const resolved = resolvePlacementSvg({ sampleId: 'custom-1', customSvg: safe });
    expect(resolved.svg).toBe(safe);
  });

  it('drops custom SVG that fails the safety filter at the sink', () => {
    const hostile = '<g><script>alert(1)</script></g>';
    const resolved = resolvePlacementSvg({ sampleId: 'custom-2', customSvg: hostile });
    expect(resolved.svg).toBe('');
  });
});
