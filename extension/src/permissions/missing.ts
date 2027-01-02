/**
 * The Google sites of the manifest that the browser does not give us now. Our own
 * worker does not count: no download needs it, and users do not know it. A user can
 * take them away ("On click" in Chrome, site access in Firefox MV3). The popup
 * lists them, and the icon gets a "!". Every failure reads as "nothing missing".
 */
export interface AccessApi {
  runtime?: { getManifest?: () => object };
  permissions?: {
    contains?: (wanted: { origins: string[] }) => Promise<boolean>;
    request?: (wanted: { origins: string[] }) => Promise<boolean>;
    onAdded?: AccessEvent;
    onRemoved?: AccessEvent;
  };
}
interface AccessEvent {
  addListener: (tell: () => void) => void;
  removeListener?: (tell: () => void) => void;
}

/** Firefox gives promises only on `browser`. */
export function accessApi(): AccessApi | undefined {
  const g = globalThis as { browser?: AccessApi; chrome?: AccessApi };
  return g.browser ?? g.chrome;
}

const GOOGLE_SITE = /^[^/]*\/\/([^/]+\.)?(google|googleusercontent)\.com\//;

export async function missingAccess(api = accessApi()): Promise<string[]> {
  try {
    // A Firefox MV2 build has the sites in `permissions`.
    const manifest = api!.runtime!.getManifest!() as { host_permissions?: string[]; permissions?: string[] };
    const hosts = (manifest.host_permissions ?? manifest.permissions ?? []).filter((entry) => GOOGLE_SITE.test(entry));
    const has = await Promise.all(hosts.map((origin) => api!.permissions!.contains!({ origins: [origin] })));
    return hosts.filter((_, at) => has[at] === false);
  } catch {
    return [];
  }
}
