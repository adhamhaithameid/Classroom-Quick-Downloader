<script lang="ts">
  import { resolvePath } from '#lib/navigation/resolvePath.ts';
  import { SITE_URL } from '#lib/config.ts';
  import SeoMeta from '#lib/components/SeoMeta.svelte';
  import { INDEXABLE_SITE_PATHS } from '#lib/seo/site.ts';

  type SiteMapGroup = 
    'Core pages' |
    'Video demos' |
    'Install guides' |
    'Use-case guides' |
    'Comparison pages' |
    'Trust and support' |
    'Additional pages';

  const GROUP_ORDER: SiteMapGroup[] = [
    'Core pages',
    'Video demos',
    'Install guides',
    'Use-case guides',
    'Comparison pages',
    'Trust and support',
    'Additional pages'
  ];

  const CORE_PATHS = new Set(['/', '/privacy', '/faq', '/changelog', '/site-map', '/gamification']);
  const TRUST_PATHS = new Set(['/security', '/support', '/brand', '/featured']);

  function normalizePath(path: string): string {
    if (!path || path === '/') return '/';
    const withSlash = path.startsWith('/') ? path : `/${path}`;
    return withSlash.replace(/\/+$/, '');
  }

  function hrefForPath(path: string): string {
    return resolvePath(`${path === '/' ? '/' : path}`.slice(1));
  }

  function labelForPath(path: string): string {
    const labelMap: Record<string, string> = {
      '/': 'Overview',
      '/privacy': 'Privacy',
      '/faq': 'FAQ',
      '/changelog': 'Changelog',
      '/site-map': 'Site Map',
      '/gamification': 'Levels and Milestones',
      '/security': 'Security',
      '/support': 'Support',
      '/brand': 'Brand kit',
      '/featured': 'Featured',
      '/watch/cqd-demo': 'CQD Demo Video',
      '/watch/manual-vs-cqd': 'Manual Vs CQD Video Comparison',
      '/download-all-attachments-google-classroom': 'Download All Attachments From Google Classroom',
      '/bulk-download-google-classroom-assignments': 'Bulk Download Google Classroom Assignments',
      '/google-drive-cant-scan-virus-warning-download': "Fix Drive 'Can't Scan This File For Viruses'",
      '/google-workspace-school-accounts-support': 'Google Workspace School Accounts Support',
      '/download-google-classroom-materials-fast': 'Download Google Classroom Materials Fast',
      '/install/chrome': 'Install On Chrome',
      '/install/firefox': 'Install On Firefox',
      '/install/edge': 'Install On Edge',
      '/compare/classroom-quick-downloader-vs-classroom-one-click-downloader':
        'CQD vs Classroom One Click Downloader',
      '/compare/classroom-quick-downloader-vs-classmate': 'CQD vs Classmate',
      '/compare/classroom-quick-downloader-vs-classfetch': 'CQD vs Classfetch'
    };
    const explicit = labelMap[path];
    if (explicit) return explicit;
    return path
      .replace(/^\//, '')
      .split('/')
      .filter(Boolean)
      .map((segment) => segment.split('-').map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join(' '))
      .join(' / ');
  }

  function groupForPath(path: string): SiteMapGroup {
    if (CORE_PATHS.has(path)) return 'Core pages';
    if (path.startsWith('/watch/')) return 'Video demos';
    if (path.startsWith('/install/')) return 'Install guides';
    if (path.startsWith('/compare/')) return 'Comparison pages';
    if (
      path.startsWith('/download-') ||
      path.startsWith('/bulk-') ||
      path.startsWith('/google-drive-') ||
      path.startsWith('/google-workspace-')
    ) {
      return 'Use-case guides';
    }
    if (TRUST_PATHS.has(path)) return 'Trust and support';
    return 'Additional pages';
  }

  const indexableLinks = INDEXABLE_SITE_PATHS
    .map((path) => normalizePath(path))
    .filter((path, index, paths) => paths.indexOf(path) === index)
    .sort((a, b) => a.localeCompare(b))
    .map((path) => ({
      path,
      label: labelForPath(path),
      group: groupForPath(path)
    }));

  $: groupedLinks = GROUP_ORDER
    .map((group) => ({
      group,
      links: indexableLinks.filter((link) => link.group === group)
    }))
    .filter((section) => section.links.length > 0);

  const siteMapStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: 'Site Map - Classroom Quick Downloader',
    description: 'Browse every indexable Classroom Quick Downloader page from one crawlable directory.',
    url: `${SITE_URL}/site-map`,
    inLanguage: 'en',
    isPartOf: {
      '@type': 'WebSite',
      name: 'Classroom Quick Downloader',
      url: `${SITE_URL}/`
    }
  };
