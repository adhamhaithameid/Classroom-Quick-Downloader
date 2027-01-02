import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TESTIMONIALS,
  summarizeRatings,
  mergeLiveTestimonials
} from './data';

const componentSource = readFileSync(
  join(__dirname, '../components/TestimonialsSection.svelte'),
  'utf8'
);

describe('testimonials data integrity', () => {
  it('contains only 5-star reviews, each with a real store link', () => {
    for (const r of TESTIMONIALS) {
      expect(r.rating).toBe(5);
      expect(r.href).toMatch(/^https:\/\/(chromewebstore\.google\.com|microsoftedge\.microsoft\.com|addons\.mozilla\.org)/);
      expect(r.text.length).toBeGreaterThan(0);
    }
  });

  it('shows reviews from all three stores', () => {
    const stores = new Set(TESTIMONIALS.map((r) => r.store));
    expect(stores).toEqual(new Set(['chrome', 'edge', 'firefox']));
  });

  it('gives every chrome reviewer a shipped avatar asset', () => {
    for (const r of TESTIMONIALS.filter((r) => r.avatar)) {
      expect(r.avatar).toMatch(/^\/testimonials\/avatars\/[a-z0-9-]+\.png$/);
    }
  });

  it('builds the visible rating numbers from the store rows', () => {
    const summary = summarizeRatings([
      { key: 'chrome', rating: '4.5', ratingCount: 34 },
      { key: 'firefox', rating: '4.2', ratingCount: 5 },
      { key: 'edge', rating: '5.0', ratingCount: 3 }
    ]);
    expect(summary?.score).toBe('4.5');
    expect(summary?.ratings).toBe(42);
    expect(summary?.stores.map((s) => s.store)).toEqual(['chrome', 'edge', 'firefox']);
    expect(summarizeRatings([{ key: 'chrome', rating: '', ratingCount: 0 }])).toBeNull();
  });

  it('never attributes a review to the developer', () => {
    const developerNames = ['adham haitham eid', 'adham haitham'];
    for (const r of TESTIMONIALS) {
      expect(developerNames).not.toContain(r.name.toLowerCase());
    }
  });
});

describe('live review merge guard rails', () => {
  it('keeps the baseline intact when no live reviews arrive', () => {
    expect(mergeLiveTestimonials(TESTIMONIALS, undefined)).toEqual(TESTIMONIALS);
    expect(mergeLiveTestimonials(TESTIMONIALS, [])).toEqual(TESTIMONIALS);
  });

  it('appends only new 5-star reviews and drops duplicates and developer entries', () => {
    const base = TESTIMONIALS[0];
    const merged = mergeLiveTestimonials(TESTIMONIALS, [
      { reviewer: 'New Person', rating: 5, text: 'brand new review', dateText: 'Oct 1, 2026', store: 'chrome' },
      { reviewer: 'New Person', rating: 5, text: 'brand new review', dateText: 'Oct 1, 2026', store: 'chrome' },
      { reviewer: 'Adham Haitham Eid', rating: 5, text: 'self review attempt', dateText: 'Oct 1, 2026', store: 'chrome' },
      { reviewer: 'Meh Person', rating: 3, text: 'three star should not show', dateText: 'Oct 1, 2026', store: 'chrome' },
      { reviewer: base.name, rating: 5, text: base.text, dateText: base.date, store: 'chrome' }
    ]);
    expect(merged.length).toBe(TESTIMONIALS.length + 1);
    expect(merged.at(-1)?.name).toBe('New Person');
    expect(merged.some((r) => r.name === 'Adham Haitham Eid')).toBe(false);
    expect(merged.some((r) => r.rating !== 5)).toBe(false);
  });
});

