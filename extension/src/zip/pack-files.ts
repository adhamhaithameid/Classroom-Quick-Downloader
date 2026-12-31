// filepath: extension/src/zip/pack-files.ts
/**
 * PACK FILES: fetch the files of a class and pack them into one zip (more than
 * one when a class is over PART_BYTES). Runs in a page of the extension, with
 * the cookies of the user, like a download of one file does.
 *
 * A Google Doc, Sheet or Slides file goes beside the zip, not into it: Google
 * sends its export through googleusercontent.com, which this extension may not
 * read. A permission for that would show every user a new warning.
 *
 * A file that cannot be fetched does not stop the others. The zip then has a
 * text file with the name, the reason and the link of each missing file.
 */
import type { ZipFile, ZipJob } from '../contracts/zip';
import { sortFailurePage, type PageVerdict } from '../core/acquire/page-sort';
import { attemptUrl, resolveTarget, withAccountIfMissing } from '../core/acquire/resolve-target';
import { baseFileName, withResponseExtension } from '../core/name/final-name';
import { extForMime } from '../core/name/mime-ext';
import { toPortableFileName, toSavablePath } from '../core/name/sanitize';
import { crc32, directory, localHeader, uniquePath, type ZipEntry } from '../core/zip/zip';
import { validateDownloadUrl } from '../v2/decision/download-validator';

const AT_ONCE = 3;
/** Every browser and zip tool can open an archive of this size. */
const PART_BYTES = 1.5e9;
/** Accounts that can be signed in, as in the download of one file. */
const ACCOUNTS = [0, 1, 2, 3, 4];
const TRIES = 3;
const PAGE_LIMIT = 64 * 1024;
/** No new bytes for this long: try again. */
const SILENCE_MS = 30_000;

export interface PackDeps {
  fetch: typeof fetch;
  wait(ms: number): Promise<void>;
  now(): Date;
  onProgress(done: number, failed: number): void;
  /** A finished zip. Resolves when the browser has saved it. */
  onPart(blob: Blob, part: number, last: boolean): Promise<void>;
  /** Let the browser download this address itself. True when the file is there. */
  saveBeside(url: string, path: string): Promise<boolean>;
  signal: AbortSignal;
}

type Fetched = { blob: Blob; crc: number; mime?: string } | { reason: PageVerdict['kind'] };

async function readBody(response: Response, touch: () => void): Promise<{ blob: Blob; crc: number }> {
  const parts: Blob[] = [];
  let chunk: Uint8Array<ArrayBuffer>[] = [];
  let held = 0;
  let crc = 0;
  const reader = response.body!.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    touch();
    crc = crc32(value, crc);
    chunk.push(value as Uint8Array<ArrayBuffer>);
    held += value.length;
    // The browser keeps a large Blob on the disk, not in memory.
    if (held > 8e6) {
      parts.push(new Blob(chunk));
      chunk = [];
      held = 0;
    }
  }
  return { blob: new Blob([...parts, ...chunk]), crc };
}

async function fetchOnce(url: string, deps: PackDeps): Promise<Fetched | { verdict: PageVerdict }> {
  const silence = new AbortController();
  const stop = (): void => silence.abort();
  let timer = setTimeout(stop, SILENCE_MS);
  const touch = (): void => {
    clearTimeout(timer);
    timer = setTimeout(stop, SILENCE_MS);
  };
  deps.signal.addEventListener('abort', stop);
  try {
    const response = await deps.fetch(url, { credentials: 'include', redirect: 'follow', signal: silence.signal });
    const mime = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const isAttachment = /attachment/i.test(response.headers.get('content-disposition') ?? '');
    if (response.ok && (isAttachment || !mime.includes('html'))) {
      const { blob, crc } = await readBody(response, touch);
      return { blob, crc, mime };
    }
    const body = (await response.text()).slice(0, PAGE_LIMIT);
    return { verdict: sortFailurePage({ status: response.status, finalUrl: response.url, body }) };
  } catch {
    return { verdict: { kind: 'network', tryNextAccount: false, retrySameAccount: true } };
  } finally {
    clearTimeout(timer);
    deps.signal.removeEventListener('abort', stop);
  }
}

