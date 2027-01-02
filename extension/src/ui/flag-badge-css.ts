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
/* Fixed colors, each one 4.5:1 or more with the white icon, in light and dark.
   The --cqd-color-* names color the frames and V1's text, which differ by theme. */
.cqd-comment-badge { background-color: #9B00FF; }
.cqd-edited-badge { background-color: #007F8D; }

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
.cqd-flag-text svg,
.cqd-both-value svg { width: 14px; height: 14px; vertical-align: middle; }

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
   topic. So the badge stays in the 24px before the row's icon, with the same air
   on both sides. Rows touch each other, so a frame on each one made a stack of
   double lines (#1055): a flagged row has a light tint instead. */
li[data-stream-item-id] > .cqd-flag,
li[data-stream-item-id] > .cqd-overlay-container > .cqd-flag { top: 21px; inset-inline-start: 3px; width: 18px; height: 18px; border-radius: 9px; }
li[data-stream-item-id] .cqd-flag:is(:hover, :focus-visible) { height: 36px; }
li[data-stream-item-id] :is(.cqd-flag-icon, .cqd-both-icon) { width: 18px; height: 18px; }
li[data-stream-item-id] .cqd-flag svg { width: 12px; height: 12px; }
li[data-stream-item-id] .cqd-flag :is(.cqd-flag-text, .cqd-both-value) { font-size: 11px; }
li[data-stream-item-id] > .cqd-overlay-container {
  border-radius: 0;
  box-shadow: none;
  background: linear-gradient(color-mix(in srgb, var(--cqd-frame) 7%, transparent) 0 0) top / 100% 60px no-repeat;
}

/* Both: the two icons one above the other, with a plus between them. */
.cqd-both-badge { height: 72px; padding-block: 4px; background-color: #D6291F; }
.cqd-both-badge:is(:hover, :focus-visible) { height: 104px; }
.cqd-both-section { display: flex; flex-direction: column; align-items: center; }
.cqd-both-icon { height: 26px; }
.cqd-both-plus { font-size: 13px; font-weight: 700; line-height: 12px; }
li[data-stream-item-id] .cqd-both-badge { top: 10px; height: 40px; padding-block: 2px; }
li[data-stream-item-id] .cqd-both-badge:is(:hover, :focus-visible) { height: 72px; }
li[data-stream-item-id] .cqd-both-plus { display: none; }

/* A phone has no hover and no free space beside the card, so the round badge was
   cut off and never said its number. It is a small label on the top edge there. */
@media (max-width: 600px) {
  :not(li)[data-stream-item-id] > .cqd-flag,
  :not(li)[data-stream-item-id] > .cqd-overlay-container > .cqd-flag,
  :not(li)[data-stream-item-id] .cqd-flag:is(:hover, :focus-visible) {
    top: -10px !important;
    inset-inline-start: 16px !important;
    flex-direction: row;
    gap: 4px;
    width: auto;
    height: 20px;
    padding: 0 8px 0 6px;
    border-radius: 10px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 12px;
    font-weight: 600;
    line-height: 20px;
    transition: none;
  }
  :not(li)[data-stream-item-id] :is(.cqd-flag-icon, .cqd-both-icon) { width: 14px; height: 20px; }
  :not(li)[data-stream-item-id] .cqd-flag svg { width: 14px; height: 14px; }
  :not(li)[data-stream-item-id] .cqd-flag-text { display: none; }
  /* The label holds the whole word, in the language of the page. */
  :not(li)[data-stream-item-id] .cqd-flag:not(.cqd-both-badge)::after { content: attr(aria-label); }
  :not(li)[data-stream-item-id] .cqd-both-section { flex-direction: row; gap: 4px; }
  :not(li)[data-stream-item-id] .cqd-both-value { max-height: none; opacity: 1; font-size: 12px; line-height: 20px; }
  :not(li)[data-stream-item-id] .cqd-both-icon-edited + .cqd-both-value, .cqd-both-plus { display: none; }
  :not(li)[data-stream-item-id] > .cqd-overlay-container { box-shadow: inset 0 0 0 1.5px var(--cqd-frame); }
}
`;
