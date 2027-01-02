<script lang="ts">
  import { resolvePath } from '#lib/navigation/resolvePath.ts';
  import { APP_VERSION, SITE_URL, STORE_LINKS } from '#lib/config.ts';
  import SeoMeta from '#lib/components/SeoMeta.svelte';
  import { PRODUCT_STATS } from '#lib/content/stats.ts';
  import { relatedPagesFor, type SeoPageConfig } from '#lib/content/seoPages.ts';
  import { SITE_NAME, SOCIAL_IMAGE, alternatesForPath, lastModForPath } from '#lib/seo/site.ts';
  import { trackGuideCtaClick, trackGuideEngaged, GUIDE_ENGAGEMENT_PERCENT } from '#lib/analytics/websiteEvents.ts';
  import { magnetic } from '#lib/actions/magnetic.ts';

  export let config: SeoPageConfig;

  // Fire the engagement event once per guide, at the shared scroll threshold.
  let engagedPath = '';
  let engaged = false;
  $: if (config.path !== engagedPath) {
    engagedPath = config.path;
    engaged = false;
  }

  function handleGuideScroll(): void {
    if (engaged || typeof window === 'undefined' || typeof document === 'undefined') return;
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    if (scrollable <= 0) return;
    if (window.scrollY / scrollable >= GUIDE_ENGAGEMENT_PERCENT / 100) {
      engaged = true;
      trackGuideEngaged(config.path);
    }
  }

  function resolveHref(href: string): string {
    if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('mailto:')) return href;
    if (!href.startsWith('/')) return href;
    return resolvePath(`${href}`.slice(1));
  }

  // Tiny inline-link syntax for section copy: [label](href). Only
  // site-relative and https hrefs are linkified — anything else (and any
  // unlinked text) stays literal. Segments render through plain Svelte
  // elements (never {@html}), so the output is XSS-safe by construction.
  type InlineSegment = 
    { kind: 'text'; value: string } |
    { kind: 'link'; label: string; href: string; external: boolean };

  const INLINE_LINK_PATTERN = /\[([^\]]+)\]\(([^)]+)\)/g;

  function isLinkifiableHref(href: string): boolean {
    return href.startsWith('/') || href.startsWith('https://');
  }

  function parseInlineSegments(text: string): InlineSegment[] {
    const segments: InlineSegment[] = [];
    let cursor = 0;
    for (const match of text.matchAll(INLINE_LINK_PATTERN)) {
      const [raw, label, href] = match;
      const start = match.index ?? 0;
      if (start > cursor) segments.push({ kind: 'text', value: text.slice(cursor, start) });
      if (isLinkifiableHref(href)) {
        segments.push({ kind: 'link', label, href, external: href.startsWith('https://') });
      } else {
        // Unsafe href: keep the original bracket syntax as visible text.
        segments.push({ kind: 'text', value: raw });
      }
      cursor = start + raw.length;
    }
    if (cursor < text.length) segments.push({ kind: 'text', value: text.slice(cursor) });
    return segments;
  }

  function normalizePath(path: string): string {
    if (!path || path === '/') return '/';
    const withLeadingSlash = path.startsWith('/') ? path : `/${path}`;
    return withLeadingSlash.replace(/\/+$/, '');
  }

  function toCanonicalUrl(path: string): string {
    const normalizedBase = SITE_URL.replace(/\/+$/, '');
    const normalizedPath = normalizePath(path);
    return normalizedPath === '/' ? `${normalizedBase}/` : `${normalizedBase}${normalizedPath}`;
  }

  function humanizeSegment(segment: string): string {
    return segment
      .split('-')
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  function buildBreadcrumbData(path: string, pageName: string): Record<string, unknown> {
    const segments = normalizePath(path).split('/').filter(Boolean);
    const crumbs: Array<{ name: string; item: string }> = [{ name: 'Home', item: toCanonicalUrl('/') }];
    let runningPath = '';
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      runningPath = `${runningPath}/${segment}`;
      const isLast = index === segments.length - 1;
      crumbs.push({
        name: isLast ? pageName : humanizeSegment(segment),
        item: toCanonicalUrl(runningPath)
      });
    }

    return {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((crumb, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: crumb.name,
        item: crumb.item
      }))
    };
  }

  const UPDATED_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function formatUpdatedDate(isoDate: string): string {
    const [year, month, day] = isoDate.split('-').map(Number);
    if (!year || !month || !day) return isoDate;
    return `${UPDATED_MONTHS[month - 1]} ${day}, ${year}`;
  }

  $: canonicalUrl = toCanonicalUrl(config.path);
  // One source of truth with the sitemap: the visible "Updated" byline and
  // the TechArticle dateModified both come from the curated lastmod map.
  $: updatedIso = lastModForPath(config.path);
  $: updatedLabel =
    pageLanguage === 'en'
      ? formatUpdatedDate(updatedIso)
      : new Intl.DateTimeFormat(pageLanguage, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
          new Date(`${updatedIso}T00:00:00Z`)
        );
  /* Template copy in the page's own language (the es/it guides used to mix
     English labels into Spanish and Italian pages). */
  const UI_COPY = {
    en: {
      maintainedBy: 'Maintained by', updated: 'Updated', statsTitle: 'CQD by the numbers',
      statDownloads: 'Files downloaded through CQD to date', statSuccess: 'Download attempts that completed successfully',
      statInstalls: 'Installs across Chrome, Firefox and Edge',
      statsNote: 'Live product telemetry, checked into the public repository. Every figure on this page can be reproduced from the bootstrap snapshot in the GitHub source.',
      faq: 'Frequently asked questions', related: 'Related guides', notAffiliated: 'Not affiliated with Google or Google Classroom.'
    },
    es: {
      maintainedBy: 'Mantenido por', updated: 'Actualizado el', statsTitle: 'CQD en cifras',
      statDownloads: 'Archivos descargados con CQD hasta hoy', statSuccess: 'Descargas completadas con éxito',
      statInstalls: 'Instalaciones en Chrome, Firefox y Edge',
      statsNote: 'Telemetría real del producto, publicada en el repositorio público. Cada cifra de esta página se puede reproducir desde el snapshot del código en GitHub.',
      faq: 'Preguntas frecuentes', related: 'Guías relacionadas', notAffiliated: 'No está afiliado a Google ni a Google Classroom.'
    },
    it: {
      maintainedBy: 'Curato da', updated: 'Aggiornato il', statsTitle: 'CQD in numeri',
      statDownloads: 'File scaricati con CQD finora', statSuccess: 'Download completati con successo',
      statInstalls: 'Installazioni su Chrome, Firefox ed Edge',
      statsNote: 'Telemetria reale del prodotto, pubblicata nel repository pubblico. Ogni cifra di questa pagina è riproducibile dallo snapshot nel codice su GitHub.',
      faq: 'Domande frequenti', related: 'Guide correlate', notAffiliated: 'Non affiliato a Google o Google Classroom.'
    }
  } as const;
  $: ui = UI_COPY[pageLanguage];
  // Locale pages carry their own language + og:locale + reciprocal hreflang
  // set; English pages keep the single-language defaults.
  const CONFIG_LOCALES = { en: 'en_US', es: 'es_ES', it: 'it_IT' } as const;
  $: pageLanguage = config.language ?? 'en';
  $: pageLocale = CONFIG_LOCALES[pageLanguage];
  $: pageAlternates = alternatesForPath(config.path);
  $: webPageStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: config.h1,
    description: config.description,
    url: canonicalUrl,
    inLanguage: pageLanguage,
    isPartOf: {
      '@type': 'WebSite',
      name: SITE_NAME,
      url: toCanonicalUrl('/')
    },
    about: {
      '@type': 'SoftwareApplication',
      name: SITE_NAME,
      // 'BrowserApplication' is the schema.org enum value; 'BrowserExtension' is not.
      applicationCategory: 'BrowserApplication',
      browserRequirements: 'Requires Chrome, Firefox, Edge, or any Chromium-based desktop browser.'
    },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: toCanonicalUrl(SOCIAL_IMAGE.path)
    }
  };

  $: techArticleStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: config.h1,
    description: config.description,
    inLanguage: pageLanguage,
    author: { '@type': 'Person', name: 'Adham Haitham', url: STORE_LINKS.github },
    publisher: { '@id': `${SITE_URL}/#organization` },
    mainEntityOfPage: canonicalUrl,
    dateModified: updatedIso
  };
  $: breadcrumbStructuredData = buildBreadcrumbData(config.path, config.h1);
  $: faqStructuredData = config.faqs && config.faqs.length > 0
    ? {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        // Answer engines weight FAQ freshness by this date; it shares the
        // curated lastmod source with the sitemap.
        dateModified: updatedIso,
        mainEntity: config.faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: faq.answer
          }
        }))
      }
    : null;
  // HowTo schema mirrors the page's step list for answer engines. Google
  // retired HowTo rich results, but ChatGPT/Perplexity-style engines still
  // parse the type for how-to extraction.
  $: howToStructuredData = config.howto
    ? {
        '@context': 'https://schema.org',
        '@type': 'HowTo',
        name: config.howto.name,
        dateModified: updatedIso,
        step: config.howto.steps.map((text, index) => ({
          '@type': 'HowToStep',
          position: index + 1,
          text
        }))
      }
    : null;
  $: relatedPages = relatedPagesFor(config.path);
  $: relatedStructuredData = relatedPages.length
    ? {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: `Related guides for ${config.h1}`,
        itemListElement: relatedPages.map((related, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: related.label,
          url: toCanonicalUrl(related.path)
        }))
      }
    : null;
  $: seoStructuredData = [
    webPageStructuredData,
    techArticleStructuredData,
    breadcrumbStructuredData,
    ...faqStructuredData ? [faqStructuredData] : [],
    ...howToStructuredData ? [howToStructuredData] : [],
    ...relatedStructuredData ? [relatedStructuredData] : []
  ];
