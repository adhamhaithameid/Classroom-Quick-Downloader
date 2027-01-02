// filepath: extension/src/ui/download-button/sheet.ts
/**
 * DOWNLOAD BUTTON SHEET: the only stylesheet for download buttons.
 *
 * This is the look and the motion of v1.5.5 (March 2026), which the owner chose
 * on 2026-12-23: a blue circle on the file that opens to its word, a spinner
 * while it works, orange to cancel, green when saved, red when it failed. Keep
 * its sizes, colours and timing. What differs from v1.5.5, and why:
 *   - "Trying…" is orange, not yellow: white on yellow could not be read;
 *   - "Error" is always visible, not only on hover;
 *   - on a small card a button never grows past the card, which cut it off;
 *   - the group button shows its spinner and its count while it works. v1.5.5
 *     had the rules for both, but its Cancel state had switched them off.
 *
 * Since 2027-01: colors have a light and a dark value, each one readable, the
 * icons are Lucide, and a post button is an outline (three levels).
 *
 * The state is `data-state` (button.ts). Nothing else selects a look.
 */

import { ARROW_ICON, CHECK_ICON, CROSS_ICON } from './icons';

export const BUTTON_SHEET_ID = 'cqd-button-sheet';

const BUSY = ':is([data-state="loading"], [data-state="trying"])';
/** Pointed at, or reached by keyboard. */
const USED = ':is(:hover, :focus-visible)';
/** Working, pointed at, and past the double-click window: a click cancels. */
const CANCEL = `[data-cqd-cancelable]${USED}`;
const GROUP = ':is([data-cqd-scope="post"], [data-cqd-scope="class"])';

