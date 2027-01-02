import { SITE_URL } from '#lib/config.ts';
import { seoPages } from '#lib/content/seoPages.ts';

const CORE_INDEXABLE_PATHS = ['/', '/privacy', '/faq', '/changelog', '/site-map', '/gamification', '/brand'] as const;
const VIDEO_INDEXABLE_PATHS = ['/watch/cqd-demo', '/watch/manual-vs-cqd'] as const;

export const SITE_NAME = 'Classroom Quick Downloader' as const;
export const DEFAULT_LANGUAGE = 'en' as const;
export const SITE_LOCALE = 'en_US' as const;

/** `<html lang>` for a path: the Spanish and Italian guides, English elsewhere. */
export function pageLanguage(pathname: string): 'en' | 'es' | 'it' {
  if (pathname.includes('/descargar-')) return 'es';
  if (pathname.includes('/scaricare-')) return 'it';
  return 'en';
}

export const SOCIAL_IMAGE = {
  path: '/images/cqd-social-card.png',
  alt: 'Classroom Quick Downloader helping students bulk download Google Classroom files',
  width: 1200,
  height: 630
} as const;

export const INDEXABLE_SITE_PATHS = [...new Set([
  ...CORE_INDEXABLE_PATHS,
  ...VIDEO_INDEXABLE_PATHS,
  ...Object.values(seoPages).map((page) => page.path)
])];

export const SITEMAP_IMAGE_ASSET_PATHS = [
  '/images/cqd-social-card.png',
  '/images/solution-flags.webp',
  '/images/problem-flags.webp'
] as const;

export const SITEMAP_VIDEO_ENTRIES = [
  {
    pagePath: '/watch/cqd-demo',
    contentPath: '/videos/solution.mp4',
    thumbnailPath: '/images/solution-flags.webp',
    title: 'Classroom Quick Downloader demo: one-click batch downloads',
    description: 'Watch the CQD demo video showing one-click batch download of Google Classroom attachments.',
    publicationDate: '2026-03-04T00:00:00+00:00',
    durationSeconds: 21,
    familyFriendly: true
  },
  {
    pagePath: '/watch/manual-vs-cqd',
    contentPath: '/videos/problem.mp4',
    thumbnailPath: '/images/problem-flags.webp',
    title: 'Manual downloads vs Classroom Quick Downloader',
    description: 'Compare manual Google Classroom downloading with the faster CQD workflow in this side-by-side video.',
    publicationDate: '2026-03-04T00:00:00+00:00',
    durationSeconds: 39,
    familyFriendly: true
  }
] as const;

// Real content dates. A sitemap that stamps every URL with the build date is
// treated as noise by Google, so lastmod is curated per path and only moved
// when the page's content actually changes.
export const DEFAULT_SITE_LASTMOD = '2026-08-22' as const;

export const SITE_PATH_LASTMOD: Record<string, string> = {
  '/': '2026-09-12',
  '/privacy': '2026-09-12',
  '/faq': '2026-06-07',
  '/changelog': '2026-11-01',
  '/site-map': '2026-03-22',
  '/gamification': '2026-10-09',
  '/brand': '2026-10-31',
  '/watch/cqd-demo': '2026-03-22',
  '/watch/manual-vs-cqd': '2026-03-22',
  // Pages whose copy was corrected in the September 2026 accuracy pass.
  '/google-workspace-school-accounts-support': '2026-09-12',
  '/install/chrome': '2026-09-12',
  '/install/firefox': '2026-09-12',
  '/install/edge': '2026-09-12',
  '/security': '2026-09-12',
  // 2026-12-05 round: first-party stats blocks on the money pages, the
  // ClassMate comparison rewritten against real facts, and three new pages
  // (ZIP methods + the es/it hreflang cluster).
  '/download-all-attachments-google-classroom': '2026-12-05',
  '/download-google-classroom-materials-fast': '2026-12-05',
  '/bulk-download-google-classroom-assignments': '2026-12-05',
  // Comparison tables added in the 2026-12-04 AEO/GEO pass.
  '/compare/classroom-quick-downloader-vs-classroom-one-click-downloader': '2026-12-04',
  '/compare/classroom-quick-downloader-vs-classmate': '2026-12-05',
  '/compare/classroom-quick-downloader-vs-classfetch': '2026-12-04',
  '/google-classroom-download-as-zip': '2026-12-05',
  '/descargar-adjuntos-google-classroom': '2026-12-05',
  '/scaricare-allegati-google-classroom': '2026-12-05'
};

export function lastModForPath(path: string): string {
  const normalized = path === '/' ? '/' : `/${path.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  return SITE_PATH_LASTMOD[normalized] ?? DEFAULT_SITE_LASTMOD;
}

export function toAbsoluteSiteUrl(path: string): string {
  const base = SITE_URL.replace(/\/+$/, '');
  const normalizedPath = path === '/' ? '/' : `/${path.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  return normalizedPath === '/' ? `${base}/` : `${base}${normalizedPath}`;
}

// hreflang cluster for the flagship money page. Spain (#2) + Italy (#3) are
// the largest non-English user blocs in the live download map, so the topic
// exists in genuinely written es/it pages rather than machine translation.
// Every member must list every other member (reciprocity) or Google drops
// the whole annotation set.
export const DOWNLOAD_ALL_LOCALE_CLUSTER = [
  { hreflang: 'en', path: '/download-all-attachments-google-classroom' },
  { hreflang: 'es', path: '/descargar-adjuntos-google-classroom' },
  { hreflang: 'it', path: '/scaricare-allegati-google-classroom' }
] as const;

export type HreflangAlternate = { hreflang: string; href: string };

export function alternatesForPath(path: string): HreflangAlternate[] | null {
  const cluster = DOWNLOAD_ALL_LOCALE_CLUSTER;
  if (!cluster.some((member) => member.path === path)) return null;
  return [
    ...cluster.map((member) => ({ hreflang: member.hreflang, href: toAbsoluteSiteUrl(member.path) })),
    { hreflang: 'x-default', href: toAbsoluteSiteUrl(cluster[0].path) }
  ];
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
