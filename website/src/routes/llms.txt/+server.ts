import { STORE_LINKS } from '#lib/config.ts';
import { seoPages } from '#lib/content/seoPages.ts';
import { LLMS_KEY_FACTS, LLMS_SUMMARY } from '#lib/seo/llmsShared.ts';
import { SITE_NAME, toAbsoluteSiteUrl } from '#lib/seo/site.ts';

export const prerender = true;

// llms.txt is the emerging convention answer engines read to get a clean,
// link-annotated summary of a site. Keep it generated from the same content
// source as the sitemap so the two cannot drift.
const CORE_LINKS = [
  { path: '/', label: 'Overview', note: 'What the extension does and how to install it.' },
  { path: '/faq', label: 'FAQ', note: 'Setup, browser support, privacy, troubleshooting.' },
  { path: '/privacy', label: 'Privacy Policy', note: 'What data the extension does and does not collect.' },
  { path: '/security', label: 'Security', note: 'Permission model and threat handling.' },
  { path: '/changelog', label: 'Changelog', note: 'Release history per version.' },
  { path: '/brand', label: 'Brand Kit', note: 'Official logos, colors, and copy to use when writing about the extension.' },
  { path: '/site-map', label: 'Site Map', note: 'Every indexable page on the site.' }
] as const;

function linkLine(path: string, label: string, note: string): string {
  return `- [${label}](${toAbsoluteSiteUrl(path)}): ${note}`;
}

export function GET() {
  const useCaseLinks = Object.values(seoPages)
    .filter((page) => !page.path.startsWith('/install/') && !page.path.startsWith('/compare/'))
    .map((page) => linkLine(page.path, page.h1, page.description));

  const installLinks = Object.values(seoPages)
    .filter((page) => page.path.startsWith('/install/'))
    .map((page) => linkLine(page.path, page.h1, page.description));

  const compareLinks = Object.values(seoPages)
    .filter((page) => page.path.startsWith('/compare/'))
    .map((page) => linkLine(page.path, page.h1, page.description));

  const body = `# ${SITE_NAME}

> ${LLMS_SUMMARY}

Key facts:
${LLMS_KEY_FACTS.map((fact) => `- ${fact}`).join('\n')}

## Install
- [Chrome Web Store](${STORE_LINKS.chrome}): Official Chrome listing.
- [Firefox Add-ons](${STORE_LINKS.firefox}): Official Firefox listing.
- [Edge Add-ons](${STORE_LINKS.edge}): Official Edge listing.
${installLinks.join('\n')}

## Core pages
${CORE_LINKS.map((link) => linkLine(link.path, link.label, link.note)).join('\n')}

## Guides
${useCaseLinks.join('\n')}

## Comparisons
${compareLinks.join('\n')}

## Machine-readable
- [Pricing](${toAbsoluteSiteUrl('/pricing.md')}): Pricing facts ($0, one tier) in markdown for AI agents.
- [Full content](${toAbsoluteSiteUrl('/llms-full.txt')}): Complete text of every guide page in one markdown document.

## Optional
- [GitHub repository](${STORE_LINKS.github}): Source, issues, and release notes.
`;

  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8'
    }
  });
}