</script>

<SeoMeta
  title={config.title}
  description={config.description}
  path={config.path}
  keywords={config.keywords}
  type="article"
  language={pageLanguage}
  locale={pageLocale}
  alternates={pageAlternates}
  structuredData={seoStructuredData}
/>

<svelte:window on:scroll={handleGuideScroll}></svelte:window>

<article class="seo-page">
  <section class="seo-hero glass-panel">
    <span class="seo-eyebrow">{config.eyebrow}</span>
    <h1>{config.h1}</h1>
    <p>{config.intro}</p>
    <p class="seo-byline">
      {ui.maintainedBy} <strong>Adham Haitham</strong> · <time datetime={updatedIso}>{ui.updated} {updatedLabel}</time>
    </p>
    <div class="seo-hero-actions">
      {#if config.primaryCta}
        <a
          class="seo-btn seo-btn-primary"
          href={resolveHref(config.primaryCta.href)}
          target={config.primaryCta.external ? '_blank' : undefined}
          rel={config.primaryCta.external ? 'noopener noreferrer' : undefined}
          use:magnetic
          on:click={() => trackGuideCtaClick('guide_primary', config.path)}
        >
          {config.primaryCta.label}
        </a>
      {/if}
      {#if config.secondaryCta}
        <a
          class="seo-btn seo-btn-secondary glass-panel glass-hover"
          href={resolveHref(config.secondaryCta.href)}
          target={config.secondaryCta.external ? '_blank' : undefined}
          rel={config.secondaryCta.external ? 'noopener noreferrer' : undefined}
          on:click={() => trackGuideCtaClick('guide_secondary', config.path)}
        >
          {config.secondaryCta.label}
        </a>
      {/if}
    </div>
  </section>

  {#if config.showProductStats}
    <section class="seo-stats glass-panel" aria-label="Classroom Quick Downloader usage statistics">
      <h2>{ui.statsTitle}</h2>
      <dl class="seo-stats-grid">
        <div class="seo-stat">
          <dd>{PRODUCT_STATS.downloadsLabel}</dd>
          <dt>{ui.statDownloads}</dt>
        </div>
        <div class="seo-stat">
          <dd>{PRODUCT_STATS.successRateLabel}</dd>
          <dt>{ui.statSuccess}</dt>
        </div>
        <div class="seo-stat">
          <dd>{PRODUCT_STATS.installsLabel}</dd>
          <dt>{ui.statInstalls}</dt>
        </div>
      </dl>
      <p class="seo-stats-note">{ui.statsNote}</p>
    </section>
  {/if}

  <section class="seo-sections">
    {#each config.sections as section, i}
      <article class="seo-card glass-panel glass-hover" style="--card-i: {i}">
        <h2>{section.heading}</h2>
        {#each section.paragraphs ?? [] as paragraph}
          <p>{#each parseInlineSegments(paragraph) as segment, segmentIndex (segmentIndex)}{#if segment.kind === 'link'}<a href={resolveHref(segment.href)} target={segment.external ? '_blank' : undefined} rel={segment.external ? 'noopener noreferrer' : undefined}>{segment.label}</a>{:else}{segment.value}{/if}{/each}</p>
        {/each}
        {#if section.bullets && section.bullets.length > 0}
          <ul>
            {#each section.bullets as bullet}
              <li>{#each parseInlineSegments(bullet) as segment, segmentIndex (segmentIndex)}{#if segment.kind === 'link'}<a href={resolveHref(segment.href)} target={segment.external ? '_blank' : undefined} rel={segment.external ? 'noopener noreferrer' : undefined}>{segment.label}</a>{:else}{segment.value}{/if}{/each}</li>
            {/each}
          </ul>
        {/if}
        {#if section.table}
          <div class="seo-table-wrap">
            <table>
              {#if section.table.caption}<caption>{section.table.caption}</caption>{/if}
              <thead>
                <tr>
                  {#each section.table.columns as column}
                    <th scope="col">{column}</th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#each section.table.rows as row}
                  <tr>
                    {#each row as cell, cellIndex}
                      {#if cellIndex === 0}
                        <th scope="row">{cell}</th>
                      {:else}
                        <td>{cell}</td>
                      {/if}
                    {/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
        {#if section.links && section.links.length > 0}
          <ul class="seo-section-links">
            {#each section.links as link}
              <li>
                <a
                  href={resolveHref(link.href)}
                  target={link.external ? '_blank' : undefined}
                  rel={link.external ? 'noopener noreferrer' : undefined}
                >{link.label}</a>
              </li>
            {/each}
          </ul>
        {/if}
      </article>
    {/each}
  </section>

  {#if config.faqs && config.faqs.length > 0}
    <section class="seo-faq glass-panel" aria-labelledby="seo-faq-heading">
      <h2 id="seo-faq-heading">{ui.faq}</h2>
      {#each config.faqs as faq}
        <article class="seo-faq-item">
          <h3>{faq.question}</h3>
          <p>{faq.answer}</p>
        </article>
      {/each}
    </section>
  {/if}

  {#if relatedPages.length}
    <section class="seo-related glass-panel" aria-labelledby="seo-related-heading">
      <h2 id="seo-related-heading">{ui.related}</h2>
      <ul>
        {#each relatedPages as related}
          <li>
            <a href={resolveHref(related.path)}>{related.label}</a>
            <span>{related.description}</span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section class="seo-disclaimer">
    <p>
      Classroom Quick Downloader {APP_VERSION} • {ui.notAffiliated}
    </p>
  </section>
</article>

<style>
  .seo-page {
    max-width: 980px;
    margin: 0 auto;
    padding: 3.5rem 1rem 3rem;
    color: var(--text);
  }

  /* Hero follows the landing page: centered, large ink headline. */
  .seo-hero {
    padding: 2.6rem 2.2rem;
    border-radius: 1.25rem;
    text-align: center;
  }

  .seo-hero p {
    margin-left: auto;
    margin-right: auto;
  }

  .seo-eyebrow {
    display: inline-block;
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--gc-green-dark);
    margin-bottom: 0.8rem;
  }

  .seo-hero h1 {
    margin: 0;
    font-size: clamp(2.3rem, 5.2vw, 4rem);
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1.08;
    color: var(--text);
  }

  .seo-hero p {
    margin: 1rem 0 0;
    font-size: 1.05rem;
    line-height: 1.7;
    color: var(--text-secondary);
    max-width: 70ch;
  }

  .seo-byline {
    margin: 0.9rem 0 0;
    font-size: 0.85rem;
    color: var(--text-secondary);
  }

  .seo-byline strong {
    color: var(--text);
    font-weight: 700;
  }

  .seo-hero-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.7rem;
    margin-top: 1.4rem;
    justify-content: center;
  }

  .seo-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.85rem 1.5rem;
    border-radius: 999px;
    font-size: 1rem;
    font-weight: 600;
    text-decoration: none;
    transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
  }

  .seo-btn:hover {
    transform: translateY(-1px);
  }

  .seo-btn:focus-visible {
    outline: 3px solid rgba(26, 139, 85, 0.4);
    outline-offset: 2px;
  }

  .seo-btn-primary {
    background: linear-gradient(135deg, var(--gc-green-dark), var(--gc-green));
    border: 1px solid rgba(19, 122, 71, 0.6);
    color: #ffffff;
    box-shadow: var(--shadow-green);
  }

  .seo-btn-secondary {
    color: var(--text);
  }

  .seo-sections {
    margin-top: 1.1rem;
    display: grid;
    grid-template-columns: 1fr;
    gap: 0.85rem;
  }

  .seo-card {
    border-radius: 0.9rem;
    padding: 1.25rem 1.2rem;
  }

  .seo-card h2 {
    margin: 0 0 0.6rem;
    color: var(--text);
    font-size: clamp(1.35rem, 2.2vw, 1.6rem);
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.25;
  }

  .seo-card p {
    margin: 0.5rem 0;
    color: var(--text-secondary);
    line-height: 1.7;
  }

  .seo-card ul {
    margin: 0.6rem 0 0;
    padding-left: 1.1rem;
    color: var(--text-secondary);
    line-height: 1.65;
  }

  .seo-card li + li {
    margin-top: 0.3rem;
  }

  /* Inline links inside card copy share the guide link look. */
  .seo-card a {
    color: var(--gc-green-dark);
    font-weight: 600;
    text-decoration: none;
  }

  .seo-card a:hover {
    text-decoration: underline;
  }

  /* Comparison tables: real <table> markup is the most extractable format
     for answer engines comparing products. */
  .seo-table-wrap {
    margin: 0.7rem 0 0;
    overflow-x: auto;
  }

  .seo-table-wrap table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
  }

  .seo-table-wrap caption {
    text-align: left;
    font-size: 0.82rem;
    color: var(--text-secondary);
    padding-bottom: 0.4rem;
  }

  .seo-table-wrap th,
  .seo-table-wrap td {
    /* Was a dark-theme white hairline: invisible on the light cards. */
    border: 1px solid rgba(15, 23, 42, 0.1);
    padding: 0.55rem 0.7rem;
    text-align: left;
    vertical-align: top;
    line-height: 1.5;
  }

  .seo-table-wrap thead th {
    font-weight: 700;
    color: var(--text);
  }

  .seo-table-wrap tbody th {
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
  }

  .seo-table-wrap td {
    color: var(--text-secondary);
  }

  .seo-stats {
    margin-top: 1.1rem;
    border-radius: 0.9rem;
    padding: 1.25rem 1.2rem;
  }

  .seo-stats h2 {
    margin: 0 0 0.6rem;
    color: var(--text);
    font-size: clamp(1.35rem, 2.2vw, 1.6rem);
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.25;
  }

  .seo-stats-grid {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.8rem;
  }

  .seo-stat dd {
    margin: 0;
    font-size: clamp(1.5rem, 3vw, 2rem);
    font-weight: 800;
    color: var(--gc-green-dark);
    letter-spacing: -0.02em;
  }

  .seo-stat dt {
    margin-top: 0.25rem;
    font-size: 0.82rem;
    line-height: 1.45;
    color: var(--text-secondary);
  }

  .seo-stats-note {
    margin: 0.8rem 0 0;
    font-size: 0.8rem;
    line-height: 1.55;
    color: var(--text-secondary);
  }

  @media (max-width: 740px) {
    .seo-stats-grid {
      grid-template-columns: 1fr;
    }
  }

  .seo-related,
  .seo-faq {
    margin-top: 1.1rem;
    border-radius: 0.9rem;
    padding: 1.25rem 1.2rem;
  }

  .seo-faq h2 {
    margin: 0 0 0.6rem;
    color: var(--text);
    font-size: clamp(1.35rem, 2.2vw, 1.6rem);
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.25;
  }

  .seo-faq-item h3 {
    margin: 0.9rem 0 0.2rem;
    color: var(--text);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.4;
  }

  .seo-faq-item p {
    margin: 0.2rem 0 0;
    color: var(--text-secondary);
    line-height: 1.7;
  }

  .seo-related h2 {
    margin: 0 0 0.7rem;
    color: var(--text);
    font-size: clamp(1.35rem, 2.2vw, 1.6rem);
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.25;
  }

  .seo-related ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 0.7rem;
  }

  .seo-related a {
    display: block;
    color: var(--gc-green-dark);
    font-weight: 600;
    text-decoration: none;
    line-height: 1.4;
  }

  .seo-related a:hover {
    text-decoration: underline;
  }

  .seo-related span {
    display: block;
    margin-top: 0.15rem;
    color: var(--text-secondary);
    font-size: 0.9rem;
    line-height: 1.6;
  }

  .seo-disclaimer {
    margin-top: 1rem;
    color: var(--text-secondary);
    font-size: 0.86rem;
    text-align: center;
  }

  @media (max-width: 740px) {
    .seo-page {
      padding: 1.25rem 0.7rem 2rem;
    }

    .seo-hero {
      padding: 1.1rem;
      border-radius: 0.8rem;
    }

    .seo-card,
    .seo-faq,
    .seo-related {
      padding: 1rem;
      border-radius: 0.72rem;
    }

    .seo-hero-actions .seo-btn {
      width: 100%;
    }

    /* Wide comparison tables scroll sideways inside the card instead of
       squeezing every cell to one word per line. */
    .seo-table-wrap table {
      min-width: 560px;
    }

    .seo-table-wrap tbody th {
      white-space: normal;
      min-width: 7.5rem;
    }
  }

  /* Tap targets: 44 px on phones and touch screens. */
  @media (max-width: 760px), (pointer: coarse) {
    .seo-related a, .seo-section-links a { display: inline-flex; align-items: center; min-height: 44px; }
  }
</style>
