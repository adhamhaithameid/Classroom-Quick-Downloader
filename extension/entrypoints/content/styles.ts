// filepath: entrypoints/content/styles.ts
/**
 * The V1 page sheet: flag badges, post overlays, and the room that Classroom's
 * cards need for them. Download buttons are not styled here: every engine
 * uses src/ui/download-button/sheet.ts.
 */
import { FLAG_BADGE_CSS } from '../../src/ui/flag-badge-css';
import { installReduceMotion } from './reduce-motion';

const STYLE_ID = 'cqd-style';

const FLAG_SHEET = `
    /* ===============================
     * 2. COMMENTS & EDITED (Overlay)
     * =============================== */
    .cqd-overlay-container {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      pointer-events: none;
      z-index: 10;
      box-sizing: border-box;
      /* Default squircle border-radius - 16px like Google's Material Design */
      /* Use inherit when parent has border-radius, fallback to 16px */
      border-radius: var(--cqd-overlay-radius, 16px);
      overflow: visible !important; /* Allow pulse to go outside */
      box-shadow:
        inset 0 0 0 2px var(--cqd-color-comment),
        0 0 12px rgba(99, 102, 241, 0.5);
    }

    /* EDITED OVERLAY (Green/Teal) */
    .cqd-overlay-container.cqd-edited {
      box-shadow:
        inset 0 0 0 2px var(--cqd-color-edited),
        0 0 12px rgba(0, 214, 238, 0.50);
    }

    /* BOTH OVERLAY (Red) - Direct Class */
    .cqd-overlay-container.cqd-both {
      box-shadow:
        inset 0 0 0 2px #FF4036,
        0 0 12px rgba(255, 64, 54, 0.70);
    }

    /* PERMANENT BOLD styling (always applied to marked elements) */
    .cqd-permanent-bold-comment,
    .cqd-permanent-bold-edited {
      font-weight: 600 !important;
      transition: color 0.3s ease, text-shadow 0.3s ease;
    }

    /* COLOR highlight classes (applied on click, temporary) */
    .cqd-color-comment {
      color: var(--cqd-color-comment) !important;
      text-shadow: 0 0 8px rgba(155, 0, 255, 0.4);
    }
    .cqd-color-edited {
      color: var(--cqd-color-edited) !important;
      text-shadow: 0 0 8px rgba(0, 214, 238, 0.4);
    }
    /* Special class for "Both" - applies Red to everything */
    .cqd-color-both {
      color: #FF4036 !important;
      text-shadow: 0 0 8px rgba(255, 64, 54, 0.4);
    }

    /* Inner element pulse (NO SCALE, just color/shadow transition) */
    /* BOTH OVERLAY (Red) - Direct Class */
    .cqd-overlay-container.cqd-both {
      box-shadow:
        inset 0 0 0 2px #FF4036,
        0 0 12px rgba(255, 64, 54, 0.70);
    }

    /* Inner element pulse (NO SCALE, just color/shadow transition) */
    .cqd-inner-pulse {
      /* No animation needed, transition handles color/shadow */
    }

    /* ===============================
     * PULSE ANIMATIONS (Shadow fades out, pulse ripples, shadow fades back)
     * =============================== */
    @keyframes cqd-pulse-comment-anim {
      0% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-comment),
          0 0 12px rgba(99, 102, 241, 0.5);
      }
      15% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-comment),
          0 0 0 0 rgba(155, 0, 255, 0.6);
      }
      50% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-comment),
          0 0 0 14px rgba(155, 0, 255, 0);
      }
      85% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-comment),
          0 0 0 0 rgba(155, 0, 255, 0);
      }
      100% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-comment),
          0 0 12px rgba(99, 102, 241, 0.5);
      }
    }

    @keyframes cqd-pulse-edited-anim {
      0% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-edited),
          0 0 12px rgba(0, 214, 238, 0.3);
      }
      15% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-edited),
          0 0 0 0 rgba(0, 214, 238, 0.6);
      }
      50% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-edited),
          0 0 0 14px rgba(0, 214, 238, 0);
      }
      85% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-edited),
          0 0 0 0 rgba(0, 214, 238, 0);
      }
      100% {
        box-shadow: 
          inset 0 0 0 2px var(--cqd-color-edited),
          0 0 12px rgba(0, 214, 238, 0.3);
      }
    }

    @keyframes cqd-pulse-both-anim {
      0% {
        box-shadow: 
          inset 0 0 0 2px #FF4036,
          0 0 12px rgba(255, 64, 54, 0.7);
      }
      15% {
        box-shadow: 
          inset 0 0 0 2px #FF4036,
          0 0 0 0 rgba(255, 64, 54, 0.6);
      }
      50% {
        box-shadow: 
          inset 0 0 0 2px #FF4036,
          0 0 0 14px rgba(255, 64, 54, 0);
      }
      85% {
        box-shadow: 
          inset 0 0 0 2px #FF4036,
          0 0 0 0 rgba(255, 64, 54, 0);
      }
      100% {
        box-shadow: 
          inset 0 0 0 2px #FF4036,
          0 0 12px rgba(255, 64, 54, 0.7);
      }
    }

    /* Pulse trigger classes - apply animation when class is added */
    .cqd-overlay-container.cqd-pulse-comment {
      animation: cqd-pulse-comment-anim 1.5s ease-out forwards;
    }
    .cqd-overlay-container.cqd-pulse-edited {
      animation: cqd-pulse-edited-anim 1.5s ease-out forwards;
    }
    .cqd-overlay-container.cqd-pulse-both {
      animation: cqd-pulse-both-anim 1.5s ease-out forwards;
    }

    ${FLAG_BADGE_CSS}

    /* Less motion: the OS setting, or the switch in the popup. */
    @media (prefers-reduced-motion: reduce) {
      :is(.cqd-flag, .cqd-flag *, .cqd-both-badge, .cqd-both-badge *, .cqd-overlay-container, .cqd-permanent-bold-comment, .cqd-permanent-bold-edited) {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
      }
    }
    html.cqd-reduce-motion :is(.cqd-flag, .cqd-flag *, .cqd-both-badge, .cqd-both-badge *, .cqd-overlay-container, .cqd-permanent-bold-comment, .cqd-permanent-bold-edited) {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }`;

