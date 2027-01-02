/**
 * Element placement model for the overview decorative assets.
 */

import { categories as svgCategories, doodleItems, threeDElements } from './index';
import defaultPlacementsSeed from './defaultPlacements.v2.json';
import type { SvgItem } from './types';

export type PlacementType = 'float' | 'doodle' | '3d';

export type PlacementSection =
  | 'hero'
  | 'students'
  | 'problem'
  | 'features'
  | 'steps'
  | 'proof'
  | 'map'
  | 'cta'
  | 'general';

export interface ElementPlacement {
  id: string;
  /** Catalog item ID (e.g. 'F-1-1') or 'custom:xxx' for inline SVGs */
  sampleId: string;
  type: PlacementType;
  section: PlacementSection;
  /** Percent-based x from left (-25..125 allowed for bleed) */
  x: number;
  /** Percent-based y from top of entire page (-25..125 allowed for bleed) */
  y: number;
  /** Optional mobile-only x override in percent (-25..125) */
  mobileX?: number;
  /** Optional mobile-only y override in percent (-25..125) */
  mobileY?: number;
  /** Pixel width */
  size: number;
  /** Optional mobile-only size override in px */
  mobileSize?: number;
  /** 0..1 */
  opacity: number;
  /** Optional mobile-only opacity override (0..1) */
  mobileOpacity?: number;
  /** Degrees */
  rotate: number;
  /** Optional mobile-only rotation override (deg) */
  mobileRotate?: number;
  /** Animation speed in seconds (0 disables animation) */
  animDuration: number;
  /** Optional mobile-only animation duration override in seconds */
  mobileAnimDuration?: number;
  /** Paint color used as currentColor */
  color?: string;
  /** Optional mobile-only color override */
  mobileColor?: string;
  /** Layer order */
  zIndex?: number;
  /** Optional mobile-only z-index override */
  mobileZIndex?: number;
  /** Hidden but still kept in config */
  hidden?: boolean;
  /** Optional mobile-only visibility override */
  mobileHidden?: boolean;
  /** Locked against drag edits */
  locked?: boolean;
  /** Custom inline SVG markup (used when sampleId starts with 'custom:') */
  customSvg?: string;
  /** SVG viewBox (default '0 0 64 64') */
  viewBox?: string;
}

