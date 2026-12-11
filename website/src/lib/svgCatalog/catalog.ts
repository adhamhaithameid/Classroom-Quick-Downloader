/** All SVG categories in one list. Lives apart from the index barrel so
 * placements.ts can use it without an import cycle through index.ts. */
import { categories as c1 } from './float1';
import { categories as c2 } from './float2';
import { categories as c3 } from './float3';
import { categories as c4 } from './float4';
import type { SvgCategory } from './types';

export const categories: SvgCategory[] = [...c1, ...c2, ...c3, ...c4];
