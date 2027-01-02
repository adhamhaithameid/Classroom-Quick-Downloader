import { describe, expect, it } from 'vitest';
import {
  isUsageStatsAllowed,
  readFirefoxConsent,
  USAGE_STATS_DATA_TYPE,
} from '../src/privacy/usage-stats-consent';

const chromeDeps = (setting: unknown, answered: unknown = true) => ({
  isFirefox: false,
  readSetting: async () => setting,
  readAnswered: async () => answered,
});

const firefoxDeps = (setting: unknown, dataCollection?: string[] | 'throw') => ({
  isFirefox: true,
  readSetting: async () => setting,
  readAnswered: async () => undefined,
  getAllPermissions: async () => {
    if (dataCollection === 'throw') throw new Error('no api');
    return dataCollection ? { data_collection: dataCollection } : {};
  },
});

describe('usage stats consent gate', () => {
  it('Chrome and Edge: nothing is sent before the user answers', async () => {
    expect(await isUsageStatsAllowed(chromeDeps(true, null))).toBe(false);
    expect(await isUsageStatsAllowed(chromeDeps(true, false))).toBe(false);
    expect(await isUsageStatsAllowed(chromeDeps(true, 'yes'))).toBe(false);
  });

  it('Chrome and Edge: after an answer, off only on an explicit false', async () => {
    expect(await isUsageStatsAllowed(chromeDeps(undefined))).toBe(true);
    expect(await isUsageStatsAllowed(chromeDeps(true))).toBe(true);
    expect(await isUsageStatsAllowed(chromeDeps('garbage'))).toBe(true);
    expect(await isUsageStatsAllowed(chromeDeps(false))).toBe(false);
  });

  it('Firefox: needs the browser consent and the setting', async () => {
    expect(await isUsageStatsAllowed(firefoxDeps(undefined, [USAGE_STATS_DATA_TYPE]))).toBe(true);
    expect(await isUsageStatsAllowed(firefoxDeps(undefined, []))).toBe(false);
    expect(await isUsageStatsAllowed(firefoxDeps(false, [USAGE_STATS_DATA_TYPE]))).toBe(false);
  });

  it('Firefox older than 140 (no data_collection key): off', async () => {
    expect(await isUsageStatsAllowed(firefoxDeps(true))).toBe(false);
    expect(await readFirefoxConsent(async () => ({}))).toBe('unsupported');
  });

  it('any error reads as not allowed', async () => {
    expect(await isUsageStatsAllowed(firefoxDeps(true, 'throw'))).toBe(false);
    expect(
      await isUsageStatsAllowed({
        isFirefox: false,
        readAnswered: async () => true,
        readSetting: async () => {
          throw new Error('storage gone');
        },
      }),
    ).toBe(false);
  });
});
