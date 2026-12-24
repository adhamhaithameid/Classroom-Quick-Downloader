// filepath: extension/src/ui/flag-badge-css.ts
/**
 * FLAG BADGES: the "comments", "edited" and "both" marks on a post, one look for
 * every engine.
 *
 * A badge is a small tab inside the start edge of the card. Google cuts off
 * everything outside the card, and the card's own icon starts 24px from the
 * edge, so a 22px tab is never cut and covers nothing.
 */

export const FLAG_BADGE_CSS = `
.cqd-flag {
  position: absolute;
  top: 7px;
  inset-inline-start: 0;
  z-index: 9999;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 22px;
  height: 30px;
  padding: 0;
  overflow: hidden;
  border: none;
  border-start-end-radius: 11px;
  border-end-end-radius: 11px;
  color: #ffffff;
  white-space: nowrap;
  cursor: pointer;
  transition: height 0.25s ease, box-shadow 0.25s ease;
}
.cqd-flag:hover { height: 48px; z-index: 10000; }
.cqd-comment-badge { background-color: var(--cqd-color-comment); }
.cqd-edited-badge { background-color: var(--cqd-color-edited); }

/* A post's own page has no margin inside its header, but free space beside it. */
[data-stream-item-id]:not(li):has(h1) .cqd-flag {
  inset-inline-start: -22px;
  border-radius: 0;
  border-start-start-radius: 11px;
  border-end-start-radius: 11px;
}

.cqd-flag-icon,
.cqd-both-icon {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 30px;
}
.cqd-flag svg { width: 16px; height: 16px; stroke: currentColor; }

/* The number shows on hover. The tooltip and the label always have it. */
.cqd-flag-text,
.cqd-both-value {
  max-height: 0;
  overflow: hidden;
  opacity: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 11px;
  font-weight: 600;
  line-height: 13px;
  text-align: center;
  transition: opacity 0.25s ease, max-height 0.25s ease;
}
.cqd-flag:hover :is(.cqd-flag-text, .cqd-both-value) { max-height: 13px; opacity: 1; }

/* Both: the two icons one above the other. */
.cqd-both-badge { top: 2px; height: 44px; padding-block: 2px; background-color: #FF4036; }
.cqd-both-badge:hover { height: 66px; }
.cqd-both-section { display: flex; flex-direction: column; align-items: center; }
.cqd-both-icon { height: 20px; }
.cqd-both-plus { display: none; }
`;