/** Built-in inline SVGs for semantic defaults and legacy mappings. */
const builtinSvgs: Record<string, { svg: string; viewBox: string }> = {
  'builtin:download-arrow': {
    viewBox: '0 0 64 64',
    svg: '<path d="M32 8v32"/><path d="M20 30l12 12 12-12"/><rect x="12" y="48" width="40" height="6" rx="2"/>'
  },
  'builtin:browser-puzzle': {
    viewBox: '0 0 64 64',
    svg: '<rect x="6" y="10" width="52" height="44" rx="4"/><line x1="6" y1="22" x2="58" y2="22"/><circle cx="14" cy="16" r="2"/><circle cx="22" cy="16" r="2"/><circle cx="30" cy="16" r="2"/><path d="M40 34h6v-4a3 3 0 0 1 6 0v4h6v6h-4a3 3 0 0 0 0 6h4v6H40V34z"/>'
  },
  'builtin:clock-forward': {
    viewBox: '0 0 64 64',
    svg: '<circle cx="28" cy="32" r="20"/><path d="M28 18v14l10 6"/><path d="M52 22l6 4-6 4"/><path d="M56 26l6 4-6 4"/>'
  },
  'builtin:stacked-files': {
    viewBox: '0 0 64 64',
    svg: '<rect x="10" y="8" width="32" height="40" rx="3"/><rect x="16" y="14" width="32" height="40" rx="3"/><line x1="22" y1="26" x2="42" y2="26"/><line x1="22" y1="34" x2="38" y2="34"/><line x1="22" y1="42" x2="34" y2="42"/><circle cx="50" cy="16" r="8"/><path d="M46 16l3 3 6-6"/>'
  },
  'builtin:split-screen': {
    viewBox: '0 0 64 64',
    svg: '<rect x="4" y="8" width="24" height="48" rx="3"/><rect x="36" y="8" width="24" height="48" rx="3"/><path d="M10 28l12 12M22 28L10 40"/><path d="M42 30l5 5 10-10"/>'
  },
  'builtin:shield-lock': {
    viewBox: '0 0 64 64',
    svg: '<path d="M32 6L10 16v16c0 16 22 24 22 24s22-8 22-24V16L32 6z"/><rect x="25" y="28" width="14" height="12" rx="2"/><path d="M28 28v-4a4 4 0 0 1 8 0v4"/><circle cx="32" cy="34" r="1.5"/>'
  },
  'builtin:code-brackets': {
    viewBox: '0 0 64 64',
    svg: '<path d="M22 14L6 32l16 18"/><path d="M42 14l16 18-16 18"/><line x1="36" y1="10" x2="28" y2="54"/>'
  },
  'builtin:globe-pins': {
    viewBox: '0 0 64 64',
    svg: '<circle cx="32" cy="32" r="24"/><ellipse cx="32" cy="32" rx="10" ry="24"/><path d="M8 32h48"/><path d="M12 18h40"/><path d="M12 46h40"/><circle cx="42" cy="18" r="4" fill="currentColor" opacity="0.15"/><circle cx="22" cy="40" r="3" fill="currentColor" opacity="0.15"/>'
  },
  'builtin:grad-cap': {
    viewBox: '0 0 64 64',
    svg: '<path d="M32 10L4 26l28 16 28-16L32 10z"/><path d="M16 34v14c0 4 16 8 16 8s16-4 16-8V34"/><line x1="56" y1="26" x2="56" y2="48"/><circle cx="56" cy="50" r="2"/>'
  },
  'builtin:rocket': {
    viewBox: '0 0 64 64',
    svg: '<path d="M32 4c-6 12-10 28-10 40h20c0-12-4-28-10-40z"/><path d="M22 44l-6 14h6z"/><path d="M42 44l6 14h-6z"/><circle cx="32" cy="28" r="4"/><path d="M28 58q4 4 8 0"/><circle cx="32" cy="62" r="1"/>'
  },
  'builtin:doodle-hero-files': {
    viewBox: '0 0 80 80',
    svg: '<rect x="10" y="20" width="24" height="30" rx="2" stroke="var(--green)" stroke-width="1.5" opacity="0.18"/><rect x="18" y="12" width="24" height="30" rx="2" stroke="var(--green)" stroke-width="1.5" opacity="0.14"/><rect x="26" y="4" width="24" height="30" rx="2" stroke="var(--green)" stroke-width="1.5" opacity="0.10"/><path d="M20 58v12h40V58" stroke="var(--green)" stroke-width="1.5" opacity="0.15" stroke-linecap="round"/><path d="M40 42v16" stroke="var(--green)" stroke-width="1.5" opacity="0.15" stroke-linecap="round"/><path d="M34 52l6 6 6-6" stroke="var(--green)" stroke-width="1.5" opacity="0.15" stroke-linecap="round" stroke-linejoin="round"/>'
  },
  'builtin:doodle-hero-browser': {
    viewBox: '0 0 70 70',
    svg: '<rect x="8" y="14" width="54" height="38" rx="4" stroke="var(--green)" stroke-width="1.5" opacity="0.15"/><line x1="8" y1="24" x2="62" y2="24" stroke="var(--green)" stroke-width="1" opacity="0.12"/><circle cx="16" cy="19" r="2" stroke="var(--green)" stroke-width="1" opacity="0.12"/><circle cx="23" cy="19" r="2" stroke="var(--green)" stroke-width="1" opacity="0.12"/><circle cx="30" cy="19" r="2" stroke="var(--green)" stroke-width="1" opacity="0.12"/><path d="M24 36h22M24 42h14" stroke="var(--green)" stroke-width="1" opacity="0.10" stroke-linecap="round"/>'
  }
};

const DEFAULT_Z_BASE = 12000;

function withHighDefaultZIndex(placements: ElementPlacement[]): ElementPlacement[] {
  return placements.map((placement, index) => ({
    ...placement,
    zIndex: (() => {
      const raw = typeof placement.zIndex === 'number' ? Math.max(0, Math.round(placement.zIndex)) : index;
      return raw >= DEFAULT_Z_BASE ? raw : DEFAULT_Z_BASE + raw;
    })()
  }));
}

/** Default placements used for fresh installs and hard reset.
 * Visual identity guard: maintain float + doodle + 3d mix and pinned star.
 * Guard assertions live in src/routes/overview.visual-guard.test.ts.
 */
export const defaultPlacements: ElementPlacement[] = withHighDefaultZIndex(
  defaultPlacementsSeed.placements as ElementPlacement[]
);

/** Look up a builtin SVG by sampleId. */
function getBuiltinSvg(sampleId: string): { svg: string; viewBox: string } | null {
  return builtinSvgs[sampleId] ?? null;
}

