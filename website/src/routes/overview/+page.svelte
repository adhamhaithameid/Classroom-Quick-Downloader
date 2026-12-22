<script lang="ts">
  import LineIcon from '#lib/components/LineIcon.svelte';
  import { resolvePath } from '#lib/navigation/resolvePath.ts';
  import { onMount, type ComponentType } from 'svelte';
  import { fade, fly, scale } from 'svelte/transition';
  import { quintOut } from 'svelte/easing';
  import { magnetic } from '#lib/actions/magnetic.ts';
  import { portalToBody } from '#lib/actions/portalToBody.ts';
  import { resolve } from '$app/paths';
  import { APP_VERSION, SITE_URL, STORE_LINKS } from '#lib/config.ts';
  import SeoMeta from '#lib/components/SeoMeta.svelte';
  import { AGGREGATE_RATING } from '#lib/seo/aggregate-rating.ts';
  import { detectBrowserFromNavigator, type BrowserKey } from '#lib/browser/detect.ts';
  import { refreshWebsiteSnapshotStore, websiteSnapshotStore } from '#lib/stores/websiteSnapshot.ts';
  import type { MapResponse, OverviewResponse } from '#lib/types/public.ts';
  import { trackWebsiteEvent } from '#lib/analytics/websiteEvents.ts';
  import AnimatedNumber from '#lib/components/AnimatedNumber.svelte';
  import MediaLoader from '#lib/components/MediaLoader.svelte';
  import TestimonialsSection from '#lib/components/TestimonialsSection.svelte';
  import AnimatedNumericText from '#lib/components/AnimatedNumericText.svelte';
  import {
    canStartCelebration,
    createBalloonsEngine,
    createBalloonsEngineConfig,
    detectBalloonDeviceTier,
    nextCooldownUntil,
    type BalloonParticle,
    type BalloonsEngine
  } from '#lib/celebration/balloons/index.ts';
  import BalloonsOverlay from '#lib/components/BalloonsOverlay.svelte';
  import {
    type PlacementSection,
    type ElementPlacement,
    defaultPlacements,
    clonePlacements,
    loadPublishedPlacements,
    loadDraftPlacements,
    saveDraftPlacements,
    publishPlacements,
    discardDraftPlacements,
    exportPlacementsJSON, importPlacementsJSON,
    genPlacementId, getBuiltinSvg,
    maxPlacementZIndex
  } from '#lib/svgCatalog/placements.ts';
  import { categories as svgCategories, doodleItems, threeDElements, resolvePlacementSvg } from '#lib/svgCatalog/index.ts';
  import type { SvgItem } from '#lib/svgCatalog/index.ts';

  /* ━━━ Feature toggle: set to false to hide the silly question ━━━ */
  const ENABLE_SILLY_QUESTION = true;
  const CELEBRATION_SESSION_KEY = 'cqd-balloon-celebration-session-v1';
  const CELEBRATION_COOLDOWN_MS = 1200;
  // Leak guard: the engine normally finishes on its own; this only fires if
  // the environment stalls rAF entirely (e.g. occluded webviews).
  const CELEBRATION_SAFETY_TIMEOUT_MS = 40000;
  // Visual identity guard: this pinned star and sample are verified in
  // overview.visual-guard.test.ts so accidental decorative regressions fail CI.
  const PINNED_SUPERCHARGE_STAR_ID = 'dd-1772174598462-101';
  const PINNED_SUPERCHARGE_STAR_SAMPLE_ID = 'D-50';
  const MOBILE_PLACEMENT_BREAKPOINT = 900;
  const INITIAL_PLACEMENT_SECTION_VISIBILITY: Record<PlacementSection, boolean> = {
    hero: true,
    students: false,
    problem: false,
    features: false,
    steps: false,
    proof: false,
    map: false,
    cta: false,
    general: true
  };

  export let seoPath = '/';

  // QA F1 (2026-11-18): /overview serves the same bytes as /. The component
  // is also mounted at / by routes/+page.svelte, which passes noindex={false}
  // explicitly — so the duplicate route is noindex while the canonical home
  // stays indexable.
  export let noindex = true;

  function buildCanonicalUrl(path: string): string {
    const normalizedPath = path === '/' ? '/' : path.replace(/\/+$/, '');
    return normalizedPath === '/' ? `${SITE_URL}/` : `${SITE_URL}${normalizedPath}`;
  }

  function normalizeReleaseVersion(value: string | null | undefined): string {
    const normalized = (value ?? '').trim();
    if (!normalized) return APP_VERSION;
    return normalized.startsWith('v') ? normalized : `v${normalized}`;
  }

  function toReleaseLabel(value: string | null | undefined): string | null {
    const normalized = (value ?? '').trim();
    if (!normalized) return null;
    return normalized.startsWith('v') ? normalized : `v${normalized}`;
  }

  function parseSemverTuple(label: string | null): [number, number, number] | null {
    if (!label) return null;
    const match = label.replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  }

  function compareSemverTuple(a: [number, number, number], b: [number, number, number]): number {
    if (a[0] !== b[0]) return a[0] - b[0];
    if (a[1] !== b[1]) return a[1] - b[1];
    return a[2] - b[2];
  }

  function pickLatestReleaseVersion(candidates: Array<string | null | undefined>): string {
    let bestLabel: string | null = null;
    let bestTuple: [number, number, number] | null = null;

    for (const candidate of candidates) {
      const label = toReleaseLabel(candidate);
      if (!label) continue;

      const tuple = parseSemverTuple(label);
      if (!bestLabel) {
        bestLabel = label;
        bestTuple = tuple;
        continue;
      }

      if (tuple && bestTuple) {
        if (compareSemverTuple(tuple, bestTuple) > 0) {
          bestLabel = label;
          bestTuple = tuple;
        }
        continue;
      }

      if (tuple && !bestTuple) {
        bestLabel = label;
        bestTuple = tuple;
      }
    }

    return normalizeReleaseVersion(bestLabel ?? APP_VERSION);
  }

  const DEMO_VIDEO_PAGE_PATH = '/watch/cqd-demo';
  const COMPARISON_VIDEO_PAGE_PATH = '/watch/manual-vs-cqd';
  const VIDEO_UPLOAD_DATE = '2026-03-04T00:00:00+00:00';
  let latestReleaseVersion = normalizeReleaseVersion(APP_VERSION);

  $: softwareApplicationStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': `${SITE_URL}/#software`,
    name: 'Classroom Quick Downloader',
    description:
      'Free browser extension that lets students download Google Classroom assignment attachments in one click.',
    // 'BrowserApplication' is the schema.org software category enum value for
    // browser software; 'BrowserExtension' is not in the vocabulary.
    applicationCategory: 'BrowserApplication',
    operatingSystem: 'Chrome, Firefox, Edge, Chromium browsers',
    browserRequirements: 'Requires Chrome, Firefox, Edge, or any Chromium-based desktop browser.',
    image: `${SITE_URL}/images/cqd-social-card.png`,
    screenshot: `${SITE_URL}/images/solution-flags.webp`,
    isAccessibleForFree: true,
    softwareVersion: latestReleaseVersion.replace(/^v/, ''),
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    // Real, rating-count-weighted store ratings (bead 6dq); omitted entirely
    // when the bootstrap snapshot carries no usable rating data.
    ...AGGREGATE_RATING ? { aggregateRating: AGGREGATE_RATING } : {},
    publisher: { '@id': `${SITE_URL}/#organization` },
    author: { '@type': 'Person', name: 'Adham Haitham', url: STORE_LINKS.github },
    url: buildCanonicalUrl(seoPath),
    downloadUrl: [STORE_LINKS.chrome, STORE_LINKS.firefox, STORE_LINKS.edge]
  };

  $: websiteStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name: 'Classroom Quick Downloader',
    alternateName: 'CQD',
    url: `${SITE_URL}/`,
    inLanguage: 'en',
    publisher: { '@id': `${SITE_URL}/#organization` }
  };

  $: homeWebPageStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${SITE_URL}/#homepage`,
    name: 'Classroom Quick Downloader',
    description:
      'Bulk download Google Classroom attachments in one click with Classroom Quick Downloader.',
    url: `${SITE_URL}/`,
    inLanguage: 'en',
    isPartOf: { '@id': `${SITE_URL}/#website` },
    about: { '@id': `${SITE_URL}/#software` },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: `${SITE_URL}/images/cqd-social-card.png`,
      width: 1200,
      height: 630
    }
  };

  $: organizationStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: 'Classroom Quick Downloader',
    alternateName: 'CQD',
    url: `${SITE_URL}/`,
    logo: {
      '@type': 'ImageObject',
      url: `${SITE_URL}/favicon-512x512.png`,
      width: 512,
      height: 512
    },
    sameAs: [STORE_LINKS.github, STORE_LINKS.chrome, STORE_LINKS.firefox, STORE_LINKS.edge]
  };

  $: cqdDemoVideoStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    '@id': `${SITE_URL}${DEMO_VIDEO_PAGE_PATH}#video`,
    name: 'Classroom Quick Downloader demo: one-click batch downloads',
    description: 'Watch the CQD demo showing one-click batch download of Google Classroom attachments.',
    uploadDate: VIDEO_UPLOAD_DATE,
    datePublished: VIDEO_UPLOAD_DATE,
    duration: 'PT21S',
    thumbnailUrl: [`${SITE_URL}/images/solution-flags.webp`],
    contentUrl: `${SITE_URL}/videos/solution.mp4`,
    embedUrl: `${SITE_URL}${DEMO_VIDEO_PAGE_PATH}`,
    isFamilyFriendly: true,
    inLanguage: 'en',
    publisher: { '@id': `${SITE_URL}/#organization` }
  };

  $: manualComparisonVideoStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    '@id': `${SITE_URL}${COMPARISON_VIDEO_PAGE_PATH}#video`,
    name: 'Manual downloads vs Classroom Quick Downloader',
    description: 'Compare manual Google Classroom downloading with the faster CQD workflow in this video.',
    uploadDate: VIDEO_UPLOAD_DATE,
    datePublished: VIDEO_UPLOAD_DATE,
    duration: 'PT39S',
    thumbnailUrl: [`${SITE_URL}/images/problem-flags.webp`],
    contentUrl: `${SITE_URL}/videos/problem.mp4`,
    embedUrl: `${SITE_URL}${COMPARISON_VIDEO_PAGE_PATH}`,
    isFamilyFriendly: true,
    inLanguage: 'en',
    publisher: { '@id': `${SITE_URL}/#organization` }
  };

  $: homeStructuredData = [
    websiteStructuredData,
    homeWebPageStructuredData,
    organizationStructuredData,
    softwareApplicationStructuredData,
    cqdDemoVideoStructuredData,
    manualComparisonVideoStructuredData
  ];

  type RenderPlacement = ElementPlacement & {
    renderX: number;
    renderY: number;
    renderSize: number;
    renderOpacity: number;
    renderRotate: number;
    renderAnimDuration: number;
    renderColor: string;
    renderZIndex: number;
    renderHidden: boolean;
  };

  /* ━━━ Edit Mode — inline element editor ━━━ */
  let editMode = false;
  let editIsolation = false;
  let publishedPlacements: ElementPlacement[] = [];
  let placements: ElementPlacement[] = [];
  let selectedElementId: string | null = null;
  let pickerOpen = false;
  let pickerSearch = '';
  let pickerTab: 'float' | 'doodle' | '3d' = 'float';
  let importJsonText = '';
  let showImportPanel = false;
  let importErrors: string[] = [];
  let importWarnings: string[] = [];
  let editorStatus = '';
  let editorStatusTone: 'ok' | 'warn' | 'error' = 'ok';
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let selectedPlacement: ElementPlacement | null = null;
  let pinnedSuperchargeStar: RenderPlacement | null = null;
  let visiblePlacements: RenderPlacement[] = [];
  let placementSectionVisible: Record<PlacementSection, boolean> = { ...INITIAL_PLACEMENT_SECTION_VISIBILITY };
  let placementCanvasHeight = 0;
  let placementCanvasLocked = false;
  let frozenPlacementCoords: Record<string, { leftPx: number; topPx: number }> = {};
  let isMobilePlacementsViewport = false;
  let pickerItems: SvgItem[] = [];
  let editDrag: { id: string; pointerId: number; startX: number; startY: number; origX: number; origY: number } | null = null;
  let pageEl: HTMLElement | null = null;

  let overview: OverviewResponse | null = null;
  let mapData: MapResponse | null = null;
  let RotatingGlobeComponent: ComponentType | null = null;
  let CountryHeatmapComponent: ComponentType | null = null;
  let downloadCount: number | null = null;
  let userCount: number | null = null;
  let countryCount: number | null = null;
  let metricsReady = false;
  let detectedBrowser: BrowserKey = 'chrome';
  let mapState: 'loading' | 'ready' | 'error' = 'loading';
  let mapError = '';
  let isDataDegraded = false;
  let mapExpanded = false;
  /* NEWSLETTER_CTA_DISABLED_ROLLBACK_START
  let newsletterEmail = '';
  let newsletterSubmitState: 'idle' | 'submitting' | 'success' | 'error' = 'idle';
  let newsletterStatusMessage = '';
  NEWSLETTER_CTA_DISABLED_ROLLBACK_END */
  let mediaExpanded: string | null = null;
  const browserCtas: Array<'chrome' | 'firefox' | 'edge'> = ['chrome', 'firefox', 'edge'];
  const globeRotationDegreesPerSecond = 12;
  let scrollHeaviness = 1;

  /* Computed from downloadCount — used in marquee (raw) */
  $: hoursSaved = computeTimeSaved(downloadCount).hours;
  $: clicksSaved = computeTimeSaved(downloadCount).clicks;
  $: metricsReady = downloadCount !== null && userCount !== null && countryCount !== null;
  $: hasMeaningfulProof = typeof downloadCount === 'number' && downloadCount > 0 || typeof userCount === 'number' && userCount > 0 || typeof countryCount === 'number' && countryCount > 0;

  /* Top 3 countries by download count */
  $: topCountries = (mapData?.countries ?? [])
    .slice()
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  /* Ordered browser CTAs — detected browser in the middle */
  $: orderedBrowserCtas = (() => {
    const others = browserCtas.filter((b) => b !== detectedBrowser);
    return [others[0], detectedBrowser, others[1]] as Array<'chrome' | 'firefox' | 'edge'>;
  })();

  /* Country code → name */
  function countryName(code: string): string {
    try {
      return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) || code;
    } catch { return code; }
  }

  /* Silly map interaction — one-time question */
  let mapInteractionState: 'idle' | 'yes' | 'no' = 'idle';
  let sillyAnswered = false;
  let celebrationActive = false;
  let celebrationEngine: BalloonsEngine | null = null;
  let celebrationParticles: readonly BalloonParticle[] = [];
  let celebrationVisible = false;
  let celebrationFrameId = 0;
  let celebrationSafetyTimer: ReturnType<typeof setTimeout> | null = null;
  let balloonSessionPlayed = false;
  let balloonCooldownUntil = 0;
  let reducedMotionPreferred = false;
  let noTypedText = '';
  let noShowCta = false;
  let mapSectionEl: HTMLElement | null = null;
  let mapPromptVisible = false;
  let mapPromptTimer: ReturnType<typeof setTimeout> | null = null;

  function readCelebrationSessionState(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(CELEBRATION_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  }

  function writeCelebrationSessionState(): void {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(CELEBRATION_SESSION_KEY, '1');
    } catch {}
  }

  function shouldReduceMotion(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function clearCelebrationRun(): void {
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function' && celebrationFrameId) {
      window.cancelAnimationFrame(celebrationFrameId);
    }
    celebrationFrameId = 0;
    if (celebrationSafetyTimer) {
      clearTimeout(celebrationSafetyTimer);
      celebrationSafetyTimer = null;
    }
    celebrationEngine = null;
    celebrationActive = false;
  }

  function finishCelebrationRun(): void {
    clearCelebrationRun();
    celebrationVisible = false;
    // Keep the last frame during the overlay fade-out, then drop the particles.
    setTimeout(() => {
      if (!celebrationVisible) celebrationParticles = [];
    }, 320);
  }

  function runCelebrationFrame(timestamp: number): void {
    const engine = celebrationEngine;
    if (!engine) return;

    const state = engine.step(timestamp, { hidden: typeof document !== 'undefined' && document.hidden });
    celebrationParticles = engine.getParticles();

    if (state === 'done') {
      finishCelebrationRun();
      return;
    }

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      celebrationFrameId = window.requestAnimationFrame(runCelebrationFrame);
    } else {
      finishCelebrationRun();
    }
  }

  function startCelebrationRun(): boolean {
    if (typeof window === 'undefined') return false;

    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const tier = detectBalloonDeviceTier({
      viewport,
      hardwareConcurrency: nav?.hardwareConcurrency,
      deviceMemory: (nav as Navigator & { deviceMemory?: number } | undefined)?.deviceMemory,
      userAgent: nav?.userAgent
    });

    const engine = createBalloonsEngine(
      createBalloonsEngineConfig({ viewport, tier, reducedMotion: reducedMotionPreferred })
    );
    const startState = engine.start();
    if (startState === 'done') return false;

    celebrationEngine = engine;
    celebrationParticles = engine.getParticles();
    celebrationVisible = true;
    celebrationFrameId =
      typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(runCelebrationFrame)
        : 0;
    if (!celebrationFrameId) {
      finishCelebrationRun();
      return false;
    }

    celebrationSafetyTimer = setTimeout(() => {
      if (celebrationEngine) finishCelebrationRun();
    }, CELEBRATION_SAFETY_TIMEOUT_MS);
    return true;
  }

  async function loadMapComponents(): Promise<void> {
    if (RotatingGlobeComponent && CountryHeatmapComponent) return;
    const [globeModule, heatmapModule] = await Promise.all([
      import('#lib/components/RotatingGlobe.svelte'),
      import('#lib/components/CountryHeatmap.svelte')
    ]);
    RotatingGlobeComponent = globeModule.default;
    CountryHeatmapComponent = heatmapModule.default;
  }

  function triggerCelebration(): boolean {
    if (typeof window === 'undefined' || reducedMotionPreferred) return false;
    const nowMs = Date.now();
    if (
      !canStartCelebration({
        nowMs,
        reducedMotion: reducedMotionPreferred,
        active: celebrationActive,
        sessionPlayed: balloonSessionPlayed,
        cooldownUntilMs: balloonCooldownUntil
      })
    ) {
      return false;
    }

    balloonCooldownUntil = nextCooldownUntil(nowMs, CELEBRATION_COOLDOWN_MS);
    celebrationActive = true;

    try {
      const launched = startCelebrationRun();
      if (!launched) {
        clearCelebrationRun();
        return false;
      }
      balloonSessionPlayed = true;
      writeCelebrationSessionState();
      return true;
    } catch {
      clearCelebrationRun();
      return false;
    }
  }

  function initSillyState() {
    balloonSessionPlayed = readCelebrationSessionState();
    try {
      const saved = localStorage.getItem('cqd-silly-answer');
      if (saved === 'yes' || saved === 'no') {
        mapInteractionState = saved;
        sillyAnswered = true;
        if (saved === 'no') { noTypedText = 'What are you waiting for? 🚀'; noShowCta = true; }
      }
    } catch {}
  }

  function clearMapPromptTimer(): void {
    if (mapPromptTimer) {
      clearTimeout(mapPromptTimer);
      mapPromptTimer = null;
    }
  }

  function setupMapPromptDelay(): (() => void) | undefined {
    if (!ENABLE_SILLY_QUESTION || editMode || !mapSectionEl || typeof window === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (mapPromptVisible) return;

        if (entry.isIntersecting && entry.intersectionRatio >= 0.45) {
          if (mapPromptTimer) return;
          mapPromptTimer = setTimeout(() => {
            mapPromptVisible = true;
            clearMapPromptTimer();
          }, 3000);
          return;
        }

        clearMapPromptTimer();
      },
      { threshold: [0, 0.45, 0.75] }
    );

    observer.observe(mapSectionEl);

    return () => {
      observer.disconnect();
      clearMapPromptTimer();
    };
  }

  // The map-prompt typewriter chains bare timeouts; track them so teardown
  // cannot leave the chain mutating state after unmount.
  let promptTimers: ReturnType<typeof setTimeout>[] = [];
  const promptTimeout = (fn: () => void, ms: number): void => {
    const id = setTimeout(() => {
      promptTimers = promptTimers.filter((t) => t !== id);
      fn();
    }, ms);
    promptTimers.push(id);
  };
  function clearPromptTimers(): void {
    for (const id of promptTimers) clearTimeout(id);
    promptTimers = [];
  }

  function onMapYes() {
    if (sillyAnswered) return;
    trackWebsiteEvent({
      eventType: 'map',
      action: 'map_yes',
      placement: 'map_prompt_yes',
      pagePath: '/overview'
    });
    sillyAnswered = true;
    mapInteractionState = 'yes';
    triggerCelebration();
    try { localStorage.setItem('cqd-silly-answer', 'yes'); } catch {}
  }

  function onMapNo() {
    if (sillyAnswered) return;
    trackWebsiteEvent({
      eventType: 'map',
      action: 'map_no',
      placement: 'map_prompt_no',
      pagePath: '/overview'
    });
    sillyAnswered = true;
    mapInteractionState = 'no';
    try { localStorage.setItem('cqd-silly-answer', 'no'); } catch {}
    // Dramatic typewriter with variable speed
    const msg = 'What are you waiting for?';
    noTypedText = '';
    noShowCta = false;
    let idx = 0;
    const type = () => {
      if (idx < msg.length) {
        noTypedText = msg.slice(0, idx + 1);
        idx++;
        const char = msg[idx - 1];
        const speed = char === ' ' ? 30 : char === '?' ? 200 : 40 + Math.random() * 30;
        promptTimeout(type, speed);
      } else {
        // Dramatic pause, then emoji
        promptTimeout(() => {
          noTypedText = msg + ' 🚀';
          promptTimeout(() => { noShowCta = true; }, 400);
        }, 500);
      }
    };
    promptTimeout(type, 300); // brief pause before typing starts
  }

  function formatNumber(v: number | null): string {
    if (v === null || !Number.isFinite(v)) return '—';
    return new Intl.NumberFormat('en-US').format(v);
  }

  function formatCompact(v: number | null): string {
    if (v === null || !Number.isFinite(v)) return '—';
    if (v >= 1000000) return (v / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(v);
  }

  function browserLink(key: 'chrome' | 'firefox' | 'edge'): string {
    return overview?.links?.[key] || STORE_LINKS[key];
  }

  function browserDisplayName(key: string): string {
    const map: Record<string, string> = { chrome: 'Chrome', firefox: 'Firefox', edge: 'Edge' };
    return map[key] || key;
  }

  function trackInstallClick(placement: string): void {
    trackWebsiteEvent({
      eventType: 'cta',
      action: 'install_click',
      placement,
      pagePath: '/overview'
    });
  }

  /* NEWSLETTER_CTA_DISABLED_ROLLBACK_START
  async function submitNewsletterEmail(): Promise<void> {
    const normalizedEmail = newsletterEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      newsletterSubmitState = 'error';
      newsletterStatusMessage = 'Please enter a valid email address.';
      return;
    }

    newsletterSubmitState = 'submitting';
    newsletterStatusMessage = '';
    try {
      const response = await submitNewsletterSubscription({
        email: normalizedEmail,
        source: 'overview_ready_to_save_hours'
      });
      newsletterSubmitState = response.ok ? 'success' : 'error';
      newsletterStatusMessage = response.ok ? response.message || 'Subscribed.' : 'Subscription failed.';
      if (response.ok) {
        newsletterEmail = '';
      }
    } catch (error) {
      newsletterSubmitState = 'error';
      newsletterStatusMessage = error instanceof Error ? error.message : 'Subscription failed. Please try again.';
    }
  }
  NEWSLETTER_CTA_DISABLED_ROLLBACK_END */

  function computeTimeSaved(downloads: number | null): { totalSeconds: number | null; hours: number | null; clicks: number | null } {
    if (downloads === null || !Number.isFinite(downloads)) {
      return { totalSeconds: null, hours: null, clicks: null };
    }
    const SECONDS_PER_DOWNLOAD = 13;
    const CLICKS_PER_DOWNLOAD = 5;
    const totalSeconds = downloads * SECONDS_PER_DOWNLOAD;
    const hours = Math.floor(totalSeconds / 3600);
    const clicks = downloads * CLICKS_PER_DOWNLOAD;
    return { totalSeconds, hours, clicks };
  }

  function computeUsersTotal(source: OverviewResponse): number {
    if (source.installs.usersTotal > 0) return source.installs.usersTotal;
    return source.installs.browsers.reduce((sum, item) => sum + (item.usersCount || 0), 0);
  }

  /* A Svelte action, so it starts when the strip renders. It must not wait
   * for the map chunks, which load only near the map section. */
  function marquee(viewport: HTMLDivElement) {
    const track = viewport.querySelector('.l2-marquee-track') as HTMLElement;

    const duplicateSets = 8;
    const autoSpeed = 45; // px/s
    let isDragging = false;
    let isCoasting = false;
    let autoDirection = 1; // 1 = content moves left (standard marquee), -1 = right
    let startX = 0;
    let dragOffset = 0;
    let lastX = 0;
    let velocity = 0;
    let rafId = 0;
    let lastTime = 0;
    let offset = 0; // current translateX offset (negative = content shifted left)

    const getSetWidth = () => {
      const sets = track.querySelectorAll('.l2-marquee-set');
      if (sets.length === 0) return 0;
      return (sets[0] as HTMLElement).offsetWidth;
    };

    const applyTransform = () => {
      track.style.transform = `translateX(${offset}px)`;
    };

    const setInitialOffset = () => {
      const setW = getSetWidth();
      if (setW > 0) offset = -(setW * 3);
      applyTransform();
      lastTime = 0;
    };

    const normalize = () => {
      const setW = getSetWidth();
      if (setW <= 0) return;
      // Keep offset in the middle band so the illusion of infinite scroll holds
      const minBound = -(setW * 6);
      const maxBound = -setW;
      if (offset < minBound) offset += setW;
      if (offset > maxBound) offset -= setW;
    };

    /* Auto-scroll tick — driven by the visibility observer below: the loop
     * parks itself offscreen instead of transforming at 60 fps forever. */
    let parked = true;
    let coastRafId = 0;
    const tick = (ts: number) => {
      if (!isDragging && !isCoasting) {
        const setW = getSetWidth();
        if (setW > 0) {
          if (lastTime === 0) lastTime = ts;
          const dt = (ts - lastTime) / 1000;
          lastTime = ts;
          offset -= autoSpeed * autoDirection * dt;
          normalize();
          applyTransform();
        }
      }
      if (!parked) rafId = requestAnimationFrame(tick);
    };

    /* Pointer drag */
    const onDown = (e: PointerEvent) => {
      isDragging = true;
      isCoasting = false;
      startX = e.clientX;
      dragOffset = offset;
      lastX = e.clientX;
      velocity = 0;
      viewport.setPointerCapture(e.pointerId);
      viewport.style.cursor = 'grabbing';
    };

    const onMove = (e: PointerEvent) => {
      if (!isDragging) return;
      velocity = e.clientX - lastX;
      lastX = e.clientX;
      offset = dragOffset + (e.clientX - startX);
      normalize();
      applyTransform();
    };

    const onUp = (e: PointerEvent) => {
      if (!isDragging) return;
      isDragging = false;
      viewport.releasePointerCapture(e.pointerId);
      viewport.style.cursor = 'grab';

      /* Reverse auto-scroll direction based on drag direction */
      const netDrag = e.clientX - startX;
      if (Math.abs(netDrag) > 20) {
        autoDirection = netDrag > 0 ? -1 : 1; // dragged right → auto-scroll left, vice versa
      }

      /* Momentum coast, then resume auto */
      let v = velocity * 2;
      if (Math.abs(v) > 0.5) {
        isCoasting = true;
        const coast = () => {
          if (Math.abs(v) < 0.5 || parked) { isCoasting = false; lastTime = 0; return; }
          offset += v;
          normalize();
          applyTransform();
          v *= 0.92;
          coastRafId = requestAnimationFrame(coast);
        };
        coastRafId = requestAnimationFrame(coast);
      } else {
        lastTime = 0;
      }
    };

    const marqueeVisibility = new IntersectionObserver((entries) => {
      const visible = entries.some((e) => e.isIntersecting);
      if (visible === parked) {
        parked = !visible;
        if (!parked) {
          lastTime = 0;
          rafId = requestAnimationFrame(tick);
        } else {
          cancelAnimationFrame(rafId);
          lastTime = 0;
        }
      }
    });
    marqueeVisibility.observe(viewport);

    setInitialOffset();
    window.addEventListener('resize', setInitialOffset);
    viewport.addEventListener('pointerdown', onDown);
    viewport.addEventListener('pointermove', onMove);
    viewport.addEventListener('pointerup', onUp);
    viewport.addEventListener('pointercancel', onUp);

    return {
      destroy() {
        cancelAnimationFrame(rafId);
        cancelAnimationFrame(coastRafId);
        marqueeVisibility.disconnect();
        window.removeEventListener('resize', setInitialOffset);
        viewport.removeEventListener('pointerdown', onDown);
        viewport.removeEventListener('pointermove', onMove);
        viewport.removeEventListener('pointerup', onUp);
        viewport.removeEventListener('pointercancel', onUp);
      }
    };
  }

  function initHeavierScroll(): (() => void) | undefined {
    if (typeof window === 'undefined') return undefined;
    if (!window.matchMedia('(pointer: fine)').matches) return undefined;
    if (Math.abs(scrollHeaviness - 1) < 0.001) return undefined;

    const lineHeightPx = 16;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const target = event.target as Element | null;
      if (!target) return;
      if (
        target.closest(
          '.l2-marquee-viewport, .l2-map-modal, textarea, input, select, [contenteditable="true"]'
        )
      ) {
        return;
      }

      const deltaY = event.deltaMode === 1 ? event.deltaY * lineHeightPx : event.deltaY;
      if (Math.abs(deltaY) < 1) return;

      event.preventDefault();
      window.scrollBy({ top: deltaY * scrollHeaviness, behavior: 'auto' });
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('wheel', onWheel);
    };
  }

  function toggleMapExpanded(): void {
    mapExpanded = !mapExpanded;
  }

  function closeMapExpanded(): void {
    mapExpanded = false;
  }

  const MEDIA_GROUPS: Record<string, string[]> = {
    video: ['problem-video', 'solution-video'],
    image: ['problem-flags', 'solution-flags'],
  };

  function getMediaGroup(id: string): string[] {
    for (const group of Object.values(MEDIA_GROUPS)) {
      if (group.includes(id)) return group;
    }
    return [];
  }

  function navigateMedia(direction: 'prev' | 'next'): void {
    if (!mediaExpanded) return;
    const group = getMediaGroup(mediaExpanded);
    const idx = group.indexOf(mediaExpanded);
    if (idx === -1) return;
    const next = direction === 'next' ? idx + 1 : idx - 1;
    if (next >= 0 && next < group.length) {
      mediaExpanded = group[next];
    }
  }

  function getMediaNav(id: string | null): { hasPrev: boolean; hasNext: boolean } {
    if (!id) return { hasPrev: false, hasNext: false };
    const group = getMediaGroup(id);
    const idx = group.indexOf(id);
    return { hasPrev: idx > 0, hasNext: idx < group.length - 1 };
  }

  function toggleMediaExpanded(id: string): void {
    mediaExpanded = mediaExpanded === id ? null : id;
    document.body.classList.toggle('l2-media-modal-open', !!mediaExpanded);
  }

  function closeMediaExpanded(): void {
    mediaExpanded = null;
    document.body.classList.remove('l2-media-modal-open');
  }

  function handleGlobalKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && mapExpanded) closeMapExpanded();
    if (event.key === 'Escape' && mediaExpanded) closeMediaExpanded();
    if (event.key === 'Escape' && pickerOpen) pickerOpen = false;
    if (event.key === 'ArrowRight' && mediaExpanded) navigateMedia('next');
    if (event.key === 'ArrowLeft' && mediaExpanded) navigateMedia('prev');

    if (!editMode || !selectedPlacement) return;

    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (selectedPlacement.locked) return;

    const step = event.shiftKey ? 2 : 0.5;

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteElement(selectedPlacement.id);
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      duplicateSelectedElement();
      return;
    }

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      nudgeSelected(-step, 0);
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      nudgeSelected(step, 0);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      nudgeSelected(0, -step);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      nudgeSelected(0, step);
    }
  }

  /* Reveal must fail open: sections are visible by default and JS hides only
     the below-fold ones right before observing. A fast scroll can jump an
     element from below the viewport to above it without any observer
     callback, so a passive scroll check and a failsafe timer reveal anything
     left behind. Missing site data can never blank the page. Returns a
     cleanup function. */
  function setupReveal(): () => void {
    const revealables = Array.from(document.querySelectorAll<HTMLElement>('.l2-reveal'));

    if (shouldReduceMotion()) {
      revealables.forEach((el) => el.classList.add('in-view'));
      return () => {};
    }

    const pending = new Set<HTMLElement>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight) {
            reveal(entry.target as HTMLElement);
          }
        }
      },
      { threshold: 0, rootMargin: '0px 0px 120px 0px' }
    );

    function reveal(el: HTMLElement): void {
      el.classList.add('in-view');
      el.classList.remove('l2-reveal-pending');
      const revealSection = el.dataset.placementSection;
      if (revealSection) {
        setPlacementSectionVisible(revealSection);
      }
      pending.delete(el);
      observer.unobserve(el);
      if (pending.size === 0) {
        window.removeEventListener('scroll', onScroll);
        clearTimeout(failsafe);
      }
    }

    /* rAF-throttled so at most one measurement pass happens per frame. */
    let ticking = false;
    function onScroll(): void {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        for (const el of pending) {
          if (el.getBoundingClientRect().top <= window.innerHeight) reveal(el);
        }
      });
    }

    const failsafe = setTimeout(() => {
      for (const el of pending) reveal(el);
    }, 4000);

    for (const el of revealables) {
      if (el.getBoundingClientRect().top > window.innerHeight * 0.9) {
        el.classList.add('l2-reveal-pending');
        pending.add(el);
        observer.observe(el);
      }
    }
    if (pending.size > 0) {
      window.addEventListener('scroll', onScroll, { passive: true });
    }

    return () => {
      clearTimeout(failsafe);
      window.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }

  function resetPlacementSectionVisibility(showAll = false): void {
    if (showAll) {
      placementSectionVisible = {
        hero: true,
        students: true,
        problem: true,
        features: true,
        steps: true,
        proof: true,
        map: true,
        cta: true,
        general: true
      };
      return;
    }
    placementSectionVisible = { ...INITIAL_PLACEMENT_SECTION_VISIBILITY };
  }

  function setPlacementSectionVisible(section: string): void {
    const normalized = section.trim().toLowerCase();
    if (
      normalized !== 'hero' &&
      normalized !== 'students' &&
      normalized !== 'problem' &&
      normalized !== 'features' &&
      normalized !== 'steps' &&
      normalized !== 'proof' &&
      normalized !== 'map' &&
      normalized !== 'cta' &&
      normalized !== 'general'
    ) {
      return;
    }
    const sectionKey = normalized as PlacementSection;
    if (placementSectionVisible[sectionKey]) return;
    placementSectionVisible = { ...placementSectionVisible, [sectionKey]: true };
  }

  async function loadSiteData(force = false): Promise<void> {
    await refreshWebsiteSnapshotStore({ force, userInitiated: force });
  }

  /* ━━━ Edit-mode helpers ━━━ */
  /** Resolve SVG content for a placement — from catalog or builtins */
  function resolveSvg(p: ElementPlacement): { svg: string; viewBox: string } {
    return resolvePlacementSvg(p);
  }

  function setEditorStatus(message: string, tone: 'ok' | 'warn' | 'error' = 'ok') {
    editorStatus = message;
    editorStatusTone = tone;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      editorStatus = '';
      statusTimer = null;
    }, 3500);
  }

  function toggleEditIsolation() {
    editIsolation = !editIsolation;
    setEditorStatus(editIsolation ? 'Page interactions frozen for placement editing.' : 'Page interactions restored.');
  }

  function persistEditingState() {
    if (!editMode) return;
    saveDraftPlacements(placements);
  }

  function nudgeSelected(dx: number, dy: number): void {
    if (!selectedPlacement || selectedPlacement.locked) return;
    updatePlacement(selectedPlacement.id, {
      x: Math.round(Math.max(-25, Math.min(125, selectedPlacement.x + dx)) * 10) / 10,
      y: Math.round(Math.max(-25, Math.min(125, selectedPlacement.y + dy)) * 10) / 10
    });
  }

  function addElement(type: 'float' | 'doodle' | '3d') {
    const id = genPlacementId(type);
    const defaultSamples: Record<'float' | 'doodle' | '3d', string> = {
      float: 'F-1-1',
      doodle: doodleItems[0]?.id || 'D-1',
      '3d': threeDElements[0]?.id || '3D-1'
    };

    let spawnY = 30;
    const canvasHeight = placementCanvasHeight > 0 ? placementCanvasHeight : pageEl?.scrollHeight || 0;
    if (canvasHeight > 0) {
      const vh = window.innerHeight;
      const sy = window.scrollY;
      spawnY = (sy + vh / 2) / canvasHeight * 100;
      spawnY = Math.round(spawnY * 10) / 10;
    }

    placements = [
      ...placements,
      {
        id,
        sampleId: defaultSamples[type],
        type,
        section: 'general',
        x: 50,
        y: spawnY,
        size: type === '3d' ? 120 : type === 'float' ? 90 : 60,
        opacity: type === 'float' ? 0.06 : type === '3d' ? 0.72 : 0.7,
        rotate: 0,
        animDuration: type === '3d' ? 14 : 20,
        color: 'var(--green)',
        zIndex: maxPlacementZIndex(placements) + 1,
        hidden: false,
        locked: false
      }
    ];
    persistEditingState();
    selectedElementId = id;
    setEditorStatus(`Added ${type} element '${id}'.`);
  }

  function duplicateSelectedElement() {
    if (!selectedPlacement) return;
    const duplicated: ElementPlacement = {
      ...selectedPlacement,
      id: genPlacementId(selectedPlacement.type),
      x: Math.round(Math.max(-25, Math.min(125, selectedPlacement.x + 2)) * 10) / 10,
      y: Math.round(Math.max(-25, Math.min(125, selectedPlacement.y + 2)) * 10) / 10,
      zIndex: maxPlacementZIndex(placements) + 1,
      locked: false,
      hidden: false
    };
    placements = [...placements, duplicated];
    persistEditingState();
    selectedElementId = duplicated.id;
    setEditorStatus(`Duplicated '${selectedPlacement.id}' -> '${duplicated.id}'.`);
  }

  function deleteElement(id: string) {
    placements = placements.filter((p) => p.id !== id);
    persistEditingState();
    if (selectedElementId === id) selectedElementId = null;
    setEditorStatus(`Deleted '${id}'.`, 'warn');
  }

  function assignSample(sampleId: string) {
    if (!selectedElementId) return;
    placements = placements.map((p) => p.id === selectedElementId ? { ...p, sampleId } : p);
    persistEditingState();
    pickerOpen = false;
    setEditorStatus(`Applied sample '${sampleId}'.`);
  }

  function updatePlacement(id: string, updates: Partial<ElementPlacement>) {
    placements = placements.map((p) => p.id === id ? { ...p, ...updates } : p);
    persistEditingState();
  }

  function bumpSelectedLayer(direction: 'up' | 'down') {
    if (!selectedPlacement) return;
    const next = Math.max(0, (selectedPlacement.zIndex ?? 0) + (direction === 'up' ? 1 : -1));
    updatePlacement(selectedPlacement.id, { zIndex: next });
  }

  function toggleSelectedLock() {
    if (!selectedPlacement) return;
    updatePlacement(selectedPlacement.id, { locked: !selectedPlacement.locked });
  }

  function toggleSelectedVisibility() {
    if (!selectedPlacement) return;
    updatePlacement(selectedPlacement.id, { hidden: !selectedPlacement.hidden });
  }

  function startEditDrag(e: PointerEvent, p: ElementPlacement) {
    if (!editMode || p.locked) return;
    e.preventDefault();
    e.stopPropagation();
    selectedElementId = p.id;
    editDrag = { id: p.id, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origX: p.x, origY: p.y };
  }

  function onEditPointerMove(e: PointerEvent) {
    if (!editDrag || !pageEl) return;
    if (e.pointerId !== editDrag.pointerId) return;
    const rect = pageEl.getBoundingClientRect();
    const pageW = rect.width;
    const pageH = placementCanvasHeight > 0 ? placementCanvasHeight : pageEl.scrollHeight;
    const dx = e.clientX - editDrag.startX;
    const dy = e.clientY - editDrag.startY;
    const newX = Math.max(-25, Math.min(125, editDrag.origX + dx / pageW * 100));
    const newY = Math.max(-25, Math.min(125, editDrag.origY + dy / pageH * 100));
    const dragId = editDrag.id;

    placements = placements.map((p) => p.id === dragId
      ? {
        ...p,
        x: Math.round(newX * 10) / 10,
        y: Math.round(newY * 10) / 10
      }
      : p);
  }

  function onEditPointerUp(e: PointerEvent) {
    if (!editDrag) return;
    if (e.pointerId !== editDrag.pointerId) return;
    persistEditingState();
    editDrag = null;
  }

  function handleEditExport() {
    const json = exportPlacementsJSON(placements);
    navigator.clipboard.writeText(json)
      .then(() => setEditorStatus('Placements JSON copied to clipboard.'))
      .catch(() => setEditorStatus('Could not copy JSON to clipboard.', 'error'));
  }

  function handleEditImport() {
    const result = importPlacementsJSON(importJsonText);
    importErrors = result.errors;
    importWarnings = result.warnings;
    if (!result.ok) {
      setEditorStatus('Import failed. Fix JSON and try again.', 'error');
      return;
    }

    placements = result.placements;
    persistEditingState();
    showImportPanel = false;
    importJsonText = '';
    selectedElementId = null;
    setEditorStatus(
      result.warnings.length > 0
        ? `Imported with ${result.warnings.length} warning(s).`
        : `Imported ${placements.length} placement(s).`,
      result.warnings.length > 0 ? 'warn' : 'ok'
    );
  }

  function handleEditPublish() {
    publishedPlacements = publishPlacements(placements);
    placements = clonePlacements(publishedPlacements);
    setEditorStatus('Draft applied to live overview.', 'ok');
  }

  function handleEditDiscard() {
    placements = discardDraftPlacements(publishedPlacements);
    selectedElementId = null;
    setEditorStatus('Draft reverted to published version.', 'warn');
  }

  function handleEditResetDraft() {
    placements = clonePlacements(defaultPlacements);
    persistEditingState();
    selectedElementId = null;
    setEditorStatus('Draft reset to defaults (not published yet).', 'warn');
  }

  /** Get all catalog items for the picker */
  function getPickerItems(tab: 'float' | 'doodle' | '3d', search: string): SvgItem[] {
    let items: SvgItem[] = [];
    if (tab === 'float') {
      items = svgCategories.flatMap((c) => c.items);
    } else if (tab === 'doodle') {
      items = doodleItems;
    } else {
      items = threeDElements;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      items = items.filter((i) => i.id.toLowerCase().includes(q) || i.label.toLowerCase().includes(q));
    }
    return items;
  }

  function isPinnedSuperchargeStarPlacement(placement: ElementPlacement): boolean {
    if (placement.id === PINNED_SUPERCHARGE_STAR_ID) return true;
    return placement.sampleId === PINNED_SUPERCHARGE_STAR_SAMPLE_ID && placement.section === 'general';
  }

  function clampForRender(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
  }

  function syncPlacementCanvasHeight(force = false): void {
    if (!pageEl) return;
    if (placementCanvasLocked && !force) return;
    const measuredHeight = Math.max(
      window.innerHeight || 0,
      pageEl.scrollHeight || 0,
      document.documentElement?.scrollHeight || 0,
      document.body?.scrollHeight || 0
    );
    if (!Number.isFinite(measuredHeight) || measuredHeight <= 0) return;
    placementCanvasHeight = Math.round(measuredHeight);
  }

  function freezePlacementCoordinates(): void {
    if (!pageEl) return;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight || 0 : 0;
    const canvasHeight = placementCanvasHeight > 0 ? placementCanvasHeight : pageEl.scrollHeight || viewportHeight;
    const canvasWidth = pageEl.clientWidth || (typeof window !== 'undefined' ? window.innerWidth || 0 : 0);
    if (!Number.isFinite(canvasHeight) || canvasHeight <= 0) return;
    if (!Number.isFinite(canvasWidth) || canvasWidth <= 0) return;

    const next: Record<string, { leftPx: number; topPx: number }> = {};
    for (const placement of visiblePlacements) {
      next[placement.id] = {
        leftPx: Number((canvasWidth * placement.renderX / 100).toFixed(2)),
        topPx: Number((canvasHeight * placement.renderY / 100).toFixed(2))
      };
    }
    frozenPlacementCoords = next;
  }

  async function waitForStableLayoutBeforePlacementLock(): Promise<void> {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const fontsReady = (
      document as Document & {
        fonts?: { ready?: Promise<unknown> };
      }
    ).fonts?.ready;

    if (fontsReady) {
      await Promise.race([
        fontsReady,
        new Promise((resolve) => window.setTimeout(resolve, 1200))
      ]);
    }

    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve());
      });
    });
  }

  function resolvePlacementForViewport(placement: ElementPlacement): RenderPlacement {
    const onMobile = isMobilePlacementsViewport;
    return {
      ...placement,
      renderX: Number(clampForRender(onMobile && placement.mobileX !== undefined ? placement.mobileX : placement.x, -25, 125).toFixed(2)),
      renderY: Number(clampForRender(onMobile && placement.mobileY !== undefined ? placement.mobileY : placement.y, -25, 125).toFixed(2)),
      renderSize: Math.round(clampForRender(onMobile && placement.mobileSize !== undefined ? placement.mobileSize : placement.size, 16, 640)),
      renderOpacity: Number(clampForRender(onMobile && placement.mobileOpacity !== undefined ? placement.mobileOpacity : placement.opacity, 0, 1).toFixed(3)),
      renderRotate: Number(clampForRender(onMobile && placement.mobileRotate !== undefined ? placement.mobileRotate : placement.rotate, -360, 360).toFixed(2)),
      renderAnimDuration: Number(
        clampForRender(onMobile && placement.mobileAnimDuration !== undefined ? placement.mobileAnimDuration : placement.animDuration, 0, 120).toFixed(2)
      ),
      renderColor: onMobile && placement.mobileColor ? placement.mobileColor : placement.color || 'var(--green)',
      renderZIndex: Math.round(clampForRender(onMobile && placement.mobileZIndex !== undefined ? placement.mobileZIndex : placement.zIndex ?? 0, 0, 30000)),
      renderHidden: Boolean(placement.hidden || onMobile && placement.mobileHidden === true)
    };
  }

  function placementRenderOpacity(placement: RenderPlacement): number {
    if (editMode) return placement.renderOpacity;
    if (placementSectionVisible[placement.section]) return placement.renderOpacity;
    return 0;
  }

  function placementRevealShift(placement: RenderPlacement): number {
    if (editMode) return 0;
    if (placementSectionVisible[placement.section]) return 0;
    return 24;
  }

  function placementRenderLeftCss(placement: RenderPlacement): string {
    if (!editMode && placementCanvasLocked) {
      const frozen = frozenPlacementCoords[placement.id];
      if (frozen) return `${frozen.leftPx}px`;
    }
    return `${placement.renderX}%`;
  }

  function placementRenderTopCss(placement: RenderPlacement): string {
    if (!editMode && placementCanvasLocked) {
      const frozen = frozenPlacementCoords[placement.id];
      if (frozen) return `${frozen.topPx}px`;
    }
    return `${placement.renderY}%`;
  }

  function placementAnimationPlayState(placement: RenderPlacement): 'running' | 'paused' {
    if (placement.renderAnimDuration <= 0) return 'paused';
    if (editMode) return 'running';
    if (!placementSectionVisible[placement.section]) return 'paused';
    return 'running';
  }

  $: selectedPlacement = placements.find((p) => p.id === selectedElementId) || null;
  $: pinnedSuperchargeStar = isMobilePlacementsViewport
    ? null
    : placements
        .map((placement) => resolvePlacementForViewport(placement))
        .find((placement) => isPinnedSuperchargeStarPlacement(placement) && !placement.renderHidden) || null;
  $: visiblePlacements = isMobilePlacementsViewport
    ? []
    : placements
        .map((placement) => resolvePlacementForViewport(placement))
        .filter((placement) => !placement.renderHidden && !isPinnedSuperchargeStarPlacement(placement))
        .slice()
        .sort((a, b) => a.renderZIndex - b.renderZIndex);
  $: pickerItems = editMode ? getPickerItems(pickerTab, pickerSearch) : [];
  $: if (!editMode && placementCanvasLocked) {
    const frozenCount = Object.keys(frozenPlacementCoords).length;
    const needsFreeze =
      frozenCount !== visiblePlacements.length ||
      visiblePlacements.some((placement) => !(placement.id in frozenPlacementCoords));
    if (needsFreeze) {
      freezePlacementCoordinates();
    }
  }

  onMount(() => {
    let stopHeavierScroll: (() => void) | undefined;
    let stopMapPromptDelay: (() => void) | undefined;
    let stopPlacementViewportWatcher: (() => void) | undefined;
    let stopReveal: (() => void) | undefined;
    detectedBrowser = detectBrowserFromNavigator();
    reducedMotionPreferred = shouldReduceMotion();
    const searchParams = new URLSearchParams(window.location.search);
    const isEmbed = searchParams.has('embed');
    editMode = searchParams.has('edit');
    editIsolation = editMode && !searchParams.has('interactive');
    const placementViewportMedia = window.matchMedia(`(max-width: ${MOBILE_PLACEMENT_BREAKPOINT}px)`);
    const onPlacementViewportChange = () => {
      isMobilePlacementsViewport = placementViewportMedia.matches;
    };
    onPlacementViewportChange();
    if (typeof placementViewportMedia.addEventListener === 'function') {
      placementViewportMedia.addEventListener('change', onPlacementViewportChange);
      stopPlacementViewportWatcher = () => placementViewportMedia.removeEventListener('change', onPlacementViewportChange);
    } else if (typeof placementViewportMedia.addListener === 'function') {
      placementViewportMedia.addListener(onPlacementViewportChange);
      stopPlacementViewportWatcher = () => placementViewportMedia.removeListener(onPlacementViewportChange);
    }
    if (editMode && ENABLE_SILLY_QUESTION) {
      mapPromptVisible = true;
    }
    publishedPlacements = loadPublishedPlacements();
    placements = editMode
      ? loadDraftPlacements(publishedPlacements)
      : clonePlacements(publishedPlacements);
    initSillyState();
    /* The globe + heatmap chunks cost seconds of main-thread work, so they
       load only when the map section nears the viewport — never during the
       initial page load (Lighthouse TBT). */
    const mapSection = document.querySelector('[data-placement-section="map"]');
    const mapComponentsLoad =
      isEmbed || editMode || !('IntersectionObserver' in window) || !mapSection
      ? loadMapComponents().catch(() => undefined)
      : new Promise<void>((resolve) => {
        const io = new IntersectionObserver(
          (entries) => {
            if (!entries.some((e) => e.isIntersecting)) return;
            io.disconnect();
                loadMapComponents().then(
                  () => resolve(),
                  () => resolve()
                );
          },
          { rootMargin: '400px 0px' }
        );
        io.observe(mapSection);
      });

    /* Reveal must be independent of data loading: if the snapshot API is
       slow or unavailable, sections would otherwise stay hidden forever. */
    if (isEmbed || editMode) {
      resetPlacementSectionVisibility(true);
      document.querySelectorAll('.l2-reveal').forEach((el) => el.classList.add('in-view'));
    } else {
      resetPlacementSectionVisibility(false);
      stopReveal = setupReveal();
    }

    void Promise.all([loadSiteData(), mapComponentsLoad]).then(() => {
      requestAnimationFrame(async () => {
        await waitForStableLayoutBeforePlacementLock();
        syncPlacementCanvasHeight(true);
        if (!editMode) {
          placementCanvasLocked = true;
          freezePlacementCoordinates();
        }
        stopHeavierScroll = initHeavierScroll();
        stopMapPromptDelay = setupMapPromptDelay();
      });
    });

    return () => {
      celebrationActive = false;
      clearCelebrationRun();
      celebrationVisible = false;
      if (typeof stopHeavierScroll === 'function') stopHeavierScroll();
      if (typeof stopMapPromptDelay === 'function') stopMapPromptDelay();
      if (typeof stopPlacementViewportWatcher === 'function') stopPlacementViewportWatcher();
      if (typeof stopReveal === 'function') stopReveal();
      if (statusTimer) clearTimeout(statusTimer);
      document.body.classList.remove('l2-map-modal-open');
      document.body.classList.remove('l2-media-modal-open');
      clearPromptTimers();
    };
  });

  $: if (typeof document !== 'undefined') {
    document.body.classList.toggle('l2-map-modal-open', mapExpanded);
  }
  $: {
    const snapshot = $websiteSnapshotStore.snapshot;
    if (snapshot) {
      overview = snapshot.overview;
      mapData = snapshot.map;
      downloadCount = snapshot.overview.totals.downloads;
      userCount = computeUsersTotal(snapshot.overview);
      countryCount = snapshot.map.totals.countries;
      latestReleaseVersion = pickLatestReleaseVersion([
        snapshot.changelog.entries[0]?.version,
        snapshot.overview.versions.github,
        snapshot.overview.versions.chrome,
        snapshot.overview.versions.firefox,
        snapshot.overview.versions.edge,
        APP_VERSION
      ]);
    } else {
      overview = null;
      mapData = null;
      downloadCount = null;
      userCount = null;
      countryCount = null;
      latestReleaseVersion = normalizeReleaseVersion(APP_VERSION);
    }

    mapError = $websiteSnapshotStore.errorMessage || '';
    isDataDegraded = $websiteSnapshotStore.status === 'degraded';

    if ($websiteSnapshotStore.status === 'error' && !$websiteSnapshotStore.snapshot) {
      mapState = 'error';
    } else if (
      ($websiteSnapshotStore.status === 'idle' ||
        $websiteSnapshotStore.status === 'loading' ||
        $websiteSnapshotStore.status === 'refreshing') &&
      !$websiteSnapshotStore.snapshot
    ) {
      mapState = 'loading';
    } else {
      mapState = 'ready';
    }
  }
