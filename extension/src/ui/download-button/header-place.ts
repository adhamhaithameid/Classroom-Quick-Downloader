// filepath: extension/src/ui/download-button/header-place.ts
/**
 * HEADER PLACE: puts "Download post" and "Download all classroom" in a header,
 * just before the three-dots menu, for every engine.
 *
 * The header is found from the menu and the text around it, not from Google's
 * class names. After layout the place is measured. A button that would cover
 * text or the menu, leave the header, or cut the title short tries again without
 * its number of files, so it needs less room, and then in the gap before the due
 * date, where it takes no room at all. If nothing fits, the post button gets its own line right under the header, and the class button
 * shows its icon only. So does the post button of a closed Classwork row, which has one line only, and every post button on a phone. It is measured again when the width changes.
 */

import { POST_ROOT_SELECTOR } from '../../detect/structure/post-root';
import { bumpOnce } from '../../privacy/daily-bump';

const MENU = [
  '[data-guided-help-id="streamItemActionMenuGH"]',
  '[aria-haspopup="menu"]',
  '[aria-haspopup="true"]',
  '.kpDQ8', // Google's box around the three dots
].join(', ');
/** The button opens this much when it shows its number of files. */
const ROOM = 90;

interface Place {
  btn: HTMLElement;
  /** The header the button must stay in. Its width does not depend on the button. */
  header: Element;
  /** What the button must not cover, besides text. */
  keepClear: string;
  /** Puts the button in the header row. Null when the row cannot hold it. */
  inRow: (() => void) | null;
  noRoom: () => void;
  width: number;
}

const places = new WeakMap<Element, Place>();
const placeOf = new WeakMap<Element, Place>();
let observer: ResizeObserver | null = null;

/** Not text to a reader: our button, icon fonts ("more_vert"), hidden labels. */
const NOT_TEXT = '.cqd-btn, button, i, [aria-hidden="true"], [role="tooltip"], style, script';

function textNodes(root: Element): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    // Google marks a whole page aria-hidden when it hides it. Only marks inside count.
    const notText = text.parentElement?.closest(NOT_TEXT);
    if (text.data.trim() && !(notText && root.contains(notText))) found.push(text);
  }
  return found;
}

const hasText = (el: Element) => textNodes(el).length > 0;
const isRow = (el: Element) => {
  const { display, flexDirection } = getComputedStyle(el);
  return display.endsWith('flex') && !flexDirection.startsWith('column');
};
const isOutOfFlow = (el: Element) => ['absolute', 'fixed'].includes(getComputedStyle(el).position);

/** The first menu button at or inside `anchor`. */
export function findMenu(anchor: Element): HTMLElement | null {
  if (anchor.matches(MENU)) return anchor as HTMLElement;
  return anchor.querySelector<HTMLElement>(MENU);
}

/** The header menu that comes before `content` on the page, inside main. */
export function findMenuBefore(content: Element): HTMLElement | null {
  let scope = content.parentElement;
  while (scope && scope !== document.body) {
    const menu = [...scope.querySelectorAll<HTMLElement>(MENU)].find(
      (el) => el.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING && !el.contains(content),
    );
    if (menu) return menu;
    if (scope.matches('main, [role="main"]')) return null;
    scope = scope.parentElement;
  }
  return null;
}

/** The whole post: Google also marks parts inside a post as posts. */
function postAround(el: Element): Element | null {
  const post = el.closest(POST_ROOT_SELECTOR);
  return post && (postAround(post.parentElement ?? document.body) ?? post);
}

