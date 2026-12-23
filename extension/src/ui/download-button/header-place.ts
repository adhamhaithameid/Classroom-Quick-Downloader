// filepath: extension/src/ui/download-button/header-place.ts
/**
 * HEADER PLACE: puts "Download post" and "Download all classroom" in a header,
 * just before the three-dots menu, for every engine.
 *
 * The header is found from the menu and the text around it, not from Google's
 * class names. After layout the place is measured. A button that would cover
 * text or the menu, leave the header, or cut the title short does not stay: the
 * post button gets its own line right under the header, the class button shows
 * its icon only. It is measured again when the width changes.
 */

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
let observer: ResizeObserver | null = null;

/** Not text to a reader: our button, icon fonts ("more_vert"), hidden labels. */
const NOT_TEXT = '.cqd-btn, button, i, [aria-hidden="true"], [role="tooltip"], style, script';

function textNodes(root: Element): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    if (text.data.trim() && !text.parentElement?.closest(NOT_TEXT)) found.push(text);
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

function planPlace(btn: HTMLElement, menu: HTMLElement): Place | null {
  // Climb from the menu to the row that also holds text: the title, the name.
  let slot = menu;
  while (slot.parentElement && ![...slot.parentElement.children].some((el) => el !== slot && hasText(el))) {
    slot = slot.parentElement;
    if (slot === document.body) return null;
  }
  const row = slot.parentElement;
  if (!row || row === document.documentElement) return null;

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

function put({ btn, inRow, noRoom }: Place, inHeader: boolean): void {
  btn.classList.remove('cqd-own-line', 'cqd-beside-menu', 'cqd-compact', 'cqd-over-space');
  if (inHeader && inRow) inRow();
  else noRoom();
}

const overlaps = (a: DOMRect, b: DOMRect) =>
  b.width > 0 && b.height > 0 && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;

/** The title is cut short: its text goes past the box that clips it. */
function isCut(text: DOMRect, from: Element, header: Element): boolean {
  for (let el: Element | null = from; el && header.contains(el); el = el.parentElement) {
    if (getComputedStyle(el).overflowX === 'visible') continue;
    const clip = el.getBoundingClientRect();
    if (clip.width > 1 && (text.right > clip.right + 1 || text.left < clip.left - 1)) return true;
  }
  return false;
}

function fits({ btn, header, keepClear }: Place): boolean {
  const box = btn.getBoundingClientRect();
  const limits = header.getBoundingClientRect();
  if (box.left < limits.left - 1 || box.right > limits.right + 1) return false;

  const range = document.createRange();
  for (const text of textNodes(header)) {
    range.selectNodeContents(text);
    if ([...range.getClientRects()].some((rect) => overlaps(box, rect) || isCut(rect, text.parentElement!, header))) return false;
  }
  return ![...(header.parentElement ?? header).querySelectorAll(keepClear)].some(
    (el) => el !== btn && overlaps(box, el.getBoundingClientRect()),
  );
}

/** Runs after layout, for all changed headers at once: write, read, write. */
function measure(headers: Iterable<Element>): void {
  const changed: Place[] = [];
  for (const el of headers) {
    const place = places.get(el);
    const width = el.getBoundingClientRect().width;
    if (!place || !width || Math.abs(width - place.width) < 1) continue;
    place.width = width;
    if (place.inRow && place.btn.isConnected) changed.push(place);
  }
  for (const place of changed) {
    put(place, true);
  }
  const widths = changed.map(({ btn }) => btn.getBoundingClientRect().width);
  changed.forEach(({ btn }, i) => (btn.style.minWidth = `${widths[i] + ROOM}px`));
  const failed = changed.filter((place) => !fits(place));
  changed.forEach(({ btn }) => (btn.style.minWidth = ''));
  failed.forEach((place) => put(place, false));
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
  place.btn.classList.add('cqd-in-header');
  put(place, true);
  places.set(place.header, place);
  if (typeof ResizeObserver === 'undefined') return;
  observer ??= new ResizeObserver((entries) => measure(entries.map((entry) => entry.target)));
  // A new button in a header that is already watched must be measured too.
  observer.unobserve(place.header);
  observer.observe(place.header);
}