describe('live review merge whitespace tolerance (bead 9ltz)', () => {
  it('treats a live review as a duplicate when only whitespace and case differ', () => {
    const multiline = TESTIMONIALS.find((r) => r.text.includes('\n'));
    expect(multiline).toBeDefined();
    const merged = mergeLiveTestimonials(TESTIMONIALS, [
      {
        reviewer: multiline!.name,
        rating: 5,
        text: multiline!.text.replace(/\n/g, ' '),
        dateText: multiline!.date,
        store: multiline!.store
      }
    ]);
    expect(merged.length).toBe(TESTIMONIALS.length);
  });

  it('never yields two entries with the same reviewer and date key', () => {
    const merged = mergeLiveTestimonials(TESTIMONIALS, [
      { reviewer: 'Twin Person', rating: 5, text: 'first review text', dateText: 'Oct 1, 2026', store: 'chrome' },
      { reviewer: 'Twin Person', rating: 5, text: 'second review text', dateText: 'Oct 1, 2026', store: 'chrome' }
    ]);
    expect(merged.length).toBe(TESTIMONIALS.length + 2);
    expect(componentSource).not.toMatch(/\{#each allReviews as r, i \(r\.name \+ r\.date\)\}/);
  });
});

describe('live reviews show as the store has them', () => {
  const live = (over: Record<string, unknown>) => ({
    reviewer: 'Some Person',
    rating: 5,
    text: 'fine',
    dateText: 'Oct 1, 2026',
    store: 'firefox',
    ...over
  });

  it('shows 4 and 5 stars, never 3 or less', () => {
    const merged = mergeLiveTestimonials([], [1, 2, 3, 4, 5].map((n) => live({ reviewer: `P${n}`, rating: n })));
    expect(merged.map((r) => r.rating)).toEqual([4, 5]);
  });

  it('drops a baseline review that now has 3 stars or less', () => {
    const merged = mergeLiveTestimonials(TESTIMONIALS, [
      live({ reviewer: 'Omar', rating: 1, text: 'Best extension ever. Please download !!!!' })
    ]);
    expect(merged.some((r) => r.name === 'Omar')).toBe(false);
  });

  it('keeps a review without text, with its stars', () => {
    const merged = mergeLiveTestimonials([], [live({ text: '', rating: 4 })]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ text: '', rating: 4, initial: 'S' });
    expect(merged[0].initialBg).toContain('linear-gradient');
  });

  it('drops comma-only text from a broken parser and keeps emoji-only text', () => {
    const merged = mergeLiveTestimonials([], [live({ reviewer: 'A', text: ',' }), live({ reviewer: 'B', text: '👍' })]);
    expect(merged.map((r) => r.text)).toEqual(['👍']);
  });

  it('does not cut a long review and has no count limit', () => {
    const text = `line one\n${'x'.repeat(900)}`;
    const many = Array.from({ length: 80 }, (_, i) => live({ reviewer: `P${i}`, text }));
    const merged = mergeLiveTestimonials([], many);
    expect(merged).toHaveLength(80);
    expect(merged[0].text).toBe(text);
    expect(componentSource).not.toContain('line-clamp');
    expect(componentSource).toContain('{#if r.text}');
  });
});

describe('testimonials section guardrails', () => {
  it('renders reviews from the shared data module with no progress bar or counter', () => {
    expect(componentSource).toContain('{r.text}');
    expect(componentSource).not.toMatch(/ts-progress|ts-counter/i);
  });

  it('keeps carousel a11y roles and site-matching header hierarchy', () => {
    expect(componentSource).toContain('aria-roledescription="carousel"');
    expect(componentSource).toContain('aria-roledescription="slide"');
    expect(componentSource).toContain('Previous testimonials');
    expect(componentSource).toContain('Next testimonials');
    // site pattern: letterspaced label above the title
    expect(componentSource).toContain('TESTIMONIALS');
    expect(componentSource.indexOf('ts-label')).toBeLessThan(componentSource.indexOf('ts-title'));
  });

  it('has no pause button and autoplay never stops on interaction', () => {
    expect(componentSource).not.toMatch(/ts-pause|ts-controls|stoppedByUser|hoverHold|focusHold|onManual|onToggle/i);
    expect(componentSource).toContain('setInterval');
    // arrows navigate without stopping the timer
    expect(componentSource).toContain('on:click={() => go(-1)}');
    expect(componentSource).toContain('on:click={() => go(1)}');
    // autoplay still yields to the reduced-motion accessibility setting
    expect(componentSource).toContain('prefers-reduced-motion: reduce');
  });

  it('uses the shared browser icon sprite and the magnetic action', () => {
    expect(componentSource).toContain('use:magnetic');
    expect(componentSource).toContain('#cqd-logo-');
    expect(componentSource).toMatch(/from '#lib\/actions\/magnetic(\.ts)?'/);
  });

  it('references real reviewer avatars that exist on disk', () => {
    for (const r of TESTIMONIALS.filter((t) => t.avatar)) {
      const file = join(__dirname, '../../../static', r.avatar ?? '');
      expect(() => readFileSync(file)).not.toThrow();
    }
  });
});

describe("live review text change", () => {
  it("replaces the old text when the edit is after the first 60 characters", () => {
    const start = "a".repeat(80);
    const old = { ...TESTIMONIALS[0], name: "Edit Person", text: `${start} old end` };
    const merged = mergeLiveTestimonials([old], [
      { reviewer: "Edit Person", rating: 5, text: `${start} new end`, store: old.store },
    ]);
    expect(merged.map((r) => r.text)).toEqual([`${start} new end`]);
  });
});
