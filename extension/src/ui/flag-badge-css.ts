// filepath: extension/src/ui/flag-badge-css.ts
/**
 * FLAG BADGES: the "comments", "edited" and "both" marks on a post, one look for
 * every engine. This is the early design: a round badge on the start edge of the
 * card, half outside it. Hover or focus opens it and shows the number.
 *
 * Google cuts off everything outside a card, so a card with a badge must stop
 * cutting. The page leaves 16px free beside the card, and a badge needs 15px.
 */

export const FLAG_BADGE_CSS = `
[data-stream-item-id]:has(> :is(.cqd-flag, .cqd-overlay-container)) { overflow: visible !important; }

.cqd-flag {
  position: absolute;
  top: 7px;
  inset-inline-start: -15px;
  z-index: 11;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  overflow: hidden;
  border: none;
  border-radius: 15px;
  color: #ffffff;
  white-space: nowrap;
  cursor: pointer;
  pointer-events: auto;
  transition: height 0.25s ease, box-shadow 0.25s ease;
}
.cqd-flag:is(:hover, :focus-visible) { height: 52px; z-index: 12; }
.cqd-flag:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
.cqd-comment-badge { background-color: var(--cqd-color-comment); }
.cqd-edited-badge { background-color: var(--cqd-color-edited); }

.cqd-flag-icon,
.cqd-both-icon {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
}
.cqd-flag svg { width: 18px; height: 18px; }

/* The number shows on hover. The tooltip and the label always have it. */
.cqd-flag-text,
.cqd-both-value {
  max-height: 0;
  overflow: hidden;
  opacity: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 16px;
  text-align: center;
  transition: opacity 0.25s ease, max-height 0.25s ease;
}
.cqd-flag:is(:hover, :focus-visible) :is(.cqd-flag-text, .cqd-both-value) { max-height: 16px; opacity: 1; }

/* A post's own page: its header has no inner margin, so the frame goes 8px out. */
[data-stream-item-id]:not(li):has(h1) > .cqd-overlay-container { inset: -8px; }
[data-stream-item-id]:not(li):has(h1) > .cqd-flag { top: -18px; inset-inline-start: -23px; }
[data-stream-item-id]:not(li):has(h1) > .cqd-overlay-container > .cqd-flag { top: -10px; }

/* A Classwork row: the list around it cuts too, and must keep cutting to close a
   topic. So the badge is smaller and stays in the 24px before the row's icon. */
li[data-stream-item-id] > .cqd-flag,
li[data-stream-item-id] > .cqd-overlay-container > .cqd-flag { top: 20px; inset-inline-start: 3px; width: 20px; height: 20px; }
li[data-stream-item-id] .cqd-flag:is(:hover, :focus-visible) { height: 38px; }
li[data-stream-item-id] :is(.cqd-flag-icon, .cqd-both-icon) { width: 20px; height: 20px; }
li[data-stream-item-id] .cqd-flag svg { width: 13px; height: 13px; }
li[data-stream-item-id] .cqd-overlay-container { border-radius: 8px; box-shadow: inset 0 0 0 2px var(--cqd-frame); }

/* Both: the two icons one above the other, with a plus between them. */
.cqd-both-badge { height: 72px; padding-block: 4px; background-color: var(--cqd-color-both, #FF4036); }
.cqd-both-badge:is(:hover, :focus-visible) { height: 104px; }
.cqd-both-section { display: flex; flex-direction: column; align-items: center; }
.cqd-both-icon { height: 26px; }
.cqd-both-plus { font-size: 13px; font-weight: 700; line-height: 12px; }
li[data-stream-item-id] .cqd-both-badge { top: 7px; height: 46px; padding-block: 3px; }
li[data-stream-item-id] .cqd-both-badge:is(:hover, :focus-visible) { height: 78px; }
li[data-stream-item-id] .cqd-both-plus { display: none; }
`;
