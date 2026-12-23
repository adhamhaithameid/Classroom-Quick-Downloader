// filepath: extension/src/v2/render/button-styles.ts
/**
 * ============================================================================
 * BUTTON STYLES — CSS-Only Hover States for V2
 * ============================================================================
 *
 * This file injects the CSS for V2's download buttons. The big difference
 * from V1 is that ALL visual state changes happen via CSS pseudo-classes
 * and class toggles — no JavaScript on mouseenter/mouseleave.
 *
 * V1 had separate mouseenter/mouseleave handlers on every button that
 * swapped textContent, backgroundImage, and className on every hover.
 * That's dozens of DOM writes per hover event. V2 does zero DOM writes
 * on hover — it's all CSS.
 *
 * The states are (V1 class contract — the QA journeys pin these names):
 * - .cqd-download-btn (default idle)
 * - .cqd-download-btn:hover (hover effect — CSS only!)
 * - .cqd-download-btn.cqd-loading (downloading...)
 * - .cqd-download-btn.cqd-loading:hover (show "Cancel" text — CSS only!)
 * - .cqd-download-btn.cqd-success (downloaded ✓)
 * - .cqd-download-btn.cqd-error (failed ✗)
 * - .cqd-download-btn.cqd-cancelled (cancelled)
 * - .cqd-download-all-btn with cqd-all-success/error/cancel/cancelled
 *
 * Dark mode: .cqd-theme-dark overrides adjust the palette.
 * RTL: all margins use margin-inline-start/end (never left/right).
 *
 * @author Adham — CSS-only hover states = zero JS overhead on every hover
 * @since v4.0.0
 */

// ============================================================================
// STYLE ID — Prevents duplicate injection
// ============================================================================

const V2_STYLE_ID = 'cqd-v2-button-styles';

// ============================================================================
// CSS — The actual styles
// ============================================================================

/**
 * V2 button CSS with CSS-only hover states.
 *
 * Key techniques used:
 * 1. CSS content property for label text (no JS textContent swaps)
 * 2. Background-image transitions for icon changes
 * 3. margin-inline-start/end for automatic RTL support
 * 4. CSS custom properties for easy theming
 */

/** Path data of the button icons (24 x 24). */
const ICONS = {
  arrow: 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z',
  tick: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  alert: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z',
  cross: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  sync: 'M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z',
} as const;

function icon(name: keyof typeof ICONS, color: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='${color}'><path d='${ICONS[name]}'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}")`;
}

