import { WEBSITE_MANUAL_CHANGELOG } from '#lib/content/changelog.manual.generated.ts';
import { SITE_NAME, toAbsoluteSiteUrl } from '#lib/seo/site.ts';

export const prerender = true;

// RSS 2.0 feed of release notes. Answer engines and readers treat a feed as
// the canonical freshness signal, and the changelog page itself is
// JS-hydrated — this route exposes the same entries as crawlable XML.
// Entries arrive newest-first from the generated module.

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function GET() {
  const changelogLink = toAbsoluteSiteUrl('/changelog');
  const items = WEBSITE_MANUAL_CHANGELOG.entries
    .slice(0, 20)
    .map((entry) => {
      const title = escapeXml(entry.title);
      const version = escapeXml(entry.version);
      const summary = escapeXml(entry.summary);
      const pubDate = new Date(entry.releasedAtUtc).toUTCString();
      return `    <item>
      <title>${title}</title>
      <link>${changelogLink}#v${version}</link>
      <guid isPermaLink="false">${escapeXml(entry.id)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${summary}</description>
    </item>`;
    })
    .join('\n');

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(SITE_NAME)} — Release Notes</title>
    <link>${changelogLink}</link>
    <description>Release notes for every Classroom Quick Downloader version.</description>
    <language>en</language>
    <atom:link href="${toAbsoluteSiteUrl('/rss.xml')}" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;

  return new Response(body, {
    headers: {
      'content-type': 'application/rss+xml; charset=utf-8'
    }
  });
}
