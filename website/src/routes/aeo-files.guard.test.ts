import { describe, expect, it } from 'vitest';
import { GET as getLlmsFullTxt } from './llms-full.txt/+server';
import { GET as getLlmsTxt } from './llms.txt/+server';
import { GET as getPricingMd } from './pricing.md/+server';
import { GET as getRobotsTxt } from './robots.txt/+server';
import { GET as getRssXml } from './rss.xml/+server';
import { GET as getSitemapXml } from './sitemap.xml/+server';
import { faqSections } from '#lib/content/faqContent.ts';
import { seoPages } from '#lib/content/seoPages.ts';
import { APP_VERSION } from '#lib/config.ts';

/* AEO/GEO machine-file guard (2026-12-04 pass). llms-full.txt and pricing.md
   are answer-engine surfaces: they must stay generated from the same content
   modules as the rendered pages, and they must keep the facts agents rely on
   (price, version, license, crawler access). */

describe('llms-full.txt guard', () => {
  it('includes every SEO page path, heading, and updated date', async () => {
    const response = getLlmsFullTxt();
    expect(response.headers.get('content-type')).toContain('text/plain');
    const body = await response.text();
    for (const page of Object.values(seoPages)) {
      expect(body, `llms-full must include ${page.path}`).toContain(page.path);
      expect(body, `llms-full must include the ${page.path} heading`).toContain(`## ${page.h1}`);
    }
  });

  it('includes every FAQ question and answer from the shared module', async () => {
    const body = await getLlmsFullTxt().text();
    for (const section of faqSections) {
      for (const item of section.items) {
        expect(body, `llms-full must include FAQ: ${item.q}`).toContain(item.q);
        expect(body, `llms-full must include the answer to: ${item.q}`).toContain(item.a);
      }
    }
    const totalQuestions = faqSections.reduce((count, section) => count + section.items.length, 0);
    expect(totalQuestions).toBeGreaterThan(50);
  });

  it('states the key facts including the current version and license', async () => {
    const body = await getLlmsFullTxt().text();
    expect(body).toContain(`Latest version: ${APP_VERSION}`);
    expect(body).toContain('PolyForm Noncommercial');
    expect(body).toContain('Updated: ');
  });
});

describe('pricing.md guard', () => {
  it('states the $0 single tier with license and store facts', async () => {
    const response = getPricingMd();
    expect(response.headers.get('content-type')).toContain('text/markdown');
    const body = await response.text();
    expect(body).toContain('$0');
    expect(body).toContain('No paid tier');
    expect(body).toContain('PolyForm Noncommercial');
    expect(body).toContain('chromewebstore.google.com');
    // Pinned exact date: a stale "Last verified" is worse than none, so the
    // guard fails when the date is touched without intent.
    expect(body).toContain('Last verified: 2026-12-04');
  });
});

describe('robots.txt AI crawler coverage', () => {
  it('explicitly allows the answer-engine discovery and user-triggered agents', async () => {
    const body = await getRobotsTxt().text();
    const agents = [
      'GPTBot',
      'OAI-SearchBot',
      'ChatGPT-User',
      'ClaudeBot',
      'Claude-SearchBot',
      'PerplexityBot',
      'Perplexity-User',
      'meta-webindexer',
      'Meta-ExternalFetcher',
      'MistralAI-User',
      'Amazonbot',
      'YouBot'
    ];
    for (const agent of agents) {
      expect(body, `robots.txt must explicitly allow ${agent}`).toContain(`User-agent: ${agent}`);
    }
    // Crawl access + noindex is the de-indexing combination; a Disallow here
    // would hide noindexed pages from the crawlers that must read them.
    expect(body).not.toContain('Disallow:');
  });
});

describe('cross-file machine surface', () => {
  it('llms.txt links pricing.md and llms-full.txt', async () => {
    const body = await getLlmsTxt().text();
    expect(body).toContain('/pricing.md');
    expect(body).toContain('/llms-full.txt');
  });

  it('sitemap lastmod reflects the 2026-12-05 ClassMate rewrite', async () => {
    const body = await getSitemapXml().text();
    expect(body).toMatch(
      /\/compare\/classroom-quick-downloader-vs-classmate<\/loc>\s*<lastmod>2026-12-05<\/lastmod>/
    );
    // Changelog data gained releases on 2026-11-01; its lastmod must follow.
    expect(body).toContain('<lastmod>2026-11-01</lastmod>');
  });

  it('sitemap carries the reciprocal hreflang cluster for the money page', async () => {
    const body = await getSitemapXml().text();
    expect(body).toContain('xmlns:xhtml=');
    for (const path of [
      '/download-all-attachments-google-classroom',
      '/descargar-adjuntos-google-classroom',
      '/scaricare-allegati-google-classroom'
    ]) {
      const block = body.slice(body.indexOf(path));
      expect(block).toContain('hreflang="en"');
      expect(block).toContain('hreflang="es"');
      expect(block).toContain('hreflang="it"');
      expect(block).toContain('hreflang="x-default"');
    }
    // The cluster pages themselves must be in the sitemap.
    expect(body).toContain('/descargar-adjuntos-google-classroom</loc>');
    expect(body).toContain('/scaricare-allegati-google-classroom</loc>');
    expect(body).toContain('/google-classroom-download-as-zip</loc>');
  });

  it('rss.xml serves the release feed', async () => {
    const response = getRssXml();
    expect(response.headers.get('content-type')).toContain('application/rss+xml');
    const body = await response.text();
    expect(body).toContain('<rss version="2.0"');
    expect(body).toContain('atom:link');
    expect((body.match(/<item>/g) ?? []).length).toBeGreaterThanOrEqual(10);
    expect(body).toContain('<pubDate>');
  });
});
