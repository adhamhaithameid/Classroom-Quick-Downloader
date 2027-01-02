// filepath: extension/src/ui/download-button/icons.ts
/**
 * The icons of the buttons, badges and page messages. Paths from Lucide.
 *
 * Lucide (https://lucide.dev/license): ISC License, Copyright (c) 2026 Lucide
 * Icons and Contributors. "check" and "x" come from Feather: MIT License,
 * Copyright (c) 2013-present Cole Bemis. Full texts: public/licenses/lucide.txt.
 */

const PATHS = {
  'arrow-down-to-line': '<path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
};

export type IconName = keyof typeof PATHS;

const svg = (name: IconName, extra: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${PATHS[name]}</svg>`;

/** For innerHTML: takes the text color. */
export const lineIcon = (name: IconName, size = 16): string =>
  svg(name, `width="${size}" height="${size}" aria-hidden="true"`);

/** For a CSS mask: only the shape counts, the color comes from background-color. */
const asUrl = (name: IconName): string => `url("data:image/svg+xml;utf8,${encodeURIComponent(svg(name, '').replace('currentColor', '#000'))}")`;

export const ARROW_ICON = asUrl('arrow-down-to-line');
export const CROSS_ICON = asUrl('x');
export const CHECK_ICON = asUrl('check');
