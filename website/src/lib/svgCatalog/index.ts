/** SVG Design System — public barrel. Types live in ./types so sibling
 * modules never import from this file (breaks the former type-only cycle). */

export type { SvgItem, SvgCategory, ThreeDItem } from './types';
export { S } from './types';

export { categories } from './catalog';
export { threeDElements } from './threeD';
export { doodleItems } from './doodles';

export { resolvePlacementSvg } from './placements';