export const BUTTON_SHEET = `
.cqd-btn {
  --cqd-t: 120ms cubic-bezier(0.2, 0, 0, 1);
  --cqd-blue: #005DD7;
  --cqd-blue-glow: rgba(0, 93, 215, 0.40);
  --cqd-blue-glow-strong: rgba(0, 93, 215, 0.70);
  --cqd-green: #007A2E;
  --cqd-green-glow: rgba(0, 122, 46, 0.40);
  --cqd-green-glow-strong: rgba(0, 122, 46, 0.70);
  --cqd-red: #CF2A1E;
  --cqd-red-glow: rgba(207, 42, 30, 0.40);
  --cqd-red-glow-strong: rgba(207, 42, 30, 0.70);
  --cqd-orange: #B34700;
  --cqd-orange-glow: rgba(179, 71, 0, 0.40);
  --cqd-orange-glow-strong: rgba(179, 71, 0, 0.70);
  /* The words and icons on a colored button. */
  --cqd-ink: #FFFFFF;
  /* Blue words and rings on the page: post outline and focus. */
  --cqd-blue-text: #0B57D0;
  --cqd-blue-edge: #3F73D8;

  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  margin: 0;
  border: none;
  border-radius: 9999px;
  background-color: var(--cqd-blue);
  color: var(--cqd-ink);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: normal;
  letter-spacing: normal;
  text-transform: none;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
  user-select: none;
}

/* Dark page: bright colors with dark words, so they stay green, orange and red. */
.cqd-btn.cqd-theme-dark {
  --cqd-blue: #5C9DFF;
  --cqd-blue-glow: rgba(92, 157, 255, 0.40);
  --cqd-blue-glow-strong: rgba(92, 157, 255, 0.70);
  --cqd-green: #07DA3F;
  --cqd-green-glow: rgba(7, 218, 63, 0.40);
  --cqd-green-glow-strong: rgba(7, 218, 63, 0.70);
  --cqd-red: #FF6B61;
  --cqd-red-glow: rgba(255, 107, 97, 0.40);
  --cqd-red-glow-strong: rgba(255, 107, 97, 0.70);
  --cqd-orange: #FF9142;
  --cqd-orange-glow: rgba(255, 145, 66, 0.40);
  --cqd-orange-glow-strong: rgba(255, 145, 66, 0.70);
  --cqd-ink: #06101F;
  --cqd-blue-text: #A8C7FA;
  --cqd-blue-edge: #5F93EA;
}

.cqd-btn:focus-visible {
  outline: 2px solid var(--cqd-blue-text) !important;
  outline-offset: 2px;
}

.cqd-btn .cqd-icon-wrapper {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.cqd-btn :is(.cqd-download-icon, .cqd-download-all-icon) {
  display: block;
  box-sizing: content-box;
  flex-shrink: 0;
  background-color: currentColor;
  -webkit-mask: ${ARROW_ICON} center / contain no-repeat;
  mask: ${ARROW_ICON} center / contain no-repeat;
}

.cqd-btn${BUSY} :is(.cqd-download-icon, .cqd-download-all-icon) {
  width: 16px;
  height: 16px;
  border: 3px solid color-mix(in srgb, currentColor 25%, transparent);
  border-top-color: currentColor;
  border-radius: 9999px;
  background: none;
  -webkit-mask: none;
  mask: none;
  animation: cqd-spin 0.65s linear infinite;
}

@keyframes cqd-spin { to { transform: rotate(360deg); } }

/* ===== One file: the circle that opens ===== */

.cqd-btn[data-cqd-scope="file"] {
  position: relative;
  --cqd-y: 0;
  z-index: 5;
  min-width: 40px;
  max-width: 40px;
  padding: 0;
  vertical-align: middle;
  margin-inline: 4px;
  box-shadow: 0 0 10px rgba(15, 23, 42, 0.22);
  transform: translateY(var(--cqd-y));
  transition:
    max-width var(--cqd-t),
    padding-inline var(--cqd-t),
    border-radius var(--cqd-t),
    box-shadow var(--cqd-t),
    transform var(--cqd-t),
    background-color var(--cqd-t);
}

/* On a file card: at its end, in the middle, as it always was. */
.cqd-btn.cqd-on-card {
  --cqd-y: -50%;
  --cqd-room: calc(100% - 16px);
  position: absolute;
  top: 50%;
  inset-inline-end: 8px;
  margin: 0;
}

.cqd-btn[data-cqd-scope="file"]:active { transform: translateY(var(--cqd-y)) scale(0.97); }

.cqd-btn .cqd-download-icon { width: 24px; height: 24px; }

.cqd-btn[data-cqd-scope="file"] .cqd-label {
  max-width: 0;
  margin-inline-start: 0;
  opacity: 0;
  overflow: hidden;
  transition: opacity var(--cqd-t), max-width var(--cqd-t), margin-inline-start var(--cqd-t);
}

.cqd-btn[data-cqd-scope="file"][data-state="idle"]${USED} {
  max-width: min(250px, var(--cqd-room, 250px));
  padding-inline: 12px;
  border-radius: 20px;
  justify-content: flex-start;
}
.cqd-btn[data-cqd-scope="file"][data-state="idle"]:hover { box-shadow: 0 10px 24px rgba(15, 23, 42, 0.30); }

.cqd-btn[data-cqd-scope="file"][data-state="idle"]${USED} .cqd-label {
  max-width: 200px;
  margin-inline-start: 4px;
  opacity: 1;
}

.cqd-btn[data-cqd-scope="file"]:not([data-state="idle"]) {
  min-width: 140px; /* one width, so a hover does not make it jump */
  max-width: min(300px, var(--cqd-room, 300px));
  padding-inline: 12px;
  border-radius: 20px;
  justify-content: flex-start;
  box-shadow: 0 8px 22px var(--cqd-blue-glow);
}
.cqd-btn[data-cqd-scope="file"][data-state="loading"]:hover { box-shadow: 0 12px 28px var(--cqd-blue-glow-strong); }

.cqd-btn[data-cqd-scope="file"]:not([data-state="idle"]) .cqd-label {
  max-width: 200px;
  margin-inline-start: 12px;
  opacity: 1;
  text-overflow: ellipsis;
}

.cqd-btn[data-cqd-scope="file"][data-state="success"] {
  background-color: var(--cqd-green);
  box-shadow: 0 12px 28px var(--cqd-green-glow);
}
.cqd-btn[data-cqd-scope="file"][data-state="success"]:hover { box-shadow: 0 12px 28px var(--cqd-green-glow-strong); }
.cqd-btn[data-cqd-scope="file"][data-state="success"] .cqd-label { margin-inline-start: 8px; }
.cqd-btn[data-state="success"] .cqd-download-icon { -webkit-mask-image: ${CHECK_ICON}; mask-image: ${CHECK_ICON}; -webkit-mask-size: 20px 20px; mask-size: 20px 20px; }

.cqd-btn[data-cqd-scope="file"][data-state="trying"] {
  background-color: var(--cqd-orange);
  box-shadow: 0 12px 28px var(--cqd-orange-glow);
}

/* Cancel: orange, a little larger, and the cross swings. */
.cqd-btn[data-cqd-scope="file"]${CANCEL},
.cqd-btn[data-cqd-scope="file"][data-state="cancelled"] {
  background-color: var(--cqd-orange);
  box-shadow: 0 12px 28px var(--cqd-orange-glow);
}
.cqd-btn[data-cqd-scope="file"]${CANCEL} {
  box-shadow: 0 12px 28px var(--cqd-orange-glow-strong);
  transform: translateY(var(--cqd-y)) scale(1.05);
}
.cqd-btn[data-cqd-scope="file"]${CANCEL} .cqd-download-icon {
  width: 24px;
  height: 24px;
  border: none;
  background: currentColor;
  -webkit-mask: ${CROSS_ICON} center / 20px 20px no-repeat;
  mask: ${CROSS_ICON} center / 20px 20px no-repeat;
  animation: cqd-cancel-swing 1.5s ease-in-out infinite;
}
@keyframes cqd-cancel-swing {
  50% { transform: scale(1.1) rotate(15deg); }
}

.cqd-btn${CANCEL} :is(.cqd-label, .cqd-download-all-main) { font-size: 0; }
.cqd-btn${CANCEL} :is(.cqd-label, .cqd-download-all-main)::after {
  content: attr(data-cqd-cancel);
  font-size: 13px;
}

.cqd-btn[data-state="cancelled"] {
  cursor: not-allowed;
}
.cqd-btn[data-cqd-scope="file"][data-state="cancelled"] {
  animation: cqd-cancel-press 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes cqd-cancel-press {
  30% { transform: translateY(var(--cqd-y)) scale(1.08); }
  60% { transform: translateY(var(--cqd-y)) scale(0.96); }
}
.cqd-btn:is([data-state="cancelled"], [data-state="error"]) :is(.cqd-download-icon, .cqd-download-all-icon) {
  -webkit-mask-image: ${CROSS_ICON}; mask-image: ${CROSS_ICON};
}
.cqd-btn:is([data-state="cancelled"], [data-state="error"]) .cqd-download-icon { -webkit-mask-size: 20px 20px; mask-size: 20px 20px; }

/* Failed: "Error", and the reason when the user points at it. */
.cqd-btn[data-cqd-scope="file"][data-state="error"] {
  min-width: 90px;
  max-height: 40px;
  background-color: var(--cqd-red);
  box-shadow: 0 12px 28px var(--cqd-red-glow);
  transition: all var(--cqd-t);
}
.cqd-btn[data-cqd-scope="file"][data-state="error"] .cqd-label { margin-inline-start: 8px; }

.cqd-error-detail {
  display: block;
  max-height: 0;
  max-width: 0;
  opacity: 0;
  overflow: hidden;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  text-align: start;
  white-space: normal;
  transform: translateY(4px);
  transition: opacity var(--cqd-t), transform var(--cqd-t);
}

.cqd-btn[data-cqd-scope="file"][data-state="error"]${USED} {
  width: 350px;
  max-width: min(350px, var(--cqd-room, 350px));
  height: 60px;
  max-height: 60px;
  padding: 8px;
  gap: 7px;
  border-radius: 18px;
}
.cqd-btn[data-cqd-scope="file"][data-state="error"]:hover { box-shadow: 0 12px 28px var(--cqd-red-glow-strong); }
.cqd-btn[data-cqd-scope="file"][data-state="error"]${USED} .cqd-label { max-width: 0; margin: 0; opacity: 0; }
.cqd-btn[data-cqd-scope="file"][data-state="error"]${USED} .cqd-error-detail {
  max-width: none;
  max-height: 60px;
  opacity: 1;
  transform: none;
}

/* ===== All files of a post, all files of a class ===== */

.cqd-btn${GROUP} {
  position: relative;
  z-index: 6;
  flex-shrink: 0;
  align-self: center;
  max-width: fit-content;
  margin-inline-end: 8px;
  padding: 4px 12px;
  gap: 6px;
  isolation: isolate;
  box-shadow: 0 8px 22px var(--cqd-blue-glow);
  transition: box-shadow 0.2s ease, transform 0.1s ease, background-color 0.3s ease, opacity 0.25s ease-out;
}
.cqd-btn${GROUP}:hover { box-shadow: 0 12px 28px var(--cqd-blue-glow-strong); }
.cqd-btn${GROUP}:active { transform: scale(0.97); }
.cqd-btn .cqd-download-all-icon { width: 18px; height: 18px; }
.cqd-btn${GROUP}${BUSY} .cqd-download-all-icon { width: 12px; height: 12px; }

/* The green that fills the button from its start, one file at a time. */
.cqd-btn${GROUP}${BUSY}::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background-color: var(--cqd-green);
  transform: scaleX(calc(var(--cqd-progress, 0) / 100));
  transform-origin: left;
  transition: transform 0.3s cubic-bezier(0.22, 0.61, 0.36, 1);
}
[dir="rtl"] .cqd-btn${GROUP}${BUSY}::before { transform-origin: right; }

/* The number of files opens on hover, and stays open while there is news. */
.cqd-btn .cqd-download-all-sub {
  max-width: 0;
  margin-inline-start: 0;
  opacity: 0;
  overflow: hidden;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  transition: opacity 0.2s ease, max-width 0.2s ease, margin-inline-start 0.2s ease;
}
.cqd-btn${GROUP}:is(:hover, :focus-visible, :not([data-state="idle"])) .cqd-download-all-sub:not(:empty) {
  max-width: 260px;
  margin-inline-start: 4px;
  opacity: 1;
}

.cqd-btn${GROUP}[data-state="success"] {
  background-color: var(--cqd-green);
  box-shadow: 0 12px 28px var(--cqd-green-glow);
}
.cqd-btn[data-state="success"] .cqd-download-all-icon { -webkit-mask-image: ${CHECK_ICON}; mask-image: ${CHECK_ICON}; }
.cqd-btn${GROUP}[data-state="error"] {
  background-color: var(--cqd-red);
  box-shadow: 0 12px 28px var(--cqd-red-glow);
}
.cqd-btn${GROUP}${CANCEL},
.cqd-btn${GROUP}[data-state="cancelled"] {
  min-width: 140px;
  background-color: var(--cqd-orange);
  box-shadow: 0 12px 28px var(--cqd-orange-glow);
}
.cqd-btn${GROUP}${CANCEL}::before { opacity: 0; }
.cqd-btn${GROUP}${CANCEL} .cqd-download-all-sub { display: none; }
.cqd-btn${GROUP}${CANCEL} .cqd-download-all-icon {
  width: 18px;
  height: 18px;
  border: none;
  background: currentColor;
  -webkit-mask: ${CROSS_ICON} center / contain no-repeat;
  mask: ${CROSS_ICON} center / contain no-repeat;
  animation: none;
}

/* In a header, before the three dots (header-place.ts). */
.cqd-btn${GROUP}.cqd-in-header { margin-inline: 8px; }
/* The menu floats over the header: keep its place free. */
.cqd-btn${GROUP}.cqd-beside-menu { margin-inline: auto 48px; }
/* No room beside the title: a line of its own under the header. */
.cqd-btn${GROUP}.cqd-own-line { display: flex; margin-block: 8px; margin-inline: auto 8px; }

/* A closed Classwork row stays one line high. */
:has([aria-expanded="false"]:not([aria-haspopup])) + .cqd-btn${GROUP}.cqd-own-line { display: none; }
/* Room for the words only: the number of files stays in the label. */
.cqd-btn${GROUP}.cqd-tight .cqd-download-all-sub { display: none; }
/* In the gap before the due date: over the row, so no text moves. */
.cqd-btn${GROUP}.cqd-in-gap { position: absolute; inset-block: 0; margin-block: auto; }
:has(> .cqd-btn.cqd-in-gap) { position: relative; }

/* Beside the class name, over the empty part of the bar: it takes no room, so
   the class name keeps its full width. */
.cqd-btn${GROUP}.cqd-over-space { margin-inline-end: -400px; }
/* No room beside the class name: the icon says it, with the full name for a
   screen reader and as the tooltip. */
.cqd-btn${GROUP}.cqd-compact .cqd-download-all-main { display: none; }
/* A closed row on a phone. Google's text column must shrink, or the icon pushes
   the three dots out. The dots bring their own space. */
li .cqd-btn${GROUP}.cqd-in-header.cqd-compact { margin-inline: 0 -4px; }
li :has(+ .cqd-btn.cqd-in-header.cqd-compact) { min-width: 0 !important; }

/* A page without a header menu: a line of its own under the files. */
.cqd-btn${GROUP}.cqd-under-files { display: flex; align-self: flex-start; margin-block: 14px 18px; margin-inline: 0; }

/* V1 hides the post button of a folded Classwork item. */
.cqd-btn.cqd-hidden { opacity: 0; pointer-events: none; }

/* ===== Everyone ===== */

/* Touch screens have no hover: show the word and the reason at once. */
@media (hover: none) and (min-width: 601px) {
  .cqd-btn[data-cqd-scope="file"][data-state="idle"] {
    max-width: min(250px, var(--cqd-room, 250px));
    padding-inline: 12px;
  }
  .cqd-btn[data-cqd-scope="file"][data-state="idle"] .cqd-label { max-width: 200px; margin-inline-start: 4px; opacity: 1; }
}

/* "Download topic" stands above the buttons of its posts: quiet, so a list of
   them is not a wall of blue. It fills with color when it works. */
.cqd-btn[data-cqd-covers="topic"] { height: 36px; }
.cqd-btn[data-cqd-covers="topic"][hidden] { display: none; }
[data-cqd-no-file-buttons] .cqd-btn.cqd-download-btn,
[data-cqd-no-post-buttons] .cqd-btn.cqd-download-all-btn:not([data-cqd-covers]) { display: none !important; }
/* Three levels. Class, "Download all" and a file: solid. A topic: soft.
   A post: outline. Only the resting look differs, so a button that is pointed
   at or works is solid, and its words stay readable on the green fill.
   The ring is on ::before: on a phone the border is the 44px touch area. */
.cqd-btn[data-cqd-covers="topic"][data-state="idle"] {
  background-color: var(--cqd-tone);
  color: var(--cqd-tone-ink);
  box-shadow: none;
}
.cqd-btn[data-cqd-covers="topic"][data-state="idle"]:hover { box-shadow: 0 1px 4px rgba(15, 23, 42, 0.3); }
.cqd-btn.cqd-download-all-btn:not([data-cqd-covers])[data-state="idle"]:not(:hover, :focus-visible) {
  background-color: transparent;
  color: var(--cqd-blue-text);
  box-shadow: none;
}
.cqd-btn:is([data-cqd-covers="topic"], .cqd-download-all-btn:not([data-cqd-covers]):not(:hover, :focus-visible))[data-state="idle"]::before {
  content: '';
  position: absolute;
  inset: 0;
  border: 1.5px solid var(--cqd-blue-edge);
  border-radius: 9999px;
}
.cqd-btn { --cqd-tone: #D3E3FD; --cqd-tone-ink: #0842A0; }
.cqd-btn.cqd-theme-dark { --cqd-tone: #174A94; --cqd-tone-ink: #E3EDFF; }

/* ===== A phone =====
   A finger needs 44px, and the row needs its title. So a button is a small
   icon in the color of the large one, with the number of files when there is more
   than one. The clear border
   is part of the button: a finger hits it, and nobody sees it. */
@media (max-width: 600px) {
  .cqd-btn { touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
  .cqd-btn:is(.cqd-compact, [data-cqd-covers="topic"], [data-cqd-covers="work"], [data-cqd-scope="file"]) {
    height: 44px;
    border: 4px solid transparent;
    background-clip: padding-box;
    box-shadow: none !important;
  }
  /* One width in every state, so a column of rows stays straight. */
  .cqd-btn${GROUP}:is(.cqd-compact, [data-cqd-covers="topic"], [data-cqd-covers="work"]) { margin-inline: 0; width: 56px; min-width: 56px !important; max-width: none; padding: 0; gap: 3px; }
  .cqd-btn${GROUP}:is(.cqd-compact, [data-cqd-covers="topic"], [data-cqd-covers="work"]) :is(.cqd-download-all-main, .cqd-download-all-sub) { display: none; }
  .cqd-btn${GROUP}:is(.cqd-compact, [data-cqd-covers="topic"], [data-cqd-covers="work"])[data-state="idle"][data-cqd-group-count]:not([data-cqd-group-count="1"])::after {
    content: attr(data-cqd-group-count);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  /* The green stays inside the clear border. */
  .cqd-btn${GROUP}:is(.cqd-compact, [data-cqd-covers="topic"], [data-cqd-covers="work"])${BUSY}::before { border-radius: 9999px; }
  .cqd-btn[data-cqd-scope="file"] { min-width: 44px; }
  .cqd-btn[data-cqd-scope="file"][data-state="idle"] { max-width: 44px; padding-inline: 0; justify-content: center; }
  .cqd-btn[data-cqd-scope="file"][data-state="idle"] .cqd-label { max-width: 0; margin: 0; opacity: 0; }
  .cqd-btn[data-cqd-scope="file"] .cqd-download-icon { width: 20px; height: 20px; }
  .cqd-btn[data-cqd-scope="file"]${BUSY} .cqd-download-icon { width: 14px; height: 14px; }
}

@media (forced-colors: active) {
  .cqd-btn { border: 1px solid ButtonText; }
  .cqd-btn:focus-visible { outline-color: Highlight !important; }
  .cqd-btn::before { forced-color-adjust: auto; }
  .cqd-btn :is(.cqd-download-icon, .cqd-download-all-icon) { forced-color-adjust: none; background-color: ButtonText; }
  .cqd-btn${BUSY} :is(.cqd-download-icon, .cqd-download-all-icon) { forced-color-adjust: auto; background: none; }
}

/* Less motion: the system setting, or the switch in the popup. The spinner
   turns slowly, so the button does not look stuck. */
@media (prefers-reduced-motion: reduce) {
  .cqd-btn, .cqd-btn * { transition: none !important; animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; }
  .cqd-btn${BUSY} :is(.cqd-download-icon, .cqd-download-all-icon) { animation-duration: 3s !important; animation-iteration-count: infinite !important; }
}
html.cqd-reduce-motion :is(.cqd-btn, .cqd-btn *) {
  transition: none !important;
  animation-duration: 0.01ms !important;
  animation-iteration-count: 1 !important;
}
html.cqd-reduce-motion .cqd-btn${BUSY} :is(.cqd-download-icon, .cqd-download-all-icon) {
  animation-duration: 3s !important;
  animation-iteration-count: infinite !important;
}

.cqd-live {
  position: fixed;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
`;

/** Add the sheet once per page. */
export function injectButtonSheet(): void {
  if (document.getElementById(BUTTON_SHEET_ID)) return;
  const style = document.createElement('style');
  style.id = BUTTON_SHEET_ID;
  style.setAttribute('data-cqd-injected', 'true');
  style.textContent = BUTTON_SHEET;
  (document.head ?? document.documentElement).append(style);
}
