// filepath: src/ui/theme.ts

/**
 * THEME DETECTOR: is the page that we draw on dark or light?
 *
 * The one answer for every engine. V1, V2/V4 and the badges each had their own
 * detector, and they did not agree. The computer's own dark mode says nothing
 * here: Classroom stays light on a dark computer.
 */

/** Set on <html> by our own dark theme for Classroom (src/v2/render/page/classroom-theme.ts). */
export const THEME_ATTRIBUTE = 'data-cqd-theme';

const POST = '[data-stream-item-id], [data-cqd-post]';
const DARK_CLASSES = ['dark', 'dark-theme', 'dark-mode', 'theme-dark', 'night', 'gm3-dark-theme', 'cqd-theme-dark'];
/** Everything of ours that has a dark look. */
const OUR_PARTS = '.cqd-btn, .cqd-flag, .cqd-both-badge, .cqd-overlay-container, .cqd-run-panel, .cqd-picker';

/** Returns true if the page content area is visually dark. */
// light mode users scare me
export function isPageDark(): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const { documentElement: html, body } = document;

  // Dark Reader says it outright.
  const drScheme = html.getAttribute('data-darkreader-scheme');
  if (drScheme) return drScheme === 'dark';

  // Whole class names only: Google's random names can contain "dark".
  if (html.getAttribute(THEME_ATTRIBUTE) === 'dark' || html.getAttribute('data-theme') === 'dark' || body.getAttribute('data-theme') === 'dark') return true;
  if (DARK_CLASSES.some((name) => html.classList.contains(name) || body.classList.contains(name))) return true;

  // Measure the surface that we draw on. 128 is mid gray, which is too early
  // for the gray surfaces of a light page.
  const surface = document.querySelector<HTMLElement>(POST) ?? document.querySelector<HTMLElement>('[role="main"]') ?? body;
  return parseBrightness(getEffectiveBackgroundColor(surface)) < 105;
}

/** Attributes of <html> and <body> that dark mode extensions and pages set. */
export const THEME_ATTRIBUTES = ['data-theme', 'data-darkreader-scheme', THEME_ATTRIBUTE];

/** A change on <html> or <body>, the only places a page theme is switched. */
export function canChangeTheme({ type, target }: MutationRecord): boolean {
  return type === 'attributes' && (target === document.documentElement || target === document.body);
}

/** Give every button and badge on the page the look of the page as it is now. */
export function syncTheme(): void {
  const dark = isPageDark();
  for (const part of document.querySelectorAll(OUR_PARTS)) part.classList.toggle('cqd-theme-dark', dark);
}

/** The background that is really behind an element. A see-through color is not black. */
function getEffectiveBackgroundColor(start: HTMLElement): string {
  for (let el: HTMLElement | null = start; el; el = el.parentElement) {
    const color = window.getComputedStyle(el).backgroundColor;
    if (color && color !== 'transparent' && alphaOf(color) >= 0.5) return color;
  }
  return 'rgb(255, 255, 255)';
}

function alphaOf(color: string): number {
  const alpha = /^rgba\(.*?([\d.]+)\s*\)$/.exec(color)?.[1];
  return alpha === undefined ? 1 : Number(alpha);
}

/**
 * Helper: Calculates brightness (0-255) from an RGB(A) string.
 * Uses the HSP color formula: sqrt(0.299*R^2 + 0.587*G^2 + 0.114*B^2)
 */
function parseBrightness(rgbString: string): number {
  const match = rgbString.match(/(\d+),\s*(\d+),\s*(\d+)/);
  if (!match) {
    // If we can't parse it, assume bright so we don't accidentally flip to dark mode.
    return 255;
  }

  const r = parseInt(match[1], 10);
  const g = parseInt(match[2], 10);
  const b = parseInt(match[3], 10);

  // HSP equation is perceived brightness
  // math is hard so I'll just trust this formula
  const brightness = Math.sqrt(
    0.299 * (r * r) +
    0.587 * (g * g) +
    0.114 * (b * b)
  );

  return brightness;
}
