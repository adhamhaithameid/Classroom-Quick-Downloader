// filepath: extension/src/v2/render/flag-renderer.ts
/**
 * ============================================================================
 * FLAG RENDERER (v2) — Idempotent Badge Injection, V1 markup contract (z57 S4)
 * ============================================================================
 *
 * V2's flag-scoring engine decides; this module renders. The markup is V1's
 * exact badge contract (the QA journeys pin it):
 *
 *   comment → <div class="cqd-flag cqd-comment-badge">  icon + count + tooltip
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

import type { FlagDecision } from '../../engines/types';
import { POST_ROOT_SELECTOR } from '../../detect/structure/post-root';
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

  const dark = isDarkMode();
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
  const radius = kind === 'comment' ? 0 : readBorderRadius(post);

  removeFlagArtifacts(post);

  if (kind === 'comment') {
    post.appendChild(buildCommentBadge(commentCount ?? 0, dark));
  } else if (kind === 'edited') {
    post.appendChild(buildOverlay('edited', dark, radius));
    post.appendChild(buildEditedBadge(dark));
  } else {
    const overlay = buildOverlay('both', dark, radius);
    overlay.appendChild(buildBothBadge(commentCount ?? 0, dark));
    post.appendChild(overlay);
  }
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

const COMMENT_ICON_URL =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23ffffff'%3E%3Cpath d='M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18z'/%3E%3C/svg%3E";

// Inserted with innerHTML, not as a data: URL, so the fill is a plain '#'
// colour. A URL-escaped '%23ffffff' is an invalid paint: the pencil drew
// black on the teal badge (#999).
const EDIT_ICON_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='#ffffff'><path d='M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z'/></svg>";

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
  icon.style.backgroundImage = `url("${COMMENT_ICON_URL}")`;
  icon.style.backgroundSize = '18px 18px';
  icon.style.backgroundRepeat = 'no-repeat';
  icon.style.backgroundPosition = 'center';
  icon.style.filter = 'brightness(0) invert(1)';

  const text = document.createElement('span');
  text.className = 'cqd-flag-text';
  text.textContent = String(count);

  badge.appendChild(icon);
  badge.appendChild(text);

  const tooltip = commentLabel(count);
  badge.title = tooltip;
  badge.setAttribute('role', 'img');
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
  text.textContent = '✓';

  badge.appendChild(icon);
  badge.appendChild(text);

  const tooltip = uiText.edited();
  badge.title = tooltip;
  badge.setAttribute('role', 'img');
  badge.setAttribute('aria-label', tooltip);
  return badge;
}

/** The frame overlay a post gets for edited/both verdicts (V1 structure). */
function buildOverlay(kind: 'edited' | 'both', dark: boolean, postRadius: number): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = `cqd-overlay-container cqd-${kind}`;
  overlay.setAttribute('data-cqd-injected', 'true');
  overlay.setAttribute(V2_FLAG_ATTR, 'overlay');
  if (dark) overlay.classList.add('cqd-theme-dark');

  // V1 parity (content/flags.ts): the card's own radius, at least 16px.
  // The old code read overlay.parentElement here, which is always null for a
  // new element, so every overlay got 16px.
  overlay.style.setProperty('--cqd-overlay-radius', `${Math.max(postRadius, 16)}px`);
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
  commentIcon.style.backgroundImage = `url("${COMMENT_ICON_URL}")`;
  commentIcon.style.backgroundSize = '18px 18px';
  commentIcon.style.backgroundRepeat = 'no-repeat';
  commentIcon.style.backgroundPosition = 'center';
  commentIcon.style.filter = 'brightness(0) invert(1)';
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
  editValue.textContent = '✓';
  editSection.appendChild(editIcon);
  editSection.appendChild(editValue);

  badge.appendChild(commentSection);
  badge.appendChild(plus);
  badge.appendChild(editSection);

  const tooltip = `${commentLabel(count)} | ${uiText.edited()}`;
  badge.title = tooltip;
  badge.setAttribute('role', 'img');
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

function isDarkMode(): boolean {
  if (typeof document === 'undefined') return false;
  const body = document.body;
  return body?.classList.contains('cqd-theme-dark') ||
    body?.getAttribute('data-theme') === 'dark' ||
    document.documentElement?.classList.contains('cqd-theme-dark') ||
    document.documentElement?.classList.contains('gm3-dark-theme') ||
    false;
}