function planPlace(btn: HTMLElement, menu: HTMLElement): Place | null {
  // Climb from the menu to the row that also holds text: the title, the name.
  // Never past the post, or the button ends up at the top of the whole page.
  const edge = postAround(menu) ?? menu.closest('main, [role="main"]') ?? document.body;
  let slot = menu;
  while (slot !== edge && slot.parentElement && ![...slot.parentElement.children].some((el) => el !== slot && hasText(el))) {
    slot = slot.parentElement;
  }
  const row = slot.parentElement;
  if (slot === edge || !row || row === document.body) return null;

  const ownLine = (header: HTMLElement) => () => {
    btn.classList.add('cqd-own-line');
    header.after(btn);
  };
  if (isRow(row) && !isOutOfFlow(slot)) {
    return { btn, header: row, keepClear: MENU, width: 0, inRow: () => row.insertBefore(btn, slot), noRoom: ownLine(row) };
  }
  // The menu floats over the header: the first element with text is the header.
  const header = [...row.children].find((el) => el !== slot && hasText(el)) as HTMLElement;
  const inRow = isRow(header)
    ? () => {
        header.append(btn);
        btn.classList.add('cqd-beside-menu');
      }
    : null;
  return { btn, header, keepClear: MENU, width: 0, inRow, noRoom: ownLine(header) };
}

/** In the row; there without the number of files; in the gap before the date; there as an icon; or not in the row. */
type Mode = 'row' | 'tight' | 'gap' | 'icon' | 'out';

function put({ btn, inRow, noRoom }: Place, mode: Mode): void {
  btn.classList.remove('cqd-own-line', 'cqd-beside-menu', 'cqd-compact', 'cqd-over-space');
  btn.classList.toggle('cqd-tight', mode !== 'row' && mode !== 'out');
  btn.classList.toggle('cqd-in-gap', mode === 'gap');
  btn.classList.toggle('cqd-compact', mode === 'icon');
  btn.style.insetInlineEnd = '';
  if (mode !== 'out' && inRow) inRow();
  else noRoom();
}

const overlaps = (a: DOMRect, b: DOMRect) =>
  b.width > 0 && b.height > 0 && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

const isClipBox = (el: Element) => getComputedStyle(el).overflowX !== 'visible' && el.getBoundingClientRect().width > 1;

/** The title is cut short: its text goes past the box that clips it. */
function isCut(text: DOMRect, from: Element, header: Element): boolean {
  for (let el = from; header.contains(el); el = el.parentElement!) {
    if (!isClipBox(el)) continue;
    const clip = el.getBoundingClientRect();
    if (text.right > clip.right + 1 || text.left < clip.left - 1) return true;
  }
  return false;
}

/** The part of the text that a reader sees: the boxes around it clip the rest. */
function visiblePart(text: DOMRect, from: Element, header: Element): DOMRect {
  let { left, right } = text;
  for (let el = from; header.contains(el); el = el.parentElement!) {
    if (!isClipBox(el)) continue;
    const clip = el.getBoundingClientRect();
    left = Math.max(left, clip.left);
    right = Math.min(right, clip.right);
  }
  return { left, right, width: right - left, top: text.top, bottom: text.bottom, height: text.height } as DOMRect;
}

/**
 * The header's text keeps its place and stays whole. The icon is the last
 * chance: Google itself cuts a long title on a phone, so there it may be cut.
 */
function leavesText(box: DOMRect, header: Element, mayCut: boolean): boolean {
  const range = document.createRange();
  return textNodes(header).every((text) => {
    const from = text.parentElement!;
    range.selectNodeContents(text);
    return [...range.getClientRects()].every((rect) =>
      mayCut ? !overlaps(box, visiblePart(rect, from, header)) : !overlaps(box, rect) && !isCut(rect, from, header),
    );
  });
}

function fits({ btn, header, keepClear }: Place, mode: Mode): boolean {
  const box = btn.getBoundingClientRect();
  const limits = header.getBoundingClientRect();
  if (box.left < limits.left - 1 || box.right > limits.right + 1) return false;
  const near = [...(header.parentElement ?? header).querySelectorAll(keepClear)];
  // On a phone the button can push the three dots out of the row.
  const isPushedOut = near.some((el) => {
    const dots = el.getBoundingClientRect();
    return el !== btn && header.contains(el) && dots.width > 0 && (dots.right > limits.right + 1 || dots.left < limits.left - 1);
  });
  if (isPushedOut) return false;
  return leavesText(box, header, mode === 'icon') && !near.some((el) => el !== btn && overlaps(box, el.getBoundingClientRect()));
}

/** How far the last text of the header, the due date, starts from the header's end. */
function lastTextStart(header: Element): number {
  const range = document.createRange();
  range.selectNodeContents(textNodes(header).at(-1) ?? header);
  const text = range.getBoundingClientRect();
  const box = header.getBoundingClientRect();
  return getComputedStyle(header).direction === 'rtl' ? text.right - box.left : box.right - text.left;
}

