// filepath: extension/src/detect/structure/post-root.ts
/**
 * POST ROOT: what counts as one post on a Classroom feed page.
 *
 * Google marks each post with data-stream-item-id. Everything the engine does
 * (scan, buttons, Download All) hung on that one attribute, so a rename would
 * remove every button. When a page has file links but no marked post, V4 finds
 * the repeating block around each link and stamps it with our own attribute.
 * All later steps accept either attribute, so nothing else has to know.
 */

import { isFileLink } from './file-link';

export const GOOGLE_POST_ATTR = 'data-stream-item-id';
export const FOUND_POST_ATTR = 'data-cqd-post';
export const POST_ROOT_SELECTOR = `[${GOOGLE_POST_ATTR}], [${FOUND_POST_ATTR}]`;

/** The post id of an element that is itself a post root, else null. */
export function postIdOf(el: Element): string | null {
  return el.getAttribute(GOOGLE_POST_ATTR) || el.getAttribute(FOUND_POST_ATTR);
}

const INJECTED = '[data-cqd-injected]';
const CONTROL = 'button, [role="button"], [aria-haspopup]';

/** Text of an element without file names and without our own buttons. */
function hasOwnText(el: Element): boolean {
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim()) continue;
    const link = node.parentElement?.closest('a');
    if (link && isFileLink(link)) continue;
    if (node.parentElement?.closest(INJECTED)) continue;
    return true;
  }
  return false;
}

function hasControl(el: Element): boolean {
  return Array.from(el.querySelectorAll(CONTROL)).some((c) => !c.closest(INJECTED) && !c.closest('a'));
}

/** Two blocks of one list look alike: same tag, same classes. */
function hasTwin(el: Element): boolean {
  const siblings = el.parentElement?.children ?? [];
  for (const other of Array.from(siblings)) {
    if (other !== el && other.tagName === el.tagName && other.className === el.className) return true;
  }
  return false;
}

/**
 * The post around one file link. Posts repeat, carry text of their own (a
 * title, a date), and carry a control (the three-dots menu). The innermost
 * block with all three is the post. An attachment tile has no text of its own;
 * a topic section repeats too, but it is further out.
 */
export function findPostRoot(link: Element, scope: Element): Element {
  let widest: Element | null = null;
  for (let el = link.parentElement; el && el !== scope; el = el.parentElement) {
    if (!hasTwin(el) || !hasOwnText(el)) continue;
    if (hasControl(el)) return el;
    widest = el;
  }
  return widest ?? scope;
}

/** Remove every stamp this module set. */
export function clearFoundPosts(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll(`[${FOUND_POST_ATTR}]`))) {
    el.removeAttribute(FOUND_POST_ATTR);
  }
}

/**
 * Stamp the posts of a feed page that Google did not mark. Does nothing (and
 * clears old stamps) while Google's own attribute is on the page. A stamped
 * post keeps its id, so a second scan does not draw its buttons again.
 */
export function stampFoundPosts(doc: Document, links: readonly HTMLElement[]): HTMLElement[] {
  if (doc.querySelector(`[${GOOGLE_POST_ATTR}]`)) {
    clearFoundPosts(doc);
    return [];
  }
  const scope = doc.querySelector('main, [role="main"]') ?? doc.body;
  const roots = new Set<HTMLElement>();
  for (const link of links) {
    const known = link.closest<HTMLElement>(`[${FOUND_POST_ATTR}]`);
    roots.add(known ?? (findPostRoot(link, scope.contains(link) ? scope : doc.body) as HTMLElement));
  }
  const outer = [...roots].filter((el) => ![...roots].some((other) => other !== el && other.contains(el)));
  const used = new Set(outer.map((el) => el.getAttribute(FOUND_POST_ATTR)));
  for (const el of outer) {
    if (el.hasAttribute(FOUND_POST_ATTR)) continue;
    let n = 1;
    while (used.has(`found-${n}`)) n += 1;
    used.add(`found-${n}`);
    el.setAttribute(FOUND_POST_ATTR, `found-${n}`);
  }
  return outer;
}
