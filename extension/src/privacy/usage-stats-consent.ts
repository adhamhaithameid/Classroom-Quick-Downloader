/**
 * Usage-stats consent: one gate for every request that sends anonymous
 * usage data (event batches, download counts, the remote config fetch).
 *
 * - The user's own switch (settings key `usageStatsEnabled`) always wins.
 * - Chrome and Edge have no consent of their own: nothing is sent until the
 *   user answered our question (settings key `usageStatsAnswered`).
 * - Firefox 140+ has built-in data-collection consent. The manifest declares
 *   `technicalAndInteraction` as optional, so the user chooses at install or
 *   in about:addons, and we only send when the browser says it is granted.
 * - Older Firefox has no built-in consent (`data_collection` is missing from
 *   permissions.getAll()), so usage stats stay off there.
 *
 * Every failure reads as "not allowed": no data leaves on an error.
 */

export const USAGE_STATS_SETTING_KEY = 'usageStatsEnabled';
export const USAGE_STATS_ANSWERED_KEY = 'usageStatsAnswered';
export const USAGE_STATS_DATA_TYPE = 'technicalAndInteraction';

interface DataCollectionPermissions {
  data_collection?: string[];
}

export interface UsageStatsConsentDeps {
  isFirefox: boolean;
  readSetting: () => Promise<unknown>;
  readAnswered: () => Promise<unknown>;
  getAllPermissions?: () => Promise<DataCollectionPermissions | undefined>;
}

type ExtensionApi = {
  storage?: { local?: { get(key: string): Promise<Record<string, unknown>> } };
  permissions?: {
    getAll?: () => Promise<DataCollectionPermissions>;
    request?: (p: DataCollectionPermissions) => Promise<boolean>;
    remove?: (p: DataCollectionPermissions) => Promise<boolean>;
  };
};

function extensionApi(): ExtensionApi | undefined {
  const g = globalThis as { browser?: ExtensionApi; chrome?: ExtensionApi };
  return g.browser ?? g.chrome;
}

export function isFirefoxBuild(): boolean {
  return import.meta.env?.FIREFOX === true;
}

function defaultDeps(): UsageStatsConsentDeps {
  const api = extensionApi();
  return {
    isFirefox: isFirefoxBuild(),
    readSetting: async () =>
      (await api?.storage?.local?.get(USAGE_STATS_SETTING_KEY))?.[USAGE_STATS_SETTING_KEY],
    readAnswered: async () =>
      (await api?.storage?.local?.get(USAGE_STATS_ANSWERED_KEY))?.[USAGE_STATS_ANSWERED_KEY],
    getAllPermissions: api?.permissions?.getAll
      ? () => api.permissions!.getAll!()
      : undefined,
  };
}

/** Firefox only: the browser's consent state for usage stats. */
export type FirefoxConsentState = 'granted' | 'denied' | 'unsupported';

export async function readFirefoxConsent(
  getAll: UsageStatsConsentDeps['getAllPermissions'] = defaultDeps().getAllPermissions,
): Promise<FirefoxConsentState> {
  try {
    const all = getAll ? await getAll() : undefined;
    if (!all || !Array.isArray(all.data_collection)) return 'unsupported';
    return all.data_collection.includes(USAGE_STATS_DATA_TYPE) ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

export async function isUsageStatsAllowed(
  deps: UsageStatsConsentDeps = defaultDeps(),
): Promise<boolean> {
  try {
    // Only an explicit false turns it off; a missing key keeps the default.
    if ((await deps.readSetting()) === false) return false;
    if (!deps.isFirefox) return (await deps.readAnswered()) === true;
    return (await readFirefoxConsent(deps.getAllPermissions)) === 'granted';
  } catch {
    return false;
  }
}

/**
 * Firefox only, and only from a click handler (the browser needs a user
 * gesture): ask for or give up the usage-stats data permission.
 * Returns the new state.
 */
export async function setFirefoxConsent(on: boolean): Promise<FirefoxConsentState> {
  const perms = extensionApi()?.permissions;
  const request = { data_collection: [USAGE_STATS_DATA_TYPE] };
  try {
    if (on) await perms?.request?.(request);
    else await perms?.remove?.(request);
  } catch {
    // Fall through and report what the browser now says.
  }
  return readFirefoxConsent();
}
