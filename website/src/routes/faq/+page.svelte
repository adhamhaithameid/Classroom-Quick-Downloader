<script lang="ts">
  import LineIcon, { type LineIconName } from '#lib/components/LineIcon.svelte';
  import { resolve } from '$app/paths';
  import { STORE_LINKS } from '#lib/config.ts';
  import SeoMeta from '#lib/components/SeoMeta.svelte';
  import { trackFaqExpand } from '#lib/analytics/websiteEvents.ts';
  import { magnetic } from '#lib/actions/magnetic.ts';
  import { faqSections as sections } from '#lib/content/faqContent.ts';
  import { lastModForPath } from '#lib/seo/site.ts';

  let openIds = new Set<string>([sections[0]?.items[0]?.id ?? '']);
  let searchQuery = '';
  let activeSection: string | null = null;

  function toggle(id: string): void {
    if (openIds.has(id)) {
      openIds.delete(id);
    } else {
      openIds.add(id);
      for (const section of sections) {
        const item = section.items.find((candidate) => candidate.id === id);
        if (item) {
          trackFaqExpand(item.q, section.title);
          break;
        }
      }
    }
    openIds = new Set(openIds);
  }

  $: filteredSections = (() => {
    if (!searchQuery.trim()) return activeSection
      ? sections.filter((s) => s.title === activeSection)
      : sections;

    const q = searchQuery.toLowerCase();

    return sections.map((s) => ({
      ...s,
      items: s.items.filter((i) => i.q.toLowerCase().includes(q) || i.a.toLowerCase().includes(q))
    })).filter((s) => s.items.length > 0);
  })();



  function clearSearch(): void {
    searchQuery = '';
    activeSection = null;
  }

  function selectSection(title: string): void {
    activeSection = activeSection === title ? null : title;
    searchQuery = '';
  }

  const faqStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    // Same curated source as the sitemap lastmod for /faq — answer engines
    // weight FAQ freshness by this date.
    dateModified: lastModForPath('/faq'),
    mainEntity: sections.flatMap((section) =>
      section.items.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a
        }
      }))
    )
  };
</script>

<SeoMeta
  title="FAQ — Classroom Quick Downloader"
  description="Comprehensive FAQ for Classroom Quick Downloader: setup, browser support, privacy, troubleshooting, security, and release information."
  path="/faq"
  structuredData={faqStructuredData}
/>

