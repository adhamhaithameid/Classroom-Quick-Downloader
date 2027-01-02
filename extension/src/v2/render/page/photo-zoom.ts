import { bumpOnce } from '../../../privacy/daily-bump';
// filepath: extension/src/v2/render/page/photo-zoom.ts
/**
 * PHOTO ZOOM (#1058): rest the mouse on a person's photo and see it large. On a
 * touch screen, hold a finger on it. A short tap stays Google's own.
 *
 * Google keeps every profile photo in all sizes: the size is part of the
 * address. Classroom often lays a click layer over a photo, so we ask the page
 * what is under the mouse, once the mouse stands still.
 */

const REST_MS = 120;
/** Before the browser opens its own menu for a long press, after about 500 ms. */
const HOLD_MS = 350;
/** A finger never stands still. Further than this it scrolls. */
const HOLD_MOVE = 10;
const SIZE = 256;
const GAP = 10;
/** Larger than this is already a picture, not a small profile photo. */
const LARGEST = 160;
const PERSON = /^(?:https?:)?\/\/lh\d+\.googleusercontent\.com\/(?:a|a-|ogw)\//;

/** The first letter of a name, for a person without a photo. Large, it says nothing new. */
const LETTER = /\/a\/[^=]+=[^/]*-mo\b/;

/** The address of the same photo, large. Null: not a person's photo. */
export function largePhoto(src: string): string | null {
  if (!PERSON.test(src) || LETTER.test(src)) return null;
  const url = src.startsWith('//') ? `https:${src}` : src;
  const size = `s${SIZE * 2}-c`;
  // The size starts at the first "=", and can hold another: "=s75-c-fbw=1".
  if (url.includes('=')) return url.replace(/=.*$/, `=${size}`);
  if (/\/s\d+[^/]*\/photo\.jpg$/.test(url)) return url.replace(/\/s\d+[^/]*\/(photo\.jpg)$/, `/${size}/$1`);
  return `${url}=${size}`;
}

function photoAt(x: number, y: number): { box: DOMRect; small: string; large: string } | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const small = el instanceof HTMLImageElement ? el.currentSrc || el.src : (/url\("?([^")]+)/.exec(getComputedStyle(el).backgroundImage)?.[1] ?? '');
    const large = small && largePhoto(small);
    const box = el.getBoundingClientRect();
    if (large && box.width <= LARGEST && box.width > 0) return { box, small, large };
  }
  return null;
}

let card: HTMLElement | null = null;
let over: DOMRect | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function hide(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  over = null;
  card?.classList.remove('cqd-open');
}

function show({ box, small, large }: { box: DOMRect; small: string; large: string }): void {
  if (!card?.isConnected) {
    card = document.createElement('div');
    card.className = 'cqd-photo';
    card.setAttribute('data-cqd-injected', 'true');
    // For the eye only: a screen reader already has the name beside the photo.
    card.setAttribute('aria-hidden', 'true');
    const style = document.createElement('style');
    style.textContent = CSS;
    card.append(style, document.createElement('img'));
    document.body.append(card);
  }
  over = box;
  const img = card.querySelector('img')!;
  // The small photo shows at once, and the large one covers it when it is here.
  img.style.backgroundImage = `url("${small}")`;
  if (img.src !== large) img.src = large;

  const right = box.right + GAP + SIZE <= window.innerWidth;
  const left = right ? box.right + GAP : Math.max(GAP, box.left - GAP - SIZE);
  const top = Math.min(Math.max(GAP, box.top + box.height / 2 - SIZE / 2), Math.max(GAP, window.innerHeight - SIZE - GAP));
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
  card.style.transformOrigin = `${right ? 0 : SIZE}px ${box.top + box.height / 2 - top}px`;
  card.classList.add('cqd-open');
  bumpOnce('used.zoom');
}

function onMove({ clientX: x, clientY: y, pointerType }: PointerEvent): void {
  if (pointerType === 'touch') return onTouchMove(x, y);
  if (over && x >= over.left && x <= over.right && y >= over.top && y <= over.bottom) return;
  hide();
  timer = setTimeout(() => {
    const photo = photoAt(x, y);
    if (photo) show(photo);
  }, REST_MS);
}

let finger: { x: number; y: number } | null = null;
/** The photo opened under a finger: the click and the menu of that touch are not for the page. */
let isHeld = false;

function onDown({ clientX: x, clientY: y, pointerType, isPrimary }: PointerEvent): void {
  // The touch that closes the photo does nothing else.
  isHeld = pointerType === 'touch' && card?.classList.contains('cqd-open') === true;
  hide();
  finger = null;
  if (pointerType !== 'touch' || !isPrimary || isHeld) return;
  finger = { x, y };
  timer = setTimeout(() => {
    const photo = photoAt(x, y);
    if (!photo) return;
    isHeld = true;
    show(photo);
  }, HOLD_MS);
}

function onTouchMove(x: number, y: number): void {
  if (finger && Math.hypot(x - finger.x, y - finger.y) > HOLD_MOVE) onRelease();
}

/** The photo stays until the next touch. A hold that was too short opens nothing. */
function onRelease(): void {
  finger = null;
  if (!isHeld && timer) clearTimeout(timer);
}

/** Stops what the browser makes of the touch that opened or closed the photo. */
function swallow(event: Event): void {
  if (!isHeld) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === 'click') isHeld = false;
}

/** The mouse left the page. A finger also "leaves" each time it goes up. */
const onLeave = ({ pointerType }: PointerEvent): void => {
  if (pointerType !== 'touch') hide();
};

const onKey = ({ key }: KeyboardEvent): void => {
  if (key === 'Escape') hide();
};

let running = false;

export function setPhotoZoom(on: boolean): void {
  if (on === running) return;
  running = on;
  const change = on ? 'addEventListener' : 'removeEventListener';
  document[change]('pointermove', onMove as EventListener, { passive: true } as AddEventListenerOptions);
  document[change]('pointerleave', onLeave as EventListener);
  document[change]('pointerdown', onDown as EventListener, true);
  document[change]('pointerup', onRelease, true);
  document[change]('pointercancel', onRelease, true);
  document[change]('click', swallow, true);
  document[change]('contextmenu', swallow, true);
  document[change]('scroll', hide, true);
  document[change]('keydown', onKey as EventListener);
  if (!on) {
    hide();
    card?.remove();
    card = null;
  }
}

const CSS = `
.cqd-photo {
  position: fixed;
  z-index: 2147483000;
  width: ${SIZE}px;
  height: ${SIZE}px;
  border-radius: 20px;
  background: #e4e7eb;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.08), 0 12px 32px rgba(0, 0, 0, 0.28);
  overflow: hidden;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transform: scale(0.92);
  transition: opacity 100ms ease-out, transform 100ms ease-out, visibility 0s 100ms;
}
.cqd-photo.cqd-open {
  opacity: 1;
  visibility: visible;
  transform: none;
  transition: opacity 140ms ease-out, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.cqd-photo img { display: block; width: 100%; height: 100%; object-fit: cover; background: center / cover no-repeat; }
html.cqd-reduce-motion .cqd-photo { transform: none; transition: none; }
@media (prefers-reduced-motion: reduce) { .cqd-photo { transform: none; transition: none !important; } }
`;
