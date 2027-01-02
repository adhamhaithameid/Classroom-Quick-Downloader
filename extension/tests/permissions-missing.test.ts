/** Which sites of the manifest the browser does not give us now. */
import { describe, expect, it } from 'vitest';
import { missingAccess } from '../src/permissions/missing';

const api = (manifest: object, granted: string[]) => ({
  runtime: { getManifest: () => manifest },
  permissions: { contains: async ({ origins }: { origins: string[] }) => origins.every((origin) => granted.includes(origin)) },
});
const HOSTS = ['https://classroom.google.com/*', 'https://drive.google.com/*'];

describe('missing access', () => {
  it('is nothing when all is granted', async () => {
    expect(await missingAccess(api({ host_permissions: HOSTS }, HOSTS))).toEqual([]);
  });

  it('is each host that the user took away', async () => {
    expect(await missingAccess(api({ host_permissions: HOSTS }, []))).toEqual(HOSTS);
    expect(await missingAccess(api({ host_permissions: HOSTS }, [HOSTS[0]!]))).toEqual([HOSTS[1]]);
  });

  it('reads the hosts of a Firefox build from its permissions', async () => {
    expect(await missingAccess(api({ permissions: ['storage', ...HOSTS] }, [HOSTS[1]!]))).toEqual([HOSTS[0]]);
  });

  it('counts only the sites of Google, not our own worker', async () => {
    const own = 'https://cqd-analytics.adhamhaithameid.workers.dev/*';
    const strange = 'https://google.com.evil.example/*';
    expect(await missingAccess(api({ host_permissions: [...HOSTS, own, strange] }, HOSTS))).toEqual([]);
    expect(await missingAccess(api({ host_permissions: [...HOSTS, own] }, []))).toEqual(HOSTS);
  });
  it('is nothing when the browser cannot answer', async () => {
    expect(await missingAccess(undefined)).toEqual([]);
    expect(await missingAccess({ runtime: { getManifest: () => ({ host_permissions: HOSTS }) }, permissions: { contains: async () => { throw new Error('no'); } } })).toEqual([]);
  });
});
