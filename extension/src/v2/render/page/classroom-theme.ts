// filepath: extension/src/v2/render/page/classroom-theme.ts
/**
 * CLASSROOM THEME: light, dark, or the same as the device.
 *
 * Dark sets Google's color variables to Google's dark values. Then it walks the
 * stylesheets of the page and gives each fixed color its dark twin, inside the
 * rule itself. So the rule keeps its rank, no class name of Google is written
 * down here, and "light" puts every color back.
 *
 * A dark mode extension that already works on the page wins.
 */
import { getPageDomPort } from '../../../adapters/dom/mutation-observer-dom-port';
import { THEME_ATTRIBUTE } from '../../../ui/theme';
import { DARK_PALETTE, darkTwin, isTextOnPicture, type Use } from './dark-colors';

import type { ClassroomTheme } from '../../../ui/settings/store';
const STYLE_ID = 'cqd-classroom-theme';

const CSS = `
html[${THEME_ATTRIBUTE}="dark"] {
  ${DARK_PALETTE}
  color-scheme: dark;
  background-color: #131314;
}
html[${THEME_ATTRIBUTE}="dark"] body { color: #e3e3e3; background-color: #131314; }
`;

const USES: Record<string, Use> = {
  color: 'text',
  fill: 'text',
  'background-color': 'surface',
  'border-top-color': 'line',
  'border-right-color': 'line',
  'border-bottom-color': 'line',
  'border-left-color': 'line',
  // The cards of the Gemini page: a class rule puts white or a pastel in here.
  '--gm3-card-filled-container-color': 'surface',
};

interface Change {
  style: CSSStyleDeclaration;
  property: string;
  was: string;
}
const changes: Change[] = [];
let seenRules = new WeakSet<CSSRule>();
let seenLength = new WeakMap<CSSStyleSheet, number>();

function rulesOf(sheet: CSSStyleSheet | CSSGroupingRule): CSSRule[] {
  try {
    return [...sheet.cssRules];
  } catch {
    return []; // A sheet of another site: the browser keeps it closed.
  }
}

/** The browser gives colors back as rgb(), except the names. */
const NAMED: Record<string, string> = { white: 'rgb(255, 255, 255)', black: 'rgb(0, 0, 0)' };

function turn(rule: CSSRule): void {
  if (!seenRules.has(rule)) {
    seenRules.add(rule);
    const style = (rule as CSSStyleRule).style as CSSStyleDeclaration | undefined;
    if (style && 'selectorText' in rule) {
      for (const [property, use] of Object.entries(USES)) {
        const was = style.getPropertyValue(property);
        const isWhite = use === 'text' && isTextOnPicture(was) && !style.getPropertyValue('background-color') && !style.getPropertyValue('background');
        const twin = isWhite ? '#fff' : was && darkTwin(NAMED[was] ?? was, use);
        if (!twin) continue;
        changes.push({ style, property, was });
        style.setProperty(property, twin, style.getPropertyPriority(property));
      }
    }
  }
  if ('cssRules' in rule) rulesOf(rule as CSSGroupingRule).forEach(turn);
}

/** Google adds stylesheets, and rules to old ones, as the user moves around. */
function turnNewRules(): void {
  for (const sheet of document.styleSheets) {
    const owner = sheet.ownerNode as Element | null;
    if (owner?.id?.startsWith('cqd-') || owner?.hasAttribute?.('data-cqd-injected')) continue;
    const rules = rulesOf(sheet);
    if (seenLength.get(sheet) === rules.length) continue;
    seenLength.set(sheet, rules.length);
    rules.forEach(turn);
  }
}

function putBack(): void {
  for (const { style, property, was } of changes.splice(0)) style.setProperty(property, was, style.getPropertyPriority(property));
  seenRules = new WeakSet();
  seenLength = new WeakMap();
}

const holdsStyle = ({ type, addedNodes }: MutationRecord): boolean =>
  type === 'childList' && [...addedNodes].some((node) => node.nodeName === 'STYLE' || node.nodeName === 'LINK');

let stopWatching: (() => void) | null = null;
let waiting: ReturnType<typeof setTimeout> | null = null;

function soon(): void {
  waiting ??= setTimeout(() => {
    waiting = null;
    if (isDark()) turnNewRules();
  }, 50);
}

const isDark = (): boolean => document.documentElement.getAttribute(THEME_ATTRIBUTE) === 'dark';

function show(dark: boolean): void {
  const html = document.documentElement;
  if (html.hasAttribute('data-darkreader-scheme')) dark = false;
  if (dark === isDark()) return;
  if (!dark) {
    html.removeAttribute(THEME_ATTRIBUTE);
    stopWatching?.();
    stopWatching = null;
    document.removeEventListener('load', soon, true);
    putBack();
    return;
  }
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    html.append(style);
  }
  html.setAttribute(THEME_ATTRIBUTE, 'dark');
  turnNewRules();
  stopWatching = getPageDomPort().observe({ childList: true, subtree: true }, (records) => {
    if (records.some(holdsStyle)) soon();
  });
  // A <link> has its rules only after it loads.
  document.addEventListener('load', soon, true);
}

const device = (): MediaQueryList | null => window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
let current: ClassroomTheme = 'light';
let deviceWatched = false;

export function applyClassroomTheme(theme: ClassroomTheme): void {
  current = theme;
  if (theme === 'auto' && !deviceWatched) {
    deviceWatched = true;
    device()?.addEventListener('change', () => applyClassroomTheme(current));
  }
  show(theme === 'dark' || (theme === 'auto' && device()?.matches === true));
}
