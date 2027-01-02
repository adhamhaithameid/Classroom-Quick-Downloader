// filepath: extension/src/v2/render/page/dark-colors.ts
/**
 * DARK COLORS: Google's own dark palette, and the dark twin of a fixed color.
 *
 * Classroom paints most parts with the --gm3-sys-color-* variables, always with
 * a light fallback. The values below are the dark set that ships in Google's own
 * stylesheet on the Classroom page, so the page looks as Google drew it. Older
 * parts (dialogs, menus, fields) have fixed colors: darkTwin() turns those.
 */

const PALETTE: Record<string, string> = {
  background: '#131314',
  error: '#f2b8b5',
  'error-container': '#8c1d18',
  'inverse-on-surface': '#303030',
  'inverse-primary': '#0b57d0',
  'inverse-surface': '#e3e3e3',
  'on-background': '#e3e3e3',
  'on-error': '#601410',
  'on-error-container': '#f9dedc',
  'on-primary': '#062e6f',
  'on-primary-container': '#d3e3fd',
  'on-primary-fixed': '#041e49',
  'on-primary-fixed-variant': '#0842a0',
  'on-secondary': '#003355',
  'on-secondary-container': '#c2e7ff',
  'on-secondary-fixed': '#001d35',
  'on-secondary-fixed-variant': '#004a77',
  'on-surface': '#e3e3e3',
  'on-surface-variant': '#c4c7c5',
  'on-tertiary': '#0a3818',
  'on-tertiary-container': '#c4eed0',
  'on-tertiary-fixed': '#072711',
  'on-tertiary-fixed-variant': '#0f5223',
  outline: '#8e918f',
  'outline-variant': '#444746',
  primary: '#a8c7fa',
  'primary-container': '#0842a0',
  'primary-fixed': '#d3e3fd',
  'primary-fixed-dim': '#a8c7fa',
  scrim: '#000000',
  secondary: '#7fcfff',
  'secondary-container': '#004a77',
  'secondary-fixed': '#c2e7ff',
  'secondary-fixed-dim': '#7fcfff',
  shadow: '#000000',
  surface: '#131314',
  'surface-bright': '#37393b',
  'surface-container': '#1e1f20',
  'surface-container-high': '#282a2c',
  'surface-container-highest': '#333537',
  'surface-container-low': '#1b1b1b',
  'surface-container-lowest': '#0e0e0e',
  'surface-dim': '#131314',
  'surface-tint': '#d1e1ff',
  'surface-variant': '#444746',
  tertiary: '#6dd58c',
  'tertiary-container': '#0f5223',
  'tertiary-fixed': '#c4eed0',
  'tertiary-fixed-dim': '#6dd58c',
};

type Rgb = [number, number, number];
const hex = (color: string): Rgb => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as Rgb;

/** The palette as declarations. Google reads some colors as "r,g,b" too. */
export const DARK_PALETTE = Object.entries(PALETTE)
  .flatMap(([name, color]) => [
    `--gm3-sys-color-${name}: ${color} !important;`,
    `--gm3-sys-color-${name}-rgb: ${hex(color).join(',')} !important;`,
  ])
  .join('\n  ');

/** What a color is used for. The same gray needs another twin as text or as a surface. */
export type Use = 'text' | 'surface' | 'line';

/** Google's older blues and reds as text: too dark to read on a dark surface. */
const TEXT_TWINS: Record<string, string> = {
  ...Object.fromEntries(['26,115,232', '25,103,210', '23,78,166', '24,90,188', '51,103,214', '41,98,255', '98,0,238'].map((blue) => [blue, PALETTE.primary!])),
  ...Object.fromEntries(['217,48,37', '213,0,0', '197,34,31'].map((red) => [red, PALETTE.error!])),
};
/** Light blue surfaces that carry that blue text. */
const SURFACE_TWINS: Record<string, string> = {
  '232,240,254': PALETTE['primary-container']!,
  '194,231,255': PALETTE['secondary-container']!,
};

