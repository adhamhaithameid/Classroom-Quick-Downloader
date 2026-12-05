import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import SeoContentPage from './SeoContentPage.svelte';
import type { SeoPageConfig } from '#lib/content/seoPages.ts';

const config: SeoPageConfig = {
  path: '/test-page',
  title: 'Test Page',
  description: 'Test description.',
  eyebrow: 'Test Eyebrow',
  h1: 'Test Heading',
  intro: 'Test intro copy.',
  keywords: 'test',
  sections: [
    {
      heading: 'Section One',
      paragraphs: ['Paragraph one.'],
      bullets: ['Bullet one.']
    }
  ],
  faqs: [{ question: 'Q?', answer: 'A.' }],
  primaryCta: { label: 'Primary', href: '/x' },
  secondaryCta: { label: 'Secondary', href: '/y' }
};

function componentSource(): string {
  return readFileSync(new URL('./SeoContentPage.svelte', import.meta.url), 'utf8');
}

function jsonLdItems(head: string): Array<Record<string, unknown>> {
  return [...head.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)]
    .flatMap((match) => {
      try {
        return JSON.parse(match[1].trim()) as unknown;
      } catch {
        return [];
      }
    })
    .flat() as Array<Record<string, unknown>>;
}

describe('SeoContentPage brand guard', () => {
  it('renders the full content structure', () => {
    const { body } = render(SeoContentPage, { props: { config } });
    const html = body.replace(/\s+/g, ' ');
    expect(html).toContain('Test Heading');
    expect(html).toContain('Section One');
    expect(html).toContain('Frequently Asked Questions');
  });

  it('renders section links as descriptive anchors for cross-linking guides', () => {
    const configWithLinks: SeoPageConfig = {
      ...config,
      sections: [
        ...config.sections,
        {
          heading: 'Browser Guides',
          paragraphs: ['Pick your browser:'],
          links: [
            { label: 'Firefox install guide', href: '/install/firefox' },
            { label: 'Edge install guide', href: '/install/edge' }
          ]
        }
      ]
    };
    const { body } = render(SeoContentPage, { props: { config: configWithLinks } });
    const html = body.replace(/\s+/g, ' ');
    expect(html).toContain('Firefox install guide');
    expect(html).toContain('Edge install guide');
    expect(html).toContain('href="/install/firefox"');
    expect(html).toContain('href="/install/edge"');
  });

  it('does not reintroduce the off-brand teal palette', () => {
    const source = componentSource();
    expect(source).not.toContain('#047857');
    expect(source).not.toContain('#0f766e');
  });

  it('uses the site green tokens instead of hardcoded brand colors', () => {
    const source = componentSource();
    expect(source).toContain('var(--gc-green');
  });

  it('keeps a real type scale: h2 clearly above body text', () => {
    const source = componentSource();
    const h2Block = source.match(/\.seo-card h2 \{[^}]*\}/)?.[0] ?? '';
    const fontSize = h2Block.match(/font-size:\s*clamp\(([^)]*)\)/)?.[1] ?? '';
    const sizes = [...fontSize.matchAll(/([\d.]+)rem/g)].map((m) => parseFloat(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThan(1.2);
  });

  it('renders section tables as real HTML tables for answer-engine extraction', () => {
    const configWithTable: SeoPageConfig = {
      ...config,
      sections: [
        ...config.sections,
        {
          heading: 'Comparison At A Glance',
          table: {
            caption: 'Test caption.',
            columns: ['Dimension', 'CQD', 'Other'],
            rows: [['Price', 'Free', 'Varies']]
          }
        }
      ]
    };
    const { body } = render(SeoContentPage, { props: { config: configWithTable } });
    const html = body.replace(/\s+/g, ' ');
    // Svelte injects scoping classes on elements, so match the structural
    // tags with attribute-tolerant patterns instead of exact tags.
    expect(html).toMatch(/<table[\s>]/);
    expect(html).toMatch(/<th scope="col"[^>]*>\s*Dimension\s*<\/th>/);
    expect(html).toMatch(/<th scope="row"[^>]*>\s*Price\s*<\/th>/);
    expect(html).toContain('Comparison At A Glance');
  });

  it('stamps FAQPage schema with the curated dateModified', () => {
    const { head } = render(SeoContentPage, { props: { config } });
    const faq = jsonLdItems(head).find((item) => item['@type'] === 'FAQPage');
    expect(faq).toBeDefined();
    expect(faq?.['dateModified']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('emits HowTo schema with ordered dated steps when configured', () => {
    const configWithHowTo: SeoPageConfig = {
      ...config,
      howto: { name: 'Test How-To', steps: ['Step one.', 'Step two.'] }
    };
    const { head } = render(SeoContentPage, { props: { config: configWithHowTo } });
    const howTos = jsonLdItems(head).filter((item) => item['@type'] === 'HowTo');
    expect(howTos).toHaveLength(1);
    const steps = howTos[0]?.['step'] as Array<Record<string, unknown>>;
    expect(steps).toHaveLength(2);
    expect(steps[0]?.['position']).toBe(1);
    expect(steps[0]?.['text']).toBe('Step one.');
    expect(howTos[0]?.['dateModified']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
