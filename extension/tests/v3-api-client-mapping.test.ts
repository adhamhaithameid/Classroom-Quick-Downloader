// filepath: extension/tests/v3-api-client-mapping.test.ts
/**
 * Mutation hardening for src/engines/v3/api/classroom-api-client.ts (chat 7,
 * 2026-11-19). Baseline mutation score 40.87% with 67 survivors + 82
 * NoCoverage mutants — the weakest file in the v3 stack. The uncovered
 * clusters are normalizeAttachment's link/form branches, mapSubmission's
 * trim/optional chains, and the pagination/filter mechanics; every test
 * below executes a named uncovered line or kills a named survivor. The
 * AFTER mutation run is the kill proof.
 *
 * Contract pinned here (all consistent with the existing client tests):
 *   - attachments map to {drive|link|form} shapes with TRIMMED ids/titles,
 *     `drive-<id>` title fallbacks, and buildDriveDownloadUrl downloads,
 *   - non-downloadable/empty attachments normalize to null and drop out,
 *   - submissions without ids drop; userId/state trim; missing
 *     assignmentSubmissions yield an empty attachment list,
 *   - the token provider is consulted non-interactive; a null token short-
 *     circuits BEFORE any fetch,
 *   - pagination follows nextPageToken: submissions cap at 10 pages,
 *     courseWork/courseWorkMaterials lists at MAX_LIST_PAGES (20),
 *   - the budget gate stops collection; collected files are kept as the
 *     partial result, but a blocked read with nothing collected throws
 *     ClassroomApiUnavailableError (bead xg9p — unread ≠ empty),
 *   - non-401 failures degrade the same way; 401 throws ClassroomApiAuthError,
 *   - the single-submission context filters by id; the course-wide context
 *     returns every submission.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  ClassroomApiAuthError,
  ClassroomApiUnavailableError,
  GoogleClassroomApiClient,
} from '../src/engines/v3/api/classroom-api-client';
import type { ClassroomApiRouteContext } from '../src/engines/v3/api/types';

interface RecordedCall {
  url: string;
  method?: string;
  auth?: string;
  signal?: AbortSignal;
}

type FetchResponse = { status: number; body: unknown };

function makeFetch(
  responder: (url: string) => FetchResponse,
): { fetch: ReturnType<typeof vi.fn>; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetch = vi.fn(async (url: string | URL, init?: Record<string, unknown>) => {
    const urlText = String(url);
    calls.push({
      url: urlText,
      method: init?.method as string | undefined,
      auth: (init?.headers as Record<string, string> | undefined)?.Authorization,
      signal: init?.signal as AbortSignal | undefined,
    });
    const r = responder(urlText);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => r.body,
    };
  });
  return { fetch, calls };
}

function submissionContext(overrides: Partial<ClassroomApiRouteContext> = {}): ClassroomApiRouteContext {
  return {
    viewKind: 'student_submissions' as ClassroomApiRouteContext['viewKind'],
    courseId: 'course-1',
    courseWorkId: 'work-1',
    authUser: null,
    studentSubmissionId: 'sub-1',
    ...overrides,
  };
}

function makeClient(
  responder: (url: string) => FetchResponse,
  options: { token?: string | null; beforeCall?: () => boolean } = {},
) {
  const { fetch, calls } = makeFetch(responder);
  vi.stubGlobal('fetch', fetch);
  const provider = {
    getAccessToken: vi.fn(async (interactive: boolean) =>
      options.token === undefined ? (interactive ? null : 'tok') : options.token,
    ),
  };
  const client = new GoogleClassroomApiClient(provider, {
    beforeCall: options.beforeCall,
  });
  return { client, calls, provider, fetch };
}

function submissionsResponder(pages: Array<{ token?: string; submissions: unknown[] }>) {
  return (url: string): FetchResponse => {
    const params = new URL(url).searchParams;
    const token = params.get('pageToken');
    // The pageToken identifies the page just returned — serve the NEXT one.
    const page = token ? pages.findIndex((p) => p.token === token) + 1 : 0;
    const p = pages[Math.min(page, pages.length - 1)];
    return {
      status: 200,
      body: { studentSubmissions: p.submissions, nextPageToken: p.token },
    };
  };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GoogleClassroomApiClient — attachment mapping (normalizeAttachment)', () => {
  it('maps a drive attachment with trimmed id/title and a download URL', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [{ id: 'sub-1', assignmentSubmission: { attachments: [{ driveFile: { id: '  d1  ', title: '  T.pdf  ' } }] } }] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out).toHaveLength(1);
    expect(out[0].attachments).toHaveLength(1);
    expect(out[0].attachments[0]).toEqual({
      id: 'd1',
      title: 'T.pdf',
      downloadUrl: 'https://drive.google.com/uc?export=download&id=d1',
      source: 'driveFile',
    });
  });

  it('falls back to drive-<id> when the drive title is missing or whitespace', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1', assignmentSubmission: { attachments: [{ driveFile: { id: 'd2' } }, { driveFile: { id: 'd3', title: '   ' } }] } },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out[0].attachments.map((a) => a.title)).toEqual(['drive-d2', 'drive-d3']);
  });

  it('maps a link attachment (id prefixed, url as download, trimmed title)', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1', assignmentSubmission: { attachments: [{ link: { url: '  https://x.example/a  ', title: ' Doc ' } }] } },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out[0].attachments[0]).toEqual({
      id: 'link:https://x.example/a',
      title: 'Doc',
      downloadUrl: 'https://x.example/a',
      source: 'link',
    });
  });

  it('a link without a title uses the trimmed url as its title', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1', assignmentSubmission: { attachments: [{ link: { url: '  https://x.example/b  ' } }] } },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out[0].attachments[0].title).toBe('https://x.example/b');
  });

  it('maps a form attachment (id prefixed with form:)', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1', assignmentSubmission: { attachments: [{ form: { formUrl: '  https://f.example/1  ', title: ' Quiz ' } }] } },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out[0].attachments[0]).toEqual({
      id: 'form:https://f.example/1',
      title: 'Quiz',
      downloadUrl: 'https://f.example/1',
      source: 'form',
    });
  });

  it('an empty attachment object normalizes to null and drops out', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1', assignmentSubmission: { attachments: [{}, { driveFile: { id: 'keep-1' } }] } },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out[0].attachments).toHaveLength(1);
    expect(out[0].attachments[0].id).toBe('keep-1');
  });

  it('null attachment rows are dropped, never thrown (every branch)', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1', assignmentSubmission: { attachments: [
        null,
        { driveFile: null },
        { link: null },
        { form: null },
        { driveFile: { id: 'keep-1' } },
      ] } },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out).toHaveLength(1);
    expect(out[0].attachments.map((a) => a.id)).toEqual(['keep-1']);
  });

  it('a null submission row is dropped, never thrown', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      null, { id: 'sub-1' },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out.map((s2) => s2.id)).toEqual(['sub-1']);
  });

  it('an empty submission id is dropped on course-wide contexts (no sentinel leak)', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: '' }, { id: 'real-1' },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext({ studentSubmissionId: null }));
    expect(out.map((s2) => s2.id)).toEqual(['real-1']);
  });

  it('link precedence: a row with BOTH drive and link uses the drive file', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1', assignmentSubmission: { attachments: [{ driveFile: { id: 'd9' }, link: { url: 'https://ignored' } }] } },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out[0].attachments[0].source).toBe('driveFile');
  });
});

describe('GoogleClassroomApiClient — submission mapping (mapSubmission)', () => {
  it('trims the submission id and drops rows without one', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: '  sub-1  ' },
      {},
      { assignmentSubmission: { attachments: [] } },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('sub-1');
  });

  it('trims userId and state; absent ones stay undefined', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1', userId: '  u1  ', state: '  TURNED_IN  ' },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out[0].userId).toBe('u1');
    expect(out[0].state).toBe('TURNED_IN');

    const { client: c2 } = makeClient(submissionsResponder([{ submissions: [{ id: 'sub-1' }] }]));
    const out2 = await c2.fetchStudentSubmissions(submissionContext());
    expect(out2[0].userId).toBeUndefined();
    expect(out2[0].state).toBeUndefined();
  });

  it('a submission without assignmentSubmission maps to an empty attachment list', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [{ id: 'sub-1' }] }]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out[0].attachments).toEqual([]);
  });
});

describe('GoogleClassroomApiClient — token, request shape, pagination', () => {
  it('consults the provider NON-interactive and sends the bearer header', async () => {
    const { client, provider, calls } = makeClient(submissionsResponder([{ submissions: [] }]));
    await client.fetchStudentSubmissions(submissionContext());
    expect(provider.getAccessToken).toHaveBeenCalledWith(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('GET');
    expect(calls[0].auth).toBe('Bearer tok');
    const url = new URL(calls[0].url);
    expect(url.pathname).toBe('/v1/courses/course-1/courseWork/work-1/studentSubmissions');
    expect(url.searchParams.get('pageSize')).toBe('200');
    expect(url.searchParams.get('states')).toBe('TURNED_IN');
    expect(url.searchParams.has('pageToken')).toBe(false);
  });

  it('a null token short-circuits before any fetch', async () => {
    const { client, calls } = makeClient(submissionsResponder([{ submissions: [] }]), { token: null });
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('omits the states filter on course-wide contexts and filters nothing', async () => {
    const { client, calls } = makeClient(submissionsResponder([{ submissions: [
      { id: 'a' }, { id: 'b' },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext({ studentSubmissionId: null }));
    expect(out.map((s) => s.id)).toEqual(['a', 'b']);
    expect(new URL(calls[0].url).searchParams.has('states')).toBe(false);
  });

  it('follows nextPageToken across two pages (pageToken param on the second)', async () => {
    const { client, calls } = makeClient(submissionsResponder([
      { token: 't1', submissions: [{ id: 'sub-1' }] },
      { submissions: [{ id: 'sub-1' }] },
    ]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(calls).toHaveLength(2);
    expect(new URL(calls[1].url).searchParams.get('pageToken')).toBe('t1');
    expect(out).toHaveLength(2);
  });

  it('caps submissions pagination at 10 pages', async () => {
    // Every response advertises another page — the loop guard is the only
    // stop. Kills the < 10 survivors (<= would fetch 11) and the decrement
    // mutant (which hangs and times the mutant out).
    const { client, calls } = makeClient(submissionsResponder([
      { token: 'next', submissions: [{ id: 'sub-1' }] },
    ]));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(calls).toHaveLength(10);
    expect(out).toHaveLength(10);
  });

  it('the budget gate stops collection and returns the partial result', async () => {
    let allowed = 1;
    const { client, calls } = makeClient(
      submissionsResponder([{ token: 'next', submissions: [{ id: 'sub-1' }] }]),
      { beforeCall: () => (allowed-- > 0) },
    );
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(calls).toHaveLength(1);
    expect(out).toHaveLength(1);
  });

  it('a non-401 failure returns whatever was collected so far', async () => {
    const { client, calls } = makeClient(() => ({ status: 500, body: {} }));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('a 401 throws ClassroomApiAuthError (never an empty result)', async () => {
    const { client } = makeClient(() => ({ status: 401, body: {} }));
    await expect(client.fetchStudentSubmissions(submissionContext())).rejects.toMatchObject({
      name: 'ClassroomApiAuthError',
      status: 401,
    });
    await expect(
      client.fetchStudentSubmissions(submissionContext()),
    ).rejects.toThrow(/\(HTTP 401\)/);
    expect(new ClassroomApiAuthError().message).toContain('re-authentication needed');
  });

  it('a payload without studentSubmissions maps to an empty batch', async () => {
    const { client } = makeClient(() => ({ status: 200, body: {} }));
    const out = await client.fetchStudentSubmissions(submissionContext());
    expect(out).toEqual([]);
  });

  it('the single-submission context filters to the matching id', async () => {
    const { client } = makeClient(submissionsResponder([{ submissions: [
      { id: 'sub-1' }, { id: 'sub-2' }, { id: 'sub-3' },
    ] }]));
    const out = await client.fetchStudentSubmissions(submissionContext({ studentSubmissionId: 'sub-2' }));
    expect(out.map((s) => s.id)).toEqual(['sub-2']);
  });
});

describe('GoogleClassroomApiClient — fetchCourseDriveFiles', () => {
  function materialsResponder(courseWork: FetchResponse['body'], materials: FetchResponse['body']): (url: string) => FetchResponse {
    return (url: string): FetchResponse => {
      if (url.includes('/courseWorkMaterials')) return { status: 200, body: materials };
      if (url.includes('/courseWork')) return { status: 200, body: courseWork };
      return { status: 404, body: {} };
    };
  }

  it('collects nested and flat driveFile shapes with dedupe and title fallbacks', async () => {
    const { client, calls } = makeClient(materialsResponder(
      { courseWork: [
        { id: 'w1', materials: [
          { driveFile: { driveFile: { id: '  n1  ', title: ' Nested.pdf ' } } },
          { driveFile: { id: ' f1 ' } },
        ] },
        { id: 'w2', materials: [{ driveFile: { driveFile: { id: 'n1' } } } ] },
      ] },
      { courseWorkMaterial: [
        { id: 'm1', materials: [{ driveFile: { driveFile: { id: ' m2 ', title: ' Mat.pdf ' } } }] },
      ] },
    ));
    const out = await client.fetchCourseDriveFiles('course-1', '0');
    // The list requests carry the same bearer/method contract as submissions.
    expect(calls[0].method).toBe('GET');
    expect(calls[0].auth).toBe('Bearer tok');
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({
      id: 'n1',
      title: 'Nested.pdf',
      downloadUrl: 'https://drive.google.com/uc?export=download&id=n1&authuser=0',
      source: 'driveFile',
    });
    expect(out.map((a) => a.id)).toEqual(['n1', 'f1', 'm2']);
    expect(out.map((a) => a.title)).toEqual(['Nested.pdf', 'drive-f1', 'Mat.pdf']);
    // Both list collections ran, with their distinct page sizes.
    const paths = calls.map((c) => new URL(c.url).pathname);
    expect(paths.some((p) => p.endsWith('/courseWork'))).toBe(true);
    expect(paths.some((p) => p.endsWith('/courseWorkMaterials'))).toBe(true);
    expect(new URL(calls[0].url).searchParams.get('pageSize')).toBe('100');
  });

  it('follows pageToken on the courseWork list (two pages)', async () => {
    let hit = 0;
    const { client, calls } = makeClient((url: string): FetchResponse => {
      const token = new URL(url).searchParams.get('pageToken');
      hit += 1;
      if (url.includes('/courseWorkMaterials')) return { status: 200, body: {} };
      if (hit === 1) {
        return { status: 200, body: { courseWork: [{ id: 'w', materials: [{ driveFile: { driveFile: { id: 'p1' } } }] }], nextPageToken: 'p2' } };
      }
      expect(token).toBe('p2');
      return { status: 200, body: { courseWork: [{ id: 'w', materials: [{ driveFile: { driveFile: { id: 'p2' } } }] }] } };
    });
    const out = await client.fetchCourseDriveFiles('course-1', null);
    expect(out.map((a) => a.id)).toEqual(['p1', 'p2']);
    expect(calls.some((c) => new URL(c.url).searchParams.get('pageToken') === 'p2')).toBe(true);
  });

  it('caps list pagination at MAX_LIST_PAGES (20)', async () => {
    const { client, calls } = makeClient(() => ({
      status: 200,
      body: { courseWork: [{ id: 'w', materials: [] }], nextPageToken: 'more' },
    }));
    await client.fetchCourseDriveFiles('course-1', null);
    // The cap is PER COLLECTION: courseWork + courseWorkMaterials, 20 each.
    const perPath = new Map<string, number>();
    for (const c of calls) {
      const path = new URL(c.url).pathname.endsWith('/courseWorkMaterials')
        ? 'materials'
        : 'courseWork';
      perPath.set(path, (perPath.get(path) ?? 0) + 1);
    }
    expect(perPath.get('courseWork')).toBe(20);
    expect(perPath.get('materials')).toBe(20);
  });

  it('a null material row is skipped, never thrown', async () => {
    const { client } = makeClient(() => ({
      status: 200,
      body: { courseWork: [null, { id: 'w', materials: [{ driveFile: { driveFile: { id: 'ok1' } } }] }] },
    }));
    const out = await client.fetchCourseDriveFiles('course-1', null);
    expect(out.map((a) => a.id)).toEqual(['ok1']);
  });

  it('a null token short-circuits the course inventory too (bead xg9p: throws, no fetch)', async () => {
    const { client, calls } = makeClient(materialsResponder({}, {}), { token: null });
    await expect(client.fetchCourseDriveFiles('course-1', null)).rejects.toBeInstanceOf(
      ClassroomApiUnavailableError,
    );
    expect(calls).toHaveLength(0);
  });

  it('a 401 on the list path throws ClassroomApiAuthError', async () => {
    const { client } = makeClient(() => ({ status: 401, body: {} }));
    await expect(client.fetchCourseDriveFiles('course-1', null)).rejects.toBeInstanceOf(
      ClassroomApiAuthError,
    );
  });

  it('a non-401 failure with nothing collected throws ClassroomApiUnavailableError (bead xg9p)', async () => {
    const { client } = makeClient(() => ({ status: 403, body: {} }));
    await expect(client.fetchCourseDriveFiles('course-1', null)).rejects.toBeInstanceOf(
      ClassroomApiUnavailableError,
    );
  });
});
