// filepath: extension/src/v2/render/flag-renderer.ts
/**
 * ============================================================================
 * FLAG RENDERER (v2) — Idempotent Badge Injection, V1 markup contract (z57 S4)
 * ============================================================================
 *
 * V2's flag-scoring engine decides; this module renders. The markup is V1's
 * exact badge contract (the QA journeys pin it):
 *
 *   comment → <div class="cqd-flag cqd-comment-badge">  icon + count + overlay
 *   edited  → <div class="cqd-flag cqd-edited-badge">   icon + ✓ + overlay
 *   both    → ONE .cqd-overlay-container (red frame) holding ONE
 *             .cqd-flag.cqd-both-badge (comment • + edit) — never two pills
 *
 * V1's three independent renderers (comment_frame / edited_frame / both-badge)
 * became one idempotent render because the verdict is already computed by
 * flag-scoring.ts — no merge races.
 *
 * Live toggles (qa-03 golden rule 8): the popup's cqd-flag-toggle message
 * reaches applyFlagToggle (wired in v2_bootstrap), which strips badges of the
 * disabled kind and re-renders enabled ones from the last-decision registry —
 * no reload, no waiting for a scan. The combined "Both" pill toggles the
 * merge itself: off degrades a both-verdict to the comment single, on
 * re-merges.
 *
 * RTL (golden rule 7): the product sets data-cqd-dir on <body> and the badge
 * CSS anchors edge-ribbons by it, exactly like V1's styles.ts.
 */

import { lineIcon } from '../../ui/download-button/icons';
import type { FlagDecision } from '../../engines/types';
import { POST_ROOT_SELECTOR } from '../../detect/structure/post-root';
import { isPageDark } from '../../ui/theme';
import { injectFlagStyles } from './flag-styles';
import { commentsLabel, uiText } from './ui-text';

// ============================================================================
// MARKERS
// ============================================================================

/**
 * Marks a badge as V2-injected. V1's badges share the cqd-flag classes and
 * the data-cqd-injected attribute, so teardown scopes by THIS marker — in
 * shadow mode a v2 destroy must never strip V1's live badges.
 */
const V2_FLAG_ATTR = 'data-cqd-v2-flag';

/** Registry of the last decision per post — the live-toggle re-render source. */
const lastDecisions = new WeakMap<HTMLElement, FlagDecision>();

/**
 * Cards whose inline position:relative WE set (bug 2.4 anchoring, V1 parity).
 * Only cards we anchored are eligible for restore-on-removal — author- or
 * stylesheet-supplied positioning is never touched.
 */
const anchoredPosts = new WeakSet<HTMLElement>();

/** Live flag enable state (popup toggles flip these without a reload). */
// `combined` is the popup's "Both" pill: it gates ONLY the merge into the
// combined badge — the single comment/edited renders are untouched by it.
const enabled = { comments: true, edited: true, combined: true };

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Render the badge for one flag decision on a post. Idempotent: the same
 * verdict + count re-renders nothing.
 */
export function renderFlagBadge(decision: FlagDecision, post: HTMLElement): void {
  injectFlagStyles();
  lastDecisions.set(post, decision);

  const { finalVerdict, commentCount } = decision;

  if (finalVerdict === 'none') {
    removeFlagArtifacts(post, { restorePosition: true });
    return;
  }

  const wantComment = enabled.comments && (finalVerdict === 'comment' || finalVerdict === 'both');
  const wantEdited = enabled.edited && (finalVerdict === 'edited' || finalVerdict === 'both');

  if (!wantComment && !wantEdited) {
    removeFlagArtifacts(post, { restorePosition: true });
    return;
  }

  // Badge CSS anchors the edge ribbons by <body data-cqd-dir>. Only posts
  // that get a badge need it, so 'none' verdicts skip the style read.
  applyDirection(post.ownerDocument || document);

  const dark = isPageDark();
  const existing = post.querySelector<HTMLElement>(`[${V2_FLAG_ATTR}="badge"]`);

  // Bug 2.4 anchoring (V1 parity): artifacts are position:absolute, so a
  // static card makes them resolve against the page container — the highlight
  // ring spans the whole classroom. Anchor the card first (also covers the
  // idempotent early-return below, where artifacts already exist).
  ensurePostAnchored(post);

  const existingKind = existing?.getAttribute('data-cqd-flag-kind') ?? null;
  const existingCount = existing?.getAttribute('data-cqd-comment-count') ?? null;

  // Idempotence: same kind + same count → nothing to do.
  // The "Both" pill (combinedFlagEnabled) gates the merge: while it is off, a
  // 'both' verdict degrades to the surviving comment single — this renderer
  // is one-badge-per-post (deep-validator CHECK 5), so the merge, not the
  // flags, is what the pill disables. Same degrade semantics as the other
  // two toggles.
  const kind =
    wantComment && wantEdited
      ? enabled.combined ? 'both' : 'comment'
      : wantComment ? 'comment' : 'edited';
  const countKey = wantComment ? String(commentCount ?? '') : null;
  if (existing && existingKind === kind && existingCount === countKey) return;

  // Read the card radius BEFORE the writes below: a style read after a DOM
  // write forces the browser to recalculate style for the page.
  const radius = readBorderRadius(post);

  removeFlagArtifacts(post);

  const overlay = buildOverlay(kind, dark, radius);
  const badge =
    kind === 'both'
      ? buildBothBadge(commentCount ?? 0, dark)
      : kind === 'edited' ? buildEditedBadge(dark) : buildCommentBadge(commentCount ?? 0, dark);
  makeClickable(badge, overlay, post);
  post.appendChild(overlay);
  (kind === 'both' ? overlay : post).appendChild(badge);
}

