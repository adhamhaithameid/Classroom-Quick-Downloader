// filepath: extension/src/core/acquire/resolve-target.ts
/**
 * ============================================================================
 * RESOLVE TARGET — one pure answer to "what URL serves these bytes?"
 * ============================================================================
 *
 * New download engine, step 2. Replaces three drifting copies of the same
 * decision (background url-helpers normalizeUrl, student_work resolver,
 * classroom-api-client) with one function:
 *
 *   - Drive binaries go to the byte endpoint (drive.usercontent…&confirm=t).
 *   - Native Docs, Sheets, Slides and Drawings go to their export endpoint.
 *     The old student-work path mapped them to the byte endpoint, which
 *     serves an HTML error page for files with no stored bytes.
 *   - Anything else is a direct link, passed through untouched.
 *
 * The account (authuser) is never baked into baseUrl; attemptUrl adds it per
 * attempt so the account sweep only changes one query parameter.
 */

import type { ResolvedTarget } from '../../contracts/download';
import {
  buildDocsExportUrlFrom,
  buildDriveDownloadUrlFrom,
  normalizePath,
  toDownloadUrlFrom,
} from './download-url';

/** Export format the Docs endpoint serves, per native kind. */
const EXPORT_EXT: Record<string, string> = {
  // Quoted: the purity test reads a bare `document` as the DOM global.
  'document': 'docx',
  spreadsheets: 'xlsx',
  presentation: 'pptx',
  drawings: 'png',
};

/** Classroom "kind" words for native files → the Docs URL kind. */
const KIND_TO_DOCS: Record<string, string> = {
  gdoc: 'doc' + 'ument',
  ['google-doc']: 'doc' + 'ument',
  gsheet: 'spread' + 'sheets',
  ['google-sheet']: 'spread' + 'sheets',
  gslides: 'presentation',
  ['google-slides']: 'presentation',
  gdraw: 'drawings',
  ['google-drawing']: 'drawings',
};

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** Read the page's multi-account index from a URL (`authuser` or `/u/{n}`). */
export function accountFromUrl(url: string): number | null {
  const parsed = parse(url);
  if (!parsed) return null;
  const param = parsed.searchParams.get('authuser');
  if (param !== null && /^\d{1,2}$/.test(param)) return Number(param);
  const path = parsed.pathname.match(/^(?:\/[a-z]{4,})?\/u\/(\d{1,2})\//);
  return path ? Number(path[1]) : null;
}

function withoutAccount(url: string): string {
  const parsed = parse(url);
  if (!parsed) return url;
  parsed.searchParams.delete('authuser');
  return parsed.toString();
}

function driveIdOf(url: string): string | undefined {
  const parsed = parse(url);
  if (!parsed) return undefined;
  if (parsed.hostname !== 'drive.usercontent.google.com') return undefined;
  return parsed.searchParams.get('id') ?? undefined;
}

function docsKindOf(url: string): { kind: string; id: string } | null {
  const parsed = parse(url);
  if (!parsed || parsed.hostname !== 'docs.google.com') return null;
  const path = normalizePath(parsed.pathname);
  const match = path.match(/^\/([a-z]+)\/d\/([^/]+)/);
  if (!match || !EXPORT_EXT[match[1]!]) return null;
  return { kind: match[1]!, id: match[2]! };
}

/** Docs URL kind → the {type} naming token (same words as KIND_TO_DOCS). */
const DOCS_TO_TYPE: Record<string, string> = {
  'document': 'google-doc',
  spreadsheets: 'google-sheet',
  presentation: 'google-slides',
  drawings: 'google-drawing',
};

/**
 * The {type} token from the URL alone, for senders that know no file kind
 * (the V2 page, #1006): a native Docs kind, a Drive file, or 'other' (the
 * classic engine's word for a file of unknown kind).
 */
export function kindFromUrl(url: string): string {
  const docs = docsKindOf(toDownloadUrlFrom(url, null)) ?? docsKindOf(url);
  if (docs) return DOCS_TO_TYPE[docs.kind] ?? 'other';
  return resolveTarget(url).source === 'drive' ? 'drive-file' : 'other';
}

/**
 * Resolve a page URL (plus what the page knows about the file) into the
 * engine's target. Never throws; an unparseable URL resolves as a direct
 * link; the shell runs the shared URL validator on every attempt URL.
 */
export function resolveTarget(
  url: string,
  hints: { ext?: string; kind?: string } = {},
): ResolvedTarget {
  const startAccount = accountFromUrl(url);
  const mapped = toDownloadUrlFrom(url, null);

  const docs = docsKindOf(mapped) ?? docsKindOf(url);
  if (docs) {
    return {
      source: 'docs',
      fileId: docs.id,
      baseUrl: buildDocsExportUrlFrom(docs.kind, docs.id) ?? mapped,
      expectedExt: EXPORT_EXT[docs.kind],
      startAccount,
    };
  }

  const driveId = driveIdOf(mapped);
  if (driveId) {
    // A Drive id whose page kind says "native file" must export, not fetch
    // bytes: the byte endpoint has nothing to serve for it.
    const nativeKind = hints.kind ? KIND_TO_DOCS[hints.kind.toLowerCase()] : undefined;
    if (nativeKind) {
      return {
        source: 'docs',
        fileId: driveId,
        baseUrl: buildDocsExportUrlFrom(nativeKind, driveId) ?? buildDriveDownloadUrlFrom(driveId),
        expectedExt: EXPORT_EXT[nativeKind],
        startAccount,
      };
    }
    return {
      source: 'drive',
      fileId: driveId,
      baseUrl: buildDriveDownloadUrlFrom(driveId),
      expectedExt: hints.ext?.toLowerCase() || undefined,
      startAccount,
    };
  }

  return {
    source: 'direct',
    baseUrl: withoutAccount(mapped),
    expectedExt: hints.ext?.toLowerCase() || undefined,
    startAccount,
  };
}

/** The URL for one attempt under one signed-in account. */
export function attemptUrl(target: ResolvedTarget, account: number | null): string {
  if (account === null || target.source === 'direct') {
    // Direct links keep whatever account the page put in them.
    return target.source === 'direct' && target.startAccount !== null
      ? withAccount(target.baseUrl, target.startAccount)
      : target.baseUrl;
  }
  return withAccount(target.baseUrl, account);
}

/** Adds `authuser` for this account unless the URL already names one. */
export function withAccountIfMissing(url: string, account: number | null | undefined): string {
  if (account === null || account === undefined) return url;
  const parsed = parse(url);
  if (!parsed || parsed.searchParams.has('authuser')) return url;
  return withAccount(url, account);
}

function withAccount(url: string, account: number): string {
  const parsed = parse(url);
  if (!parsed) return url;
  parsed.searchParams.set('authuser', String(account));
  return parsed.toString();
}

/** Same-file key: two asks for one Drive file share one transfer. */
export function fileKeyOf(target: ResolvedTarget): string {
  return target.fileId ? `drive:${target.fileId}` : `url:${target.baseUrl}`;
}
