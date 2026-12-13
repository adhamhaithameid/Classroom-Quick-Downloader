import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs tool, no type declarations
import { BUDGETS, check } from '../tools/check-bundle-budget.mjs';

const ok = {
  totalBytes: 1_000,
  contentScriptsGzipBytes: 100,
  largest: { rel: 'background.js', bytes: 10 },
  forbidden: [] as string[],
};

describe('bundle budget check', () => {
  it('passes a package inside every budget', () => {
    expect(check(ok)).toEqual([]);
  });

  it('fails when source files leak into the package', () => {
    const problems = check({ ...ok, forbidden: ['background/index.ts'] });
    expect(problems.join()).toMatch(/source files/);
  });

  it('fails each size budget on its own', () => {
    expect(check({ ...ok, totalBytes: BUDGETS.totalBytes + 1 })).toHaveLength(1);
    expect(
      check({ ...ok, contentScriptsGzipBytes: BUDGETS.contentScriptsGzipBytes + 1 }),
    ).toHaveLength(1);
    expect(
      check({ ...ok, largest: { rel: 'x.js', bytes: BUDGETS.largestFileBytes + 1 } }),
    ).toHaveLength(1);
  });
});