const V2_BUTTON_CSS = `
/* ====================================================================
   CQD V2 — Download Button Styles
   CSS-only hover states, dark mode, RTL support
   ==================================================================== */

/* --- CSS Custom Properties (light theme defaults) --- */
:root {
  --cqd-btn-bg: #f0f2f4;
  --cqd-btn-bg-hover: #e6e9ec;
  --cqd-btn-text: #2b3138;
  --cqd-btn-text-hover: #256628;
  --cqd-btn-border: transparent;
  --cqd-btn-border-hover: #cfd4da;
  --cqd-btn-radius: 18px;
  --cqd-btn-font-size: 12px;
  --cqd-btn-padding: 4px 12px;
  --cqd-btn-gap: 6px;
  --cqd-btn-transition: background-color 0.2s ease-out, color 0.2s ease-out, border-color 0.2s ease-out, transform 0.12s ease-out;

  /* State colors */
  --cqd-loading-bg: #edf6ee;
  --cqd-loading-text: #2e7d32;
  --cqd-success-bg: #e6f2e7;
  --cqd-success-text: #1b5e20;
  --cqd-error-bg: #fdecea;
  --cqd-error-text: #b3261e;
  --cqd-cancel-bg: #fdecea;
  --cqd-cancel-text: #b3261e;
}

/* --- Base button --- */
.cqd-download-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--cqd-btn-gap);
  padding: var(--cqd-btn-padding);
  border: 1px solid var(--cqd-btn-border);
  border-radius: var(--cqd-btn-radius);
  background: var(--cqd-btn-bg);
  color: var(--cqd-btn-text);
  font-size: var(--cqd-btn-font-size);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
  transition: var(--cqd-btn-transition);
  position: relative;
  white-space: nowrap;
  margin-inline-start: 4px;
  vertical-align: middle;
  line-height: 1.4;
  outline: none;
}

/* --- Hover (CSS-only! No JS needed!) --- */
.cqd-download-btn:hover {
  background: var(--cqd-btn-bg-hover);
  color: var(--cqd-btn-text-hover);
  border-color: var(--cqd-btn-border-hover);
}

.cqd-download-btn:active {
  transform: scale(0.97);
}

.cqd-download-btn:focus-visible {
  outline: 2px solid #2e7d32;
  outline-offset: 2px;
}

/* --- Icon --- */
.cqd-download-icon {
  display: inline-block;
  width: 16px;
  height: 16px;
  background-size: contain;
  background-repeat: no-repeat;
  background-position: center;
  flex-shrink: 0;
  transition: var(--cqd-btn-transition);
}

/* Default download icon (using inline SVG data URL) */
.cqd-download-icon {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%232b3138'%3E%3Cpath d='M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z'/%3E%3C/svg%3E");
}

.cqd-download-btn:where(:hover) .cqd-download-icon {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23256628'%3E%3Cpath d='M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z'/%3E%3C/svg%3E");
}

/* --- Label --- */
.cqd-label {
  display: inline-block;
}

/* --- Loading state --- */
.cqd-download-btn:is(.cqd-loading, .cqd-trying) {
  background: var(--cqd-loading-bg);
  color: var(--cqd-loading-text);
  cursor: default;
}

.cqd-download-btn:is(.cqd-loading, .cqd-trying) .cqd-download-icon {
  animation: cqd-v2-spin 1s linear infinite;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%232e7d32'%3E%3Cpath d='M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z'/%3E%3C/svg%3E");
}

/* Cancel on hover or keyboard focus during loading: CSS only, no JS. */
.cqd-download-btn:is(.cqd-loading, .cqd-trying):is(:hover, :focus-visible) {
  background: var(--cqd-cancel-bg);
  color: var(--cqd-cancel-text);
}

.cqd-download-btn:is(.cqd-loading, .cqd-trying):is(:hover, :focus-visible) .cqd-label {
  font-size: 0; /* Hide original text */
}

.cqd-download-btn:is(.cqd-loading, .cqd-trying):is(:hover, :focus-visible) .cqd-label::after {
  content: attr(data-cqd-cancel);
  font-size: var(--cqd-btn-font-size);
}

.cqd-download-btn:is(.cqd-loading, .cqd-trying):is(:hover, :focus-visible) .cqd-download-icon {
  animation: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23b3261e'%3E%3Cpath d='M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z'/%3E%3C/svg%3E");
}

/* --- Success state --- */
.cqd-download-btn.cqd-success {
  background: var(--cqd-success-bg);
  color: var(--cqd-success-text);
  cursor: default;
}

.cqd-download-btn.cqd-success .cqd-download-icon {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%231b5e20'%3E%3Cpath d='M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'/%3E%3C/svg%3E");
  animation: none;
}

/* --- Error state --- */
.cqd-download-btn.cqd-error {
  background: var(--cqd-error-bg);
  color: var(--cqd-error-text);
  align-items: flex-start;
  max-width: 260px;
  border-radius: 12px;
  text-align: start;
}

/* The reason wraps inside the button, so it can be read without a hover. */
.cqd-download-btn.cqd-error .cqd-error-detail {
  white-space: normal;
  overflow-wrap: anywhere;
}

.cqd-download-btn.cqd-error .cqd-download-icon {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23b3261e'%3E%3Cpath d='M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z'/%3E%3C/svg%3E");
  animation: none;
}

/* --- Cancelled state --- */
.cqd-download-btn.cqd-cancelled {
  background: var(--cqd-btn-bg);
  color: var(--cqd-btn-text);
  opacity: 0.7;
}

/* --- Download All button (V1 group markup contract) --- */
.cqd-download-all-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  font-size: 13px;
  font-weight: 600;
  border: 1px solid transparent;
  border-radius: 18px;
  background: var(--cqd-btn-bg);
  color: var(--cqd-btn-text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  cursor: pointer;
  user-select: none;
  transition: var(--cqd-btn-transition);
  position: relative;
  white-space: nowrap;
  vertical-align: middle;
  line-height: 1.4;
  outline: none;
  overflow: hidden;
}

.cqd-download-all-btn:focus-visible {
  outline: 2px solid #1a73e8;
  outline-offset: 2px;
}

.cqd-download-all-btn:hover {
  background: var(--cqd-btn-bg-hover);
  color: var(--cqd-btn-text-hover);
}

.cqd-download-all-btn.cqd-in-header {
  margin-inline-end: 4px;
}

.cqd-download-all-icon {
  display: inline-block;
  width: 16px;
  height: 16px;
  background-size: contain;
  background-repeat: no-repeat;
  background-position: center;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%232b3138'%3E%3Cpath d='M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z'/%3E%3C/svg%3E");
  flex-shrink: 0;
}

.cqd-download-all-sub {
  font-weight: 400;
  font-size: 12px;
  opacity: 0.85;
}

/* Group state machine (V1 cqd-all-* contract — qa-02 asserts these) */
.cqd-download-all-btn.cqd-all-success {
  background: var(--cqd-success-bg);
  color: var(--cqd-success-text);
}

.cqd-download-all-btn.cqd-all-success .cqd-download-all-icon {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%231b5e20'%3E%3Cpath d='M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'/%3E%3C/svg%3E");
}

.cqd-download-all-btn.cqd-all-error {
  background: var(--cqd-error-bg);
  color: var(--cqd-error-text);
}

.cqd-download-all-btn.cqd-all-error .cqd-download-all-icon {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23b3261e'%3E%3Cpath d='M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z'/%3E%3C/svg%3E");
}

/* U1: some files failed. Keeps cqd-all-success for the qa-02 contract but
   shows the error look, because the button now offers "Retry failed". */
.cqd-download-all-btn.cqd-all-success.cqd-all-partial {
  background: var(--cqd-error-bg);
  color: var(--cqd-error-text);
}

.cqd-download-all-btn.cqd-all-success.cqd-all-partial .cqd-download-all-icon {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23b3261e'%3E%3Cpath d='M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z'/%3E%3C/svg%3E");
}

.cqd-download-all-btn.cqd-all-cancel,
.cqd-download-all-btn.cqd-all-cancelled {
  background: var(--cqd-cancel-bg);
  color: var(--cqd-cancel-text);
}

.cqd-download-all-btn.cqd-all-cancel .cqd-download-all-icon,
.cqd-download-all-btn.cqd-all-cancelled .cqd-download-all-icon {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23b3261e'%3E%3Cpath d='M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z'/%3E%3C/svg%3E");
}

.cqd-download-btn.cqd-loading {
  cursor: progress;
}

/* --- Spinner animation --- */
.cqd-download-icon.cqd-spinner {
  animation: cqd-v2-spin 1s linear infinite;
  background-image: none;
}

@keyframes cqd-v2-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* ====================================================================
   WATER FILL (Stillwater Phase 4 batch D3)
   The approved liquid loading treatment (prototypes/effects.html A1-A3),
   as CSS-only pseudo-element layers fed by the run machines:
     ::before = the rising fill, ::after = the drifting SVG crest.
   - Single pill: indeterminate slosh (the level moves 18% → 32% → 18% per
     the prototype's 0.8s slosh token) while the file is in flight. It moves
     by translate, not height, so a Download All of 30 files does not lay
     out and repaint 30 buttons on every frame.
   - Download All: the tank — fill height = files done ÷ files total,
     fed by --cqd-progress from the group machine's updateRunUI, busy
     gated by .cqd-all-busy.
   The water exists ONLY under loading/busy classes — terminal states
   (success/error/cancelled) keep today's visuals untouched. Hovering a
   busy control shows the cancel affordance instead of the liquid.
   ==================================================================== */
@keyframes cqd-v2-water-slosh {
  0%, 100% { translate: 0 44%; }
  50% { translate: 0 0; }
}

@keyframes cqd-v2-crest-slosh {
  0%, 100% { translate: 0 0; }
  50% { translate: 0 -4px; }
}

@keyframes cqd-v2-wave-slide {
  from { transform: translateX(0); }
  to { transform: translateX(50%); }
}

/* Content rides above the water layers */
.cqd-download-btn > *,
.cqd-download-all-btn > * {
  position: relative;
  z-index: 2;
}

/* Clip the liquid to the pill (the base rule above stays untouched) */
.cqd-download-btn {
  overflow: hidden;
}

/* --- Single pill: indeterminate slosh while the file is in flight --- */
.cqd-download-btn.cqd-loading::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 0;
  height: 32%;
  background: linear-gradient(180deg, rgba(46, 125, 50, 0.16), rgba(46, 125, 50, 0.34));
  animation: cqd-v2-water-slosh 0.8s ease-in-out infinite;
  pointer-events: none;
}

.cqd-download-btn.cqd-loading::after {
  content: '';
  position: absolute;
  left: -50%;
  width: 200%;
  height: 8px;
  z-index: 1;
  bottom: calc(18% - 4px);
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 15 8' preserveAspectRatio='none'%3E%3Cpath d='M0 5Q3.75 0 7.5 5T15 5V8H0Z' fill='rgba(46,125,50,0.5)'/%3E%3C/svg%3E") repeat-x;
  background-size: 25% 100%;
  animation: cqd-v2-wave-slide 2.2s linear infinite, cqd-v2-crest-slosh 0.8s ease-in-out infinite;
  pointer-events: none;
}

/* --- Download All: the tank — fill height = files done ÷ files total --- */
.cqd-download-all-btn.cqd-all-busy::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 0;
  height: var(--cqd-progress, 0%);
  border-radius: inherit;
  background: linear-gradient(180deg, rgba(46, 125, 50, 0.16), rgba(46, 125, 50, 0.34));
  transition: height 300ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.cqd-download-all-btn.cqd-all-busy::after {
  content: '';
  position: absolute;
  left: -50%;
  width: 200%;
  height: 10px;
  z-index: 1;
  bottom: calc(var(--cqd-progress, 0%) - 5px);
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 15 10' preserveAspectRatio='none'%3E%3Cpath d='M0 6Q3.75 0 7.5 6T15 6V10H0Z' fill='rgba(46,125,50,0.5)'/%3E%3C/svg%3E") repeat-x;
  background-size: 25% 100%;
  animation: cqd-v2-wave-slide 2.6s linear infinite;
  pointer-events: none;
}

/* Hover-to-cancel replaces the liquid with the cancel affordance */
.cqd-download-btn.cqd-loading:is(:hover, :focus-visible)::before,
.cqd-download-btn.cqd-loading:is(:hover, :focus-visible)::after,
.cqd-download-all-btn.cqd-all-cancel::before,
.cqd-download-all-btn.cqd-all-cancel::after {
  opacity: 0;
}

/* Dark theme: the same water in the dark loading hue */
.cqd-download-btn.cqd-theme-dark.cqd-loading::before,
.cqd-download-all-btn.cqd-theme-dark.cqd-all-busy::before {
  background: linear-gradient(180deg, rgba(76, 194, 106, 0.2), rgba(76, 194, 106, 0.38));
}

.cqd-download-btn.cqd-theme-dark.cqd-loading::after {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 15 8' preserveAspectRatio='none'%3E%3Cpath d='M0 5Q3.75 0 7.5 5T15 5V8H0Z' fill='rgba(76,194,106,0.5)'/%3E%3C/svg%3E");
}

.cqd-download-all-btn.cqd-theme-dark.cqd-all-busy::after {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 15 10' preserveAspectRatio='none'%3E%3Cpath d='M0 6Q3.75 0 7.5 6T15 6V10H0Z' fill='rgba(76,194,106,0.5)'/%3E%3C/svg%3E");
}

/* --- Reduced-motion statics (both gates).
   The crest dies and the slosh freezes at its mid level (24%) so a
   loading pill never renders blank; the tank's fill keeps tracking
   --cqd-progress — progress is content, not decoration. The batch-D1
   collapse above does NOT reach these pseudo-elements (the universal
   selectors match elements only), so the water carries its own gates. --- */
@media (prefers-reduced-motion: reduce) {
  .cqd-download-btn.cqd-loading::before,
  .cqd-download-all-btn.cqd-all-busy::before {
    transition-duration: 0.01ms !important;
  }

  .cqd-download-btn.cqd-loading::before {
    animation: none !important;
    height: 24% !important;
  }

  .cqd-download-btn.cqd-loading::after,
  .cqd-download-all-btn.cqd-all-busy::after {
    display: none !important;
  }
}

html.cqd-reduce-motion .cqd-download-btn.cqd-loading::before,
html.cqd-reduce-motion .cqd-download-all-btn.cqd-all-busy::before {
  transition-duration: 0.01ms !important;
}

html.cqd-reduce-motion .cqd-download-btn.cqd-loading::before {
  animation: none !important;
  height: 24% !important;
}

html.cqd-reduce-motion .cqd-download-btn.cqd-loading::after,
html.cqd-reduce-motion .cqd-download-all-btn.cqd-all-busy::after {
  display: none !important;
}

/* END WATER FILL */

/* ====================================================================
   DARK MODE — Overrides via .cqd-theme-dark class
   ==================================================================== */

.cqd-download-btn.cqd-theme-dark,
.cqd-download-all-btn.cqd-theme-dark {
  --cqd-btn-bg: #23282e;
  --cqd-btn-bg-hover: #2c3238;
  --cqd-btn-text: #eef1f4;
  --cqd-btn-text-hover: #4cc26a;
  --cqd-btn-border: transparent;
  --cqd-btn-border-hover: #3a4047;
  --cqd-loading-bg: #16301f;
  --cqd-loading-text: #4cc26a;
  --cqd-success-bg: #16301f;
  --cqd-success-text: #7fdc95;
  --cqd-error-bg: #2e1614;
  --cqd-error-text: #ff8a7a;
  --cqd-cancel-bg: #2e1614;
  --cqd-cancel-text: #ff8a7a;
}

/* :where() keeps these weaker than the state rules above, so a dark button
   still shows its tick, its error sign and its state colours. */
.cqd-download-btn:where(.cqd-theme-dark) .cqd-download-icon,
.cqd-download-all-btn:where(.cqd-theme-dark) .cqd-download-all-icon {
  background-image: ${icon('arrow', '#eef1f4')};
}

.cqd-theme-dark:is(.cqd-success, .cqd-all-success) :is(.cqd-download-icon, .cqd-download-all-icon) {
  background-image: ${icon('tick', '#7fdc95')};
}

.cqd-theme-dark:is(.cqd-error, .cqd-all-error, .cqd-all-partial) :is(.cqd-download-icon, .cqd-download-all-icon) {
  background-image: ${icon('alert', '#ff8a7a')};
}

.cqd-theme-dark:is(.cqd-loading, .cqd-trying) .cqd-download-icon {
  background-image: ${icon('sync', '#4cc26a')};
}

.cqd-theme-dark:is(.cqd-loading, .cqd-trying):is(:hover, :focus-visible) .cqd-download-icon,
.cqd-theme-dark:is(.cqd-all-cancel, .cqd-all-cancelled) .cqd-download-all-icon {
  background-image: ${icon('cross', '#ff8a7a')};
}

/* Error detail line — the V1 contract's failure text carrier */
.cqd-error-detail {
  display: block;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 400;
  font-size: 11px;
  opacity: 0.85;
}

.cqd-download-btn:where(.cqd-theme-dark:hover) .cqd-download-icon {
  background-image: ${icon('arrow', '#4cc26a')};
}

.cqd-download-btn.cqd-theme-dark .cqd-v2-count {
  background: rgba(255, 255, 255, 0.12);
}

/* ====================================================================
   REDUCE MOTION (Phase 4 batch D1)
   Two independent gates, same outcome:
     1. OS-level prefers-reduced-motion — always holds.
     2. In-app setting — the .cqd-reduce-motion class on <html> mirrors
        the flat reducedMotionPreferred key (src/ui/settings/store.ts),
        applied by entrypoints/content/reduce-motion.ts.
   Scoped to CQD's own buttons only — the host page's motion is never
   touched. Durations collapse to ~0; state and progress stay visible.
   ==================================================================== */
@media (prefers-reduced-motion: reduce) {
  .cqd-download-btn,
  .cqd-download-btn *,
  .cqd-download-all-btn,
  .cqd-download-all-btn * {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}

html.cqd-reduce-motion .cqd-download-btn,
html.cqd-reduce-motion .cqd-download-btn *,
html.cqd-reduce-motion .cqd-download-all-btn,
html.cqd-reduce-motion .cqd-download-all-btn * {
  animation-duration: 0.01ms !important;
  animation-iteration-count: 1 !important;
  transition-duration: 0.01ms !important;
}

/* High contrast (Windows forced colors): the page drops our backgrounds,
   so give the buttons a system-color border and focus ring to stay visible. */
@media (forced-colors: active) {
  .cqd-download-btn,
  .cqd-download-all-btn {
    border: 1px solid ButtonText;
  }
  .cqd-download-btn:focus-visible,
  .cqd-download-all-btn:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;

// ============================================================================
// PUBLIC API
// ============================================================================

/** Whether styles have been injected */
let stylesInjected = false;

/**
 * Inject V2 button styles into the document.
 *
 * Safe to call multiple times — only injects once.
 * The style element is given an ID so we can find and remove it on cleanup.
 */
export function injectV2Styles(): void {
  if (stylesInjected) return;
  if (typeof document === 'undefined') return;

  // Check if already injected (e.g., by another engine instance)
  if (document.getElementById(V2_STYLE_ID)) {
    stylesInjected = true;
    return;
  }

  const style = document.createElement('style');
  style.id = V2_STYLE_ID;
  style.textContent = V2_BUTTON_CSS;

  // Insert at start of <head> so it can be overridden by user stylesheets
  const head = document.head || document.documentElement;
  head.insertBefore(style, head.firstChild);

  stylesInjected = true;
}

/**
 * Remove V2 button styles from the document.
 * Called on engine destroy/cleanup.
 */
export function removeV2Styles(): void {
  const existing = document.getElementById(V2_STYLE_ID);
  if (existing) {
    existing.remove();
  }
  stylesInjected = false;
}

/**
 * Check if V2 styles are currently injected.
 */
export function areV2StylesInjected(): boolean {
  return stylesInjected;
}
