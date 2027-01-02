<script lang="ts">
  import LineIcon, { type LineIconName } from '#lib/components/LineIcon.svelte';
  import { resolvePath } from '#lib/navigation/resolvePath.ts';
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { submitUninstallFeedback } from '#lib/api/publicSite.ts';
  import { STORE_LINKS } from '#lib/config.ts';
  import { trackWebsiteEvent } from '#lib/analytics/websiteEvents.ts';
  import { parseUninstallStatsParams } from '#lib/analytics/uninstallParams.ts';
  import { buildUninstallViewEvent } from '#lib/analytics/uninstallViewEvent.ts';
  import { buildUninstallNotesPayload } from '#lib/uninstall/feedback.ts';
  import { browserDisplayName, detectBrowserFromUserAgent, type BrowserKey } from '#lib/browser/detect.ts';
  import SeoMeta from '#lib/components/SeoMeta.svelte';
  import { magnetic } from '#lib/actions/magnetic.ts';

  const reasons: { label: string; icon: LineIconName }[] = [
    { label: "Didn't work as expected", icon: 'settings' },
    { label: 'Too many permissions', icon: 'lock' },
    { label: 'Slowed my browser', icon: 'gauge' },
    { label: 'Found an alternative', icon: 'refresh' },
    { label: 'Privacy concerns', icon: 'shield' },
    { label: 'Temporary install', icon: 'clock' },
    { label: 'Other', icon: 'message' }
  ];

  const featureOptions: { label: string; icon: LineIconName }[] = [
    { label: 'Download all button', icon: 'download' },
    { label: 'Single file download buttons', icon: 'file' },
    { label: 'Edited flag', icon: 'pencil' },
    { label: 'Commented flag', icon: 'message' },
    { label: 'Both flag', icon: 'shuffle' },
    { label: 'Extension popup', icon: 'puzzle' }
  ];

  const confidenceOptions: { label: string; icon: LineIconName }[] = [
    { label: 'Very likely', icon: 'heart' },
    { label: 'Maybe', icon: 'help' },
    { label: 'Unlikely', icon: 'frown' },
    { label: 'Never', icon: 'leave' }
  ];

  let selectedReason = '';
  let selectedFeatures: string[] = [];
  let confidenceToReinstall = '';
  let notes = '';
  let queryBrowser: BrowserKey = 'chrome';
  let queryVersion = 'unknown';
  let querySource = 'website';
  // W3: compact download totals the extension appended to the uninstall URL.
  let queryDownloads = 0;
  let queryAttempts = 0;
  let detectedBrowser: BrowserKey = 'chrome';

  let submitState: 'idle' | 'sending' | 'done' | 'error' = 'idle';
  let submitMessage = '';

  function normalizeBrowser(value: string): BrowserKey | null {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'chrome' || normalized === 'firefox' || normalized === 'edge') return normalized;
    return null;
  }

  function isDetectedBrowser(browser: BrowserKey): boolean {
    return detectedBrowser === browser;
  }

  /** Put the detected browser in the centre of the row */
  $: orderedBrowsers = (() => {
    const all: BrowserKey[] = ['chrome', 'firefox', 'edge'];
    const others = all.filter((b) => b !== detectedBrowser);
    return others.length === 2 ? [others[0], detectedBrowser, others[1]] : all;
  })();

  function toggleFeature(value: string): void {
    if (selectedFeatures.includes(value)) {
      selectedFeatures = selectedFeatures.filter((item) => item !== value);
      return;
    }
    selectedFeatures = [...selectedFeatures, value];
  }

  function trackReinstallClick(browser: BrowserKey): void {
    trackWebsiteEvent({
      eventType: 'cta',
      action: 'install_click',
      placement: `uninstall_reinstall_${browser}`,
      pagePath: '/uninstall',
      // W3: usage totals carried through the uninstall URL (d/a params), so
      // they survive uninstall.
      meta: { downloads: queryDownloads, attempts: queryAttempts }
    });
  }

  async function submitFeedback(): Promise<void> {
    if (!selectedReason.trim()) {
      submitState = 'error';
      submitMessage = 'Please pick a reason above before submitting.';
      return;
    }

    submitState = 'sending';
    submitMessage = '';
    try {
      const response = await submitUninstallFeedback({
        reason: selectedReason,
        browser: queryBrowser,
        version: queryVersion,
        source: querySource,
        notes: buildUninstallNotesPayload({
          reason: selectedReason,
          confidenceToReinstall: confidenceToReinstall || 'not_provided',
          selectedFeatures,
          urgency: 'not_provided',
          notes
        })
      });
      submitState = 'done';
      submitMessage = response?.message || 'Thank you — your feedback helps us build better software.';
    } catch (error) {
      submitState = 'error';
      submitMessage =
        error instanceof Error && error.message ? error.message : 'Could not submit feedback. Please try again later.';
    }
  }

  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    const browserFromQuery = normalizeBrowser(params.get('browser') || '');
    const browserFromUA = detectBrowserFromUserAgent(navigator.userAgent);
    detectedBrowser = browserFromQuery || browserFromUA;
    queryBrowser = detectedBrowser;
    queryVersion = params.get('version') || 'unknown';
    querySource = params.get('source') || 'website';
    // W3: extension-appended download totals (d/a), NaN/negative-safe.
    const stats = parseUninstallStatsParams(params);
    queryDownloads = stats.downloads;
    queryAttempts = stats.attempts;

    // W3: emit the uninstall lifecycle signal on page visit so the stats
    // carried through the uninstall URL reach the warehouse even when the
    // user never clicks reinstall. onMount runs once per page load.
    trackWebsiteEvent(buildUninstallViewEvent({
      stats,
      context: {
        source: querySource,
        browser: queryBrowser,
        version: queryVersion
      }
    }));
  });
