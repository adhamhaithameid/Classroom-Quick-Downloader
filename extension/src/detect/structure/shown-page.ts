// filepath: extension/src/detect/structure/shown-page.ts
/**
 * SHOWN PAGE: which part of the document is the page the user sees.
 *
 * Classroom is one app. When the user opens a post, Google hides the class page
 * and keeps it in the document. A search of the whole document then finds the
 * hidden files first and puts the buttons where nobody sees them.
 */
import { findFileElements } from './file-link';
import { POST_ROOT_SELECTOR } from './post-root';

export interface ShownPage {
  /** The page on screen. The body when nothing is hidden. Null: it has no file yet. */
  root: HTMLElement | null;
  /** Earlier pages that Google keeps, hidden. */
  hidden: ReadonlySet<Element>;
}

/** A page has a main part or a title. */
const PAGE = 'main, [role="main"], h1';

const holds = (boxes: Iterable<Element>, el: Element) => [...boxes].some((box) => box.contains(el));

export function findShownPage(doc: Document = document): ShownPage {
  const outermost = new Map<Element, Element | null>();
  /** The outermost element around `el` that is not displayed. */
  const hiddenBox = (el: Element | null): Element | null => {
    if (!el || el === doc.body) return null;
    let box = outermost.get(el);
    if (box === undefined) {
      box = hiddenBox(el.parentElement) ?? (getComputedStyle(el).display === 'none' ? el : null);
      outermost.set(el, box);
    }
    return box;
  };

  const files = findFileElements(doc.body);
  const hidden = new Set<Element>();
  for (const el of [...doc.querySelectorAll(POST_ROOT_SELECTOR), ...files]) {
    const box = hiddenBox(el.parentElement);
    // A closed post hides its files, a closed topic its posts. Those are not pages.
    if (box && !box.closest(POST_ROOT_SELECTOR) && (box.matches(PAGE) || box.querySelector(PAGE))) hidden.add(box);
  }
  if (hidden.size === 0) return { root: doc.body, hidden };

  let root = files.find((file) => !hiddenBox(file)) ?? null;
  while (root?.parentElement && ![...hidden].some((box) => root!.parentElement!.contains(box))) root = root.parentElement;
  return { root, hidden };
}

export const isOnHiddenPage = (page: ShownPage, el: Element): boolean => holds(page.hidden, el);

export function samePage(a: ShownPage, b: ShownPage): boolean {
  return a.root === b.root && a.hidden.size === b.hidden.size && [...a.hidden].every((box) => b.hidden.has(box));
}
