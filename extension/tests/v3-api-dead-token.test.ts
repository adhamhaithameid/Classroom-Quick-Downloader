// filepath: extension/tests/v3-api-dead-token.test.ts
/**
 * Plan R9: a dead sign-in token is dropped and replaced, and a partial
 * course list is marked partial and never cached as the whole course.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ClassroomApiAuthError,
  GoogleClassroomApiClient,
} from '../src/engines/v3/api/classroom-api-client';
import { CourseInventoryService } from '../src/engines/v3/api/course-inventory';
import {
  API_TOKEN_MESSAGE_TYPE,
  ChromeIdentityTokenProvider,
} from '../src/engines/v3/api/token-provider';
import { handleApiTokenRequest } from '../entrypoints/background/api-token';
import type { ClassroomApiTokenProvider } from '../src/engines/v3/api/types';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

function rotatingProvider(tokens: string[]) {
  const invalidated: string[] = [];
  let i = 0;
  const provider: ClassroomApiTokenProvider = {
    getAccessToken: vi.fn(async () => tokens[Math.min(i++, tokens.length - 1)] ?? null),
    invalidateToken: vi.fn(async (token: string) => { invalidated.push(token); }),
  };
  return { provider, invalidated };
}

const ONE_FILE = {
  courseWork: [{ materials: [{ driveFile: { driveFile: { id: 'D1', title: 'a.pdf' } } }] }],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('dead token (R9)', () => {
  it('drops a rejected token and retries once with a fresh one', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization;
      seen.push(auth);
      if (auth === 'Bearer old') return jsonResponse({}, 401);
      return jsonResponse(String(_url).includes('/courseWork?') ? ONE_FILE : {});
    }));
    const { provider, invalidated } = rotatingProvider(['old', 'new']);

    const files = await new GoogleClassroomApiClient(provider).fetchCourseDriveFiles('C', null);

    expect(invalidated).toEqual(['old']);
    expect(files.map((f) => f.id)).toEqual(['D1']);
    expect(files.partial).toBeUndefined();
    expect(seen.slice(0, 2)).toEqual(['Bearer old', 'Bearer new']);
  });

  it('throws the auth error when the fresh token is rejected too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 401)));
    const { provider, invalidated } = rotatingProvider(['old', 'new']);

    await expect(
      new GoogleClassroomApiClient(provider).fetchCourseDriveFiles('C', null),
    ).rejects.toBeInstanceOf(ClassroomApiAuthError);
    expect(invalidated).toEqual(['old', 'new']);
  });

  it('a provider that cannot drop tokens keeps the old contract: one 401 throws', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}, 401));
    vi.stubGlobal('fetch', fetchMock);
    const provider: ClassroomApiTokenProvider = { getAccessToken: vi.fn(async () => 'tok') };

    await expect(
      new GoogleClassroomApiClient(provider).fetchCourseDriveFiles('C', null),
    ).rejects.toBeInstanceOf(ClassroomApiAuthError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('partial course lists (R9)', () => {
  it('marks the list partial when the API stops answering', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      String(url).includes('/courseWork?') ? jsonResponse(ONE_FILE) : jsonResponse({}, 503)));
    const files = await new GoogleClassroomApiClient({ getAccessToken: async () => 'tok' })
      .fetchCourseDriveFiles('C', null);
    expect(files.map((f) => f.id)).toEqual(['D1']);
    expect(files.partial).toBe(true);
  });

  it('marks the list partial when the budget runs out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(ONE_FILE)));
    let calls = 0;
    const files = await new GoogleClassroomApiClient(
      { getAccessToken: async () => 'tok' },
      { beforeCall: () => calls++ < 1 },
    ).fetchCourseDriveFiles('C', null);
    expect(files.partial).toBe(true);
  });

  it('does not cache a partial inventory, so the next click asks again', async () => {
    const partialList = Object.assign(
      [{ id: 'D1', title: 'a.pdf', downloadUrl: 'u', source: 'driveFile' as const }],
      { partial: true },
    );
    const client = {
      fetchStudentSubmissions: vi.fn(async () => []),
      fetchCourseDriveFiles: vi.fn(async () => partialList),
    };
    const service = new CourseInventoryService(client);

    const first = await service.getInventory('C', null);
    expect(first?.partial).toBe(true);
    await service.getInventory('C', null);
    expect(client.fetchCourseDriveFiles).toHaveBeenCalledTimes(2);
  });
});

describe('token cache removal (R9)', () => {
  it('a content script asks the background to drop the token', async () => {
    const sendMessage = vi.fn((_m: unknown, cb: () => void) => cb());
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    await new ChromeIdentityTokenProvider().invalidateToken('dead');
    expect(sendMessage).toHaveBeenCalledWith(
      { type: API_TOKEN_MESSAGE_TYPE, invalidate: 'dead' },
      expect.any(Function),
    );
  });

  it('the background removes it from Chrome, for a Classroom sender only', () => {
    const removeCachedAuthToken = vi.fn((_d: unknown, cb: () => void) => cb());
    const getAuthToken = vi.fn();
    vi.stubGlobal('chrome', { identity: { getAuthToken, removeCachedAuthToken }, runtime: {} });
    const sendResponse = vi.fn();

    expect(handleApiTokenRequest(
      { type: API_TOKEN_MESSAGE_TYPE, invalidate: 'dead' },
      { url: 'https://evil.example/' },
      sendResponse,
    )).toBe(false);
    expect(removeCachedAuthToken).not.toHaveBeenCalled();

    expect(handleApiTokenRequest(
      { type: API_TOKEN_MESSAGE_TYPE, invalidate: 'dead' },
      { url: 'https://classroom.google.com/c/X' },
      sendResponse,
    )).toBe(true);
    expect(removeCachedAuthToken).toHaveBeenCalledWith({ token: 'dead' }, expect.any(Function));
    expect(getAuthToken).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
  });
});
