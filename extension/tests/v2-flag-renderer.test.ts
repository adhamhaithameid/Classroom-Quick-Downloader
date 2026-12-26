// filepath: extension/tests/v2-flag-renderer.test.ts
/**
 * Tests for the V2 Flag Renderer.
 *
 * Tests badge injection, idempotency, verdict-based rendering,
 * stale cleanup, and dark mode detection.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  renderFlagBadge,
  removeStaleBadges,
  removeAllV2Badges,
  applyFlagToggle,
} from '../src/v2/render/flag-renderer';
import {
  injectFlagStyles,
  removeFlagStyles,
  areFlagStylesInjected,
} from '../src/v2/render/flag-styles';
import type { FlagDecision, DecisionTrace, ViewKind } from '../src/engines/types';

// ============================================================================
// HELPERS
// ============================================================================

function makeDecision(overrides: Partial<FlagDecision> = {}): FlagDecision {
  const defaultTrace: DecisionTrace = {
    postId: overrides.postId || 'test-post',
    timestamp: Date.now(),
    viewKind: 'stream' as ViewKind,
    layers: [],
    exclusions: [],
    finalScore: 0,
    duration_ms: 1,
  };

  return {
    postId: 'test-post',
    commentScore: 0,
    editedScore: 0,
    commentCount: null,
    editedDiff: null,
    exclusionPenalties: [],
    finalVerdict: 'none',
    confidence: 'low',
    trace: defaultTrace,
    ...overrides,
  };
}

function createPost(): HTMLElement {
  const div = document.createElement('div');
  div.setAttribute('data-stream-item-id', `post-${Date.now()}`);
  div.style.position = 'relative';
  document.body.appendChild(div);
  return div;
}

function cleanupDOM(): void {
  document.body.innerHTML = '';
  removeFlagStyles();
}

// ============================================================================
// SETUP
// ============================================================================

beforeEach(() => {
  cleanupDOM();
});

afterEach(() => {
  cleanupDOM();
});

// ============================================================================
// TEST SUITE: renderFlagBadge
// ============================================================================

describe('renderFlagBadge', () => {
  it('creates a comment badge for "comment" verdict', () => {
    const post = createPost();
    const decision = makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 5,
    });

    renderFlagBadge(decision, post);

    const badge = post.querySelector('[data-cqd-v2-flag="badge"]');
    expect(badge).not.toBeNull();
    expect(badge!.classList.contains('cqd-comment-badge')).toBe(true);
    expect(badge!.classList.contains('cqd-flag')).toBe(true);
  });

  it('creates an edited badge for "edited" verdict', () => {
    const post = createPost();
    const decision = makeDecision({
      finalVerdict: 'edited',
      editedScore: 50,
    });

    renderFlagBadge(decision, post);

    const badge = post.querySelector('.cqd-edited-badge');
    expect(badge).not.toBeNull();
  });

  it('creates a both badge for "both" verdict', () => {
    const post = createPost();
    const decision = makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 3,
    });

    renderFlagBadge(decision, post);

    const badge = post.querySelector('.cqd-both-badge');
    expect(badge).not.toBeNull();
    // Combined pill: comment + plus + edit sections (V1 both-badge structure)
    expect(badge!.querySelectorAll('.cqd-both-section')).toHaveLength(2);
    expect(badge!.querySelector('.cqd-both-plus')).not.toBeNull();
    expect(post.querySelectorAll('.cqd-overlay-container')).toHaveLength(1);
  });

  it('paints the pencil in the badge text color (#999)', () => {
    // The SVG goes in through innerHTML, not a data: URL, so the fill must be
    // a plain '#ffffff'. A URL-escaped '%23ffffff' is an invalid paint, and
    // the pencil fell back to black fill on the teal circle.
    for (const verdict of ['edited', 'both'] as const) {
      const post = createPost();
      renderFlagBadge(makeDecision({ finalVerdict: verdict, editedScore: 50, commentScore: 80 }), post);
      const svg = post.querySelector('.cqd-edited-icon svg, .cqd-both-icon-edited svg');
      expect(svg, verdict).not.toBeNull();
      expect(svg!.getAttribute('stroke'), verdict).toBe('currentColor');
    }
  });

  it('does not create badge for "none" verdict', () => {
    const post = createPost();
    const decision = makeDecision({ finalVerdict: 'none' });

    renderFlagBadge(decision, post);

    const badge = post.querySelector('[data-cqd-v2-flag="badge"]');
    expect(badge).toBeNull();
  });

  it('is idempotent — same verdict does not duplicate badges', () => {
    const post = createPost();
    const decision = makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    });

    renderFlagBadge(decision, post);
    renderFlagBadge(decision, post);

    const badges = post.querySelectorAll('[data-cqd-v2-flag="badge"]');
    expect(badges.length).toBe(1);
  });

  it('updates badge when verdict changes', () => {
    const post = createPost();

    // First: comment badge
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);
    expect(post.querySelector('.cqd-comment-badge')).not.toBeNull();

    // Then: edited badge (replaces comment)
    renderFlagBadge(makeDecision({
      finalVerdict: 'edited',
      editedScore: 50,
    }), post);
    expect(post.querySelector('.cqd-comment-badge')).toBeNull();
    expect(post.querySelector('.cqd-edited-badge')).not.toBeNull();
  });

  it('removes badge when verdict becomes "none"', () => {
    const post = createPost();

    // Create badge
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);
    expect(post.querySelector('[data-cqd-v2-flag="badge"]')).not.toBeNull();

    // Remove via "none" verdict
    renderFlagBadge(makeDecision({ finalVerdict: 'none' }), post);
    expect(post.querySelector('[data-cqd-v2-flag="badge"]')).toBeNull();
  });

  it('sets data attributes on post', () => {
    const post = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 2,
    }), post);

    // z57 S4: the marker + rendered kind live on the badge element itself,
    // not the post (the classes are now the shared V1 contract).
    const badge = post.querySelector('[data-cqd-v2-flag="badge"]');
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute('data-cqd-flag-kind')).toBe('comment');
    expect(badge!.getAttribute('data-cqd-comment-count')).toBe('2');
  });

  it('adds the overlay frame for edited and both verdicts', () => {
    const post = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'edited',
      editedScore: 50,
    }), post);
    expect(post.querySelector('.cqd-overlay-container.cqd-edited')).not.toBeNull();

    const post2 = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 2,
    }), post2);
    expect(post2.querySelector('.cqd-overlay-container.cqd-both')).not.toBeNull();
  });

  it('badge has tooltip and aria-label', () => {
    const post = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 5,
    }), post);

    const badge = post.querySelector('[data-cqd-v2-flag="badge"]') as HTMLElement;
    expect(badge.title).toContain('comment');
    expect(badge.getAttribute('aria-label')).toBeTruthy();
  });
});

// ============================================================================
// TEST SUITE: post anchoring (bug 2.4 — highlight must track the changed post)
// ============================================================================

describe('post anchoring (bug 2.4)', () => {
  // Classroom post cards are position:static. Flag artifacts are
  // position:absolute, so on a static card they resolve against the nearest
  // POSITIONED ancestor — the page/stream container — making the highlight
  // ring span the whole classroom. V1 parity: the card must get inline
  // position:relative before any flag artifact is appended.

  function createStaticPost(): HTMLElement {
    // Real Classroom cards carry no inline position (unlike createPost()).
    const div = document.createElement('div');
    div.setAttribute('data-stream-item-id', `post-${Date.now()}`);
    document.body.appendChild(div);
    return div;
  }

  it('sets inline position:relative on a static card when a flag artifact renders', () => {
    const post = createStaticPost();
    expect(post.style.position).toBe('');

    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);

    expect(post.style.position).toBe('relative');
    expect(getComputedStyle(post).position).toBe('relative');
  });

  it('anchors the overlay to the card (card is positioned while the overlay exists)', () => {
    // jsdom has no layout engine (offsetParent is always null), so the
    // browser-side proof "overlay.offsetParent === card" reduces here to its
    // DOM precondition: the card must be non-static while the overlay exists.
    const post = createStaticPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 2,
    }), post);

    expect(post.querySelector('.cqd-overlay-container')).not.toBeNull();
    expect(getComputedStyle(post).position).not.toBe('static');
  });

  it('does not overwrite an already-positioned card (inline absolute stays)', () => {
    const post = createStaticPost();
    post.style.position = 'absolute';

    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);

    expect(post.style.position).toBe('absolute');
  });

  it('does not overwrite a card positioned by stylesheet rules', () => {
    const style = document.createElement('style');
    style.textContent = '#cqd-styled-card { position: absolute; }';
    document.head.appendChild(style);

    const post = createStaticPost();
    post.id = 'cqd-styled-card';

    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);

    // No inline override was added; the stylesheet rule still wins.
    expect(post.style.position).toBe('');
    expect(getComputedStyle(post).position).toBe('absolute');

    style.remove();
  });

  it('clears the added inline position when the verdict becomes "none"', () => {
    const post = createStaticPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);
    expect(post.style.position).toBe('relative');

    renderFlagBadge(makeDecision({ finalVerdict: 'none' }), post);

    expect(post.style.position).toBe('');
  });

  it('clears the added inline position via removeStaleBadges', () => {
    const post = createStaticPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'edited',
      editedScore: 50,
    }), post);
    expect(post.style.position).toBe('relative');

    removeStaleBadges(post);

    expect(post.style.position).toBe('');
  });

  it('clears the added inline position when a live toggle disables all flags', () => {
    const post = createStaticPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 2,
    }), post);
    expect(post.style.position).toBe('relative');

    applyFlagToggle('commentsFlagEnabled', false);
    expect(post.style.position).toBe('relative'); // edited half still renders
    applyFlagToggle('editedFlagEnabled', false);
    expect(post.style.position).toBe('');

    // Leave toggles enabled for other tests.
    applyFlagToggle('commentsFlagEnabled', true);
    applyFlagToggle('editedFlagEnabled', true);
  });

  it('keeps author-supplied positioning untouched on removal (restores only what we added)', () => {
    const post = createStaticPost();
    post.style.position = 'absolute';

    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);
    expect(post.style.position).toBe('absolute');

    removeStaleBadges(post);

    expect(post.style.position).toBe('absolute');
  });

  it('restores the added inline position on engine destroy (removeAllV2Badges)', () => {
    // destroy() runs on every SPA navigation — the walk up to anchored hosts
    // must resolve BEFORE the artifacts are detached from the DOM.
    const post = createStaticPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);
    expect(post.style.position).toBe('relative');

    removeAllV2Badges();

    expect(document.querySelectorAll('[data-cqd-v2-flag]')).toHaveLength(0);
    expect(post.style.position).toBe('');
  });

  it('clears anchoring bookkeeping on destroy so a fresh render re-anchors from scratch', () => {
    // 'both' renders two artifacts per card (overlay + pill) — both must
    // resolve to the same host pre-detach, and the card must be deletable
    // from anchoredPosts so the next render anchors it again.
    const post = createStaticPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 2,
    }), post);
    expect(post.querySelectorAll('[data-cqd-v2-flag]')).toHaveLength(2);
    expect(post.style.position).toBe('relative');

    removeAllV2Badges();
    expect(post.style.position).toBe('');

    // Stale bookkeeping would make ensurePostAnchored early-return here and
    // leave the card static under the new artifacts.
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 1,
    }), post);
    expect(post.style.position).toBe('relative');

    removeAllV2Badges();
    expect(post.style.position).toBe('');
  });

  it('engine destroy leaves author-supplied positioning untouched', () => {
    const post = createStaticPost();
    post.style.position = 'absolute';

    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);
    expect(post.style.position).toBe('absolute');

    removeAllV2Badges();

    expect(post.style.position).toBe('absolute');
  });
});

// ============================================================================
// TEST SUITE: combined flag gating (combinedFlagEnabled — the "Both" pill)
// ============================================================================

describe('combined flag gating (combinedFlagEnabled)', () => {
  afterEach(() => {
    // The enabled state lives at module level — restore the shipped default.
    applyFlagToggle('combinedFlagEnabled', true);
  });

  it('renders the merged pill by default (no toggle) — byte-identical to the old behavior', () => {
    const post = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 3,
    }), post);

    expect(post.querySelector('.cqd-both-badge')).not.toBeNull();
    expect(post.querySelector('.cqd-comment-badge')).toBeNull();
  });

  it('renders the comment single when combined is off (merge suppressed)', () => {
    applyFlagToggle('combinedFlagEnabled', false);

    const post = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 3,
    }), post);

    expect(post.querySelector('.cqd-both-badge')).toBeNull();
    // One-badge-per-post renderer: the merged pill degrades to the comment
    // single (same degrade semantics as the other two toggles).
    expect(post.querySelector('.cqd-comment-badge')).not.toBeNull();
    expect(post.querySelector('.cqd-edited-badge')).toBeNull();
  });

  it('live toggle off removes the merged badge and re-renders the comment single', () => {
    const post = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 3,
    }), post);
    expect(post.querySelector('.cqd-both-badge')).not.toBeNull();

    applyFlagToggle('combinedFlagEnabled', false);

    expect(post.querySelector('.cqd-both-badge')).toBeNull();
    expect(post.querySelector('.cqd-comment-badge')).not.toBeNull();
  });

  it('live toggle on re-merges into the combined pill', () => {
    applyFlagToggle('combinedFlagEnabled', false);
    const post = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'both',
      commentScore: 80,
      editedScore: 50,
      commentCount: 3,
    }), post);
    expect(post.querySelector('.cqd-comment-badge')).not.toBeNull();

    applyFlagToggle('combinedFlagEnabled', true);

    expect(post.querySelector('.cqd-both-badge')).not.toBeNull();
    expect(post.querySelector('.cqd-comment-badge')).toBeNull();
  });

  it('combined toggle leaves pure comment and edited verdicts untouched', () => {
    applyFlagToggle('combinedFlagEnabled', false);

    const commentPost = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 2,
    }), commentPost);
    const editedPost = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'edited',
      editedScore: 50,
    }), editedPost);

    expect(commentPost.querySelector('.cqd-comment-badge')).not.toBeNull();
    expect(editedPost.querySelector('.cqd-edited-badge')).not.toBeNull();
  });
});

// ============================================================================
// TEST SUITE: removeStaleBadges
// ============================================================================

describe('removeStaleBadges', () => {
  it('removes badge from a post', () => {
    const post = createPost();
    renderFlagBadge(makeDecision({
      finalVerdict: 'comment',
      commentScore: 80,
      commentCount: 3,
    }), post);

    removeStaleBadges(post);

    expect(post.querySelector('[data-cqd-v2-flag]')).toBeNull();
  });

  it('is safe to call on post without badge', () => {
    const post = createPost();
    expect(() => removeStaleBadges(post)).not.toThrow();
  });
});

// ============================================================================
// TEST SUITE: removeAllV2Badges
// ============================================================================

describe('removeAllV2Badges', () => {
  it('removes all badges from document', () => {
    const post1 = createPost();
    const post2 = createPost();

    renderFlagBadge(makeDecision({ finalVerdict: 'comment', commentScore: 80, commentCount: 1 }), post1);
    renderFlagBadge(makeDecision({ finalVerdict: 'edited', editedScore: 50 }), post2);

    removeAllV2Badges();

    expect(document.querySelectorAll('.cqd-v2-flag').length).toBe(0);
    expect(document.querySelectorAll('.cqd-v2-overlay').length).toBe(0);
  });
});

// ============================================================================
// TEST SUITE: Flag Styles
// ============================================================================

describe('Flag Styles', () => {
  it('injectFlagStyles injects style element', () => {
    injectFlagStyles();
    const style = document.getElementById('cqd-v2-flag-styles');
    expect(style).not.toBeNull();
    expect(areFlagStylesInjected()).toBe(true);
  });

  it('injectFlagStyles is idempotent', () => {
    injectFlagStyles();
    injectFlagStyles();
    const styles = document.querySelectorAll('#cqd-v2-flag-styles');
    expect(styles.length).toBe(1);
  });

  it('removeFlagStyles removes style element', () => {
    injectFlagStyles();
    removeFlagStyles();
    expect(document.getElementById('cqd-v2-flag-styles')).toBeNull();
    expect(areFlagStylesInjected()).toBe(false);
  });
});

describe('flag renderer style work (engines perf)', () => {
  const edited = (postId: string) =>
    ({ postId, finalVerdict: 'edited', commentCount: null }) as unknown as import('../src/engines/types').FlagDecision;

  it('the frame takes the card radius, and 16px when the card has none', async () => {
    const { renderFlagBadge } = await import('../src/v2/render/flag-renderer');
    document.body.innerHTML = '<article data-stream-item-id="r1" style="border-radius:24px"></article><article data-stream-item-id="r2"></article>';
    const [round, square] = Array.from(document.querySelectorAll<HTMLElement>('article'));
    renderFlagBadge(edited('r1'), round!);
    renderFlagBadge(edited('r2'), square!);
    const r = (p: HTMLElement) => p.querySelector<HTMLElement>('.cqd-overlay-container')!.style.getPropertyValue('--cqd-overlay-radius');
    expect(r(round!)).toBe('24px');
    expect(r(square!)).toBe('16px');
  });

  it('does not rewrite body data-cqd-dir when it is already right', async () => {
    const { renderFlagBadge } = await import('../src/v2/render/flag-renderer');
    document.body.innerHTML = '<article data-stream-item-id="a"></article><article data-stream-item-id="b"></article>';
    const posts = Array.from(document.querySelectorAll<HTMLElement>('article'));
    document.body.removeAttribute('data-cqd-dir');
    const spy = vi.spyOn(document.body, 'setAttribute');
    renderFlagBadge(edited('a'), posts[0]!);
    renderFlagBadge(edited('b'), posts[1]!);
    expect(spy.mock.calls.filter(([k]) => k === 'data-cqd-dir')).toHaveLength(1);
    expect(document.body.getAttribute('data-cqd-dir')).toBe('ltr');
    spy.mockRestore();
  });
});

// ============================================================================
// TEST SUITE: accessibility of injected badges and buttons
// ============================================================================

describe('injected UI accessibility', () => {
  it.each(['click', 'Enter'])('%s on a badge pulses the frame and opens the post, not another link', (how) => {
    const post = createPost();
    post.innerHTML = '<a id="shop" href="https://play.google.com/store/apps/details?id=x"></a><a id="own" href="/c/abc/a/def/details"></a>';
    const opened: string[] = [];
    post.querySelectorAll('a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); opened.push(a.id); }));
    renderFlagBadge(makeDecision({ finalVerdict: 'comment', commentCount: 3 }), post);
    const badge = post.querySelector<HTMLElement>('[data-cqd-v2-flag="badge"]')!;
    badge.dispatchEvent(how === 'click' ? new MouseEvent('click', { bubbles: true }) : new KeyboardEvent('keydown', { key: how, bubbles: true }));
    expect(opened).toEqual(['own']);
    expect(post.querySelector('.cqd-overlay-container')!.classList.contains('cqd-pulse')).toBe(true);
  });

  it.each([
    ['comment', { finalVerdict: 'comment', commentScore: 80, commentCount: 3 }],
    ['edited', { finalVerdict: 'edited', editedScore: 80 }],
    ['both', { finalVerdict: 'both', commentScore: 80, editedScore: 80, commentCount: 3 }],
  ] as const)('%s badge exposes its label to screen readers (role="button")', (_kind, overrides) => {
    const post = createPost();
    renderFlagBadge(makeDecision(overrides as Partial<FlagDecision>), post);
    const badge = post.querySelector('[data-cqd-v2-flag="badge"]') as HTMLElement;
    // aria-label on a plain div with no role is ignored by screen readers.
    expect(badge.getAttribute('role')).toBe('button');
    expect(badge.tabIndex).toBe(0);
    expect(badge.getAttribute('aria-label')).toBeTruthy();
  });

  it('uses the singular for one comment', () => {
    const post = createPost();
    renderFlagBadge(makeDecision({ finalVerdict: 'comment', commentScore: 80, commentCount: 1 }), post);
    const badge = post.querySelector('[data-cqd-v2-flag="badge"]') as HTMLElement;
    expect(badge.getAttribute('aria-label')).toBe('1 comment');
  });

  it('every download button shows a keyboard focus ring', async () => {
    const { injectButtonSheet } = await import('../src/ui/download-button/sheet');
    injectButtonSheet();
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent).join('\n');
    expect(css).toMatch(/\.cqd-btn:focus-visible\s*\{[^}]*outline: 2px/);
  });

  it('buttons and badges stay visible in forced-colors (high contrast) mode', async () => {
    const { injectButtonSheet } = await import('../src/ui/download-button/sheet');
    injectButtonSheet();
    injectFlagStyles();
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent).join('\n');
    expect(css.match(/@media \(forced-colors: active\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});