</script>

<SeoMeta
  title="Uninstall Feedback — Classroom Quick Downloader"
  description="Help us improve Classroom Quick Downloader. Share why you uninstalled so we can make it better."
  path="/uninstall"
  noindex={true}
/>

<div class="un">
  <!-- Hero -->
  <section class="un-hero un-appear" style="animation-delay: 0s">
    <div class="un-wrap">
      <span class="un-label">FEEDBACK CENTER</span>
      <h1 class="un-mega">We'd love to hear <span class="hl-em">why.</span></h1>
      <p class="un-sub">
        Your feedback directly shapes what we build next.<br />
        Pick a reason below — everything else is optional.
      </p>
    </div>
  </section>

  <!-- Form -->
  <section class="un-form-section">
    <div class="un-wrap">
      <!-- Step 1: Reason -->
      <div class="un-step un-appear" style="animation-delay: 0.1s">
        <div class="un-step-badge" aria-hidden="true">1</div>
        <div class="un-card glass-panel">
          <h2 class="un-card-title">What made you uninstall?</h2>
          <p class="un-card-hint">Pick the closest reason — it helps us prioritize fixes.</p>
          <div class="un-pills">
            {#each reasons as { label, icon }}
              <button
                type="button"
                class="un-pill glass-panel glass-hover"
                class:active={selectedReason === label}
                aria-pressed={selectedReason === label}
                on:click={() => { selectedReason = label; }}
              >
                <span class="un-pill-icon" aria-hidden="true"><LineIcon name={icon} /></span>
                {label}
                {#if selectedReason === label}
                  <svg
                    class="un-pill-check"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    width="14"
                    height="14"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path
                      fill-rule="evenodd"
                      d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                      clip-rule="evenodd"
                    ></path>
                  </svg>
                {/if}
              </button>
            {/each}
          </div>
        </div>
      </div>

      <!-- Step 2: Details -->
      <div class="un-step un-appear" style="animation-delay: 0.2s">
        <div class="un-step-badge" aria-hidden="true">2</div>
        <div class="un-card glass-panel">
          <div class="un-card-title-row">
            <h2 class="un-card-title">Tell us more</h2>
            <span class="un-optional-tag">Optional</span>
          </div>

          <!-- Reinstall likelihood -->
          <div class="un-field-group">
            <span class="un-field-label">Would you reinstall?</span>
            <div class="un-inline-pills">
              {#each confidenceOptions as { label, icon }}
                <button
                  type="button"
                  class="un-mini-pill glass-panel glass-hover"
                  class:active={confidenceToReinstall === label}
                  on:click={() => { confidenceToReinstall = label; }}
                >
                  <span class="un-mini-icon"><LineIcon name={icon} /></span>
                  {label}
                </button>
              {/each}
            </div>
          </div>

          <!-- Feature usage -->
          <div class="un-field-group">
            <span class="un-field-label">Which features did you use?</span>
            <div class="un-inline-pills">
              {#each featureOptions as { label, icon }}
                <button
                  type="button"
                  class="un-mini-pill glass-panel glass-hover"
                  class:active={selectedFeatures.includes(label)}
                  on:click={() => toggleFeature(label)}
                >
                  <span class="un-mini-icon"><LineIcon name={icon} /></span>
                  {label}
                  {#if selectedFeatures.includes(label)}
                    <svg
                      class="un-mini-check"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      width="12"
                      height="12"
                    >
                      <path
                        fill-rule="evenodd"
                        d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                        clip-rule="evenodd"
                      ></path>
                    </svg>
                  {/if}
                </button>
              {/each}
            </div>
          </div>

          <!-- Notes -->
          <div class="un-field-group">
            <label class="un-field-label" for="un-notes">Anything else on your mind?</label>
            <textarea
              id="un-notes"
              bind:value={notes}
              maxlength="1200"
              placeholder="What happened, when, and what you wish was different…"
            ></textarea>
          </div>

          <!-- Submit -->
          <button
            class="un-submit"
            type="button"
            disabled={submitState === 'sending'}
            use:magnetic={submitState !== 'sending'}
            on:click={submitFeedback}
          >
            {#if submitState === 'sending'}
              <svg
                class="un-spinner"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                width="18"
                height="18"
              >
                <circle
                  cx="12"
                  cy="12"
                  r="10"
                  stroke-dasharray="60"
                  stroke-dashoffset="20"
                ></circle>
              </svg>

              Sending…
            {:else}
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
                <path d="m22 2-7 20-4-9-9-4z"></path>
                <path d="M22 2 11 13"></path>
              </svg>

              Submit feedback
            {/if}
          </button>
        </div>
      </div>

      <!-- Result Message -->
      <!--
        The live region is rendered unconditionally. A region that only appears
        at the moment the message does is not reliably announced by screen
        readers — the assistive tech has to be observing the node before it
        gains content. The visual toast stays conditional inside it.
      -->
      <div aria-live="assertive" aria-atomic="true">
        {#if submitMessage}
          <div class="un-toast" class:ok={submitState === 'done'} class:fail={submitState === 'error'}>
            <span class="un-toast-icon" aria-hidden="true"><LineIcon name={submitState === 'done' ? 'check' : 'alert'} /></span>
            <span>{submitMessage}</span>
          </div>
        {/if}
      </div>
    </div>
  </section>

  <!-- Reinstall CTA -->
  <section class="un-cta-section un-appear" style="animation-delay: 0.3s">
    <div class="un-wrap">
      <div class="un-cta-card">
        <h2 class="un-cta-heading">Come back anytime</h2>
        <p class="un-cta-text">Changed your mind? Reinstall instantly from your browser's store.</p>
        <div class="un-reinstall-row">
          {#each orderedBrowsers as browser}
            {@const isDetected = isDetectedBrowser(browser)}
            <a
              href={STORE_LINKS[browser]}
              target="_blank"
              rel="noopener noreferrer"
              class="un-reinstall-btn glass-panel glass-hover"
              class:detected={isDetected}
              use:magnetic={isDetected}
              on:click={() => trackReinstallClick(browser)}
            >
              <img
                src={resolvePath(`images/${browser}.svg`)}
                alt=""
                class="un-browser-icon"
              />

              {#if isDetected}
                Reinstall for {browserDisplayName(browser)}
              {:else}
                {browserDisplayName(browser)}
              {/if}
            </a>
          {/each}
        </div>
        <div class="un-cta-divider"></div>
        <a class="un-bug-link" href={STORE_LINKS.github + '/issues'} target="_blank" rel="noopener noreferrer">
          <LineIcon name="bug" /> Report a bug instead
        </a>
      </div>
    </div>
  </section>
</div>

<style>
  /* ── Design tokens ───────────────── */
  .un {
    --green: #1a8b55;
    --green-light: #22c55e;
    --green-bg: rgba(26, 139, 85, 0.06);
    --green-border: rgba(26, 139, 85, 0.15);
    --text: #1a1a2e;
    --text-secondary: #64748b;
    --muted: #64748b;
    --surface: rgba(255, 255, 255, 0.65);
    --border-subtle: rgba(226, 232, 240, 0.4);
    --radius: 20px;
    --radius-sm: 14px;
    --wrap: 780px;

    font-family: var(--font-ui), sans-serif;
    color: var(--text);
    overflow: clip;
    position: relative;
    width: 100%;
    min-height: 100%;
    display: flex;
    flex-direction: column;
    flex: 1 0 auto;
    padding-bottom: 0;
  }

  .un-wrap {
    max-width: var(--wrap);
    margin: 0 auto;
    padding: 0 24px;
    width: 100%;
  }

  /* ── Entrance animation ──────────── */
  .un-appear {
    animation: un-rise 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
  }

  /* ── Hero ───────────────────────── */
  .un-hero {
    position: relative; z-index: 2;
    text-align: center;
    padding: 44px 24px 32px;
  }

  .un-label {
    font-size: 12px; font-weight: 700; color: var(--gc-green-dark);
    letter-spacing: 0.1em; text-transform: uppercase;
    display: block; margin-bottom: 14px;
  }

  .un-mega {
    font-size: clamp(32px, 5.5vw, 52px);
    font-weight: 800;
    line-height: 1.12;
    letter-spacing: -0.035em;
    margin: 0 0 18px;
    color: var(--text);
  }

  /* Landing pattern: ink headline, one word in the green gradient. */
  .un-mega :global(.hl-em) {
    background: linear-gradient(135deg, var(--gc-green-dark), var(--green), var(--gc-green-dark));
    background-size: 200% 200%;
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
  }

  .un-sub {
    font-size: 16px; line-height: 1.75; color: var(--text-secondary);
    max-width: 480px; margin: 0 auto;
  }

  /* ── Form Section ──────────────── */
  .un-form-section {
    position: relative; z-index: 2;
    padding: 8px 0 24px;
  }

  /* ── Step container ──────────────── */
  .un-step {
    position: relative;
    margin-bottom: 14px;
  }

  .un-step-badge {
    width: 30px; height: 30px;
    background: var(--gc-green-dark);
    color: #fff;
    font-size: 14px;
    font-weight: 800;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0 auto 14px;
    box-shadow: 0 3px 12px rgba(26, 139, 85, 0.3);
  }

  /* ── Card ──────────────────────── */
  .un-card {
    border-radius: var(--radius);
    padding: 36px 32px;
  }

  .un-card-title-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 6px;
  }

  .un-card-title {
    margin: 0 0 6px;
    font-size: 21px;
    font-weight: 800;
    letter-spacing: -0.02em;
  }

  .un-card-title-row .un-card-title {
    margin-bottom: 0;
  }

  .un-optional-tag {
    font-size: 12px;
    font-weight: 700;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    background: rgba(148, 163, 184, 0.1);
    border-radius: 6px;
    padding: 3px 8px;
  }

  .un-card-hint {
    margin: 0 0 22px;
    font-size: 14px;
    color: var(--text-secondary);
    line-height: 1.6;
  }

  /* ── Reason pills ─────────────── */
  .un-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .un-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    border-radius: 999px;
    padding: 11px 20px;
    color: var(--text-secondary);
    cursor: pointer;
    font-size: 14px;
    font-weight: 600;
    font-family: var(--font-ui), sans-serif;
  }

  .un-pill-icon {
    font-size: 15px;
    line-height: 1;
  }

  .un-pill:hover {
    color: var(--gc-green-dark);
    transform: translateY(-1px);
  }

  .un-pill.active {
    background: var(--gc-green-dark);
    border-color: transparent;
    color: #fff;
    box-shadow: 0 4px 18px rgba(26, 139, 85, 0.28);
    transform: translateY(-1px);
  }

  .un-pill-check {
    flex-shrink: 0;
    margin-left: 2px;
  }

  /* ── Field groups ─────────────── */
  .un-field-group {
    margin-bottom: 20px;
  }

  .un-field-group:last-of-type {
    margin-bottom: 24px;
  }

  .un-field-label {
    display: block;
    font-size: 13px;
    font-weight: 700;
    color: var(--text);
    margin-bottom: 10px;
    letter-spacing: -0.01em;
  }

  /* ── Inline mini pills ─────────── */
  .un-inline-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .un-mini-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border-radius: 999px;
    padding: 8px 16px;
    color: var(--text-secondary);
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    font-family: var(--font-ui), sans-serif;
  }

  .un-mini-icon {
    font-size: 13px;
    line-height: 1;
  }

  .un-mini-pill:hover {
    color: var(--gc-green-dark);
    transform: translateY(-1px);
  }

  .un-mini-pill.active {
    background: var(--gc-green-dark);
    border-color: transparent;
    color: #fff;
    box-shadow: 0 3px 14px rgba(26, 139, 85, 0.22);
    transform: translateY(-1px);
  }

  .un-mini-check {
    flex-shrink: 0;
  }

  /* ── Textarea ──────────────────── */
  .un-field-group textarea {
    width: 100%;
    min-height: 110px;
    resize: vertical;
    border: 1.5px solid var(--glass-border);
    border-radius: var(--radius-sm);
    padding: 14px 16px;
    background: var(--glass-bg);
    color: var(--text);
    font-size: 14px;
    font-family: var(--font-ui), sans-serif;
    line-height: 1.65;
    transition:
      transform 0.45s var(--glass-ease),
      box-shadow 0.45s var(--glass-ease),
      border-color 0.3s ease;
    box-sizing: border-box;
  }

  .un-field-group textarea::placeholder {
    color: var(--muted);
  }

  .un-field-group textarea:focus {
    outline: none;
    border-color: var(--green);
    box-shadow: 0 0 0 3px rgba(26, 139, 85, 0.1);
  }

  /* ── Submit ────────────────────── */
  .un-submit {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    width: 100%;
    padding: 16px 28px;
    background: var(--gc-green-dark);
    color: #fff;
    border: none;
    border-radius: var(--radius-sm);
    font-size: 15px;
    font-weight: 700;
    font-family: var(--font-ui), sans-serif;
    cursor: pointer;
    transition: all 0.25s ease;
    box-shadow: 0 4px 20px rgba(26, 139, 85, 0.25);
  }

  .un-submit:hover {
    background: #0f6636;
    transform: translateY(-2px);
    box-shadow: 0 6px 28px rgba(26, 139, 85, 0.35);
  }

  .un-submit:disabled {
    opacity: 0.6;
    cursor: wait;
    transform: none;
  }

  .un-spinner {
    animation: un-spin 0.8s linear infinite;
  }

  /* ── Toast message ─────────────── */
  .un-toast {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 16px 20px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    font-weight: 600;
    font-size: 14px;
    animation: un-rise 0.3s ease both;
    background: var(--surface);
    margin-top: 16px;
  }

  .un-toast-icon { font-size: 18px; flex-shrink: 0; }

  .un-toast.ok {
    border-color: rgba(26, 139, 85, 0.3);
    color: var(--gc-green-dark);
    background: rgba(26, 139, 85, 0.05);
  }

  .un-toast.fail {
    border-color: rgba(220, 38, 38, 0.3);
    color: #b91c1c;
    background: rgba(220, 38, 38, 0.04);
  }

  /* ── CTA Section ───────────────── */
  .un-cta-section {
    position: relative; z-index: 2;
    padding: 8px 0 20px;
  }

  .un-cta-card {
    text-align: center;
    background: var(--surface);
    border: 1px solid var(--border-subtle);
    border-radius: 24px;
    padding: 44px 36px;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.04);
  }

  .un-cta-heading {
    font-size: clamp(22px, 3vw, 30px);
    font-weight: 800;
    letter-spacing: -0.03em;
    margin: 0 0 10px;
  }

  .un-cta-text {
    font-size: 15px;
    color: var(--text-secondary);
    max-width: 400px;
    margin: 0 auto 24px;
    line-height: 1.7;
  }

  .un-reinstall-row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .un-reinstall-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    text-decoration: none;
    font-size: 14px;
    font-weight: 600;
    color: var(--text-secondary);
    border-radius: var(--radius-sm);
    padding: 12px 22px;
  }

  .un-browser-icon {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
  }

  .un-reinstall-btn:hover {
    color: var(--gc-green-dark);
    transform: translateY(-2px);
  }

  .un-reinstall-btn.detected {
    border-color: transparent;
    background: var(--gc-green-dark);
    color: #fff;
    box-shadow: 0 4px 20px rgba(26, 139, 85, 0.25);
  }

  .un-reinstall-btn.detected:hover {
    background: #0f6636;
    transform: translateY(-2px);
    box-shadow: 0 6px 28px rgba(26, 139, 85, 0.35);
  }

  .un-cta-divider {
    width: 50px;
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(26, 139, 85, 0.18), transparent);
    margin: 22px auto;
  }

  .un-bug-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 14px;
    font-weight: 600;
    color: var(--text-secondary);
    text-decoration: none;
    transition: color 0.2s ease;
  }

  .un-bug-link:hover {
    color: var(--gc-green-dark);
  }

  /* ── Animations ────────────────── */
  @keyframes un-rise {
    from { opacity: 0; transform: translateY(18px); }
    to   { opacity: 1; transform: translateY(0); }
  }

  @keyframes un-spin {
    from { transform: rotate(0deg); }
    to   { transform: rotate(360deg); }
  }

  /* ── Responsive ────────────────── */
  @media (max-width: 680px) {
    .un-hero { padding: 32px 16px 24px; }
    .un-mega { font-size: 30px; }

    .un-card {
      padding: 28px 20px;
      border-radius: 16px;
    }

    .un-pill {
      padding: 10px 16px;
      font-size: 13px;
    }

    .un-cta-card {
      padding: 36px 20px;
      border-radius: 18px;
    }

    .un-reinstall-row {
      flex-direction: column;
      gap: 10px;
    }

    .un-reinstall-btn {
      width: 100%;
      justify-content: center;
    }
  }

  @media (prefers-reduced-transparency: reduce) {
    .un-field-group textarea {
      background: #fcfefd;
      border-color: rgba(226, 232, 240, 0.9);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .un-field-group textarea {
      transition: none;
    }
  }

  /* Tap targets: 44 px on phones and touch screens. */
  @media (max-width: 760px), (pointer: coarse) {
    .un-bug-link { display: inline-flex; align-items: center; min-height: 44px; }
    .un-pill, .un-mini-pill, .un-ghost-btn { min-height: 44px; }
  }

  /* 4.5:1 for small text. */
  .un-label { color: var(--gc-green-dark); }
</style>
