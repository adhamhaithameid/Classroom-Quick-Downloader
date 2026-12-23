// filepath: entrypoints/content/styles.ts
/**
 * The V1 page sheet: flag badges, post overlays, and the room that Classroom's
 * cards need for them. Download buttons are not styled here: every engine
 * uses src/ui/download-button/sheet.ts.
 */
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

    /* ===============================
     * 3. HOVER INTELLIGENCE (Expanding Badges)
     * =============================== */
    
    /* Base class for all expanding flags (Comment & Edited pills) */
    .cqd-flag {
      position: absolute;
      top: 7px;
      z-index: 9999;
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      height: 30px;
      width: 30px;
      border-radius: 9999px;
      border: none;
      cursor: pointer;
      overflow: hidden;
      padding: 0;
      transition: 
        height var(--cqd-transition),
        border-radius var(--cqd-transition),
        box-shadow var(--cqd-transition);
      white-space: nowrap;
    }

    .cqd-flag:hover {
      height: 60px;
      border-radius: 15px;
      z-index: 10000;
    }

    /* Icon stays FIXED - does NOT move on hover */
    .cqd-flag-icon {
      flex-shrink: 0;
      width: 30px;
      height: 30px;
      display: flex;
      align-items: center;
      justify-content: center;
      /* NO transform transition - icon is static */
    }

    /* Text span hidden by default - expands like download button */
    .cqd-flag-text {
      opacity: 0;
      max-height: 0;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 13px;
      font-weight: 600;
      margin-top: 0;
      text-align: center;
      transition: 
        opacity var(--cqd-transition), 
        max-height var(--cqd-transition);
    }

    /* Expand text on hover - smooth fade like download button */
    .cqd-flag:hover .cqd-flag-text {
      opacity: 1;
      max-height: 20px;
    }

    .cqd-comment-badge {
      /* inherit from .cqd-flag via class list, just add colors */
      background-color: var(--cqd-color-comment);
      color: #ffffff;
      /* Positioning handled by JS direction or body[data-cqd-dir] */
    }

    /* === EXPAND HOVER COMMENTED OUT ===
    .cqd-comment-badge:hover {
      height: 50px;
      border-radius: 20px;
      padding-bottom: 8px;
      z-index: 10000;
    }
    === END EXPAND HOVER === */

    body[data-cqd-dir="ltr"] .cqd-comment-badge {
      left: 0;
      transform: translateX(-50%);
    }

    body[data-cqd-dir="rtl"] .cqd-comment-badge {
      right: 0;
      transform: translateX(50%);
    }

    .cqd-badge-icon {
      /* Now using .cqd-flag-icon structure */
      width: 18px;
      height: 18px;
      background-size: contain;
      background-repeat: no-repeat;
      background-position: center;
      filter: brightness(0) invert(1);
    }

    .cqd-badge-label {
      /* Deprecated. Using .cqd-flag-text */
      display: none; 
    }

    /* === NUMBER HOVER ANIMATION COMMENTED OUT - Uncomment to restore ===
    .cqd-comment-badge:hover .cqd-badge-label {
      opacity: 1;
      transform: translateY(0);
      max-height: 20px;
    }
    === END NUMBER HOVER ANIMATION === */

    .cqd-edited-badge {
      /* Inherit .cqd-flag */
      background-color: var(--cqd-color-edited);
      color: #ffffff;
      left: 0;
      transform: translateX(-50%);
    }

    body[data-cqd-dir="rtl"] .cqd-edited-badge {
      right: 0;
      transform: translateX(50%);
    }

    body[data-cqd-dir="ltr"] .cqd-edited-badge {
      left: 0;
      transform: translateX(-50%);
    }

    .cqd-edited-icon {
      flex-shrink: 0;
      width: 30px;
      height: 30px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .cqd-edited-icon svg {
      width: 18px;
      height: 18px;
      stroke: currentColor;
    }

    /* === NUMBER HOVER ANIMATION COMMENTED OUT - Uncomment to restore ===
    .cqd-edited-badge:hover {
      height: 50px;
      border-radius: 20px;
      padding-bottom: 8px;
      z-index: 10000;
    }
    === END NUMBER HOVER ANIMATION === */

    .cqd-edited-content {
      /* Deprecated. Using .cqd-flag-text */
      display: none;
    }

    /* === NUMBER HOVER ANIMATION COMMENTED OUT - Uncomment to restore ===
    .cqd-edited-badge:hover .cqd-edited-content {
      opacity: 1;
      transform: translateY(0);
      max-height: 20px;
    }
    === END NUMBER HOVER ANIMATION === */

    .cqd-diff-val {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-weight: 600;
      font-size: 13px;
    }

    .cqd-both-badge {
      /* BOTH badge: VERTICAL layout - icons stacked, numbers appear under each on hover */
      position: absolute;
      top: 7px;
      z-index: 9999;
      display: flex;
      flex-direction: column; /* VERTICAL layout for icons */
      align-items: center;
      justify-content: flex-start;
      
      /* Base size (collapsed) - tall enough for stacked icons */
      width: 30px;
      height: 60px; /* Fits: icon + plus + icon */
      
      background-color: #FF4036;
      color: #ffffff;
      border-radius: 15px;
      border: none;
      cursor: pointer;
      overflow: hidden;
      padding-top: 5px; /* Minimal padding to maximize space */
      padding-bottom: 10px; /* Minimal padding to maximize space */
      transition: 
        height var(--cqd-transition),
        border-radius var(--cqd-transition),
        box-shadow var(--cqd-transition);
      gap: 0;
    }

    .cqd-both-badge:hover {
      height: 100px; /* Expand to show numbers under each icon */
      border-radius: 15px;
      z-index: 10000;
    }

    /* Each section contains icon + number (stacked vertically) */
    .cqd-both-section {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
    }

    /* Plus sign between icons */
    .cqd-both-plus {
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      font-weight: 600;
      opacity: 0.8;
      padding: 2px 0;
    }
    
    /* Values hidden by default - appear on hover */
    .cqd-both-value {
      opacity: 0;
      max-height: 0;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 12px;
      font-weight: 600;
      text-align: center;
      white-space: nowrap;
      transition: 
        opacity var(--cqd-transition), 
        max-height var(--cqd-transition);
    }

    .cqd-both-badge:hover .cqd-both-value {
      opacity: 1;
      max-height: 20px;
    }

    body[data-cqd-dir="ltr"] .cqd-both-badge {
      left: 0;
      transform: translateX(-50%);
    }

    body[data-cqd-dir="rtl"] .cqd-both-badge {
      right: 0;
      transform: translateX(50%);
    }

    .cqd-both-section {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }

    .cqd-both-icon {
      flex-shrink: 0;
      width: 30px;
      height: 24px; /* Reduced to fit in 60px total height */
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .cqd-both-icon-edited svg {
      width: 18px;
      height: 18px;
      stroke: currentColor;
    }

    .cqd-both-plus {
      font-size: 13px;
      font-weight: 600;
      line-height: 1;
      margin: 1px 0; /* Compact spacing */
      height: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .cqd-both-value,
    .cqd-both-divider {
      opacity: 0;
      max-height: 0;
      margin-top: 0;
      overflow: hidden;
      transition:
        opacity 0.15s ease 0.05s,
        max-height 0.15s ease 0.05s,
        margin-top 0.15s ease 0.05s;
    }

    .cqd-both-value {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 11px;
      font-weight: 600;
      text-align: center;
    }

    /* === NUMBER HOVER ANIMATION COMMENTED OUT - Uncomment to restore ===
    .cqd-both-badge:hover {
      height: 120px;
      border-radius: 20px;
    }

    .cqd-both-badge:hover .cqd-both-value {
      opacity: 1;
      max-height: 20px;
      margin-top: 2px;
    }

    .cqd-both-badge:hover .cqd-both-divider {
      opacity: 1;
      max-height: 4px;
      margin-top: 2px;
    }
    === END NUMBER HOVER ANIMATION === */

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

    /* Classwork tab: flag badges positioning */
    li[data-stream-item-id] .cqd-flag,
    li[data-stream-item-id] .cqd-comment-badge,
    li[data-stream-item-id] .cqd-edited-badge,
    li[data-stream-item-id] .cqd-both-badge {
      z-index: 9999;
    }
${FLAG_SHEET}
  `.trim();
  (document.head || document.documentElement).appendChild(style);
}