</script>

<SeoMeta
  title="Site Map - Classroom Quick Downloader"
  description="Browse every indexable Classroom Quick Downloader page from one crawlable directory."
  path="/site-map"
  keywords="classroom quick downloader site map, google classroom downloader pages, website index"
  structuredData={siteMapStructuredData}
/>

<article class="site-map-page">
  <section class="site-map-hero">
    <h1>Site Map</h1>
    <p>Use this page to quickly access all public CQD pages. Search crawlers can use it as an additional internal-link hub.</p>
  </section>

  <section class="site-map-sections">
    {#each groupedLinks as section}
      <article class="site-map-card glass-panel glass-hover">
        <h2>{section.group}</h2>
        <ul>
          {#each section.links as link}
            <li>
              <a href={hrefForPath(link.path)}>{link.label}</a>
              <code>{link.path}</code>
            </li>
          {/each}
        </ul>
      </article>
    {/each}
  </section>
</article>

<style>
  .site-map-page {
    max-width: 1040px;
    margin: 0 auto;
    padding: 2rem 1rem 3rem;
    color: #0f172a;
  }

  .site-map-hero {
    border: 1px solid #dbe5ef;
    border-radius: 1rem;
    background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
    box-shadow: 0 15px 40px rgba(15, 23, 42, 0.06);
    padding: 2rem 1.5rem;
  }

  .site-map-hero h1 {
    margin: 0;
    font-size: clamp(1.8rem, 3vw, 2.5rem);
    line-height: 1.1;
    color: #020617;
  }

  .site-map-hero p {
    margin: 0.9rem 0 0;
    color: #334155;
    line-height: 1.7;
    max-width: 72ch;
  }

  .site-map-sections {
    margin-top: 1rem;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 0.9rem;
  }

  .site-map-card {
    border-radius: 0.9rem;
    padding: 1rem 1.1rem 1.1rem;
  }

  .site-map-card h2 {
    margin: 0;
    font-size: 1rem;
    color: var(--text);
  }

  .site-map-card ul {
    margin: 0.7rem 0 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 0.55rem;
  }

  .site-map-card li {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    border: 1px solid var(--border-subtle);
    border-radius: 0.68rem;
    background: rgba(255, 255, 255, 0.55);
    padding: 0.55rem 0.65rem;
  }

  .site-map-card a {
    color: var(--text);
    text-decoration: none;
    font-weight: 600;
    /* A1: underline slides in on hover instead of snapping. */
    background-image: linear-gradient(currentColor, currentColor);
    background-repeat: no-repeat;
    background-position: 0 100%;
    background-size: 0% 1.5px;
    padding-bottom: 1px;
    transition: color var(--mi-base) ease, background-size var(--mi-base) var(--mi-ease);
  }

  .site-map-card a:hover {
    color: var(--gc-green-dark);
    background-size: 100% 1.5px;
  }

  @media (prefers-reduced-motion: reduce) {
    .site-map-card a {
      transition: none;
    }
  }

  .site-map-card code {
    font-size: 12px;
    color: var(--text-secondary);
    word-break: break-word;
  }

  @media (prefers-reduced-transparency: reduce) {
    .site-map-card li {
      background: #fcfefd;
      border-color: rgba(226, 232, 240, 0.9);
    }
  }

  /* Tap targets: 44 px on phones and touch screens. */
  @media (max-width: 760px), (pointer: coarse) {
    .site-map-card a { display: flex; align-items: center; min-height: 44px; }
  }
</style>
