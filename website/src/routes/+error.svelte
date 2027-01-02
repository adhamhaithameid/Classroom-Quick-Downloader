<script lang="ts">
  import LineIcon from '#lib/components/LineIcon.svelte';
  import { resolvePath } from '#lib/navigation/resolvePath.ts';
  import { resolve } from '$app/paths';
  import SeoMeta from '#lib/components/SeoMeta.svelte';
  import { magnetic } from '#lib/actions/magnetic.ts';

  // kit 3: +error receives { error: App.Error } (error.status is always set).
  export let error: App.Error;
  $: statusCode = error.status;
  $: errorTitle = statusCode === 404 ? 'Page not found' : statusCode === 403 ? 'Access restricted' : 'Something went wrong';
  $: errorDescription = (() => {
    if (statusCode === 404) {
      return "The page you're looking for doesn't exist or has been moved.";
    }
    if (statusCode === 403) {
      return "You don't have permission to access this page right now.";
    }
    return error?.message ?? 'An unexpected error occurred.';
  })();
  $: hintText =
    statusCode === 403
      ? 'If you think this is a mistake, refresh and try again later.'
      : 'Try checking the URL for typos, or use the navigation above.';
</script>

<!-- kit 3: status/error arrive as props (ErrorProps), no store needed. -->

<SeoMeta
  title={`${statusCode} — Classroom Quick Downloader`}
  description="Error page for Classroom Quick Downloader."
  path="/404"
  noindex={true}
/>

<div class="err">
  <section class="err-hero">
    <div class="err-wrap">
      <div class="err-glitch-code" aria-hidden="true">{statusCode}</div>
      <h1 class="err-mega">{errorTitle}</h1>
      <p class="err-sub">{errorDescription}</p>

      <div class="err-actions">
        <a
          class="err-btn err-btn-primary"
          href={resolvePath('')}
          use:magnetic
        >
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
            <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
            <polyline points="9 22 9 12 15 12 15 22"></polyline>
          </svg>

          Go home
        </a>

        <a
          class="err-btn err-btn-secondary"
          href={resolvePath('faq')}
        >Browse FAQ</a>
      </div>

      <div class="err-hint"><span class="err-hint-icon"><LineIcon name="bulb" /></span> {hintText}</div>
    </div>
  </section>
</div>

<style>
  /* ── Base ──────────────────────────── */
  .err {
    --green: #1a8b55;
    --green-light: #22c55e;
    --text: #1a1a2e;
    --text-secondary: #64748b;
    --muted: #64748b;
    --border-subtle: rgba(226, 232, 240, 0.35);
    font-family: var(--font-ui, 'Avenir Next'), sans-serif;
    color: var(--text);
    overflow: clip;
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 100%;
    display: flex;
    flex-direction: column;
    flex: 1 0 auto;
    justify-content: center;
    align-items: center;
  }

  .err-wrap { max-width: 680px; margin: 0 auto; padding: 0 24px; }

  /* ── Hero ───────────────────────── */
  .err-hero {
    position: relative; z-index: 2;
    text-align: center;
    padding: 80px 24px 60px;
  }

  .err-glitch-code {
    font-size: clamp(100px, 18vw, 200px);
    font-weight: 800;
    line-height: 1;
    letter-spacing: -0.04em;
    background: linear-gradient(135deg, rgba(26,139,85,0.12), rgba(34,197,94,0.08));
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
    margin-bottom: -10px;
    user-select: none;
  }

  .err-mega {
    font-size: clamp(28px, 4vw, 48px);
    font-weight: 800;
    line-height: 1.15;
    letter-spacing: -0.03em;
    margin: 0 0 16px;
    padding-bottom: 0.1em;
    background: linear-gradient(135deg, var(--gc-green-dark), var(--green), var(--gc-green-dark));
    background-size: 200% 200%;
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
  }

  .err-sub {
    font-size: 17px; line-height: 1.7;
    color: var(--text); opacity: 0.65;
    max-width: 480px; margin: 0 auto 32px;
  }

  /* ── Actions ────────────────────── */
  .err-actions {
    display: flex; gap: 14px; justify-content: center; flex-wrap: wrap;
    margin-bottom: 40px;
  }

  .err-btn {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 14px 28px; font-size: 15px; font-weight: 700;
    border-radius: 14px; text-decoration: none;
    transition: all 0.25s ease;
  }

  .err-btn-primary {
    background: linear-gradient(135deg, #137a47, #15803d);
    color: #fff;
    box-shadow: 0 4px 20px rgba(26,139,85,0.35), 0 0 40px rgba(26,139,85,0.15);
  }
  .err-btn-primary:hover {
    transform: translateY(-2px);
    box-shadow: 0 6px 28px rgba(26,139,85,0.45), 0 0 60px rgba(26,139,85,0.2);
  }

  .err-btn-secondary {
    background: rgba(255,255,255,0.55);
    color: var(--text);
    border: 1.5px solid var(--border-subtle);
  }
  .err-btn-secondary:hover {
    border-color: rgba(26,139,85,0.25);
    color: var(--gc-green-dark);
    transform: translateY(-2px);
    box-shadow: 0 8px 24px rgba(0,0,0,0.05);
  }

  /* ── Hint ────────────────────────── */
  .err-hint {
    display: inline-flex; align-items: center; gap: 8px;
    font-size: 14px; color: var(--muted); font-weight: 500;
    padding: 10px 20px;
    border-radius: 999px;
    background: rgba(255,255,255,0.5);
    border: 1px solid var(--border-subtle);
  }

  .err-hint-icon { font-size: 16px; }

  /* ── Responsive ────────────────── */
  @media (max-width: 600px) {
    .err-hero { padding: 48px 16px 40px; }
    .err-actions { flex-direction: column; align-items: center; }
    .err-glitch-code { margin-bottom: -16px; }
  }
</style>
