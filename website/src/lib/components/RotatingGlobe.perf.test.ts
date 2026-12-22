import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, 'RotatingGlobe.svelte'), 'utf8');

/* 2026-12 scroll-lag fix: each spin frame rewrites ~180 country paths. At
   2x CPU slowdown the spinning globe caused most janky scroll frames and
   about 3 s of script per full-page scroll, even while off screen. */
describe('rotating globe scroll cost', () => {
  it('runs its loop only while on screen and the tab is visible', () => {
    expect(src).toMatch(/new IntersectionObserver/);
    expect(src).toMatch(/document\.visibilityState === 'visible'/);
  });

  it('pauses the auto-spin while the page scrolls', () => {
    expect(src).toMatch(/!isDragging && !isScrolling\(timestamp\)/);
    expect(src).toMatch(/addEventListener\('scroll', onScroll, \{ passive: true \}\)/);
  });

  it('draws on a canvas, not one SVG path per country', () => {
    expect(src).toMatch(/geoPath\(projection, ctx\)/);
    expect(src).not.toMatch(/<path/);
  });
});