/** Tries one mode for all places at once: write, read, write. Gives back those with no room. */
function withoutRoom(tried: Place[], mode: Mode): Place[] {
  tried.forEach((place) => put(place, mode));
  if (mode === 'gap') {
    const ends = tried.map(({ header }) => lastTextStart(header));
    tried.forEach(({ btn }, i) => (btn.style.insetInlineEnd = `${ends[i]}px`));
  }
  const widths = tried.map(({ btn }) => btn.getBoundingClientRect().width);
  const room = mode === 'row' ? ROOM : 0;
  tried.forEach(({ btn }, i) => (btn.style.minWidth = `${widths[i] + room}px`));
  const failed = tried.filter((place) => !fits(place, mode));
  tried.forEach(({ btn }) => (btn.style.minWidth = ''));
  return failed;
}

/** The place of this header, when its width is not the one we measured before. */
function changedPlace(header: Element): Place[] {
  const place = places.get(header);
  const width = header.getBoundingClientRect().width;
  if (!place || !width || Math.abs(width - place.width) < 1) return [];
  place.width = width;
  return place.inRow && place.btn.isConnected ? [place] : [];
}

/** A closed Classwork row. Its own line would be hidden with the rest of the post. */
const isClosedRow = ({ header }: Place): boolean =>
  header.closest('li')?.querySelector('[aria-expanded="false"]:not([aria-haspopup])') != null;

const isPhone = (): boolean => typeof matchMedia === 'function' && matchMedia('(max-width: 600px)').matches;

/** Runs after layout, for all changed headers at once. */
function measure(headers: Element[]): void {
  const places = headers.flatMap(changedPlace);
  // On a phone every button in a header is the same small icon with its number
  // of files, so a list of rows has one straight column of them.
  const small = isPhone() ? places.filter(({ btn }) => btn.dataset.cqdScope === 'post') : [];
  let left = places.filter((place) => !small.includes(place));
  for (const mode of ['row', 'tight', 'gap'] as const) left = withoutRoom(left, mode);
  const closed = left.filter(isClosedRow);
  const homeless = [...left.filter((place) => !closed.includes(place)), ...withoutRoom([...closed, ...small], 'icon')];
  homeless.forEach((place) => put(place, 'out'));
}

/** Put `btn` in the header that holds `menu`. False: there is no such header. */
export function placeInHeader(btn: HTMLElement, menu: HTMLElement | null): boolean {
  const place = menu && planPlace(btn, menu);
  if (!place) return false;
  start(place);
  return true;
}

/** Put the class button right after the class name in Classroom's top bar. */
export function placeAfterTitle(btn: HTMLElement, title: HTMLElement): boolean {
  const header = title.closest('nav, header, [role="banner"]');
  if (!header) return false;
  const inRow = () => {
    // Google gives the title half of the bar. The button may use the other half.
    btn.classList.add('cqd-over-space');
    title.after(btn);
  };
  const noRoom = () => {
    btn.classList.add('cqd-compact');
    title.after(btn);
  };
  start({ btn, header, keepClear: 'button, img, [role="button"]', width: 0, inRow, noRoom });
  return true;
}

function start(place: Place): void {
  bumpOnce('saw');
  place.btn.classList.add('cqd-in-header');
  put(place, 'row');
  places.set(place.header, place);
  placeOf.set(place.btn, place);
  if (typeof ResizeObserver === 'undefined') return;
  observer ??= new ResizeObserver((entries) => measure(entries.map((entry) => entry.target)));
  // A new button in a header that is already watched must be measured too.
  observer.unobserve(place.header);
  observer.observe(place.header);
}

/** Something else in the header changed, for example a tag: is there still room? */
export function measureAgain(scope: Element): void {
  for (const btn of scope.querySelectorAll('.cqd-btn.cqd-in-header')) {
    const place = placeOf.get(btn);
    if (!place) continue;
    place.width = 0;
    observer?.unobserve(place.header);
    observer?.observe(place.header);
  }
}
