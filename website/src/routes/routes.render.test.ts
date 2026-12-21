import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import RootRedirectPage from './+page.svelte';
import Landing2RedirectPage from './landing2/+page.svelte';
import EmailsRedirectPage from './emails/+page.svelte';
import OverviewPage from './overview/+page.svelte';
import OverviewEditorPage from './overview-editor/+page.svelte';
import ChangelogPage from './changelog/+page.svelte';
import PrivacyPage from './privacy/+page.svelte';
import FaqPage from './faq/+page.svelte';
import UninstallPage from './uninstall/+page.svelte';
import NotFoundPage from './404/+page.svelte';
import DownloadAllAttachmentsPage from './download-all-attachments-google-classroom/+page.svelte';
import BulkDownloadAssignmentsPage from './bulk-download-google-classroom-assignments/+page.svelte';
import DownloadMaterialsFastPage from './download-google-classroom-materials-fast/+page.svelte';
import DriveVirusWarningPage from './google-drive-cant-scan-virus-warning-download/+page.svelte';
import WorkspaceSupportPage from './google-workspace-school-accounts-support/+page.svelte';
import InstallFirefoxPage from './install/firefox/+page.svelte';
import InstallEdgePage from './install/edge/+page.svelte';
import CompareClassmatePage from './compare/classroom-quick-downloader-vs-classmate/+page.svelte';
import CompareOneClickPage from './compare/classroom-quick-downloader-vs-classroom-one-click-downloader/+page.svelte';
import InstallChromePage from './install/chrome/+page.svelte';
import SecurityPage from './security/+page.svelte';
import CompareClassfetchPage from './compare/classroom-quick-downloader-vs-classfetch/+page.svelte';
import DownloadAsZipPage from './google-classroom-download-as-zip/+page.svelte';
import DescargarAdjuntosPage from './descargar-adjuntos-google-classroom/+page.svelte';
import ScaricareAllegatiPage from './scaricare-allegati-google-classroom/+page.svelte';
import SiteMapPage from './site-map/+page.svelte';
import CqdDemoVideoPage from './watch/cqd-demo/+page.svelte';
import ManualVsCqdVideoPage from './watch/manual-vs-cqd/+page.svelte';
import { privacyContent } from '#lib/content/privacy.ts';
import { APP_VERSION, INDEXNOW_KEY, SITE_URL } from '#lib/config.ts';
import { GET as getRobotsTxt } from './robots.txt/+server';
import { GET as getSitemapXml } from './sitemap.xml/+server';
import { GET as getIndexNowKeyTxt } from './indexnow-key.txt/+server';

function squish(html: string): string {
  return html.replace(/\s+/g, ' ').trim();
}