export function clonePlacements(placements: ElementPlacement[]): ElementPlacement[] {
  return placements.map((placement) => ({ ...placement }));
}

const SAFE_SVG_ELEMENTS = new Set([
  'circle',
  'ellipse',
  'g',
  'line',
  'path',
  'polygon',
  'polyline',
  'rect'
]);

const SAFE_SVG_ATTRIBUTES = new Set([
  'cx',
  'cy',
  'd',
  'fill',
  'fill-opacity',
  'fill-rule',
  'height',
  'opacity',
  'points',
  'r',
  'rx',
  'ry',
  'stroke',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-opacity',
  'stroke-width',
  'transform',
  'vector-effect',
  'width',
  'x',
  'x1',
  'x2',
  'y',
  'y1',
  'y2'
]);

function isSafeSvgAttributeValue(value: string): boolean {
  if (!value || value.length > 4096) return false;
  if (/[&<>`\u0000-\u001f\u007f]/.test(value)) return false;
  return !/(?:javascript:|data:|url\s*\(|expression\s*\(|@import)/i.test(value);
}

function hasOnlySafeSvgAttributes(rawAttributes: string): boolean {
  let offset = 0;
  const seen = new Set<string>();
  const attributePattern = /\s+([a-zA-Z][a-zA-Z0-9-]*)\s*=\s*(["'])(.*?)\2/gy;

  while (offset < rawAttributes.length) {
    attributePattern.lastIndex = offset;
    const match = attributePattern.exec(rawAttributes);
    if (!match) return rawAttributes.slice(offset).trim() === '';

    const name = match[1].toLowerCase();
    const value = match[3];
    if (!SAFE_SVG_ATTRIBUTES.has(name) || seen.has(name) || !isSafeSvgAttributeValue(value)) {
      return false;
    }
    seen.add(name);
    offset = attributePattern.lastIndex;
  }

  return true;
}

export function isSafeSvgMarkup(svg: string): boolean {
  if (!svg || svg.length > 50_000) return false;

  const openElements: string[] = [];
  const tagPattern = /<(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)([^<>]*?)(\/?)>/g;
  let offset = 0;
  let foundElement = false;

  for (const match of svg.matchAll(tagPattern)) {
    const index = match.index ?? 0;
    if (svg.slice(offset, index).trim() !== '') return false;

    const closing = match[1] === '/';
    const element = match[2].toLowerCase();
    const rawAttributes = match[3];
    const selfClosing = match[4] === '/';
    if (!SAFE_SVG_ELEMENTS.has(element)) return false;

    if (closing) {
      if (selfClosing || rawAttributes.trim() !== '' || openElements.pop() !== element) return false;
    } else {
      if (!hasOnlySafeSvgAttributes(rawAttributes)) return false;
      foundElement = true;
      if (!selfClosing) openElements.push(element);
    }

    offset = index + match[0].length;
  }

  return foundElement && openElements.length === 0 && svg.slice(offset).trim() === '';
}

/** Single SVG resolver for decorative placements — catalog builtins first,
 *  then custom svgs, then the float/doodle/3D catalogs. Shared by the
 *  overview page (editor-connected layer) and the site-wide ambient floats. */
export function resolvePlacementSvg(p: {
  sampleId: string;
  customSvg?: string | null;
  viewBox?: string | null;
}): { svg: string; viewBox: string } {
  const builtin = getBuiltinSvg(p.sampleId);
  if (builtin) return builtin;

  if (p.customSvg) {
    // Defense-in-depth: placements are validated on load, but the value that
    // reaches the {@html} sink is re-checked here so any future call path
    // that skips normalization cannot inject unfiltered SVG markup.
    if (isSafeSvgMarkup(p.customSvg)) {
      return { svg: p.customSvg, viewBox: p.viewBox || '0 0 64 64' };
    }
    return { svg: '', viewBox: p.viewBox || '0 0 64 64' };
  }

  for (const cat of svgCategories) {
    const item = cat.items.find((i: SvgItem) => i.id === p.sampleId);
    if (item) {
      return { svg: item.svg, viewBox: '0 0 64 64' };
    }
  }
  for (const d of doodleItems) {
    if (d.id === p.sampleId) {
      return { svg: d.svg, viewBox: '0 0 60 60' };
    }
  }
  for (const t of threeDElements) {
    if (t.id === p.sampleId) {
      return { svg: t.svg, viewBox: '0 0 120 110' };
    }
  }

  return {
    svg: '<text x="32" y="40" text-anchor="middle" font-size="24" fill="currentColor">?</text>',
    viewBox: '0 0 64 64'
  };
}