/** A click, Enter or Space pulses the frame and opens the post, as in the early design. */
function makeClickable(badge: HTMLElement, overlay: HTMLElement, post: HTMLElement): void {
  badge.setAttribute('role', 'button');
  badge.tabIndex = 0;
  const activate = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    overlay.classList.add('cqd-pulse');
    // A Classwork row has no link of its own: its button opens the row.
    post.querySelector<HTMLElement>('a[href*="/c/"][href*="/details"], [data-expandable-row-id] [role="button"][aria-expanded]')?.click();
  };
  overlay.addEventListener('animationend', () => overlay.classList.remove('cqd-pulse'));
  badge.addEventListener('click', activate);
  badge.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') activate(event);
  });
}

/** Remove badges + overlay from one post (verdict 'none' or kind change). */
export function removeStaleBadges(post: HTMLElement): void {
  removeFlagArtifacts(post, { restorePosition: true });
}

/** Remove ALL V2 flag artifacts in a scope (engine destroy). V1-safe. */
export function removeAllV2Badges(scope?: HTMLElement): void {
  const root = scope || document.body;
  if (!root) return;
  const artifacts = Array.from(root.querySelectorAll<HTMLElement>(`[${V2_FLAG_ATTR}]`));
  // Resolve each artifact's anchored host BEFORE detaching it: once removed,
  // parentElement is null and the walk up would find nothing — the destroy
  // path (every SPA navigation) would leave cards we anchored inline-
  // positioned with stale anchoredPosts entries.
  const hosts = new Set<HTMLElement>();
  for (const el of artifacts) {
    let node: HTMLElement | null = el.parentElement;
    while (node) {
      if (anchoredPosts.has(node)) {
        hosts.add(node);
        break;
      }
      node = node.parentElement;
    }
    el.remove();
  }
  // Restore inline anchoring we added on cards whose artifacts are all gone
  // (restorePostAnchoring re-checks for surviving artifacts per host).
  for (const host of hosts) restorePostAnchoring(host);
}

/**
 * Apply a live flag toggle (popup → cqd-flag-toggle). Strips badges of the
 * disabled kind and re-renders enabled ones from the last-decision registry —
 * live, no reload (qa-03 golden rule 8).
 */
export function applyFlagToggle(
  flag: 'commentsFlagEnabled' | 'editedFlagEnabled' | 'combinedFlagEnabled',
  isOn: boolean,
): void {
  if (flag === 'commentsFlagEnabled') enabled.comments = isOn;
  if (flag === 'editedFlagEnabled') enabled.edited = isOn;
  if (flag === 'combinedFlagEnabled') enabled.combined = isOn;

  // Re-render every post this page has a decision for (bounded to live posts).
  for (const post of document.querySelectorAll<HTMLElement>(POST_ROOT_SELECTOR)) {
    const decision = lastDecisions.get(post);
    if (!decision) continue;
    if (!post.isConnected) continue;
    renderFlagBadge(decision, post);
  }
}

// ============================================================================
// BADGE BUILDERS — the V1 pill structures
// ============================================================================