/** White text on a class picture. In the dark palette these two names are dark. */
const ON_PICTURE = /^var\(--gm3-sys-color-(?:surface|on-primary),\s*(?:#fff|#ffffff|white|rgb\(255, 255, 255\))\)$/i;
export const isTextOnPicture = (value: string): boolean => ON_PICTURE.test(value.trim());

/** A variable keeps its color as written: "#e7f2ff". */
function asRgb(color: string): string {
  const short = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
  if (!short) return color;
  return `rgb(${hex(`#${short.length === 3 ? short.replace(/./g, '$&$&') : short}`).join(',')})`;
}

/** WCAG luminance, 0 to 1. */
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The same hue with another saturation and lightness. */
function sameHue([r, g, b]: Rgb, saturation: number, lightness: number): Rgb {
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  const sixth = max === r ? (g - b) / span : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  const a = saturation * Math.min(lightness, 1 - lightness);
  return [0, 8, 4].map((n) => {
    const k = (n + sixth * 2 + 12) % 12;
    return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  }) as Rgb;
}

/**
 * A pastel surface (class letters, post icons, Gemini cards): a dark box with a
 * tint of the same color. A paler pastel gets a darker box, so two colors of one
 * hue still differ.
 */
function darkTint(color: Rgb): string {
  // The brightness of the box, not the HSL lightness: a green looks much lighter
  // than a blue of the same HSL lightness.
  const target = 0.032 + (1 - luminance(color)) * 0.09;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 12; i += 1) {
    const middle = (low + high) / 2;
    if (luminance(sameHue(color, 0.5, middle)) < target) low = middle;
    else high = middle;
  }
  return `rgb(${sameHue(color, 0.5, low).join(', ')})`;
}

/**
 * The dark twin of a fixed color, or null to leave it. Grays, the few blues and
 * reds above, pastel surfaces, and the deep colored text that sits on them.
 * A strong colored surface keeps its look, because its text was chosen for it.
 */
export function darkTwin(color: string, use: Use): string | null {
  const parts = /^rgba?\(([^)]+)\)$/.exec(asRgb(color.trim()))?.[1]?.split(/[\s,/]+/).filter(Boolean).map(Number);
  if (!parts || parts.length < 3 || parts.some(Number.isNaN)) return null;
  const [r, g, b, alpha = 1] = parts as [number, number, number, number?];
  if (alpha === 0) return null;
  const key = `${r},${g},${b}`;
  const twin = use === 'text' ? TEXT_TWINS[key] : use === 'surface' ? SURFACE_TWINS[key] : undefined;
  if (twin && alpha === 1) return twin;

  const bright = 0.299 * r + 0.587 * g + 0.114 * b;
  const isGray = Math.max(r, g, b) - Math.min(r, g, b) <= 14;
  if (!isGray) {
    if (alpha !== 1) return null;
    if (use === 'surface' && luminance([r, g, b]) > 0.65) return darkTint([r, g, b]);
    // Deep colored text (a class letter) becomes a light color of the same hue.
    return use === 'text' && luminance([r, g, b]) < 0.2 ? `rgb(${sameHue([r, g, b], 0.8, 0.84).join(', ')})` : null;
  }
  const withAlpha = (name: string): string => (alpha === 1 ? PALETTE[name]! : `rgba(${hex(PALETTE[name]!).join(',')},${alpha})`);

  if (use === 'surface') {
    if (bright > 250) return withAlpha('surface-container');
    if (bright > 200) return withAlpha('surface-container-high');
    // A see-through black is a hover or a line on a light page.
    return alpha < 0.5 && bright < 110 ? withAlpha('on-surface') : null;
  }
  if (use === 'line') return bright > 180 ? withAlpha('outline-variant') : bright < 110 ? withAlpha('outline') : null;
  if (bright >= 130) return null;
  return withAlpha(bright < 50 ? 'on-surface' : 'on-surface-variant');
}
