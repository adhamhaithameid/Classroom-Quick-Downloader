/**
 * Visible-text walk for the keyword detectors.
 *
 * The comment and edited detectors look at every text node in a post, but
 * they must ignore text inside hidden elements, scripts and user content.
 * They used to run that check on EVERY element through a TreeWalker filter,
 * and each check called getComputedStyle(). Most posts have no flag text, so
 * almost all of that style work was wasted.
 *
 * This module turns the order around:
 * 1. Walk the text nodes only (a plain native walk, no filter callback).
 * 2. The caller runs its cheap text tests first.
 * 3. Only for a text node that could match, `isVisible` checks its
 *    ancestors, with one memo per walk, so each element is styled at most
 *    once.
 *
 * The result is the same as the old filter: a text node counts only when no
 * ancestor below the root is a script/style/noscript, matches the user
 * content selector, is display:none or visibility:hidden, or is rejected by
 * the caller's extra test. The root itself is never tested (a TreeWalker
 * never filters its root either).
 */

export interface VisibleTextOptions {
  /** Comma-joined user content selector. Empty string = none. */
  userContentSelector: string;
  /** Extra per-element reject test (for example "more/less" toggles). */
  rejectElement?: (el: HTMLElement) => boolean;
}

export interface VisibleTextWalk {
  /** Next text node in document order, or null at the end. */
  next(): Text | null;
  /** True when no ancestor between the node and the root hides it. */
  isVisible(node: Node): boolean;
}

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT']);

export function walkVisibleText(root: HTMLElement, opts: VisibleTextOptions): VisibleTextWalk {
  const doc = root.ownerDocument || document;
  const view = doc.defaultView ?? (typeof window === 'undefined' ? null : window);
  const walker = doc.createTreeWalker(root, 0x4 /* NodeFilter.SHOW_TEXT */);
  // element -> "this element and every ancestor up to root pass"
  const memo = new Map<Element, boolean>();

  const elementPasses = (el: HTMLElement): boolean => {
    if (SKIPPED_TAGS.has(el.tagName.toUpperCase())) return false;
    if (opts.userContentSelector) {
      try {
        if (el.matches(opts.userContentSelector)) return false;
      } catch {
        /* invalid selector: treat as no match instead of aborting the walk */
      }
    }
    if (view) {
      try {
        const style = view.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
      } catch {
        /* ignore, same as the old filter */
      }
    }
    if (opts.rejectElement?.(el)) return false;
    return true;
  };

  const chainPasses = (el: Element | null): boolean => {
    // Collect the unknown part of the chain, then resolve it top-down.
    const pending: Element[] = [];
    let cur = el;
    let known = true;
    while (cur && cur !== root) {
      const hit = memo.get(cur);
      if (hit !== undefined) {
        known = hit;
        break;
      }
      pending.push(cur);
      cur = cur.parentElement;
    }
    for (let i = pending.length - 1; i >= 0; i--) {
      const node = pending[i]!;
      known = known && elementPasses(node as HTMLElement);
      memo.set(node, known);
    }
    return known;
  };

  return {
    next: () => walker.nextNode() as Text | null,
    isVisible: (node: Node) => chainPasses(node.parentElement),
  };
}