function plainText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('route render smoke coverage', () => {
  it('renders root homepage content without noindex metadata', () => {
    const { body, head } = render(RootRedirectPage);
    const html = squish(body);
    const expectedBaseUrl = SITE_URL.replace(/\/+$/, '');

    expect(head).toContain('Classroom Quick Downloader — Google Classroom Files');
    expect(head).toContain(`${expectedBaseUrl}/`);
    expect(head).toContain('og:image');
    expect(head).toContain('twitter:image');
    expect(head).toContain('fonts.googleapis.com');
    expect(head).toContain('Plus+Jakarta+Sans');
    expect(head).not.toContain('family=Inter');
    expect(head).not.toContain('noindex, nofollow');
    expect(html).toContain('Download all Google Classroom files in one click for every assignment.');
  });

  it('renders /emails as a no-JS-safe redirect page (QA F3)', () => {
    // QA F3 (2026-11-18): the server redirect prerenders to a 94-byte stub
    // (`<script>location.href…` + meta refresh). On static hosts that have
    // no edge worker in front, a no-JS visitor gets a blank page. The page
    // itself must carry the meta refresh AND a visible link; production
    // keeps its 308 via the Pages _worker.js edge redirect.
    const { body, head } = render(EmailsRedirectPage);
    const html = squish(body);

    expect(head).toContain('http-equiv="refresh"');
    expect(head).toContain('/emails2');
    expect(head).toContain('noindex, nofollow');
    expect(html).toContain('href="/emails2"');
    expect(plainText(body)).toContain('Redirecting');
  });

  it('renders landing2 redirect fallback and metadata', () => {
    const { body, head } = render(Landing2RedirectPage);
    const html = squish(body);
    const expectedBaseUrl = SITE_URL.replace(/\/+$/, '');

    expect(html).toContain('Redirecting…');
    expect(head).toContain('Classroom Quick Downloader — Redirecting To Overview');
    expect(head).toContain('noindex, nofollow');
    // QA F2 (2026-11-18): the canonical must point straight at '/' — the old
    // value ('/overview') formed a chain /landing2 → /overview → /, which
    // Google discounts.
    expect(head).toContain(`<link rel="canonical" href="${expectedBaseUrl}/"`);
    expect(head).not.toContain(`href="${expectedBaseUrl}/overview"`);
  });

  it('renders overview page shell, hero copy, and CTA sections', () => {
    const { body, head } = render(OverviewPage);
    const html = squish(body);
    const text = plainText(body).replace(/\s+/g, '');
    const expectedBaseUrl = SITE_URL.replace(/\/+$/, '');
    const expectedLatestRelease = APP_VERSION.startsWith('v') ? APP_VERSION : `v${APP_VERSION}`;

    expect(head).toContain('Classroom Quick Downloader — Google Classroom Files');
    expect(head).toContain('SoftwareApplication');
    expect(head).toContain('WebSite');
    expect(head).toContain('WebPage');
    expect(head).toContain('Organization');
    expect(head).toContain(`${expectedBaseUrl}/`);
    expect(html).toContain('The free extension that');
    expect(html).toContain('supercharges');
    expect(html).toContain('Download all Google Classroom files in one click for every assignment.');
    expect(html).toContain('Not affiliated with Google or Google Classroom.');
    /* The final "Ready to save hours?" CTA moved to the site footer
       (SiteFooter.svelte) — asserted in layout.shell.test.ts. */
    expect(html).toContain('See where Classroom Quick Downloader is used around the world.');
    expect(html).toContain('Latest Release');
    expect(text).toContain(expectedLatestRelease);
    expect(html).toContain('l2-page-floats');
    // The orbs + grid come from the layout-mounted AmbientBackground — the
    // page itself must not re-implement them.
    expect(html).not.toContain('class="l2-page-orbs"');
    expect(html).not.toContain('class="l2-page-grid"');
    // Reveal must fail open: server markup never ships the hidden state.
    expect(html).not.toContain('l2-reveal-pending');
    expect(html).not.toContain('Element Editor');
    expect(head).toContain('Plus+Jakarta+Sans');
    expect(head).not.toContain('family=Inter');
  });

  it('keeps the internal overview editor route out of indexing', () => {
    const { body, head } = render(OverviewEditorPage);
    const html = squish(body);

    expect(head).toContain('Overview Editor — Classroom Quick Downloader');
    expect(head).toContain('noindex, nofollow');
    expect(head).toContain('/overview-editor');
    expect(html).toContain('l2-page-floats');
    expect(head).toContain('Plus+Jakarta+Sans');
    expect(head).not.toContain('family=Inter');
  });

  it('keeps the duplicate /overview route out of indexing (QA F1)', () => {
    // /overview serves the same bytes as / (the component's seoPath defaults
    // to '/'). Rendered with no props — exactly how the route serves it — it
    // must ship noindex so crawlers see one indexable home page. The '/'
    // route passes noindex={false} explicitly (asserted in the homepage test
    // above via 'not noindex').
    const { head } = render(OverviewPage);
    expect(head).toContain('noindex, nofollow');
    expect(head).toContain('Classroom Quick Downloader — Google Classroom Files');
  });

  it('server-renders final AnimatedNumber values for crawlers and no-JS visitors', () => {
    const { body } = render(OverviewPage);
    const text = plainText(body).replace(/\s+/g, ' ');

    expect(text).toContain('30 files for one assignment');
    expect(text).not.toContain('uploads 0 files');
    expect(text).toContain('100+ Languages');
    expect(text).toContain('over 100 more languages');
  });

  it('renders changelog loading state and refresh actions', () => {
    const { body, head } = render(ChangelogPage);
    const html = squish(body);

    expect(head).toContain('Changelog — Classroom Quick Downloader');
    expect(head).toContain('/changelog');
    expect(html).toContain('RELEASE HISTORY');
    expect(html).toContain('v1.3.9');
    expect(html).toContain('Open changelog on GitHub');
    expect(html).toContain('<h2 class="cl-sidebar-label');
    expect(html).not.toContain('<h3 class="cl-sidebar-label');
  });

  it('renders uninstall feedback flow and reinstall actions', () => {
    const { body, head } = render(UninstallPage);
    const html = squish(body);

    expect(head).toContain('Uninstall Feedback — Classroom Quick Downloader');
    expect(head).toContain('noindex, nofollow');
    expect(html).toMatch(/We'd love to hear <span[^>]*>why\.<\/span>/);
    expect(html).toContain('What made you uninstall?');

    // Reason pills are mutually-exclusive toggle buttons. Selection was
    // conveyed only by a CSS class and a decorative checkmark, so a screen
    // reader user could not tell which reason was chosen. Every pill must
    // carry an explicit pressed state.
    // Match the pill BUTTONS only — `un-pill-icon` / `un-pill-check` share the
    // prefix and would inflate the count.
    const pillCount = (html.match(/<button[^>]*class="un-pill[ "]/g) ?? []).length;
    const pressedCount = (html.match(/aria-pressed="(?:true|false)"/g) ?? []).length;
    expect(pillCount).toBeGreaterThan(0);
    expect(pressedCount, 'every reason pill needs aria-pressed').toBe(pillCount);

    // Submission result (success or failure) must be announced. The live
    // region has to exist in the INITIAL render — a region inserted at the
    // moment the message appears is not reliably announced by screen readers.
    expect(html, 'uninstall result needs an always-present live region').toMatch(
      /aria-live="assertive"[^>]*/
    );
    expect(html).toContain('Submit feedback');
    expect(html).toContain('Reinstall for Chrome');
    expect(html).toContain('Firefox');
    expect(html).toContain('Edge');
  });

  it('renders the 404 page with not-found messaging and navigation', () => {
    const { body, head } = render(NotFoundPage);
    const html = squish(body);

    expect(head).toContain('404 — Classroom Quick Downloader');
    expect(head).toContain('noindex, nofollow');
    expect(html).toMatch(/Page <span[^>]*>not found\.<\/span>/);
    expect(html).toContain('Go home');
    expect(html).toContain('Browse FAQ');
    expect(html).toContain('Overview');
    expect(html).toContain('Changelog');
  });

  it('renders privacy page content from the privacy data module', () => {
    const { body, head } = render(PrivacyPage);
    const html = squish(body);

    expect(head).toContain('Privacy — Classroom Quick Downloader');
    expect(head).toContain('/privacy');
    // Ink headline with the last word wrapped in the green gradient span.
    const words = privacyContent.headline.split(' ');
    const last = words.pop();
    expect(html).toContain(`${words.join(' ')} <span class="hl-em`);
    expect(html).toContain(`>${last}</span>`);
    expect(html).toContain(privacyContent.sections[0]?.title ?? '');
    expect(html).toContain(privacyContent.sections[1]?.title ?? '');
    expect(html).toContain('Read full privacy policy');
    expect(html).toContain('Zero cookies');
    expect(html).toContain('No third-party tracking');
    expect(html).toContain('Zero personal data');
  });

  it('renders FAQ page with multiple sections and known questions', () => {
    const { body, head } = render(FaqPage);
    const html = squish(body);

    expect(head).toContain('FAQ');
    expect(head).toContain('/faq');
    expect(head).toContain('FAQPage');
    expect(html).toMatch(/Frequently asked <span[^>]*>questions<\/span>/);
    expect(html).toContain('What is Classroom Quick Downloader?');
    expect(html).toContain('Which browsers are supported?');
    expect(html).toContain('How does');
    expect(html).toContain('Where is the source code?');
    expect(html).toContain('For Students');
    expect(html).toContain('For Developers');
    expect(html).toContain('Search questions');
  });

  it('renders SEO use-case page content and canonical metadata', () => {
    const { body, head } = render(DownloadAllAttachmentsPage);
    const html = squish(body);

    expect(head).toContain('/download-all-attachments-google-classroom');
    expect(html).toContain('How to download all attachments from Google Classroom');
    expect(html).toContain('Install for Chrome');
  });

  const seoDepthFloors: Array<[string, ReturnType<typeof render>, number]> = [
    ['download-all-attachments', render(DownloadAllAttachmentsPage), 800],
    ['bulk-download-assignments', render(BulkDownloadAssignmentsPage), 800],
    ['materials-fast', render(DownloadMaterialsFastPage), 700],
    ['drive-virus-warning', render(DriveVirusWarningPage), 800],
    ['workspace-support', render(WorkspaceSupportPage), 750],
    ['install-chrome', render(InstallChromePage), 650],
    ['install-firefox', render(InstallFirefoxPage), 650],
    ['install-edge', render(InstallEdgePage), 600],
    ['compare-classfetch', render(CompareClassfetchPage), 650],
    ['compare-classmate', render(CompareClassmatePage), 650],
    ['compare-one-click', render(CompareOneClickPage), 650],
    ['download-as-zip', render(DownloadAsZipPage), 650],
    ['descargar-adjuntos-es', render(DescargarAdjuntosPage), 650],
    ['scaricare-allegati-it', render(ScaricareAllegatiPage), 650]
  ];

  it('keeps every SEO keyword page at long-form depth with FAQ schema', () => {
    for (const [label, rendered, floor] of seoDepthFloors) {
      const words = plainText(rendered.body).split(/\s+/).filter(Boolean).length;
      expect(words, `${label} must not regress to thin content`).toBeGreaterThanOrEqual(floor);
      expect(rendered.head, `${label} must emit FAQPage schema`).toContain('FAQPage');
    }
  });

  it('renders browser install SEO page', () => {
    const { body, head } = render(InstallChromePage);
    const html = squish(body);

    expect(head).toContain('/install/chrome');
    expect(html).toContain('Install CQD for Chrome');
    expect(html).toContain('Install from Chrome Web Store');
  });

  it('renders the ZIP methods page with stats block and comparison table', () => {
    const { body } = render(DownloadAsZipPage);
    const html = squish(body);
    expect(html).toContain('Google Classroom ZIP download');
    expect(html).toContain('Comparison at a glance');
    expect(html).toContain('CQD by the numbers');
    expect(html).toContain('Google Takeout');
  });

  it('renders the es/it locale pages with the reciprocal hreflang cluster', () => {
    const es = render(DescargarAdjuntosPage);
    const it = render(ScaricareAllegatiPage);

    for (const rendered of [es, it]) {
      // Every cluster member must list every other member + x-default, or
      // Google drops the whole annotation set.
      expect(rendered.head).toContain('hreflang="en"');
      expect(rendered.head).toContain('hreflang="es"');
      expect(rendered.head).toContain('hreflang="it"');
      expect(rendered.head).toContain('hreflang="x-default"');
    }
    expect(es.head).toContain('og:locale" content="es_ES"');
    expect(it.head).toContain('og:locale" content="it_IT"');
    expect(squish(es.body)).toContain('Cómo descargar todos los adjuntos');
    expect(squish(it.body)).toContain('Come scaricare tutti gli allegati');
  });

  it('renders trust and comparison SEO pages', () => {
    const securityRendered = render(SecurityPage);
    const compareRendered = render(CompareClassfetchPage);
    const securityHtml = squish(securityRendered.body);
    const compareHtml = squish(compareRendered.body);

    expect(securityRendered.head).toContain('/security');
    expect(securityHtml).toContain('Security overview');
    expect(compareRendered.head).toContain('/compare/classroom-quick-downloader-vs-classfetch');
    expect(compareHtml).toContain('Classroom Quick Downloader vs Classfetch');
  });

  it('renders html sitemap page with grouped internal links', () => {
    const { body, head } = render(SiteMapPage);
    const html = squish(body);

    expect(head).toContain('Site Map - Classroom Quick Downloader');
    expect(head).toContain('/site-map');
    expect(html).toContain('Site Map');
    expect(html).toContain('Core pages');
    expect(html).toContain('/site-map');
    expect(html).toContain('/install/chrome');
    expect(html).toContain('/watch/cqd-demo');
    expect(html).toContain('/compare/classroom-quick-downloader-vs-classfetch');
  });

  it('renders watch pages with video metadata and source links', () => {
    const demoRendered = render(CqdDemoVideoPage);
    const comparisonRendered = render(ManualVsCqdVideoPage);
    const demoHtml = squish(demoRendered.body);
    const comparisonHtml = squish(comparisonRendered.body);

    expect(demoRendered.head).toContain('/watch/cqd-demo');
    expect(demoRendered.head).toContain('VideoObject');
    expect(demoHtml).toContain('/videos/solution.mp4');

    expect(comparisonRendered.head).toContain('/watch/manual-vs-cqd');
    expect(comparisonRendered.head).toContain('VideoObject');
    expect(comparisonHtml).toContain('/videos/problem.mp4');

    const demoText = plainText(demoRendered.body);
    const comparisonText = plainText(comparisonRendered.body);
    const demoWords = demoText.split(/\s+/).filter(Boolean).length;
    const comparisonWords = comparisonText.split(/\s+/).filter(Boolean).length;
    expect(demoWords, 'cqd-demo page must not regress to thin content').toBeGreaterThanOrEqual(300);
    expect(comparisonWords, 'manual-vs-cqd page must not regress to thin content').toBeGreaterThanOrEqual(300);
    expect(demoHtml).toContain('/install/chrome');
    expect(comparisonHtml).toContain('/bulk-download-google-classroom-assignments');
  });

  it('renders robots.txt and sitemap.xml from the current site URL', async () => {
    const expectedBaseUrl = SITE_URL.replace(/\/+$/, '');
    const robots = await getRobotsTxt();
    const sitemap = await getSitemapXml();
    const robotsText = await robots.text();
    const sitemapText = await sitemap.text();

    expect(robots.headers.get('content-type')).toContain('text/plain');
    expect(robotsText).toContain('Allow: /');
    expect(robotsText).toContain(`Sitemap: ${expectedBaseUrl}/sitemap.xml`);
    // Non-public pages are held out of the index with `noindex` meta tags, not
    // with robots.txt. A Disallow would block the fetch and stop crawlers from
    // ever reading that noindex, so these paths must stay crawlable.
    expect(robotsText).not.toContain('Disallow:');
    expect(robotsText).toContain('User-agent: GPTBot');
    expect(robotsText).toContain('User-agent: ClaudeBot');
    expect(robotsText).toContain('User-agent: PerplexityBot');

    expect(sitemap.headers.get('content-type')).toContain('application/xml');
    expect(sitemapText).toContain('xmlns:image=');
    expect(sitemapText).toContain('xmlns:video=');
    expect(sitemapText).toContain(`<loc>${expectedBaseUrl}/</loc>`);
    expect(sitemapText).toContain('<changefreq>daily</changefreq>');
    expect(sitemapText).toContain('<priority>1.0</priority>');
    expect(sitemapText).toContain(`${expectedBaseUrl}/images/cqd-social-card.png`);
    expect(sitemapText).toContain(`${expectedBaseUrl}/videos/solution.mp4`);
    expect(sitemapText).toContain(`${expectedBaseUrl}/videos/problem.mp4`);
    expect(sitemapText).toContain('<video:publication_date>2026-03-04T00:00:00+00:00</video:publication_date>');
    expect(sitemapText).toContain('<video:duration>21</video:duration>');
    expect(sitemapText).toContain('<video:duration>39</video:duration>');
    expect(sitemapText).toContain('<video:family_friendly>yes</video:family_friendly>');
    expect(sitemapText).toContain(`<loc>${expectedBaseUrl}/faq</loc>`);
    expect(sitemapText).toContain(`<loc>${expectedBaseUrl}/site-map</loc>`);
    expect(sitemapText).toContain(`<loc>${expectedBaseUrl}/watch/cqd-demo</loc>`);
    expect(sitemapText).toContain(`<loc>${expectedBaseUrl}/watch/manual-vs-cqd</loc>`);
    expect(sitemapText).not.toContain('/uninstall');
    expect(sitemapText).not.toContain('/404');
  });

  it('renders indexnow key endpoint when key is configured', async () => {
    const indexNow = await getIndexNowKeyTxt();
    const indexNowText = await indexNow.text();

    expect(indexNow.headers.get('content-type')).toContain('text/plain');
    if (INDEXNOW_KEY) {
      expect(indexNow.status).toBe(200);
      expect(indexNowText.trim()).toBe(INDEXNOW_KEY);
    } else {
      expect(indexNow.status).toBe(404);
      expect(indexNowText).toContain('not configured');
    }
  });

});