<div class="fq">
  <!-- Decorative orbs -->
  <div class="fq-orbs" aria-hidden="true">
    <div class="orb orb-1"></div>
    <div class="orb orb-2"></div>
    <div class="orb orb-3"></div>
    <div class="orb orb-4"></div>
    <div class="orb orb-5"></div>
  </div>

  <!-- Hero -->
  <section class="fq-hero">
    <div class="fq-wrap">
      <span class="fq-label">HELP CENTER</span>
      <h1 class="fq-mega">Frequently asked <span class="hl-em">questions</span></h1>
      <p class="fq-sub">
        Answers for students, developers, and everyone in between.
        Can't find what you need? <a href="mailto:adhamhaithameid@gmail.com" class="fq-contact-link">Get in touch</a>.
      </p>
    </div>
  </section>

  <!-- Search + Quick Links -->
  <section class="fq-controls-section">
    <div class="fq-wrap">
      <div class="fq-search-bar fq-reveal">
        <svg
          class="fq-search-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>

        <input
          type="text"
          class="fq-search-input"
          placeholder="Search questions..."
          bind:value={searchQuery}
          aria-label="Search FAQ"
        />
        {#if searchQuery}
          <button type="button" class="fq-search-clear" on:click={clearSearch} aria-label="Clear search"><LineIcon name="close" size="1em" /></button>
        {/if}
      </div>


    </div>
  </section>

  <!-- FAQ Sections -->
  <section class="fq-body-section">
    <div class="fq-wrap">
      {#if filteredSections.length === 0}
        <div class="fq-empty fq-reveal glass-panel">
          <span class="fq-empty-icon"><LineIcon name="search" /></span>
          <h3>No results for "{searchQuery}"</h3>
          <p>Try different keywords or <button type="button" class="fq-clear-link" on:click={clearSearch}>clear your search</button>.</p>
        </div>
      {/if}

      <div class="fq-sections">
        {#each filteredSections as section, sIdx}
          <div class="fq-section fq-reveal glass-panel" style="animation-delay: {sIdx * 0.05}s">
            <header class="fq-section-head">
              <span class="fq-section-icon"><LineIcon name={section.icon as LineIconName} /></span>
              <div>
                <h2>{section.title}</h2>
                <p>{section.summary}</p>
              </div>

            </header>

            <div class="fq-list">
              {#each section.items as item}
                <button
                  class="fq-item glass-panel glass-hover"
                  class:open={openIds.has(item.id)}
                  type="button"
                  on:click={() => toggle(item.id)}
                  aria-expanded={openIds.has(item.id)}
                  aria-controls={`faq-answer-${item.id}`}
                >
                  <div class="fq-question">
                    <span class="fq-q-text">{item.q}</span>
                    <span class="fq-chevron" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        {#if openIds.has(item.id)}
                          <line x1="5" y1="12" x2="19" y2="12"></line>
                        {:else}
                          <line x1="12" y1="5" x2="12" y2="19"></line>
                          <line x1="5" y1="12" x2="19" y2="12"></line>
                        {/if}
                      </svg>
                    </span>
                  </div>
                  {#if openIds.has(item.id)}
                    <p id={`faq-answer-${item.id}`} class="fq-answer">{item.a}</p>
                  {/if}
                </button>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    </div>
  </section>

  <!-- CTA -->
  <section class="fq-cta-section">
    <div class="fq-wrap">
      <div class="fq-cta-card fq-reveal glass-panel">
        <h2>Still have questions?</h2>
        <p>Reach out by email and we'll get back to you.</p>
        <div class="fq-cta-actions">
          <a class="fq-cta-btn fq-cta-primary" href="mailto:adhamhaithameid@gmail.com" use:magnetic>
            <LineIcon name="mail" /> Email us
          </a>
        </div>
      </div>
    </div>
  </section>
</div>

<style>
  /* ── Base ──────────────────────────── */
  .fq {
    --green: #1a8b55;
    --green-light: #22c55e;
    --green-bg: rgba(26, 139, 85, 0.06);
    --green-border: rgba(26, 139, 85, 0.12);
    --text: #1a1a2e;
    --text-secondary: #64748b;
    --muted: #94a3b8;
    --border-subtle: rgba(226, 232, 240, 0.35);
    --radius: 16px;
    --radius-sm: 12px;
    --wrap: 1280px;
    font-family: var(--font-ui), sans-serif;
    color: var(--text);
    overflow: clip;
    position: relative;
    min-height: 100%;
    display: flex;
    flex-direction: column;
    flex: 1 0 auto;
    padding-bottom: 0;
  }

  .fq-wrap { max-width: var(--wrap); margin: 0 auto; padding: 0 24px; }

  /* ── Decorative ────────────────── */
  .fq-orbs { position: absolute; top: 0; left: 0; right: 0; bottom: 0; pointer-events: none; z-index: 0; }
  .orb { position: absolute; border-radius: 50%; filter: blur(120px); }
  .orb-1 { width: 480px; height: 480px; background: #bbf7d0; top: -3%; right: -5%; opacity: 0.28; }
  .orb-2 { width: 400px; height: 400px; background: #a5f3fc; top: 12%; left: -4%; opacity: 0.2; }
  .orb-3 { width: 360px; height: 360px; background: #e0e7ff; top: 40%; right: 8%; opacity: 0.18; }
  .orb-4 { width: 420px; height: 420px; background: #bbf7d0; top: 65%; left: 3%; opacity: 0.22; }
  .orb-5 { width: 340px; height: 340px; background: #a5f3fc; top: 85%; right: 5%; opacity: 0.18; }

  /* ── Hero ───────────────────────── */
  .fq-hero {
    position: relative; z-index: 2;
    text-align: center;
    padding: 36px 24px 32px;
  }

  .fq-mega {
    font-size: clamp(36px, 5vw, 60px);
    font-weight: 800; line-height: 1.15;
    letter-spacing: -0.03em; margin: 0 0 20px;
    padding-bottom: 0.1em;
    color: var(--text);
  }

  /* Landing pattern: ink headline, one word in the green gradient. */
  .fq-mega :global(.hl-em) {
    background: linear-gradient(135deg, var(--green), var(--green-light), #10b981);
    background-size: 200% 200%;
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
  }

  .fq-sub {
    font-size: 17px; line-height: 1.7; color: var(--text); opacity: 0.7;
    max-width: 600px; margin: 0 auto;
  }

  .fq-contact-link {
    color: var(--green); font-weight: 600; text-decoration: underline;
    text-underline-offset: 3px; transition: color 0.2s;
  }
  .fq-contact-link:hover { color: var(--green-light); }

  .fq-label {
    font-size: 12px; font-weight: 700; color: var(--green);
    letter-spacing: 0.08em; text-transform: uppercase;
    display: block; margin-bottom: 12px;
  }

  /* ── Search + Controls ─────────── */
  .fq-controls-section {
    position: relative; z-index: 2;
    padding: 16px 0 32px;
  }

  .fq-search-bar {
    position: relative;
    max-width: 640px; margin: 0 auto 20px;
  }

  .fq-search-icon {
    position: absolute; left: 18px; top: 50%; transform: translateY(-50%);
    width: 20px; height: 20px; color: var(--muted); pointer-events: none;
  }

  .fq-search-input {
    width: 100%; padding: 16px 48px 16px 50px;
    border-radius: 16px; font-size: 15px; font-weight: 500;
    border: 1.5px solid var(--glass-border);
    background: var(--glass-bg);
    color: var(--text);
    box-shadow:
      0 1px 2px rgba(15, 20, 25, 0.05),
      0 12px 30px rgba(15, 20, 25, 0.1),
      inset 0 1px 0 var(--glass-highlight);
    transition:
      border-color 0.3s ease,
      box-shadow 0.45s var(--glass-ease);
    box-sizing: border-box;
  }

  .fq-search-input:focus {
    outline: none;
    border-color: rgba(26,139,85,0.4);
    box-shadow: 0 4px 24px rgba(26,139,85,0.08);
  }

  .fq-search-input::placeholder { color: var(--muted); }

  .fq-search-clear {
    position: absolute; right: 14px; top: 50%; transform: translateY(-50%);
    width: 28px; height: 28px; border-radius: 8px;
    border: none; background: rgba(0,0,0,0.06);
    color: var(--text-secondary); font-size: 12px; font-weight: 700;
    cursor: pointer; display: flex; align-items: center; justify-content: center;
    transition: all 0.15s;
  }
  .fq-search-clear:hover { background: rgba(0,0,0,0.1); }





  /* ── FAQ Body ──────────────────── */
  .fq-body-section {
    position: relative; z-index: 2;
    padding: 16px 0 40px;
  }

  .fq-sections { display: grid; gap: 24px; }

  .fq-section {
    border-radius: 20px;
    padding: 28px;
  }

  .fq-section-head {
    display: flex; align-items: center; gap: 14px;
    margin-bottom: 20px;
  }

  .fq-section-icon { font-size: 28px; flex-shrink: 0; }

  .fq-section-head h2 {
    margin: 0; font-size: 20px; font-weight: 800;
    letter-spacing: -0.015em;
  }

  .fq-section-head p {
    margin: 3px 0 0; font-size: 13px; color: var(--text-secondary);
  }



  .fq-list { display: flex; flex-direction: column; gap: 8px; }

  .fq-item {
    text-align: left;
    border-radius: var(--radius-sm);
    padding: 0; cursor: pointer; width: 100%;
  }

  .fq-item:hover {
    transform: translateY(-2px);
  }

  .fq-item.open {
    border-color: rgba(26, 139, 85, 0.28);
    box-shadow:
      0 4px 16px rgba(15, 20, 25, 0.06),
      0 0 0 1px rgba(26, 139, 85, 0.08),
      inset 0 1px 0 var(--glass-highlight);
    background:
      linear-gradient(120deg, rgba(255, 255, 255, 0.78), rgba(248, 252, 249, 0.62));
  }

  .fq-question {
    display: flex; justify-content: space-between; align-items: center;
    padding: 16px 18px; gap: 14px;
  }

  .fq-q-text {
    font-weight: 700; font-size: 14px; color: var(--text); line-height: 1.5;
  }

  .fq-chevron {
    flex-shrink: 0; width: 22px; height: 22px;
    color: var(--green);
    transition: transform 0.2s ease;
  }

  .fq-chevron svg { width: 100%; height: 100%; }

  .fq-answer {
    margin: 0; padding: 0 18px 16px;
    color: var(--text-secondary);
    font-size: 14px; line-height: 1.75;
    animation: slideDown 0.2s ease;
  }

  /* ── Empty State ───────────────── */
  .fq-empty {
    text-align: center;
    padding: 48px 24px;
    border: 1px dashed var(--border-subtle);
    border-radius: 20px;
  }

  .fq-empty-icon {
    font-size: 48px;
    display: block;
    margin-bottom: 12px;
  }

  .fq-empty h3 {
    margin: 0 0 8px;
    font-size: 20px;
    font-weight: 800;
  }

  .fq-empty p {
    color: var(--text-secondary);
    font-size: 15px;
  }

  .fq-clear-link {
    background: none; border: none; color: var(--green);
    font-weight: 700; cursor: pointer; text-decoration: underline;
    text-underline-offset: 3px; font-size: inherit; padding: 0;
  }

  /* ── CTA Section ───────────────── */
  .fq-cta-section {
    position: relative; z-index: 2;
    padding: 0 0 16px;
  }

  .fq-cta-card {
    text-align: center;
    border-radius: 24px;
    padding: 56px 48px;
  }

  .fq-cta-card h2 {
    font-size: clamp(28px, 3.5vw, 40px); font-weight: 800;
    letter-spacing: -0.03em; margin: 0 0 12px;
  }

  .fq-cta-card p {
    font-size: 16px; color: var(--text-secondary);
    margin: 0 0 28px; line-height: 1.7;
  }

  .fq-cta-actions {
    display: flex; gap: 14px; justify-content: center; flex-wrap: wrap;
  }

  .fq-cta-btn {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 14px 28px; font-size: 15px; font-weight: 700;
    border-radius: 14px; text-decoration: none;
    transition: all 0.25s ease;
  }

  .fq-cta-primary {
    background: linear-gradient(135deg, var(--green), var(--green-light));
    color: #fff;
    box-shadow: 0 4px 20px rgba(26,139,85,0.35), 0 0 40px rgba(26,139,85,0.15);
  }
  .fq-cta-primary:hover {
    transform: translateY(-2px);
    box-shadow: 0 6px 28px rgba(26,139,85,0.45), 0 0 60px rgba(26,139,85,0.2);
  }



  .fq-reveal {
    opacity: 1;
    transform: none;
  }

  .fq-search-input,
  .fq-section,
  .fq-cta-card {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  @keyframes slideDown {
    from { opacity: 0; transform: translateY(-5px); }
    to { opacity: 1; transform: translateY(0); }
  }

  /* ── Responsive ────────────────── */
  @media (max-width: 900px) {
    .fq-section { padding: 20px; }
    .fq-cta-card { padding: 40px 24px; }
    .fq-list { gap: 10px; }
    .fq-item {
      border-radius: 14px;
      box-shadow: 0 2px 10px rgba(15, 20, 25, 0.045);
    }
    .fq-question {
      padding: 15px 16px;
      gap: 12px;
    }
    .fq-answer {
      padding: 0 16px 15px;
      font-size: 14px;
      line-height: 1.72;
    }
  }

  @media (max-width: 600px) {
    .fq-hero { padding: 40px 16px 24px; }
    .fq-cta-actions { flex-direction: column; align-items: center; }
    .fq-section-head { flex-wrap: wrap; }
    .fq-controls-section { padding: 12px 0 22px; }
    .fq-search-bar { margin-bottom: 14px; }
    .fq-search-input {
      min-height: 52px;
      font-size: 16px;
      padding-right: 44px;
    }
    .fq-section {
      border-radius: 16px;
      padding: 16px 14px;
    }
    .fq-section-icon { font-size: 24px; }
    .fq-section-head h2 { font-size: 19px; }
    .fq-section-head p { font-size: 12px; }
    .fq-q-text {
      font-size: 15px;
      line-height: 1.45;
    }
    .fq-chevron {
      width: 24px;
      height: 24px;
    }
  }

  @media (prefers-reduced-transparency: reduce) {
    .fq-search-input {
      background: #fcfefd;
      border-color: rgba(226, 232, 240, 0.9);
    }
  }
</style>