const COMMENT_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M10.968 18.769C15.495 18.107 19 14.434 19 9.938a8.49 8.49 0 0 0-.216-1.912C20.718 9.178 22 11.188 22 13.475a6.1 6.1 0 0 1-1.113 3.506c.06.949.396 1.781 1.01 2.497a.43.43 0 0 1-.36.71c-1.367-.111-2.485-.426-3.354-.945A7.434 7.434 0 0 1 15 19.95a7.36 7.36 0 0 1-4.032-1.181z"/><path d="M7.625 16.657c.6.142 1.228.218 1.875.218 4.142 0 7.5-3.106 7.5-6.938C17 6.107 13.642 3 9.5 3 5.358 3 2 6.106 2 9.938c0 1.946.866 3.705 2.262 4.965a4.406 4.406 0 0 1-1.045 2.29.46.46 0 0 0 .386.76c1.7-.138 3.041-.57 4.022-1.296z"/></svg>';

// 'currentColor' takes the badge's text colour, so the icon follows the theme (#999).
const EDIT_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M18.414 8.414 19.5 7.328A2 2 0 0 0 16.672 4.5l-1.086 1.086M18.414 8.414l-6.036 6.037a2 2 0 0 1-1.022.547l-2.942.588.589-2.942a2 2 0 0 1 .547-1.022l6.036-6.036M18.414 8.414l-2.828-2.828"/></svg>';

function commentLabel(count: number): string {
  return commentsLabel(count);
}

function buildCommentBadge(count: number, dark: boolean): HTMLElement {
  const badge = document.createElement('div');
  badge.className = 'cqd-comment-badge cqd-flag';
  badge.setAttribute('data-cqd-injected', 'true');
  badge.setAttribute(V2_FLAG_ATTR, 'badge');
  badge.setAttribute('data-cqd-flag-kind', 'comment');
  badge.setAttribute('data-cqd-comment-count', String(count));
  if (dark) badge.classList.add('cqd-theme-dark');

  const icon = document.createElement('div');
  icon.className = 'cqd-flag-icon';
  icon.innerHTML = COMMENT_ICON_SVG;

  const text = document.createElement('span');
  text.className = 'cqd-flag-text';
  text.textContent = String(count);

  badge.appendChild(icon);
  badge.appendChild(text);

  const tooltip = commentLabel(count);
  badge.title = tooltip;
  badge.setAttribute('aria-label', tooltip);
  return badge;
}

function buildEditedBadge(dark: boolean): HTMLElement {
  const badge = document.createElement('div');
  badge.className = 'cqd-edited-badge cqd-flag';
  badge.setAttribute('data-cqd-injected', 'true');
  badge.setAttribute(V2_FLAG_ATTR, 'badge');
  badge.setAttribute('data-cqd-flag-kind', 'edited');
  if (dark) badge.classList.add('cqd-theme-dark');

  const icon = document.createElement('div');
  icon.className = 'cqd-flag-icon cqd-edited-icon';
  icon.innerHTML = EDIT_ICON_SVG;

  const text = document.createElement('span');
  text.className = 'cqd-flag-text';
  text.innerHTML = lineIcon('check');

  badge.appendChild(icon);
  badge.appendChild(text);

  const tooltip = uiText.edited();
  badge.title = tooltip;
  badge.setAttribute('aria-label', tooltip);
  return badge;
}

/** The frame around a post with a flag (V1 structure). */
function buildOverlay(kind: 'comment' | 'edited' | 'both', dark: boolean, postRadius: number): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = `cqd-overlay-container cqd-${kind}`;
  overlay.setAttribute('data-cqd-injected', 'true');
  overlay.setAttribute(V2_FLAG_ATTR, 'overlay');
  if (dark) overlay.classList.add('cqd-theme-dark');

  // The card no longer cuts the frame, so the two corners must match.
  overlay.style.setProperty('--cqd-overlay-radius', `${postRadius || 16}px`);
  return overlay;
}

