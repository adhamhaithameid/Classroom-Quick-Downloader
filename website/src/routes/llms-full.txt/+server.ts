import { STORE_LINKS } from '#lib/config.ts';
import { faqSections } from '#lib/content/faqContent.ts';
import { seoPages, type SeoPageConfig } from '#lib/content/seoPages.ts';
import { LLMS_KEY_FACTS, LLMS_SUMMARY } from '#lib/seo/llmsShared.ts';
import { SITE_NAME, lastModForPath, toAbsoluteSiteUrl } from '#lib/seo/site.ts';

export const prerender = true;

// llms-full.txt carries the complete text of every public page so an answer
// engine or agent can read the whole site in one request. It is generated
// from the same content modules the rendered pages use (seoPages,
// faqSections), so the export cannot drift from what visitors read.

function pageMarkdown(page: SeoPageConfig): string {
  const lines: string[] = [];
  lines.push(`## ${page.h1}`, '');
  lines.push(`URL: ${toAbsoluteSiteUrl(page.path)}`, '');
  lines.push(`Updated: ${lastModForPath(page.path)}`, '');
  lines.push(page.description, '');
  lines.push(page.intro, '');
  for (const section of page.sections) {
    lines.push(`### ${section.heading}`, '');
    for (const paragraph of section.paragraphs ?? []) lines.push(paragraph, '');
    if (section.bullets?.length) {
      for (const bullet of section.bullets) lines.push(`- ${bullet}`);
      lines.push('');
    }
    if (section.table) {
      if (section.table.caption) lines.push(section.table.caption, '');
      lines.push(`| ${section.table.columns.join(' | ')} |`);
      lines.push(`| ${section.table.columns.map(() => '---').join(' | ')} |`);
      for (const row of section.table.rows) lines.push(`| ${row.join(' | ')} |`);
      lines.push('');
    }
    if (section.links?.length) {
      for (const link of section.links) {
        const href = link.href.startsWith('http') ? link.href : toAbsoluteSiteUrl(link.href);
        lines.push(`- [${link.label}](${href})`);
      }
      lines.push('');
    }
  }
  if (page.faqs?.length) {
    lines.push('### Frequently Asked Questions', '');
    for (const faq of page.faqs) lines.push(`**${faq.question}**`, '', faq.answer, '');
  }
  return lines.join('\n');
}

function faqMarkdown(): string {
  const lines: string[] = ['## FAQ — Full Question Bank', ''];
  for (const section of faqSections) {
    lines.push(`### ${section.title}`, '');
    for (const item of section.items) lines.push(`**${item.q}**`, '', item.a, '');
  }
  return lines.join('\n');
}

export function GET() {
  const body = `# ${SITE_NAME} — Full Content

> ${LLMS_SUMMARY}

Key facts:
${LLMS_KEY_FACTS.map((fact) => `- ${fact}`).join('\n')}

This document is the complete text of every guide and comparison page on the site, generated from the same content source as the pages themselves. Each page section lists its URL and last-updated date. The homepage, privacy policy, changelog, brand kit, site map, and video pages are not reproduced here — read those at their own URLs.

## Install
- [Chrome Web Store](${STORE_LINKS.chrome}): Official Chrome listing.
- [Firefox Add-ons](${STORE_LINKS.firefox}): Official Firefox listing.
- [Edge Add-ons](${STORE_LINKS.edge}): Official Edge listing.

## Pages

${Object.values(seoPages)
  .map(pageMarkdown)
  .join('\n')}

${faqMarkdown()}## Optional
- [GitHub repository](${STORE_LINKS.github}): Source, issues, and release notes.
- [Changelog](${toAbsoluteSiteUrl('/changelog')}): Release notes for every version.
`;

  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8'
    }
  });
}