</script>

<svelte:window
  on:keydown={handleGlobalKeydown}
  on:pointermove={onEditPointerMove}
  on:pointerup={onEditPointerUp}
  on:pointercancel={onEditPointerUp}
></svelte:window>

<!-- SERP guard: the previous 59-char title ("…Google Classroom Bulk
     Download") exceeded Google's ~580px title display width and truncated
     mid-word ("Bulk …"). This 51-char variant keeps the brand first, keeps
     "Google Classroom", and swaps the cut-off tail for a benefit keyword. -->
<SeoMeta
  title="Classroom Quick Downloader — Google Classroom Files"
  description="Bulk download all Google Classroom attachments in one click. Free browser extension for Chrome, Firefox, and Edge, built for students and teachers."
  path={seoPath}
  noindex={noindex}
  keywords="download all google classroom files, bulk download google classroom attachments, google classroom extension"
  structuredData={homeStructuredData}
/>

<svelte:head>
  <!-- Visual identity guard: keep this Plus Jakarta preload so typography
       cannot drift without explicit test updates and review. -->
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,200..800;1,200..800&display=swap" rel="stylesheet" />
</svelte:head>

<div class="l2" class:edit-mode={editMode} class:edit-isolation={editMode && editIsolation} bind:this={pageEl}>
  <div class="l2-page-floats" aria-hidden="true">
    {#each visiblePlacements as p (p.id)}
      {@const resolved = resolveSvg(p)}
      <div
        class="l2-placement-el"
        class:edit-selected={editMode && selectedElementId === p.id}
        class:edit-mode={editMode}
        class:edit-locked={editMode && !!p.locked}
        role="button"
        tabindex={editMode ? 0 : -1}
        aria-disabled={!editMode}
        style="
          left: {placementRenderLeftCss(p)};
          top: {placementRenderTopCss(p)};
          width: {p.renderSize}px;
          height: {p.renderSize}px;
          opacity: {placementRenderOpacity(p)};
          color: {p.renderColor};
          --placement-rotate: {p.renderRotate}deg;
          --placement-shift: {placementRevealShift(p)}px;
          animation-duration: {p.renderAnimDuration}s;
          animation-play-state: {placementAnimationPlayState(p)};
          z-index: {10000 + p.renderZIndex};
        "
        on:pointerdown={(e) => { if (editMode) startEditDrag(e, p); }}
        on:click|stopPropagation={() => { if (editMode) { selectedElementId = p.id; } }}
        on:keydown={(e) => {
          if (!editMode) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectedElementId = p.id;
          }
        }}
      >
        <svg
          viewBox={resolved.viewBox}
          fill="none" stroke="currentColor" stroke-width="1.5"
          stroke-linecap="round" stroke-linejoin="round"
          style="width:100%;height:100%;"
        >
          {@html resolved.svg}
        </svg>
        {#if editMode}
          <button class="el-delete-btn" on:pointerdown|stopPropagation on:click|stopPropagation={() => deleteElement(p.id)} title="Delete">✕</button>
          <span class="el-id-label">{p.id}</span>
        {/if}
      </div>
    {/each}
  </div>

  <!-- ━━━━ Hero ━━━━ -->
  <section id="top" class="l2-hero l2-snap">
    <div class="l2-wrap l2-hero-content">
      <h1 class="l2-mega">
        The free extension that<br/>
        <span class="l2-em l2-em-supercharge">supercharges{#if pinnedSuperchargeStar}{@const pinnedResolved = resolveSvg(pinnedSuperchargeStar)}{@const pinnedSize = Math.max(18, Math.min(54, pinnedSuperchargeStar.renderSize))}<span
            class="l2-supercharge-star"
            aria-hidden="true"
            style="
              width: {pinnedSize}px;
              height: {pinnedSize}px;
              opacity: {pinnedSuperchargeStar.renderOpacity};
              color: {pinnedSuperchargeStar.renderColor};
              transform: rotate({pinnedSuperchargeStar.renderRotate}deg);
            "
          ><svg
              viewBox={pinnedResolved.viewBox}
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              style="width:100%;height:100%;"
            >{@html pinnedResolved.svg}</svg></span>{/if}</span><br/>Google Classroom.
      </h1>

      <p class="l2-sub">
        Download all Google Classroom files in one click for every assignment.
      </p>
      <p class="l2-disclaimer">Not affiliated with Google or Google Classroom.</p>

      <div class="l2-hero-actions">
        {#each orderedBrowserCtas as b}
          <a
            class="l2-cta {b === detectedBrowser ? 'l2-cta-current' : 'l2-cta-other'}"
            href={browserLink(b)}
            target="_blank"
            rel="noopener noreferrer"
            use:magnetic={b === detectedBrowser}
            on:click={() => trackInstallClick('hero_install')}
          >
            <img
              src={resolvePath(`images/${b}.svg`)}
              alt=""
              class="l2-cta-icon"
            />

            {#if b === detectedBrowser}
              Install for {browserDisplayName(b)}
            {:else}
              {browserDisplayName(b)}
            {/if}
          </a>
        {/each}
      </div>

      <p class="l2-compat">Also works on Brave, Opera, Vivaldi, Arc & all Chromium browsers</p>

      <!-- ━━━━ Trust row ━━━━
           Quiet reinforcement under the install CTAs: five glass chips that
           restate what the product already promises, each linking to the
           page that backs the claim. No new claims, no marketing copy. -->
      <nav class="l2-trust-row" aria-label="Product assurances">
        <ul class="l2-trust-list">
          <li><a class="l2-trust-item" href={resolvePath('faq')}>FREE</a></li>
          <li><a class="l2-trust-item" href={resolvePath('privacy')}>NO ACCOUNT</a></li>
          <li><a class="l2-trust-item" href={resolvePath('privacy')}>PRIVATE</a></li>
          <li>
            <a
              class="l2-trust-item"
              href={STORE_LINKS.github}
              target="_blank"
              rel="noopener noreferrer"
            >SOURCE-AVAILABLE</a>
          </li>
          <li><a class="l2-trust-item" href={resolvePath('security')}>NO FILE UPLOADS</a></li>
        </ul>
      </nav>

      <!--
      <p class="l2-video-links">
        Video demos:
        <a href="{base}/watch/cqd-demo">CQD demo</a>
        <span aria-hidden="true">•</span>
        <a href="{base}/watch/manual-vs-cqd">Manual vs CQD</a>
      </p>
      -->
    </div>
  </section>

  <!-- ━━━━ Why Keep It ━━━━ -->
  <section class="l2-block l2-block-alt l2-students-section l2-snap">
    <div class="l2-wrap l2-reveal" data-placement-section="students" style="position:relative">
      <div class="l2-section-head l2-students-head">
        <span class="l2-label">WHY STUDENTS KEEP IT INSTALLED</span>
        <h2>It removes friction from real coursework.</h2>
        <p>Built for day-to-day classes, assignments, and revision sessions where speed matters.</p>
      </div>

      <!-- Connector: Title → vertical stem → horizontal rail → 3 dots → 3 drops → cards -->
      <div class="l2-connector-system" aria-hidden="true">
        <div class="l2-conn-stem"></div>
        <div class="l2-conn-rail">
          <span class="l2-conn-dot"></span>
          <span class="l2-conn-dot"></span>
          <span class="l2-conn-dot"></span>
        </div>
      </div>

      <div class="l2-student-grid" role="list">
        <article
          class="l2-student-card glass-panel glass-hover"
          role="listitem"
          style="--card-i: 0"
        >
          <span
            class="l2-student-icon glass-icon"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 8v5l3 3"></path>
              <circle cx="12" cy="12" r="9"></circle>
            </svg>
          </span>
          <h3>Less repetitive clicking</h3>
          <p>Download all materials from an assignment in one action instead of repeating the same file flow.</p>
        </article>

        <article
          class="l2-student-card glass-panel glass-hover"
          role="listitem"
          style="--card-i: 1"
        >
          <span
            class="l2-student-icon glass-icon"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            ><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path></svg>
          </span>
          <h3>Faster study prep</h3>
          <p>Get course files quickly so your time goes into understanding material, not managing downloads.</p>
        </article>

        <article
          class="l2-student-card glass-panel glass-hover"
          role="listitem"
          style="--card-i: 2"
        >
          <span
            class="l2-student-icon glass-icon"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M9 6h11M9 12h11M9 18h11"></path>
              <path d="m3 6 1.5 1.5L6.5 5.5"></path>
              <path d="m3 12 1.5 1.5L6.5 11.5"></path>
              <path d="m3 18 1.5 1.5L6.5 17.5"></path>
            </svg>
          </span>
          <h3>Consistent workflow</h3>
          <p>Same simple behavior across classes, tabs, and supported browsers so there is no relearning cost.</p>
        </article>
      </div>
    </div>
  </section>

  <!-- ━━━━ Scrolling Metrics Marquee ━━━━ -->
  <section class="l2-marquee l2-snap">
    {#if hasMeaningfulProof}
      <div class="l2-marquee-viewport" use:marquee>
        <div class="l2-marquee-track">
          {#each [0, 1, 2, 3, 4, 5, 6, 7] as _dup}
            <div class="l2-marquee-set" aria-hidden={_dup > 0 ? 'true' : undefined}>
              <div class="l2-mq-item"><span class="l2-mq-num">{formatNumber(downloadCount)}</span><span class="l2-mq-label">Files Downloaded</span></div>
              <span class="l2-mq-dot">•</span>
              <div class="l2-mq-item"><span class="l2-mq-num">{formatNumber(userCount)}</span><span class="l2-mq-label">Total Installs</span></div>
              <span class="l2-mq-dot">•</span>
              <div class="l2-mq-item"><span class="l2-mq-num">{formatNumber(countryCount)}</span><span class="l2-mq-label">Countries</span></div>
              <span class="l2-mq-dot">•</span>
              <div class="l2-mq-item"><span class="l2-mq-num">{formatCompact(hoursSaved)}</span><span class="l2-mq-label">Hours Saved</span></div>
              <span class="l2-mq-dot">•</span>
              <div class="l2-mq-item"><span class="l2-mq-num">{formatCompact(clicksSaved)}</span><span class="l2-mq-label">Clicks Saved</span></div>
              <span class="l2-mq-dot">•</span>
            </div>
          {/each}
        </div>
      </div>
    {:else}
      <div class="l2-marquee-fallback">
        Trusted by students across Chrome, Firefox, and Edge. Real metrics appear automatically once live traffic snapshots are ready.
      </div>
    {/if}
  </section>

  <!-- ━━━━ Problem → Solution (Dual Feature) ━━━━ -->
  <section class="l2-block l2-block-alt l2-ps-section l2-snap">
    <div class="l2-wrap l2-reveal" data-placement-section="problem" style="position:relative">
      <div class="l2-section-head">
        <span class="l2-label">THE PROBLEM</span>
        <h2>Downloading files from Classroom shouldn't take this long.</h2>
        <p>Your professor uploads <AnimatedNumber value={30} format={{ useGrouping: false }} animated /> files for one assignment. You're stuck clicking each file one by one.</p>
      </div>

      <!-- Feature 1: Downloads (video) -->
      <div class="l2-ps-feature">
        <div class="l2-ps-feature-label">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            width="18"
            height="18"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>

          <span>File Downloads</span>
        </div>
        <div class="l2-ps-pair">
          <div class="l2-ps-media-card l2-ps-problem">
            <div class="l2-ps-media-badge">Without Classroom Quick Downloader</div>
            <div class="l2-ps-media-wrap">
              <MediaLoader
                type="video"
                src={resolvePath('videos/problem.mp4')}
                class="l2-ps-video"
                autoplay
                loop
                muted
                playsinline
                preload="metadata"
                lazyVideo
                ariaLabel="Tedious manual download process"
                aspectRatio="16/9"
                imgWidth={1878}
                imgHeight={1080}
              >
                <button
                  type="button"
                  class="l2-ps-expand-btn"
                  on:click={() => toggleMediaExpanded('problem-video')}
                  aria-label="Expand video"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                  ><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"></path></svg>
                </button>
              </MediaLoader>
            </div>
          </div>
          <div class="l2-ps-flow-arrow" aria-hidden="true">
            <svg
              viewBox="0 0 64 32"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <line
                x1="4"
                y1="16"
                x2="44"
                y2="16"
                stroke="var(--gc-green)"
                stroke-width="2"
                stroke-dasharray="4 4"
                stroke-linecap="round"
                opacity="0.5"
              ></line>

              <path
                d="M40 8l12 8-12 8"
                stroke="var(--gc-green)"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                fill="none"
              ></path>
            </svg>
          </div>
          <div class="l2-ps-media-card l2-ps-solution">
            <div class="l2-ps-media-badge l2-ps-badge-green">With Classroom Quick Downloader</div>
            <div class="l2-ps-media-wrap">
              <MediaLoader
                type="video"
                src={resolvePath('videos/solution.mp4')}
                class="l2-ps-video"
                autoplay
                loop
                muted
                playsinline
                preload="metadata"
                lazyVideo
                ariaLabel="Instant batch download with CQD"
                aspectRatio="16/9"
                imgWidth={1878}
                imgHeight={1080}
              >
                <button
                  type="button"
                  class="l2-ps-expand-btn"
                  on:click={() => toggleMediaExpanded('solution-video')}
                  aria-label="Expand video"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                  ><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"></path></svg>
                </button>
              </MediaLoader>
            </div>
          </div>
        </div>
      </div>

      <!-- Divider between features -->
      <div class="l2-ps-divider" aria-hidden="true">
        <span class="l2-ps-divider-line"></span>
        <span class="l2-ps-divider-dot"></span>
        <span class="l2-ps-divider-line"></span>
      </div>

      <!-- Feature 2: Flags (images) -->
      <div class="l2-ps-feature">
        <div class="l2-ps-feature-label">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            width="18"
            height="18"
          >
            <path
              d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"
            ></path>

            <line x1="4" y1="22" x2="4" y2="15"></line>
          </svg>

          <span>Post Flags</span>
        </div>
        <div class="l2-ps-pair">
          <div class="l2-ps-media-card l2-ps-problem">
            <div class="l2-ps-media-badge">Without Classroom Quick Downloader</div>
            <div class="l2-ps-media-wrap">
              <MediaLoader
                type="image"
                src={resolvePath('images/problem-flags.webp')}
                class="l2-ps-img"
                alt="Classroom posts without edit/comment flags"
                loading="lazy"
                aspectRatio="1642/1520"
                imgWidth={1642}
                imgHeight={1520}
              >
                <button
                  type="button"
                  class="l2-ps-expand-btn"
                  on:click={() => toggleMediaExpanded('problem-flags')}
                  aria-label="Expand image"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                  ><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"></path></svg>
                </button>
              </MediaLoader>
            </div>
          </div>
          <div class="l2-ps-flow-arrow" aria-hidden="true">
            <svg
              viewBox="0 0 64 32"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <line
                x1="4"
                y1="16"
                x2="44"
                y2="16"
                stroke="var(--gc-green)"
                stroke-width="2"
                stroke-dasharray="4 4"
                stroke-linecap="round"
                opacity="0.5"
              ></line>

              <path
                d="M40 8l12 8-12 8"
                stroke="var(--gc-green)"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                fill="none"
              ></path>
            </svg>
          </div>
          <div class="l2-ps-media-card l2-ps-solution">
            <div class="l2-ps-media-badge l2-ps-badge-green">With Classroom Quick Downloader</div>
            <div class="l2-ps-media-wrap">
              <MediaLoader
                type="image"
                src={resolvePath('images/solution-flags.webp')}
                class="l2-ps-img"
                alt="CQD flags showing edited and commented posts"
                loading="lazy"
                aspectRatio="1642/1520"
                imgWidth={1642}
                imgHeight={1520}
              >
                <button
                  type="button"
                  class="l2-ps-expand-btn"
                  on:click={() => toggleMediaExpanded('solution-flags')}
                  aria-label="Expand image"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                  ><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"></path></svg>
                </button>
              </MediaLoader>
            </div>
          </div>
        </div>
      </div>

      <!-- Solution summary -->
      <div class="l2-ps-solution-summary">
        <span class="l2-label">THE SOLUTION</span>
        <h3>One click. Every file. Clear flags. Done.</h3>
        <ul class="l2-check-list">
          <li>
            <span class="l2-check">✓</span>
            Batch download all files instantly
          </li>

          <li>
            <span class="l2-check">✓</span>
            Visual flags for edited & commented posts
          </li>

          <li>
            <span class="l2-check">✓</span>
            Works with Classwork & Stream tabs
          </li>

          <li>
            <span class="l2-check">✓</span>
            Supports Google Workspace accounts
          </li>
        </ul>
      </div>
    </div>
  </section>

  <!-- Media expand modals -->
  {#if mediaExpanded}
    {@const nav = getMediaNav(mediaExpanded)}
    <div class="l2-media-modal-backdrop" transition:fade={{ duration: 180 }} on:click|self={closeMediaExpanded} role="presentation">

      <!-- Prev arrow (outside modal to avoid overflow: hidden clipping) -->
      {#if nav.hasPrev}
        <button
          type="button"
          class="l2-media-nav-btn l2-media-nav-prev"
          on:click|stopPropagation={() => navigateMedia('prev')}
          aria-label="Previous"
          title="Previous"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          ><polyline points="15 18 9 12 15 6"></polyline></svg>
        </button>
      {/if}

      <div
        class="l2-media-modal"
        transition:scale={{ duration: 220, start: 0.96 }}
        role="dialog"
        tabindex="-1"
        aria-modal="true"
        aria-label="Expanded media"
      >
        <button
          type="button"
          class="l2-media-modal-close l2-ps-expand-btn l2-ps-expand-btn-modal"
          on:click={closeMediaExpanded}
          aria-label="Close"
          title="Collapse"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path d="M6 6l12 12"></path>
            <path d="M18 6 6 18"></path>
          </svg>
        </button>
        {#key mediaExpanded}
          <div class="l2-media-crossfade" in:fade={{ duration: 120 }} out:fade={{ duration: 100 }}>
            {#if mediaExpanded === 'problem-video'}
              <MediaLoader
                type="video"
                src={resolvePath('videos/problem.mp4')}
                class="l2-media-modal-content"
                autoplay
                loop
                muted
                playsinline
                preload="auto"
                eager
              />
            {:else if mediaExpanded === 'solution-video'}
              <MediaLoader
                type="video"
                src={resolvePath('videos/solution.mp4')}
                class="l2-media-modal-content"
                autoplay
                loop
                muted
                playsinline
                preload="auto"
                eager
              />
            {:else if mediaExpanded === 'problem-flags'}
              <MediaLoader
                type="image"
                src={resolvePath('images/problem-flags.webp')}
                class="l2-media-modal-content"
                alt="Expanded view"
                eager
              />
            {:else if mediaExpanded === 'solution-flags'}
              <MediaLoader
                type="image"
                src={resolvePath('images/solution-flags.webp')}
                class="l2-media-modal-content"
                alt="Expanded view"
                eager
              />
            {/if}
          </div>
        {/key}
      </div>

      <!-- Next arrow (outside modal to avoid overflow: hidden clipping) -->
      {#if nav.hasNext}
        <button
          type="button"
          class="l2-media-nav-btn l2-media-nav-next"
          on:click|stopPropagation={() => navigateMedia('next')}
          aria-label="Next"
          title="Next"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          ><polyline points="9 18 15 12 9 6"></polyline></svg>
        </button>
      {/if}
    </div>
  {/if}

  <!-- ━━━━ Features ━━━━ -->
  <section class="l2-block l2-block-alt l2-features-section l2-snap">
    <div class="l2-wrap l2-reveal" data-placement-section="features" style="position:relative">
      <div class="l2-section-head">
        <span class="l2-label">WHY CLASSROOM QUICK DOWNLOADER</span>
        <h2>Built different.</h2>
        <p>Everything you'd expect from a modern extension — and nothing you wouldn't.</p>
      </div>
      <div class="l2-feature-grid">
        <div class="l2-fcard glass-panel glass-hover" style="--card-i: 0"><div class="l2-fcard-icon glass-icon"><LineIcon name="zap" /></div><h3>Instant</h3><p>Install → open Classroom → download. Zero configuration, zero learning curve.</p></div>
        <div class="l2-fcard glass-panel glass-hover" style="--card-i: 1"><div class="l2-fcard-icon glass-icon"><LineIcon name="lock" /></div><h3>Private</h3><p>No third-party tracking, no cookies, and no user profiles. Only aggregate operational metrics.</p></div>
        <div class="l2-fcard glass-panel glass-hover" style="--card-i: 2"><div class="l2-fcard-icon glass-icon"><LineIcon name="unlock" /></div><h3>Transparent</h3><p>Clear docs, public roadmap, and predictable release notes for every update.</p></div>
        <div class="l2-fcard glass-panel glass-hover" style="--card-i: 3"><div class="l2-fcard-icon glass-icon"><LineIcon name="globe" /></div><h3>Universal</h3><p>Chrome, Firefox, Edge, Brave, Opera, Vivaldi, Arc — it just works.</p></div>
        <div class="l2-fcard glass-panel glass-hover" style="--card-i: 4"><div class="l2-fcard-icon glass-icon"><LineIcon name="graduation" /></div><h3>For Students</h3><p>Built by a student who was tired of clicking. Designed for real classroom workflows.</p></div>
        <div class="l2-fcard glass-panel glass-hover" style="--card-i: 5"><div class="l2-fcard-icon glass-icon"><LineIcon name="languages" /></div><h3><AnimatedNumber value={100} format={{ useGrouping: false }} suffix="+" animated /> Languages</h3><p>Available in English, Arabic, Spanish, French, German, and over <AnimatedNumber value={100} format={{ useGrouping: false }} animated /> more languages.</p></div>
      </div>
    </div>
  </section>

  <!-- ━━━━ How It Works ━━━━ -->
  <section id="how-it-works" class="l2-block l2-snap">
    <div class="l2-wrap l2-reveal" data-placement-section="steps" style="position:relative">
      <div class="l2-section-head">
        <span class="l2-label">HOW IT WORKS</span>
        <h2>Three steps. Ten seconds.</h2>
      </div>
      <div class="l2-steps">
        <div class="l2-step"><div class="l2-step-num">1</div><div class="l2-step-line"></div><h3>Install</h3><p>Add Classroom Quick Downloader from the Chrome Web Store, Firefox Add-ons, or Edge Add-ons.</p></div>
        <div class="l2-step"><div class="l2-step-num">2</div><div class="l2-step-line"></div><h3>Open Classroom</h3><p>Navigate to any class. Classroom Quick Downloader detects all downloadable materials automatically.</p></div>
        <div class="l2-step"><div class="l2-step-num">3</div><h3>Download</h3><p>Click once. All files download simultaneously to your device.</p></div>
      </div>
    </div>
  </section>
  <!-- ━━━━ Testimonials (bead kyi: real store reviews, approved design) ━━━━ -->
  <TestimonialsSection />

  <!-- ━━━━ Social Proof ━━━━ -->
  <section class="l2-block l2-block-alt l2-snap">
    <div class="l2-wrap l2-reveal" data-placement-section="proof" style="position:relative">
      <div class="l2-section-head">
        <span class="l2-label">TRUSTED WORLDWIDE</span>
        <h2>
          Used in
          {#if metricsReady}
            <AnimatedNumber value={countryCount ?? 0} suffix="+" animated />
          {:else}
            <span class="l2-metric-pending">—</span>
          {/if}
          countries.
        </h2>
        <p>Students, teachers, and universities around the world trust Classroom Quick Downloader.</p>
      </div>
      <div class="l2-proof-grid">
        <div class="l2-proof-card glass-panel glass-hover" style="--card-i: 0">
          <div class="l2-proof-num">
            {#if metricsReady}
              <AnimatedNumber value={downloadCount ?? 0} animated />
            {:else}
              <span class="l2-metric-pending">—</span>
            {/if}
          </div>
          <div class="l2-proof-label">Total Downloads</div>
        </div>
        <div class="l2-proof-card glass-panel glass-hover" style="--card-i: 1">
          <div class="l2-proof-num">
            {#if metricsReady}
              <AnimatedNumber value={userCount ?? 0} animated />
            {:else}
              <span class="l2-metric-pending">—</span>
            {/if}
          </div>
          <div class="l2-proof-label">Active Users</div>
        </div>
        <div class="l2-proof-card glass-panel glass-hover" style="--card-i: 2"><div class="l2-proof-num"><AnimatedNumber value={100} suffix="+" animated /></div><div class="l2-proof-label">Languages</div></div>
        <div class="l2-proof-card glass-panel glass-hover" style="--card-i: 3"><div class="l2-proof-num"><AnimatedNumericText text={latestReleaseVersion} animated stableInitial /></div><div class="l2-proof-label">Latest Release</div></div>
      </div>
    </div>
  </section>

  <!-- ━━━━ Global Map ━━━━ -->
  <section id="global-map" class="l2-block l2-snap l2-map-section" bind:this={mapSectionEl}>
    <div class="l2-wrap l2-reveal l2-map-wrap" data-placement-section="map">
      <div class="l2-map-layout">
        {#if mapState === 'loading'}
          <div class="l2-map-state-card glass-panel">
            <div class="state-loading">Loading live global map…</div>
          </div>
        {:else if mapState === 'error'}
          <div class="l2-map-state-card glass-panel">
            <div class="state-error">
              <strong>Could not load global map.</strong>
              <p>{mapError}</p>
            </div>
          </div>
        {:else if !RotatingGlobeComponent}
          <div class="l2-map-state-card glass-panel">
            <div class="state-loading">Preparing globe renderer…</div>
          </div>
        {:else}
          <div class="l2-map-shell">
            <div class="l2-map-frame">
              <button
                type="button"
                class="l2-ps-expand-btn l2-map-expand-btn"
                on:click={toggleMapExpanded}
                aria-pressed={mapExpanded}
                aria-label="Expand map to full screen popup"
                title="Expand map"
              >
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"></path></svg>
              </button>
              <svelte:component
                this={RotatingGlobeComponent}
                mapData={mapData}
                className="l2-main-globe"
                tooltipAnimated={false}
                rotationSpeed={globeRotationDegreesPerSecond}
              />
            </div>
          </div>
        {/if}

        <div class="l2-map-copy">
          <span class="l2-label">TRUSTED WORLDWIDE</span>
          <h2>See where Classroom Quick Downloader is used around the world.</h2>
          <p>Country-level usage rendered as a rotating globe based on live service metrics.</p>
          <div class="l2-map-top-countries">
            {#each topCountries as country, i}
              <div class="l2-top-country-card l2-rank-{i} glass-panel" style="--card-i:{i};--rank-color:{i === 0 ? '#ca8a04' : i === 1 ? '#64748b' : '#92400e'};--rank-bg:{i === 0 ? 'rgba(234,179,8,0.08)' : i === 1 ? 'rgba(148,163,184,0.06)' : 'rgba(180,83,9,0.06)'};--rank-border:{i === 0 ? 'rgba(234,179,8,0.3)' : i === 1 ? 'rgba(148,163,184,0.25)' : 'rgba(180,83,9,0.25)'}">
                <div class="l2-top-rank">
                  <span class="l2-rank-medal">{i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉'}</span>
                </div>
                <div class="l2-top-info">
                  <strong>{countryName(country.countryCode)}</strong>
                  <span class="l2-top-count"><AnimatedNumber value={country.count} animated /> downloads</span>
                </div>
              </div>
            {/each}
          </div>

          {#if ENABLE_SILLY_QUESTION && mapPromptVisible}
            <div
              class="l2-silly-entrance"
              in:fly={{ y: 20, duration: 600, easing: quintOut }}
            >
              <div class="l2-silly-divider"></div>
              <div class="l2-silly-inline">
                {#if mapInteractionState === 'idle'}
                  <h3 class="l2-silly-q">Is your country downloading? 🌍</h3>
                <p class="l2-silly-sub">Join students from <strong>{metricsReady ? `${countryCount}+` : 'many'}</strong> countries already using CQD</p>
                  <div class="l2-silly-btns">
                  <button type="button" class="l2-silly-btn l2-silly-yes" on:click={onMapYes} disabled={sillyAnswered}>Yes 🎉</button>
                  <button type="button" class="l2-silly-btn l2-silly-no" on:click={onMapNo} disabled={sillyAnswered}>Not yet 😢</button>
                  </div>
                {:else if mapInteractionState === 'yes'}
                <div class="l2-silly-result l2-silly-yay" transition:scale={{ duration: 400, start: 0.3 }}>
                    <span class="l2-silly-yay-text">Yay! 🎊</span>
                    <p class="l2-silly-yay-sub">You're part of the global Classroom Quick Downloader family!</p>
                  </div>
                {:else if mapInteractionState === 'no'}
                <div class="l2-silly-result l2-silly-waiting" transition:scale={{ duration: 400, start: 0.3 }}>
                  <p class="l2-silly-typed">{noTypedText}<span class="l2-typing-cursor">|</span></p>
                    {#if noShowCta}
                    <div class="l2-silly-cta-reveal" transition:scale={{ duration: 300, start: 0.7 }}>
                        <a
                          class="l2-cta l2-cta-current l2-silly-install"
                          href={browserLink(detectedBrowser)}
                          target="_blank"
                          rel="noopener noreferrer"
                          use:magnetic
                          on:click={() => trackInstallClick('map_prompt_install')}
                        >
                          <img
                            src={resolvePath(`images/${detectedBrowser}.svg`)}
                            alt=""
                            class="l2-cta-icon"
                          />

                          Install for {browserDisplayName(detectedBrowser)}
                        </a>
                      </div>
                    {/if}
                  </div>
                {/if}
              </div>
            </div>
          {/if}
        </div>
      </div>
    </div>
  </section>

  {#if mapExpanded}
    <div
      class="l2-map-modal-backdrop"
      use:portalToBody
      transition:fade={{ duration: 180 }}
      on:click|self={closeMapExpanded}
      role="presentation"
    >
      <div
        class="l2-map-modal"
        transition:scale={{ duration: 220, start: 0.96 }}
        role="dialog"
        tabindex="-1"
        aria-modal="true"
        aria-label="Expanded global map"
      >
        <button
          type="button"
          class="l2-ps-expand-btn l2-ps-expand-btn-modal l2-map-modal-close"
          on:click={closeMapExpanded}
          aria-label="Collapse expanded map"
          title="Collapse"
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12"></path>
            <path d="M18 6 6 18"></path>
          </svg>
        </button>
        {#if CountryHeatmapComponent}
          <svelte:component
            this={CountryHeatmapComponent}
            mapData={mapData}
            className="l2-main-flatmap-modal"
            tooltipAnimated={false}
            showLegend={false}
          />
        {:else}
          <div class="l2-map-state-card glass-panel">
            <div class="state-loading">Preparing map renderer…</div>
          </div>
        {/if}
      </div>
    </div>
  {/if}

  <!-- ━━━━ Final CTA ━━━━ -->
  <!-- The final "Ready to save hours?" CTA now lives in the site footer
       (SiteFooter.svelte) so it closes every page, not just the overview. -->

  <!-- ━━━━ Edit Mode Toolbar & Picker ━━━━ -->
  {#if editMode}
    <div class="edit-toolbar" transition:fade={{ duration: 200 }}>
      <div class="edit-tb-left">
        <span class="edit-tb-title">✏️ Element Editor</span>
        <button class="edit-tb-btn edit-tb-add-float" on:click={() => addElement('float')}>+ Float</button>
        <button class="edit-tb-btn edit-tb-add-doodle" on:click={() => addElement('doodle')}>+ Doodle</button>
        <button class="edit-tb-btn edit-tb-add-3d" on:click={() => addElement('3d')}>+ 3D</button>
        <span class="edit-tb-count">{placements.length} element{placements.length !== 1 ? 's' : ''}</span>
        {#if editorStatus}
          <span class="edit-tb-status tone-{editorStatusTone}">{editorStatus}</span>
        {/if}
      </div>
      <div class="edit-tb-right">
        <button class="edit-tb-btn" on:click={toggleEditIsolation}>{editIsolation ? '🧊 Editing Locked' : '🌐 Page Interactive'}</button>
        <button class="edit-tb-btn" on:click={handleEditExport}>📋 Export</button>
        <button
          class="edit-tb-btn"
          on:click={() => {
            const next = !showImportPanel;
            showImportPanel = next;
            if (next) {
              importErrors = [];
              importWarnings = [];
            }
          }}
        >📥 Import</button>
        <button class="edit-tb-btn" on:click={handleEditDiscard}>↩️ Discard Draft</button>
        <button class="edit-tb-btn edit-tb-publish" on:click={handleEditPublish}>✅ Apply Draft</button>
        <button class="edit-tb-btn edit-tb-reset" on:click={handleEditResetDraft}>🔄 Reset Draft</button>
      </div>
    </div>

    {#if selectedPlacement}
      <div class="edit-inspector" transition:fade={{ duration: 120 }}>
        <div class="edit-inspector-top">
          <span class="edit-inspector-id">{selectedPlacement.id}</span>
          <span class="edit-inspector-type">{selectedPlacement.type}</span>
          <button class="edit-tb-btn edit-tb-swap" on:click={() => { pickerOpen = true; pickerSearch = ''; }}>🎨 Swap</button>
          <button class="edit-tb-btn" on:click={duplicateSelectedElement}>⧉ Duplicate</button>
          <button class="edit-tb-btn" on:click={toggleSelectedVisibility}>{selectedPlacement.hidden ? '👁️ Show' : '🙈 Hide'}</button>
          <button class="edit-tb-btn" on:click={toggleSelectedLock}>{selectedPlacement.locked ? '🔓 Unlock' : '🔒 Lock'}</button>
          <button class="edit-tb-btn edit-tb-reset" on:click={() => deleteElement(selectedPlacement.id)}>✕ Delete</button>
        </div>
        <div class="edit-inspector-grid">
          <label class="edit-tb-slider">
            X: {selectedPlacement.x.toFixed(1)}%
            <input
              type="range"
              min="-25"
              max="125"
              step="0.1"
              value={selectedPlacement.x}
              on:input={(e) => updatePlacement(selectedPlacement.id, { x: Number(e.currentTarget.value) })}
            />
          </label>
          <label class="edit-tb-slider">
            Y: {selectedPlacement.y.toFixed(1)}%
            <input
              type="range"
              min="-25"
              max="125"
              step="0.1"
              value={selectedPlacement.y}
              on:input={(e) => updatePlacement(selectedPlacement.id, { y: Number(e.currentTarget.value) })}
            />
          </label>
          <label class="edit-tb-slider">
            Size: {selectedPlacement.size}px
            <input
              type="range"
              min="16"
              max="640"
              value={selectedPlacement.size}
              on:input={(e) => updatePlacement(selectedPlacement.id, { size: Number(e.currentTarget.value) })}
            />
          </label>
          <label class="edit-tb-slider">
            Opacity: {(selectedPlacement.opacity * 100).toFixed(0)}%
            <input
              type="range"
              min="0"
              max="100"
              value={selectedPlacement.opacity * 100}
              on:input={(e) => updatePlacement(selectedPlacement.id, { opacity: Number(e.currentTarget.value) / 100 })}
            />
          </label>
          <label class="edit-tb-slider">
            Rotate: {selectedPlacement.rotate.toFixed(1)}°
            <input
              type="range"
              min="-360"
              max="360"
              step="0.1"
              value={selectedPlacement.rotate}
              on:input={(e) => updatePlacement(selectedPlacement.id, { rotate: Number(e.currentTarget.value) })}
            />
          </label>
          <label class="edit-tb-slider">
            Speed: {selectedPlacement.animDuration.toFixed(1)}s
            <input
              type="range"
              min="0"
              max="120"
              step="0.1"
              value={selectedPlacement.animDuration}
              on:input={(e) => updatePlacement(selectedPlacement.id, { animDuration: Number(e.currentTarget.value) })}
            />
          </label>
          <label class="edit-tb-slider">
            Layer: {selectedPlacement.zIndex ?? 0}
            <input
              type="range"
              min="0"
              max="500"
              value={selectedPlacement.zIndex ?? 0}
              on:input={(e) => updatePlacement(selectedPlacement.id, { zIndex: Number(e.currentTarget.value) })}
            />
          </label>
          <label class="edit-tb-slider edit-color-input">
            Color:
            <input
              type="color"
              value={selectedPlacement.color?.startsWith('#') ? selectedPlacement.color : '#1a8b55'}
              on:input={(e) => updatePlacement(selectedPlacement.id, { color: e.currentTarget.value })}
            />
            <button class="edit-tb-btn" on:click={() => updatePlacement(selectedPlacement.id, { color: 'var(--green)' })}>Theme</button>
          </label>
          <label class="edit-tb-slider">
            Section:
            <select
              value={selectedPlacement.section}
              on:change={(e) => updatePlacement(selectedPlacement.id, { section: e.currentTarget.value as ElementPlacement['section'] })}
            >
              <option value="hero">Hero</option>
              <option value="students">Students</option>
              <option value="problem">Problem</option>
              <option value="features">Features</option>
              <option value="steps">Steps</option>
              <option value="proof">Proof</option>
              <option value="map">Map</option>
              <option value="cta">CTA</option>
              <option value="general">General</option>
            </select>
          </label>
          <div class="edit-layer-controls">
            <button class="edit-tb-btn" on:click={() => bumpSelectedLayer('down')}>Layer -1</button>
            <button class="edit-tb-btn" on:click={() => bumpSelectedLayer('up')}>Layer +1</button>
          </div>
        </div>
      </div>
    {/if}

    {#if showImportPanel}
      <div class="edit-import-panel" transition:fade={{ duration: 150 }}>
        <h4>Import Placements JSON</h4>
        <textarea class="edit-import-textarea" bind:value={importJsonText} placeholder="Paste JSON here..."></textarea>
        {#if importWarnings.length > 0}
          <div class="edit-import-log warn">
            <strong>Warnings</strong>
            {#each importWarnings as warning}
              <div>{warning}</div>
            {/each}
          </div>
        {/if}
        {#if importErrors.length > 0}
          <div class="edit-import-log error">
            <strong>Errors</strong>
            {#each importErrors as error}
              <div>{error}</div>
            {/each}
          </div>
        {/if}
        <div class="edit-import-actions">
          <button class="edit-tb-btn edit-tb-publish" on:click={handleEditImport}>Apply To Draft</button>
          <button class="edit-tb-btn" on:click={() => showImportPanel = false}>Cancel</button>
        </div>
      </div>
    {/if}

    {#if pickerOpen}
      <div
        class="edit-picker-overlay"
        role="button"
        tabindex="0"
        aria-label="Close sample picker"
        on:click|self={() => pickerOpen = false}
        on:keydown={(e) => {
          if (e.currentTarget !== e.target) return;
          if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            pickerOpen = false;
          }
        }}
        transition:fade={{ duration: 150 }}
      >
        <div class="edit-picker-panel">
          <div class="edit-picker-header">
            <h3>Pick a Sample</h3>
            <button class="edit-picker-close" on:click={() => pickerOpen = false}>✕</button>
          </div>
          <div class="edit-picker-tabs">
            <button class:active={pickerTab === 'float'} on:click={() => pickerTab = 'float'}>🎈 Floats</button>
            <button class:active={pickerTab === 'doodle'} on:click={() => pickerTab = 'doodle'}>✏️ Doodles</button>
            <button class:active={pickerTab === '3d'} on:click={() => pickerTab = '3d'}>🧊 3D</button>
          </div>
          <input class="edit-picker-search" type="text" placeholder="Search..." bind:value={pickerSearch} />
          <div class="edit-picker-grid">
            {#each pickerItems as item (item.id)}
              <button
                class="edit-picker-item"
                class:active={selectedPlacement?.sampleId === item.id}
                on:click={() => assignSample(item.id)}
                title={item.label}
              >
                <svg
                  viewBox={pickerTab === '3d' ? '0 0 120 110' : pickerTab === 'doodle' ? '0 0 60 60' : '0 0 64 64'}
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round" stroke-linejoin="round"
                  style="width:36px;height:36px;color:var(--green);">
                  {@html item.svg}
                </svg>
                <span class="edit-picker-id">{item.id}</span>
              </button>
            {/each}
          </div>
        </div>
      </div>
    {/if}
  {/if}

  <BalloonsOverlay
    visible={celebrationVisible}
    particles={celebrationParticles}
    idPrefix="overview-celebration"
  />

</div>

<style>
  /* ── Base ──────────────────────────── */
  .l2 {
    --green: #1a8b55;
    --green-light: #22c55e;
    --green-bg: rgba(26, 139, 85, 0.06);
    --green-border: rgba(26, 139, 85, 0.12);
    --dark: #0f1419;
    --text: #1a1a2e;
    --text-secondary: #64748b;
    --muted: #94a3b8;
    --bg: #fafcfb;
    --card: rgba(255, 255, 255, 0.6);
    --card-solid: #ffffff;
    --border: rgba(226, 232, 240, 0.6);
    --border-subtle: rgba(226, 232, 240, 0.35);
    --radius: 16px;
    --wrap: 1280px;
    font-family: var(--font-ui), sans-serif;
    /* transparent so the shared .bg-aurora layer behind the layout shell shows through */
    background: transparent;
    color: var(--text);
    overflow-x: hidden;
    position: relative;
  }

  .l2-wrap { max-width: var(--wrap); margin: 0 auto; padding: 0 24px; }

  .l2.edit-isolation {
    user-select: none;
    -webkit-user-select: none;
  }

  .l2.edit-isolation section,
  .l2.edit-isolation .l2-map-modal-backdrop,
  .l2.edit-isolation .l2-media-modal-backdrop {
    pointer-events: none !important;
  }

  .l2.edit-isolation .l2-page-floats {
    pointer-events: auto;
    z-index: 4000;
  }

  /* ── Hero ───────────────────────────── */
  .l2-hero {
    position: relative; z-index: 2;
    min-height: 100vh; display: flex; align-items: center; justify-content: center;
    text-align: center;
    padding: 100px 24px 60px;
  }

  /* ── Page-wide decorative layers ──── */
  .l2-hero-content { position: relative; z-index: 2; }

  .l2-mega {
    font-size: clamp(40px, 6vw, 72px); font-weight: 800;
    line-height: 1.05; letter-spacing: -0.03em;
    margin: 0 0 24px;
  }
  .l2-em {
    background: linear-gradient(135deg, var(--green), var(--green-light), #10b981);
    background-size: 200% 200%;
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
    animation: gradient-shift 5s ease-in-out infinite;
  }
  .l2-em-supercharge {
    position: relative;
  }
  .l2-supercharge-star {
    position: absolute;
    left: calc(100% + clamp(2px, 0.25vw, 8px));
    top: 0.08em;
    pointer-events: none;
    z-index: 2;
    animation: none !important;
    transform-origin: center;
  }
  .l2-sub {
    font-size: 18px; line-height: 1.7; color: var(--text);
    opacity: 0.7;
    max-width: 640px; margin: 0 auto 40px;
  }
  .l2-disclaimer {
    margin: -20px 0 22px;
    font-size: 12px;
    color: var(--muted);
    font-weight: 600;
  }
  .l2-compat {
    font-size: 13px; color: var(--text-secondary); margin-top: 16px;
    font-weight: 500; letter-spacing: 0.01em;
  }

  /* ── Trust row ─────────────────────── */
  /* Quiet glass chips under the hero CTAs. Surface and blur reuse the
     l2-cta-other vocabulary; type reuses the l2-label scale. Chips wrap
     instead of overflowing on narrow screens, and links stay 28px tall
     so the row keeps the footer's 24px minimum target height. */
  .l2-trust-row { margin-top: 28px; }

  .l2-trust-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px 12px;
  }

  .l2-trust-item {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    padding: 6px 16px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.55);
    border: 1px solid var(--border-subtle);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    text-decoration: none;
    transition: color 0.18s ease, border-color 0.18s ease, transform 0.18s ease;
  }

  .l2-trust-item:hover {
    color: var(--green);
    border-color: var(--green-border);
    transform: translateY(-1px);
  }

  .l2-trust-item:focus-visible {
    outline: 2px solid var(--green);
    outline-offset: 3px;
  }

  @media (prefers-reduced-motion: reduce) {
    .l2-trust-item { transition: none; }
    .l2-trust-item:hover { transform: none; }
  }
  .l2-students-section {
    padding-top: 24px;
  }

  .l2-students-head {
    margin-bottom: 28px;
  }

  .l2-students-head p {
    max-width: 680px;
  }

  /* ── Connector System: Title → Stem → Rail → Dots → Cards ── */
  .l2-connector-system {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    max-width: 900px;
    margin: -4px auto 0;
    pointer-events: none;
  }

  .l2-conn-stem {
    width: 2px;
    height: 22px;
    background: linear-gradient(180deg, rgba(26, 139, 85, 0.15), rgba(26, 139, 85, 0.4));
    border-radius: 999px;
  }

  .l2-conn-rail {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    position: relative;
    padding: 0 calc(100% / 6 - 6px);
  }

  /* The horizontal line — clipped to only span between outermost dots */
  .l2-conn-rail::before {
    content: '';
    position: absolute;
    left: calc(100% / 6 - 6px);
    right: calc(100% / 6 - 6px);
    top: 50%;
    height: 2px;
    transform: translateY(-50%);
    background: linear-gradient(90deg, rgba(26, 139, 85, 0.14), rgba(26, 139, 85, 0.38) 50%, rgba(26, 139, 85, 0.14));
    border-radius: 999px;
  }

  .l2-conn-dot {
    position: relative;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2.5px solid rgba(26, 139, 85, 0.45);
    background: #f4fdf7;
    z-index: 1;
    flex-shrink: 0;
  }

  /* Vertical drop from dot to card */
  .l2-conn-dot::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 100%;
    width: 2px;
    height: 18px;
    transform: translateX(-50%);
    background: rgba(26, 139, 85, 0.34);
    border-radius: 999px;
  }

  .l2-student-grid {
    position: relative;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 20px;
    padding-top: 18px;
    max-width: 900px;
    margin: 0 auto;
  }

  .l2-student-card {
    border-radius: 18px;
    padding: 28px 24px;
  }

  .l2-student-card:hover {
    transform: translateY(-4px);
  }

  .l2-student-icon {
    width: 46px;
    height: 46px;
    border-radius: 12px;
    border: 1px solid rgba(26, 139, 85, 0.26);
    background: var(--green-bg);
    color: var(--green);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 14px;
  }

  .l2-student-icon svg {
    width: 24px;
    height: 24px;
    stroke: var(--green);
    fill: none;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .l2-student-card h3 {
    margin: 0 0 8px;
    font-size: 20px;
    font-weight: 800;
    letter-spacing: -0.015em;
    color: var(--text);
  }

  .l2-student-card p {
    margin: 0;
    font-size: 15px;
    line-height: 1.7;
    color: var(--text-secondary);
  }

  /* ── Floating SVGs (page-wide) ─────
     Visual identity guard: keep this layer; tests assert presence. */
  .l2-page-floats {
    position: absolute; top: 0; left: 0; right: 0; bottom: 0;
    pointer-events: none; overflow: hidden; z-index: 4;
  }

  /* Config-driven placement elements */
  .l2-placement-el {
    position: absolute;
    color: var(--green);
    animation: float-a ease-in-out infinite;
    pointer-events: none;
    transition: box-shadow 0.2s, outline 0.2s, opacity 0.7s ease, margin-top 0.7s ease;
    margin-top: var(--placement-shift, 0px);
    will-change: opacity;
  }
  .l2-placement-el.edit-mode {
    pointer-events: auto;
    cursor: grab;
    border-radius: 8px;
  }
  .l2-placement-el.edit-locked { cursor: not-allowed; opacity: 0.75; }
  .l2-placement-el.edit-mode:hover {
    outline: 2px dashed rgba(26,139,85,0.5);
    outline-offset: 4px;
    box-shadow: 0 0 20px rgba(26,139,85,0.15);
  }
  .l2-placement-el.edit-selected {
    outline: 2px solid var(--green) !important;
    outline-offset: 4px;
    box-shadow: 0 0 30px rgba(26,139,85,0.25);
    cursor: grabbing;
  }
  .l2-placement-el.edit-selected.edit-locked { cursor: not-allowed; }
  .el-delete-btn {
    position: absolute; top: -8px; right: -8px;
    width: 20px; height: 20px; border-radius: 50%;
    background: #ef4444; color: #fff; border: none;
    font-size: 10px; font-weight: 700; cursor: pointer;
    display: none; align-items: center; justify-content: center;
    z-index: 10; line-height: 1;
  }
  .l2-placement-el.edit-mode:hover .el-delete-btn,
  .l2-placement-el.edit-selected .el-delete-btn { display: flex; }
  .el-id-label {
    position: absolute; bottom: -16px; left: 50%; transform: translateX(-50%);
    font-size: 8px; font-weight: 700; color: var(--green);
    background: rgba(255,255,255,0.9); padding: 1px 4px; border-radius: 3px;
    white-space: nowrap; pointer-events: none; display: none;
  }
  .l2-placement-el.edit-mode:hover .el-id-label,
  .l2-placement-el.edit-selected .el-id-label { display: block; }

  /* ── Edit Mode Toolbar ───────────── */
  .edit-toolbar {
    position: fixed; bottom: 0; left: 0; right: 0;
    display: flex; align-items: center; justify-content: space-between;
    padding: 10px 20px; gap: 8px;
    background: rgba(15,20,30,0.92); backdrop-filter: blur(12px);
    border-top: 1px solid rgba(255,255,255,0.1);
    z-index: 60000; color: #e2e8f0;
    font-family: var(--font-ui), sans-serif;
    flex-wrap: wrap;
  }
  .edit-tb-left, .edit-tb-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .edit-tb-title { font-weight: 700; font-size: 14px; margin-right: 8px; }
  .edit-tb-count { font-size: 11px; color: #94a3b8; }
  .edit-tb-btn {
    padding: 5px 12px; border-radius: 8px; font-size: 11px; font-weight: 600;
    border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.06);
    color: #e2e8f0; cursor: pointer; transition: all 0.15s; white-space: nowrap;
  }
  .edit-tb-btn:hover { background: rgba(255,255,255,0.12); }
  .edit-tb-add-float { border-color: rgba(34,197,94,0.3); color: #22c55e; }
  .edit-tb-add-doodle { border-color: rgba(59,130,246,0.3); color: #3b82f6; }
  .edit-tb-add-3d { border-color: rgba(167,139,250,0.3); color: #a78bfa; }
  .edit-tb-swap { border-color: rgba(251,191,36,0.3); color: #fbbf24; }
  .edit-tb-publish { border-color: rgba(34,197,94,0.4); color: #4ade80; }
  .edit-tb-reset { border-color: rgba(239,68,68,0.3); color: #ef4444; }
  .edit-tb-slider {
    display: flex; align-items: center; gap: 6px;
    font-size: 10px; color: #94a3b8;
  }
  .edit-tb-slider input[type="range"] { width: 80px; accent-color: var(--green); }
  .edit-tb-slider select {
    height: 24px;
    border-radius: 6px;
    border: 1px solid rgba(255,255,255,0.12);
    background: rgba(255,255,255,0.06);
    color: #e2e8f0;
    font-size: 11px;
    padding: 0 6px;
  }
  .edit-tb-status {
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid rgba(255,255,255,0.12);
  }
  .edit-tb-status.tone-ok { color: #4ade80; border-color: rgba(74,222,128,0.35); background: rgba(74,222,128,0.1); }
  .edit-tb-status.tone-warn { color: #fbbf24; border-color: rgba(251,191,36,0.35); background: rgba(251,191,36,0.1); }
  .edit-tb-status.tone-error { color: #f87171; border-color: rgba(248,113,113,0.35); background: rgba(248,113,113,0.1); }

  .edit-inspector {
    position: fixed;
    bottom: 72px;
    left: 20px;
    right: 20px;
    padding: 12px 14px;
    border-radius: 12px;
    border: 1px solid rgba(255,255,255,0.1);
    background: rgba(12, 16, 24, 0.92);
    backdrop-filter: blur(12px);
    z-index: 60000;
    color: #e2e8f0;
    font-family: var(--font-ui), sans-serif;
  }
  .edit-inspector-top {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-bottom: 10px;
  }
  .edit-inspector-id {
    font-family: monospace;
    font-size: 12px;
    font-weight: 700;
    color: #bbf7d0;
  }
  .edit-inspector-type {
    text-transform: uppercase;
    font-size: 10px;
    letter-spacing: 0.06em;
    color: #94a3b8;
  }
  .edit-inspector-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 8px 14px;
    align-items: center;
  }
  .edit-color-input input[type="color"] {
    width: 28px;
    height: 22px;
    border: 0;
    padding: 0;
    border-radius: 5px;
    background: transparent;
    cursor: pointer;
  }
  .edit-layer-controls {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  /* ── Import Panel ────────────────── */
  .edit-import-panel {
    position: fixed; bottom: 56px; right: 20px;
    width: min(520px, calc(100vw - 40px)); padding: 16px;
    background: rgba(15,20,30,0.96); backdrop-filter: blur(12px);
    border: 1px solid rgba(255,255,255,0.1); border-radius: 12px;
    z-index: 60001; color: #e2e8f0;
    font-family: var(--font-ui), sans-serif;
  }
  .edit-import-panel h4 { margin: 0 0 8px; font-size: 14px; font-weight: 700; }
  .edit-import-textarea {
    width: 100%; height: 120px; padding: 10px; border-radius: 8px;
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1);
    color: #e2e8f0; font-size: 11px; font-family: monospace; resize: vertical;
    box-sizing: border-box; margin-bottom: 8px;
  }
  .edit-import-actions { display: flex; gap: 8px; }
  .edit-import-log {
    margin-bottom: 8px;
    border-radius: 8px;
    padding: 8px;
    font-size: 11px;
    line-height: 1.4;
    max-height: 120px;
    overflow: auto;
  }
  .edit-import-log.warn {
    background: rgba(251,191,36,0.09);
    border: 1px solid rgba(251,191,36,0.3);
    color: #fcd34d;
  }
  .edit-import-log.error {
    background: rgba(248,113,113,0.09);
    border: 1px solid rgba(248,113,113,0.3);
    color: #fda4af;
  }

  /* ── Catalog Picker Popup ─────────── */
  .edit-picker-overlay {
    position: fixed; inset: 0; z-index: 60002;
    background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center;
  }
  .edit-picker-panel {
    width: 600px; max-width: 90vw; max-height: 80vh;
    background: rgba(15,20,30,0.98); backdrop-filter: blur(16px);
    border: 1px solid rgba(255,255,255,0.1); border-radius: 16px;
    padding: 20px; color: #e2e8f0; display: flex; flex-direction: column;
    font-family: var(--font-ui), sans-serif;
  }
  .edit-picker-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
  .edit-picker-header h3 { margin: 0; font-size: 18px; font-weight: 700; }
  .edit-picker-close {
    background: none; border: none; color: #94a3b8; font-size: 22px;
    cursor: pointer; padding: 4px 8px; border-radius: 6px;
  }
  .edit-picker-close:hover { background: rgba(255,255,255,0.08); }
  .edit-picker-tabs { display: flex; gap: 6px; margin-bottom: 10px; }
  .edit-picker-tabs button {
    padding: 6px 14px; border-radius: 8px; font-size: 12px; font-weight: 600;
    border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04);
    color: #94a3b8; cursor: pointer; transition: all 0.15s;
  }
  .edit-picker-tabs button.active {
    background: var(--green); color: #fff; border-color: var(--green);
  }
  .edit-picker-search {
    width: 100%; padding: 8px 12px; border-radius: 8px; font-size: 13px;
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1);
    color: #e2e8f0; margin-bottom: 10px; box-sizing: border-box;
  }
  .edit-picker-grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
    gap: 6px; overflow-y: auto; flex: 1; max-height: 50vh;
  }
  .edit-picker-item {
    background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
    border-radius: 10px; padding: 8px; display: flex; flex-direction: column;
    align-items: center; gap: 4px; cursor: pointer; transition: all 0.15s;
  }
  .edit-picker-item:hover { border-color: rgba(26,139,85,0.4); background: rgba(255,255,255,0.08); }
  .edit-picker-item.active { border-color: var(--green); background: rgba(26,139,85,0.15); }
  .edit-picker-id { font-size: 8px; color: #94a3b8; font-family: monospace; font-weight: 600; }

  @keyframes float-a {
    0%, 100% { transform: translateY(0) rotate(var(--placement-rotate, 0deg)); }
    25% { transform: translateY(-20px) rotate(calc(var(--placement-rotate, 0deg) + 5deg)); }
    50% { transform: translateY(10px) rotate(calc(var(--placement-rotate, 0deg) - 3deg)); }
    75% { transform: translateY(-15px) rotate(calc(var(--placement-rotate, 0deg) + 4deg)); }
  }
  @keyframes float-b {
    0%, 100% { transform: translateY(0) rotate(var(--placement-rotate, 0deg)); }
    33% { transform: translateY(15px) rotate(calc(var(--placement-rotate, 0deg) - 4deg)); }
    66% { transform: translateY(-25px) rotate(calc(var(--placement-rotate, 0deg) + 6deg)); }
  }

  /* ── CTA Buttons ───────────────────── */
  .l2-hero-actions {
    display: flex; gap: 14px; justify-content: center; flex-wrap: wrap;
  }
  .l2-cta {
    display: inline-flex; align-items: center; gap: 10px;
    padding: 14px 28px; font-size: 15px; font-weight: 700;
    border-radius: 14px; text-decoration: none;
    transition: all 0.25s ease;
  }
  .l2-cta-icon { width: 22px; height: 22px; }
  .l2-cta-current {
    background: linear-gradient(135deg, var(--green), var(--green-light));
    color: #fff;
    box-shadow: 0 4px 20px rgba(26, 139, 85, 0.35), 0 0 40px rgba(26, 139, 85, 0.15);
  }
  .l2-cta-current:hover { transform: translateY(-2px); box-shadow: 0 6px 28px rgba(26, 139, 85, 0.45), 0 0 60px rgba(26, 139, 85, 0.2); }
  .l2-cta-other {
    background: rgba(255, 255, 255, 0.55); color: var(--text);
    border: 1.5px solid var(--border-subtle);
    backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  }
  .l2-cta-other:hover { border-color: var(--green-border); color: var(--green); transform: translateY(-2px); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.05); }

  /* ── Scrolling Marquee ─────────────── */
  .l2-marquee {
    overflow: hidden; padding: 24px 0;
    background: #ffffff;
    border-top: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
    position: relative; z-index: 2;
  }

  .l2-marquee-viewport {
    overflow: hidden;
    scrollbar-width: none;
    -ms-overflow-style: none;
    touch-action: pan-y;
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
  }

  .l2-marquee-viewport::-webkit-scrollbar {
    display: none;
  }

  .l2-marquee-viewport:active {
    cursor: grabbing;
  }

  .l2-marquee-track {
    display: flex;
    width: max-content;
  }
  .l2-marquee-set {
    display: flex; align-items: center; gap: 32px;
    padding: 0 32px;
    flex-shrink: 0;
  }
  .l2-mq-item { display: flex; align-items: baseline; gap: 8px; white-space: nowrap; }
  .l2-mq-num {
    font-size: 22px; font-weight: 800; color: var(--green);
  }
  .l2-mq-label { font-size: 13px; font-weight: 500; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.04em; }
  .l2-mq-dot { color: var(--text-secondary); opacity: 0.72; font-size: 20px; }
  .l2-marquee-fallback {
    max-width: 960px;
    margin: 0 auto;
    padding: 10px 24px;
    text-align: center;
    color: var(--text-secondary);
    font-size: 14px;
    line-height: 1.6;
  }

  /* ── Content Blocks ────────────────── */
  .l2-block { padding: 80px 0; position: relative; z-index: 2; }
  .l2-block-alt { background: transparent; }
  .l2-label {
    font-size: 12px; font-weight: 700; color: var(--green);
    letter-spacing: 0.08em; text-transform: uppercase;
    display: block; margin-bottom: 12px;
  }

  .l2-check-list {
    list-style: none;
    padding: 0;
    margin: 16px 0 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .l2-check-list li {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 15px;
    color: var(--text);
  }

  .l2-check {
    color: var(--green);
    font-weight: 700;
    font-size: 16px;
  }

  /* ── Problem / Solution pair layout ── */
  .l2-ps-section {
    --gc-green: #1a8b55;
  }

  .l2-ps-feature {
    margin-bottom: 40px;
  }

  .l2-ps-feature-label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 6px 16px 6px 12px;
    border-radius: 999px;
    background: rgba(26, 139, 85, 0.08);
    border: 1px solid rgba(26, 139, 85, 0.18);
    color: var(--gc-green);
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-bottom: 20px;
  }

  .l2-ps-feature-label svg {
    width: 18px;
    height: 18px;
    stroke: var(--gc-green);
    flex-shrink: 0;
  }

  .l2-ps-pair {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    gap: 16px;
    align-items: center;
  }

  .l2-ps-media-card {
    position: relative;
    border-radius: 0;
    overflow: visible;
    border: 0;
    transition: box-shadow 0.3s;
  }

  .l2-ps-problem {
    box-shadow: none;
  }

  .l2-ps-solution {
    box-shadow: none;
  }

  .l2-ps-media-badge {
    display: inline-block;
    padding: 6px 14px;
    border-radius: 10px;
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    background: rgba(220, 38, 38, 0.06);
    color: #dc2626;
    border: 1.5px solid rgba(220, 38, 38, 0.38);
    margin-bottom: 8px;
    position: relative;
    z-index: 1;
  }

  .l2-ps-badge-green {
    background: rgba(26, 139, 85, 0.06);
    color: var(--gc-green);
    border-color: rgba(26, 139, 85, 0.36);
  }

  .l2-ps-media-wrap {
    position: relative;
    background: rgba(255, 255, 255, 0.72);
    border-radius: 14px;
    overflow: hidden;
    border: 1.5px solid rgba(220, 38, 38, 0.24);
  }

  .l2-ps-problem .l2-ps-media-wrap {
    border-color: rgba(220, 38, 38, 0.38);
  }

  .l2-ps-solution .l2-ps-media-wrap {
    border-color: rgba(26, 139, 85, 0.36);
  }

  .l2-ps-video,
  .l2-ps-img {
    display: block;
    width: 100%;
    height: auto;
  }

  /* Expand button — solid white/green, appears on hover */
  .l2-ps-expand-btn {
    position: absolute;
    bottom: 10px;
    right: 10px;
    width: 36px;
    height: 36px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: #fff;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transform: scale(0.9);
    transition: opacity 0.2s, transform 0.2s, background 0.2s, border-color 0.2s;
    z-index: 3;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  }

  .l2-ps-expand-btn svg {
    width: 18px;
    height: 18px;
    stroke: #333;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: transform 0.3s ease, stroke 0.2s ease;
  }

  .l2-ps-media-wrap:hover .l2-ps-expand-btn {
    opacity: 1;
    transform: scale(1);
  }

  .l2-ps-expand-btn:hover {
    background: var(--green);
    border-color: var(--green);
  }

  .l2-ps-expand-btn:hover svg {
    stroke: #fff;
    transform: rotate(45deg);
  }

  /* Arrow connecting Problem → Solution */
  .l2-ps-flow-arrow {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 64px;
    flex-shrink: 0;
  }

  .l2-ps-flow-arrow svg {
    width: 56px;
    height: 28px;
  }

  /* Divider between feature rows */
  .l2-ps-divider {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 8px 0 32px;
    padding: 0 10%;
  }

  .l2-ps-divider-line {
    flex: 1;
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(26, 139, 85, 0.2), transparent);
  }

  .l2-ps-divider-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: rgba(26, 139, 85, 0.3);
    flex-shrink: 0;
  }

  /* Solution summary */
  .l2-ps-solution-summary {
    text-align: center;
    margin-top: 32px;
    padding: 32px;
    background: rgba(26, 139, 85, 0.04);
    border: 1px solid rgba(26, 139, 85, 0.15);
    border-radius: 18px;
  }

  .l2-ps-solution-summary h3 {
    font-size: clamp(22px, 2.5vw, 30px);
    font-weight: 800;
    letter-spacing: -0.02em;
    margin: 8px 0 16px;
  }

  .l2-ps-solution-summary .l2-check-list {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 8px 24px;
    justify-content: center;
    list-style: none;
    padding: 0;
    margin: 0;
  }

  /* ── Media expand modal ── */
  .l2-media-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 9999;
    background: rgba(0, 0, 0, 0.72);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 40px;
  }

  .l2-media-modal {
    position: relative;
    max-width: 90vw;
    max-height: 90vh;
    border-radius: 18px;
    overflow: hidden;
    background: #000;
    box-shadow: 0 32px 80px rgba(0, 0, 0, 0.5);
    display: grid;
  }

  .l2-media-crossfade {
    grid-area: 1 / 1;
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 0;
    min-width: 0;
    min-height: 0;
  }

  :global(.l2-media-modal-content) {
    display: block;
    max-width: 90vw;
    max-height: 90vh;
    width: auto;
    height: auto;
    border-radius: 16px;
    object-fit: contain;
  }

  /* ── Navigation arrows ──────────── */
  .l2-media-nav-btn {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    width: 44px;
    height: 44px;
    border-radius: 14px;
    border: 1px solid var(--border-subtle, rgba(26, 139, 85, 0.18));
    background: rgba(255, 255, 255, 0.92);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1),
                box-shadow 0.24s ease,
                background-color 0.2s ease,
                border-color 0.2s ease;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
  }

  .l2-media-nav-prev {
    left: 20px;
  }

  .l2-media-nav-next {
    right: 20px;
  }

  .l2-media-nav-btn svg {
    width: 22px;
    height: 22px;
    stroke: #333;
    transition: stroke 0.2s ease;
  }

  .l2-media-nav-btn:hover {
    background: var(--gc-green, #1a8b55);
    border-color: var(--gc-green, #1a8b55);
    transform: translateY(-50%) scale(1.06);
    box-shadow: 0 8px 24px rgba(26, 139, 85, 0.25);
  }

  .l2-media-nav-btn:hover svg {
    stroke: #fff;
  }

  .l2-media-nav-btn:active {
    transform: translateY(-50%) scale(0.97);
  }

  /* Collapse button in modal — same style as expand button */
  .l2-ps-expand-btn-modal {
    position: absolute;
    top: 12px;
    right: 12px;
    bottom: auto;
    left: auto;
    width: 40px;
    height: 40px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: #fff;
    opacity: 1;
    transform: scale(1);
    z-index: 10;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.15);
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.24s ease, background-color 0.2s ease, border-color 0.2s ease;
  }

  .l2-ps-expand-btn-modal svg {
    width: 20px;
    height: 20px;
    stroke: #333;
  }

  .l2-ps-expand-btn-modal:hover {
    background: var(--gc-green);
    border-color: var(--gc-green);
    transform: translateY(-1px) scale(1.03);
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.22);
  }

  .l2-ps-expand-btn-modal:hover svg {
    stroke: #fff;
    transform: none;
  }

  .l2-ps-expand-btn-modal:active {
    transform: scale(0.98);
  }

  /* 3D SVG in solution summary — positioned on the right, tilted */
  .l2-ps-solution-summary {
    position: relative;
    overflow: visible;
  }

  /* ── Top Countries in Map Section ── */
  .l2-map-top-countries {
    display: flex;
    flex-direction: row;
    gap: 12px;
    margin-top: 24px;
    flex-wrap: wrap;
  }

  .l2-top-country-card {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 18px;
    /* Rank identity rides on the border + a faint tint layer; the surface
       itself is the shared opaque glass gradient like every other card. */
    background-color: var(--rank-bg);
    background-image: var(--glass-bg);
    border: 1.5px solid var(--rank-border);
    border-radius: 16px;
    flex: 1;
    min-width: 160px;
  }

  /* Hover: the shared .glass-hover response only — the old per-card lift
     and one-shot glint sweep stacked on top of it and read as extreme. */

  .l2-top-rank {
    flex-shrink: 0;
  }

  .l2-rank-medal {
    font-size: 32px;
    line-height: 1;
    display: block;
  }

  .l2-top-info {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .l2-top-info strong {
    font-size: 16px;
    font-weight: 700;
    color: var(--rank-color);
  }

  .l2-top-count {
    font-size: 13px;
    color: var(--text-secondary);
    font-weight: 500;
  }

  /* ── Silly Map Section ── */
  .l2-silly-divider {
    width: 48px;
    height: 2px;
    background: linear-gradient(90deg, transparent, var(--green), transparent);
    margin: 28px auto 0;
    border-radius: 2px;
    opacity: 0.3;
  }

  .l2-silly-entrance {
    overflow: hidden;
  }

  .l2-silly-inline {
    text-align: center;
    position: relative;
    margin-top: 24px;
    padding: 28px 24px;
    background: rgba(255,255,255,0.5);
    border: 1px solid rgba(26, 139, 85, 0.08);
    border-radius: 20px;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
  }

  .l2-silly-q {
    font-size: clamp(20px, 2.5vw, 28px);
    font-weight: 800;
    margin-bottom: 6px;
  }

  .l2-silly-sub {
    font-size: 14px;
    color: var(--text-secondary);
    margin-bottom: 20px;
  }

  .l2-silly-btns {
    display: flex;
    gap: 12px;
    justify-content: center;
  }

  .l2-silly-btn {
    padding: 12px 32px;
    border-radius: 14px;
    font-size: 16px;
    font-weight: 700;
    border: 2px solid transparent;
    cursor: pointer;
    transition: all 0.3s var(--glass-ease);
    position: relative;
    overflow: hidden;
  }

  .l2-silly-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
    transform: none !important;
  }

  .l2-silly-yes {
    background: rgba(26, 139, 85, 0.08);
    color: var(--green);
    border-color: rgba(26, 139, 85, 0.2);
  }

  .l2-silly-yes:hover:not(:disabled) {
    background: var(--green);
    color: #fff;
    border-color: var(--green);
    transform: scale(1.08) translateY(-2px);
    box-shadow: 0 8px 25px rgba(26,139,85,0.3);
  }

  .l2-silly-no {
    background: rgba(100, 116, 139, 0.06);
    color: var(--text-secondary);
    border-color: rgba(100, 116, 139, 0.15);
  }

  .l2-silly-no:hover:not(:disabled) {
    background: rgba(100, 116, 139, 0.12);
    border-color: rgba(100, 116, 139, 0.3);
    transform: scale(1.08) translateY(-2px);
    box-shadow: 0 8px 25px rgba(100,116,139,0.15);
  }

  .l2-silly-result {
    margin-top: 12px;
  }

  .l2-silly-yay-text {
    font-size: clamp(36px, 5vw, 56px);
    font-weight: 800;
    display: block;
    margin-bottom: 4px;
    background: linear-gradient(135deg, #22c55e, #eab308, #ef4444, #8b5cf6);
    background-size: 300% 300%;
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
    animation: yay-gradient 3s ease infinite;
  }

  @keyframes yay-gradient {
    0%, 100% { background-position: 0% 50%; }
    50% { background-position: 100% 50%; }
  }

  .l2-silly-yay-sub {
    font-size: 16px;
    color: var(--text-secondary);
    margin-bottom: 16px;
  }

  /* Typewriter 'no' animation */
  .l2-silly-typed {
    font-size: clamp(22px, 3vw, 32px);
    font-weight: 800;
    color: var(--text);
    margin-bottom: 20px;
    min-height: 1.4em;
    animation: silly-shake 0.4s ease-out;
  }

  @keyframes silly-shake {
    0% { transform: translateX(0); }
    15% { transform: translateX(-8px) rotate(-1deg); }
    30% { transform: translateX(6px) rotate(0.5deg); }
    45% { transform: translateX(-4px) rotate(-0.3deg); }
    60% { transform: translateX(3px); }
    75% { transform: translateX(-1px); }
    100% { transform: translateX(0); }
  }

  .l2-typing-cursor {
    animation: cursor-blink 0.6s step-end infinite;
    font-weight: 200;
    color: var(--green);
    margin-left: 1px;
  }

  @keyframes cursor-blink {
    0%, 100% { opacity: 1; }
    50% { opacity: 0; }
  }

  .l2-silly-cta-reveal {
    margin-top: 16px;
    animation: cta-appear 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
  }

  @keyframes cta-appear {
    0% { opacity: 0; transform: translateY(16px) scale(0.9); }
    100% { opacity: 1; transform: translateY(0) scale(1); }
  }

  .l2-silly-cta-reveal .l2-cta {
    animation: cta-glow 2s ease-in-out infinite;
  }

  @keyframes cta-glow {
    0%, 100% { box-shadow: 0 4px 16px rgba(26, 139, 85, 0.25); }
    50% { box-shadow: 0 4px 28px rgba(26, 139, 85, 0.5), 0 0 40px rgba(26, 139, 85, 0.15); }
  }

  .l2-silly-install {
    display: inline-flex;
  }

  :global(body.l2-media-modal-open) {
    overflow: hidden;
  }

  /* ── Section heads ─────────────────── */
  .l2-section-head { text-align: center; margin-bottom: 48px; }
  .l2-section-head h2 {
    font-size: clamp(28px, 3.5vw, 42px); font-weight: 800;
    letter-spacing: -0.02em; margin: 0 0 12px;
  }
  .l2-section-head p { font-size: 16px; color: var(--text-secondary); max-width: 560px; margin: 0 auto; }
  .l2-degraded-pill {
    border: 1px solid rgba(217, 119, 6, 0.32);
    background: rgba(217, 119, 6, 0.1);
    color: #92400e;
    border-radius: 999px;
    padding: 7px 12px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
  }

  /* ── Feature grid ──────────────────── */
  .l2-feature-grid {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px;
  }
  .l2-fcard {
    border-radius: var(--radius); padding: 28px 24px;
  }
  .l2-fcard-icon { font-size: 26px; margin-bottom: 14px; color: var(--gc-green-dark); display: inline-flex; }
  .l2-fcard h3 { font-size: 17px; font-weight: 700; margin: 0 0 8px; }
  .l2-fcard p { font-size: 14px; color: var(--text-secondary); line-height: 1.6; margin: 0; }

  /* ── Steps ──────────────────────────── */
  .l2-steps { display: flex; gap: 0; justify-content: center; }
  .l2-step {
    flex: 1; max-width: 280px; text-align: center;
    position: relative; padding: 0 20px;
  }
  .l2-step-num {
    width: 48px; height: 48px; border-radius: 50%;
    background: linear-gradient(135deg, var(--green), var(--green-light));
    color: #fff; font-weight: 800; font-size: 20px;
    display: inline-flex; align-items: center; justify-content: center;
    margin-bottom: 16px; position: relative; z-index: 1;
  }
  .l2-step-line {
    position: absolute; top: 24px; left: calc(50% + 30px); right: calc(-50% + 30px);
    height: 2px;
    background: linear-gradient(90deg, var(--green-border), var(--border), var(--green-border));
    opacity: 0.7;
  }
  .l2-step h3 { font-size: 16px; font-weight: 700; margin: 0 0 8px; }
  .l2-step p { font-size: 14px; color: var(--text-secondary); line-height: 1.6; margin: 0; }

  /* ── Social Proof ──────────────────── */
  .l2-proof-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px; }
  .l2-proof-card {
    border-radius: var(--radius); padding: 28px; text-align: center;
  }
  .l2-proof-num { font-size: 28px; font-weight: 800; color: var(--green); margin-bottom: 6px; }
  .l2-metric-pending { color: #64748b; font-size: 1em; font-weight: 700; letter-spacing: 0.02em; }
  .l2-proof-label { font-size: 13px; font-weight: 500; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.04em; }

  /* ── Map spotlight ────────────────── */
  .l2-map-section {
    background: transparent;
    border: 0;
  }

  .l2-map-wrap.l2-wrap {
    max-width: 1240px;
  }

  .l2-map-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
    gap: 34px;
    align-items: center;
  }
  .l2-map-degraded-note {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    border: 1px solid rgba(217, 119, 6, 0.28);
    background: rgba(217, 119, 6, 0.09);
    color: #78350f;
    border-radius: 12px;
    padding: 10px 12px;
    font-size: 12px;
    line-height: 1.55;
  }
  .l2-map-degraded-note strong {
    font-size: 12px;
    letter-spacing: 0.03em;
    text-transform: uppercase;
  }

  .l2-map-copy {
    max-width: 560px;
    transition: transform 0.5s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .l2-map-copy h2 {
    margin: 0 0 10px;
    font-size: clamp(30px, 3.2vw, 44px);
    line-height: 1.15;
    letter-spacing: -0.02em;
  }

  .l2-map-copy p {
    margin: 0;
    font-size: 16px;
    line-height: 1.75;
    color: var(--text-secondary);
  }


  .l2-map-shell {
    display: flex;
    justify-content: flex-start;
    width: 100%;
  }

  .l2-map-state-card {
    width: min(100%, 760px);
    border-radius: 18px;
    padding: 30px;
  }

  .l2.edit-mode .l2-map-state-card {
    aspect-ratio: 1 / 1;
    display: grid;
    align-content: center;
  }

  .l2-map-frame {
    position: relative;
    width: min(100%, 760px);
    background: transparent;
    overflow: visible;
    isolation: isolate;
  }

  /* Map expand button — positioning override (inherits styles from l2-ps-expand-btn) */
  .l2-map-expand-btn {
    top: 14px;
    left: 14px;
    bottom: auto;
    right: auto;
    pointer-events: none;
    z-index: 4;
  }

  .l2-map-frame:hover .l2-map-expand-btn,
  .l2-map-frame:focus-within .l2-map-expand-btn {
    opacity: 1;
    pointer-events: auto;
    transform: scale(1);
  }

  :global(.l2-main-globe) {
    width: 100%;
    max-width: none;
    margin: 0 auto;
    border-radius: 22px;
  }

  :global(.l2-main-globe.globe-shell) {
    background: transparent;
    border: 0;
    padding: 0;
    box-shadow: none;
  }

  .l2-map-modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(3, 9, 14, 0.72);
    backdrop-filter: blur(3px);
    z-index: 220;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
  }

  .l2-map-modal {
    position: relative;
    width: min(96vw, 1720px);
    max-height: calc(100vh - 28px);
    overflow: auto;
    border-radius: 18px;
    border: 1px solid rgba(226, 232, 240, 0.9);
    background: #fff;
    padding: 10px;
    box-shadow: 0 32px 72px rgba(0, 0, 0, 0.34);
  }

  .l2-map-modal-close {
    top: 14px;
    right: 14px;
  }

  :global(.l2-main-flatmap-modal.heatmap-shell) {
    width: 100%;
    border-radius: 0;
    border: 0;
    background: transparent;
    padding: 0;
    box-shadow: none;
  }

  :global(body.l2-map-modal-open) {
    overflow: hidden;
  }

  /* ── Final CTA ─────────────────────── */
  /* Removed: the final CTA lives in SiteFooter.svelte now. */


  .l2-newsletter-form {
    width: min(580px, 100%);
    margin: 0 auto 22px;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .l2-newsletter-input {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.86);
    color: var(--text-primary);
    padding: 12px 14px;
    font-size: 15px;
    line-height: 1.2;
  }
  .l2-newsletter-input::placeholder {
    color: var(--text-muted);
  }
  .l2-newsletter-input:focus {
    outline: none;
    border-color: var(--green-border);
    box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.14);
  }
  .l2-newsletter-submit {
    border: 1px solid var(--green-border);
    background: linear-gradient(180deg, var(--green), #127043);
    color: #fff;
    border-radius: 12px;
    padding: 11px 16px;
    font-weight: 700;
    font-size: 14px;
    cursor: pointer;
    transition: transform 0.18s ease, box-shadow 0.2s ease, opacity 0.2s ease;
  }
  .l2-newsletter-submit:hover:not(:disabled) {
    transform: translateY(-1px);
    box-shadow: 0 8px 22px rgba(18, 112, 67, 0.35);
  }
  .l2-newsletter-submit:disabled {
    opacity: 0.7;
    cursor: wait;
  }
  .l2-newsletter-status {
    margin: 0 0 26px;
    font-size: 14px;
    font-weight: 600;
  }
  .l2-newsletter-status-success {
    color: #127043;
  }
  .l2-newsletter-status-error {
    color: #b91c1c;
  }
  .l2-newsletter-status-submitting {
    color: var(--text-muted);
  }
  .l2-newsletter-status-idle {
    color: var(--text-muted);
  }

  /* Staggered entrance on section reveal — the nav dropdown's "retyped"
     cascade, paced per card with --card-i. `backwards` fill hides each
     card during its delay and releases the transform once done, so hover
     transitions stay live afterwards. Pending sections hold their cards
     invisible, so the cascade plays on reveal instead of first paint. */
  :global(.l2-reveal:not(.l2-reveal-pending)) .l2-student-card,
  :global(.l2-reveal:not(.l2-reveal-pending)) .l2-fcard,
  :global(.l2-reveal:not(.l2-reveal-pending)) .l2-proof-card,
  :global(.l2-reveal:not(.l2-reveal-pending)) .l2-top-country-card {
    animation: card-glass-in 0.6s var(--glass-ease) backwards;
    animation-delay: calc(0.06s + var(--card-i, 0) * 0.07s);
  }

  :global(.l2-reveal.l2-reveal-pending) .l2-student-card,
  :global(.l2-reveal.l2-reveal-pending) .l2-fcard,
  :global(.l2-reveal.l2-reveal-pending) .l2-proof-card,
  :global(.l2-reveal.l2-reveal-pending) .l2-top-country-card {
    opacity: 0;
  }

  /* The shared glass guards don't know about this page's reveal-gated
     cascade — switch the scoped entrance off for reduced motion here. */
  @media (prefers-reduced-motion: reduce) {
    :global(.l2-reveal) .l2-student-card,
    :global(.l2-reveal) .l2-fcard,
    :global(.l2-reveal) .l2-proof-card,
    :global(.l2-reveal) .l2-top-country-card {
      animation: none !important;
    }
  }

  /* ── Reveal Animations ─────────────── */
  /* Fail open: sections are visible by default. JS adds l2-reveal-pending
     only to below-fold elements right before observing them, so content can
     never be stranded invisible (no data, fast scroll, no-JS). */
  .l2-reveal {
    transition: opacity 0.7s ease, transform 0.7s ease;
  }
  :global(.l2-reveal.l2-reveal-pending) { opacity: 0; transform: translateY(32px); }

  /* ── Keyframes ──────────────────────── */
  @keyframes gradient-shift {
    0%, 100% { background-position: 0% 50%; }
    50% { background-position: 100% 50%; }
  }

  /* ── Responsive ────────────────────── */
  @media (max-width: 900px) {
    .l2-feature-grid { grid-template-columns: repeat(2, 1fr); }
    .l2-proof-grid { grid-template-columns: repeat(2, 1fr); }
    .l2-steps { flex-direction: column; align-items: center; }
    .l2-step-line { display: none; }
    .l2-student-grid { grid-template-columns: 1fr; }
    .l2-connector-system { display: none; }
    .l2-ps-pair { grid-template-columns: 1fr; gap: 20px; }
    .l2-ps-flow-arrow { transform: rotate(90deg); justify-self: center; }
    .l2-ps-expand-btn { opacity: 1; transform: scale(1); }
    .l2-media-modal-backdrop { padding: 8px; }
    .l2-media-nav-prev { left: 8px; }
    .l2-media-nav-next { right: 8px; }
    .l2-media-nav-btn {
      width: 36px;
      height: 36px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.9);
    }
    .l2-map-layout { grid-template-columns: 1fr; gap: 20px; }
    .l2-map-degraded-note { font-size: 11px; }
    .l2-map-copy { max-width: none; }
    .l2-map-shell { justify-content: center; }
    .l2-map-frame { width: 100%; }
    .l2-map-state-card { width: 100%; border-radius: 18px; padding: 18px 14px; }
    .l2-map-expand-btn {
      top: 10px;
      left: 10px;
      width: 34px;
      height: 34px;
      opacity: 1;
      pointer-events: auto;
      transform: translateY(0) scale(1);
    }
    .l2-map-modal-backdrop {
      padding: 8px;
    }
    .l2-map-modal {
      width: 100%;
      max-height: calc(100vh - 16px);
      border-radius: 14px;
      padding: 8px;
    }
    .l2-newsletter-form {
      flex-direction: column;
      align-items: stretch;
      margin-bottom: 18px;
    }
    .l2-newsletter-submit {
      width: 100%;
      justify-content: center;
    }
    .l2-degraded-pill { white-space: normal; text-align: center; }
    .l2-ps-expand-btn-modal {
      width: 34px;
      height: 34px;
      top: 10px;
      right: 10px;
    }
    .edit-toolbar {
      padding: 8px 10px;
    }
    .edit-inspector {
      left: 10px;
      right: 10px;
      bottom: 64px;
      padding: 10px;
    }
    .edit-inspector-grid {
      grid-template-columns: 1fr;
    }
    .edit-import-panel {
      right: 10px;
      bottom: 52px;
      width: calc(100vw - 20px);
    }
    :global(.l2-main-flatmap-modal.heatmap-shell) {
      padding: 6px;
    }
  }
  @media (max-width: 600px) {
    .l2-feature-grid {
      grid-template-columns: 1fr;

    }
    /* One vertical rhythm on phones: 56 px above and below each section. */
    .l2-block { padding: 56px 0; }
    .l2-hero { min-height: 0; padding: 48px 20px 40px; }
    .l2-section-head { margin-bottom: 32px; }
    .l2-steps { gap: 32px; }
    .l2-proof-card { padding: 22px 12px; }
    .l2-proof-num { font-size: 24px; white-space: nowrap; }
    .l2-hero-actions {
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
      max-width: 320px;
      margin-inline: auto;
    }
    .l2-hero-actions .l2-cta { justify-content: center; }
    .l2-hero-actions .l2-cta-current { order: -1; }
  }
</style>