/** The combined pill inside a both-overlay (comment • + edit, V1 structure). */
function buildBothBadge(count: number, dark: boolean): HTMLElement {
  const badge = document.createElement('div');
  badge.className = 'cqd-flag cqd-both-badge';
  badge.setAttribute('data-cqd-injected', 'true');
  badge.setAttribute(V2_FLAG_ATTR, 'badge');
  badge.setAttribute('data-cqd-flag-kind', 'both');
  badge.setAttribute('data-cqd-comment-count', String(count));
  if (dark) badge.classList.add('cqd-theme-dark');

  const commentSection = document.createElement('div');
  commentSection.className = 'cqd-both-section';
  const commentIcon = document.createElement('div');
  commentIcon.className = 'cqd-both-icon cqd-both-icon-comment';
  commentIcon.innerHTML = COMMENT_ICON_SVG;
  const commentValue = document.createElement('span');
  commentValue.className = 'cqd-both-value';
  commentValue.textContent = String(count);
  commentSection.appendChild(commentIcon);
  commentSection.appendChild(commentValue);

  const plus = document.createElement('div');
  plus.className = 'cqd-both-plus';
  plus.textContent = '+';

  const editSection = document.createElement('div');
  editSection.className = 'cqd-both-section';
  const editIcon = document.createElement('div');
  editIcon.className = 'cqd-both-icon cqd-both-icon-edited';
  editIcon.innerHTML = EDIT_ICON_SVG;
  const editValue = document.createElement('span');
  editValue.className = 'cqd-both-value';
  editValue.innerHTML = lineIcon('check');
  editSection.appendChild(editIcon);
  editSection.appendChild(editValue);

  badge.appendChild(commentSection);
  badge.appendChild(plus);
  badge.appendChild(editSection);

  const tooltip = `${commentLabel(count)} | ${uiText.edited()}`;
  badge.title = tooltip;
  badge.setAttribute('aria-label', tooltip);
  return badge;
}

// ============================================================================
// HELPERS
// ============================================================================

/** Strip every v2 flag artifact from a post. */
function removeFlagArtifacts(
  post: HTMLElement,
  opts: { restorePosition?: boolean } = {},
): void {
  for (const el of Array.from(post.querySelectorAll<HTMLElement>(`[${V2_FLAG_ATTR}]`))) {
    el.remove();
  }
  // Only true-removal paths restore the inline anchoring; the mid-render
  // call (kind change, artifacts re-appended right after) must not strip it.
  if (opts.restorePosition) restorePostAnchoring(post);
}

/**
 * Bug 2.4 anchoring (V1 parity — comment_frame.content.ts:308 /
 * edited_frame.content.ts:339): flag artifacts are position:absolute, so the
 * card must be a positioned ancestor or the overlay ring + edge pills resolve
 * against the nearest positioned ancestor (the page container). If the card's
 * computed position is 'static', set inline position:relative. An existing
 * non-static position (inline or stylesheet) is never overwritten, and only
 * cards WE anchored are tracked for restore.
 */
function ensurePostAnchored(post: HTMLElement): void {
  if (anchoredPosts.has(post)) return;
  const view = post.ownerDocument?.defaultView ?? (typeof window === 'undefined' ? null : window);
  if (!view) return;
  let position: string;
  try {
    position = view.getComputedStyle(post).position || 'static';
  } catch {
    return;
  }
  if (position !== 'static') return;
  post.style.position = 'relative';
  anchoredPosts.add(post);
}

/** The card's computed border radius in px (0 when unknown). */
function readBorderRadius(post: HTMLElement): number {
  const view = post.ownerDocument?.defaultView ?? (typeof window === 'undefined' ? null : window);
  if (!view) return 0;
  try {
    return parseInt(view.getComputedStyle(post).borderRadius || '0', 10) || 0;
  } catch {
    return 0;
  }
}

/**
 * Undo ensurePostAnchored: restore the inline position when the last flag
 * artifact has left a card we anchored. V1 never restores (it only re-asserts
 * 'relative' on rescan); we restore to keep the card's DOM as we found it —
 * cheap, and leaves nothing behind after toggle-off or engine destroy.
 */
function restorePostAnchoring(post: HTMLElement): void {
  if (!anchoredPosts.has(post)) return;
  if (post.querySelector(`[${V2_FLAG_ATTR}]`)) return; // still has artifacts
  post.style.position = '';
  anchoredPosts.delete(post);
}

/**
 * Mirror V1's getPageDirection OUTCOME: element dir first, computed style as
 * the fallback. Published on <body> as data-cqd-dir — the badge CSS anchors
 * the edge-ribbons by it.
 */
function applyDirection(doc: Document): void {
  if (typeof document === 'undefined') return;
  const docDir = doc.documentElement?.dir || doc.body?.dir;
  let direction: 'ltr' | 'rtl' = 'ltr';
  if (docDir === 'rtl') direction = 'rtl';
  else if (typeof window !== 'undefined' && doc.body) {
    try {
      direction = window.getComputedStyle(doc.body).direction === 'rtl' ? 'rtl' : 'ltr';
    } catch { /* keep ltr */ }
  }
  // Write only on change. Every setAttribute queues a mutation record on
  // <body> (seen by every subtree observer on the page, Classroom's too) and
  // invalidates style, even when the value is the same.
  if (doc.body && doc.body.getAttribute('data-cqd-dir') !== direction) {
    doc.body.setAttribute('data-cqd-dir', direction);
  }
}