/** The account that opened the last file is the first one for the next file. */
async function fetchFile(file: ZipFile, accounts: { last: number | null }, deps: PackDeps): Promise<Fetched> {
  const target = resolveTarget(file.url, { ext: file.ext });
  if (!validateDownloadUrl(target.baseUrl).valid) return { reason: 'not-found' };
  const order = target.source === 'direct' ? [null] : [...new Set([accounts.last ?? target.startAccount ?? 0, target.startAccount ?? 0, ...ACCOUNTS])];
  let first: PageVerdict['kind'] | null = null;
  for (const account of order) {
    let url = attemptUrl(target, account);
    for (let attempt = 1; attempt <= TRIES; attempt += 1) {
      if (deps.signal.aborted) return { reason: 'network' };
      const got = await fetchOnce(url, deps);
      if ('blob' in got) {
        accounts.last = account;
        return got;
      }
      if (!('verdict' in got)) return got;
      const { verdict } = got;
      first ??= verdict.kind;
      if (verdict.retryUrl) url = withAccountIfMissing(verdict.retryUrl, account);
      else if (verdict.retrySameAccount) await deps.wait(1000 * attempt);
      else if (verdict.tryNextAccount) break;
      else return { reason: verdict.kind };
    }
  }
  return { reason: first ?? 'unknown' };
}

const REASONS: Partial<Record<PageVerdict['kind'], string>> = {
  quota: 'too many people downloaded it today, try again tomorrow',
  'sign-in': 'Google asks you to sign in',
  'no-access': 'your account has no access',
  'not-found': 'the file does not exist any more',
  network: 'the connection stopped',
  // The page that Google shows when the owner turned downloads off.
  unknown: 'Google did not give the file. The owner may have turned off downloads',
};

export async function packFiles(job: ZipJob, deps: PackDeps): Promise<{ done: number; failed: number }> {
  const used = new Set<string>();
  const accounts = { last: null as number | null };
  const missing: string[] = [];
  let parts: BlobPart[] = [];
  let entries: ZipEntry[] = [];
  let size = 0;
  let part = 1;
  let done = 0;

  const add = (path: string, blob: Blob, crc: number): void => {
    const entry: ZipEntry = { path: uniquePath(path, used), crc, size: blob.size, at: deps.now(), offset: size };
    const header = localHeader(entry);
    parts.push(header, blob);
    entries.push(entry);
    size += header.length + blob.size;
  };
  const close = async (last: boolean): Promise<void> => {
    const blob = new Blob([...parts, ...directory(entries, size)], { type: 'application/zip' });
    const number = part;
    parts = [];
    entries = [];
    size = 0;
    part += 1;
    await deps.onPart(blob, number, last);
  };

  const miss = (file: ZipFile, reason: PageVerdict['kind']): void => {
    missing.push(`${file.name || file.url}: ${REASONS[reason] ?? 'the file did not download'}\n${file.url}\n`);
  };

  const queue = [...job.files];
  let saving: Promise<void> = Promise.resolve();
  const worker = async (): Promise<void> => {
    for (let file = queue.shift(); file && !deps.signal.aborted; file = queue.shift()) {
      const target = resolveTarget(file.url, { ext: file.ext });
      const isDoc = target.source === 'docs';
      const name = baseFileName({ name: file.name, ext: file.ext, exportExt: isDoc ? target.expectedExt : undefined, url: file.url });
      const folder = toPortableFileName((file.folder ?? '').replace(/[/\\:]/g, ' ')).slice(0, 80).trim();
      if (isDoc && validateDownloadUrl(target.baseUrl).valid) {
        const isSaved = await deps.saveBeside(attemptUrl(target, target.startAccount), folder ? `${folder}/${name}` : name);
        if (isSaved) done += 1;
        else miss(file, 'unknown');
        deps.onProgress(done, missing.length);
        continue;
      }
      const got = await fetchFile(file, accounts, deps);
      if (deps.signal.aborted) return;
      if ('blob' in got) {
        const typed = withResponseExtension(name, extForMime(got.mime));
        if (size > 0 && size + got.blob.size > PART_BYTES) saving = Promise.all([saving, close(false)]).then(() => undefined);
        add(toSavablePath(folder ? `${folder}/${typed}` : typed), got.blob, got.crc);
        done += 1;
      } else {
        miss(file, got.reason);
      }
      deps.onProgress(done, missing.length);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  await saving;
  if (deps.signal.aborted) throw new DOMException('cancelled', 'AbortError');
  if (done === 0) return { done, failed: missing.length };
  if (missing.length > 0) {
    const bytes = new TextEncoder().encode(`These files are not in the zip:\n\n${missing.join('\n')}`);
    add('Not downloaded.txt', new Blob([bytes]), crc32(bytes));
  }
  // A class with Google Docs only has nothing for a zip.
  if (entries.length > 0) await close(true);
  return { done, failed: missing.length };
}
