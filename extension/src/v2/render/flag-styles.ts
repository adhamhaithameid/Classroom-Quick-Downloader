// filepath: extension/src/v2/render/flag-styles.ts
/**
 * ============================================================================
 * FLAG STYLES — CSS-Only Badges for V2 Flag Detection
 * ============================================================================
 *
 * V1 had badge styles scattered across:
 * - content/styles.ts (comment overlay + edited overlay)
 * - both-badge.ts (combined badge inline styles)
 * Each used manual DOM style manipulation on hover.
 *
 * V2 uses a single <style> element with CSS-only hover effects.
 * Same pattern as button-styles.ts — inject once, remove on cleanup.
 *
 * Badge types (V1 markup contract — the QA journeys pin these classes):
 * - .cqd-flag.cqd-comment-badge (purple) — comment count pill
 * - .cqd-flag.cqd-edited-badge (teal) — edited pill + overlay frame
 * - .cqd-overlay-container.cqd-both holding .cqd-flag.cqd-both-badge
 *
 * All badges use CSS-only hover expansion (max-width transition)
 * and CSS-only dark mode via .cqd-theme-dark class.
 *
 * @author Adham — CSS-only = zero JS overhead on hover
 * @since v4.0.0
 */

import { FLAG_BADGE_CSS } from '../../ui/flag-badge-css';

// ============================================================================
// STYLE ID — Prevents duplicate injection
// ============================================================================

const V2_FLAG_STYLE_ID = 'cqd-v2-flag-styles';

// ============================================================================
// CSS — Flag badge styles
// ============================================================================

const V2_FLAG_CSS = `
/* ====================================================================
   CQD V2 — Flag Badge Styles (V1 .cqd-flag markup contract, z57 S4)
   The badges come from src/ui/flag-badge-css.ts; this adds the frames.
   ==================================================================== */

:root {
  --cqd-color-comment: #9B00FF;
  --cqd-color-edited: #007F8D;
  --cqd-color-both: #FF4036;
}

body.cqd-theme-dark {
  --cqd-color-comment: #9B00FF;
  --cqd-color-edited: #00D6EE;
}

${FLAG_BADGE_CSS}
/* --- Overlay frame (ring and glow around the post) --- */
.cqd-overlay-container {
  --cqd-frame: var(--cqd-color-comment);
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 10;
  box-sizing: border-box;
  border-radius: var(--cqd-overlay-radius, 16px);
  overflow: visible !important;
  box-shadow: inset 0 0 0 2px var(--cqd-frame), 0 0 12px color-mix(in srgb, var(--cqd-frame) 50%, transparent);
}
.cqd-overlay-container.cqd-edited { --cqd-frame: var(--cqd-color-edited); }
.cqd-overlay-container.cqd-both { --cqd-frame: var(--cqd-color-both); }

/* A click on the badge sends one ring outward. */
.cqd-overlay-container.cqd-pulse { animation: cqd-flag-pulse 0.9s ease-out; }
@keyframes cqd-flag-pulse {
  0% { box-shadow: inset 0 0 0 2px var(--cqd-frame), 0 0 0 0 color-mix(in srgb, var(--cqd-frame) 60%, transparent); }
  70% { box-shadow: inset 0 0 0 2px var(--cqd-frame), 0 0 0 14px transparent; }
}

/* --- Dark theme (badges carry .cqd-theme-dark) --- */
.cqd-flag.cqd-theme-dark {
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.6);
}
/* White on the bright teal is too weak. */
.cqd-edited-badge.cqd-theme-dark { color: #00363D; }

/* ====================================================================
   REDUCE MOTION (Phase 4 batch D1)
   Two independent gates, same outcome:
     1. OS-level prefers-reduced-motion — always holds.
     2. In-app setting — the .cqd-reduce-motion class on <html> mirrors
        the flat reducedMotionPreferred key (src/ui/settings/store.ts),
        applied by entrypoints/content/reduce-motion.ts.
   Scoped to CQD's own badges only — the host page's motion is never
   touched. Durations collapse to ~0; the badges keep their final look.
   ==================================================================== */
@media (prefers-reduced-motion: reduce) {
  .cqd-flag,
  .cqd-flag *,
  .cqd-both-badge,
  .cqd-both-badge *,
  .cqd-overlay-container {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}

html.cqd-reduce-motion .cqd-flag,
html.cqd-reduce-motion .cqd-flag *,
html.cqd-reduce-motion .cqd-both-badge,
html.cqd-reduce-motion .cqd-both-badge *,
html.cqd-reduce-motion .cqd-overlay-container {
  animation-duration: 0.01ms !important;
  animation-iteration-count: 1 !important;
  transition-duration: 0.01ms !important;
}

/* High contrast (Windows forced colors): keep the badges and the edited
   frame visible with system colors once our backgrounds are dropped. */
@media (forced-colors: active) {
  .cqd-flag,
  .cqd-both-badge {
    border: 1px solid CanvasText;
  }
  .cqd-overlay-container {
    outline: 2px solid CanvasText;
  }
}
`;

// ============================================================================
// PUBLIC API
// ============================================================================

let stylesInjected = false;

/**
 * Inject V2 flag badge styles into the document.
 * Safe to call multiple times — only injects once.
 */
export function injectFlagStyles(): void {
  if (stylesInjected) return;
  if (typeof document === 'undefined') return;

  if (document.getElementById(V2_FLAG_STYLE_ID)) {
    stylesInjected = true;
    return;
  }

  const style = document.createElement('style');
  style.id = V2_FLAG_STYLE_ID;
  style.textContent = V2_FLAG_CSS;

  const head = document.head || document.documentElement;
  head.insertBefore(style, head.firstChild);

  stylesInjected = true;
}

/**
 * Remove V2 flag badge styles from the document.
 * Called on engine destroy/cleanup.
 */
export function removeFlagStyles(): void {
  const existing = document.getElementById(V2_FLAG_STYLE_ID);
  if (existing) {
    existing.remove();
  }
  stylesInjected = false;
}

/**
 * Check if V2 flag styles are currently injected.
 */
export function areFlagStylesInjected(): boolean {
  return stylesInjected;
}