export function injectStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;

  // Any surface that injects CQD styles also installs the in-app reduce-motion
  // mirror (idempotent: module-level guard).
  installReduceMotion();

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    :root {
      --cqd-transition: 120ms cubic-bezier(0.2, 0, 0, 1);
      --cqd-color-comment: #9B00FF;
      --cqd-color-edited: #007F8D;
      --cqd-shadow-base: 0 0px 10px rgba(15, 23, 42, 0.22);
      --cqd-shadow-hover: 0 10px 24px rgba(15, 23, 42, 0.30);
    }

    .cqd-theme-dark {
      --cqd-color-edited: #00D6EE;
    }

    div[data-stream-item-id] {
      overflow: visible !important;
      contain: none !important;
      z-index: 1;
    }

    /* Classwork tab: li elements with data-stream-item-id */
    li[data-stream-item-id] {
      overflow: visible !important;
      contain: none !important;
      position: relative;
      z-index: 1;
    }

    /* Classwork tab: ensure header row has proper flex display for button placement */
    li[data-stream-item-id] .jWCzBe.gmNu1d {
      display: flex !important;
      flex-wrap: wrap !important;
      align-items: center !important;
    }

    /* Classwork tab: button styling within header */
    li[data-stream-item-id] .cqd-download-all-btn {
      margin-inline-end: 8px;
    }

${FLAG_SHEET}
  `.trim();
  (document.head || document.documentElement).appendChild(style);
}
