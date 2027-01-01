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
import type { FileMark, ZipFile, ZipJob } from '../contracts/zip';
import { inEnglish, sortFailurePage, type PageVerdict } from '../core/acquire/page-sort';
import { attemptUrl, resolveTarget, withAccountIfMissing } from '../core/acquire/resolve-target';
import { baseFileName, withResponseExtension } from '../core/name/final-name';
import { extForMime } from '../core/name/mime-ext';
import { toPortableFileName, toSavablePath } from '../core/name/sanitize';
import { crc32, directory, localHeader, uniquePath, type ZipEntry } from '../core/zip/zip';
import { validateDownloadUrl } from '../v2/decision/download-validator';

const AT_ONCE = 5;
/** Every browser and zip tool can open an archive of this size. */
const PART_BYTES = 1.5e9;
/** Accounts that can be signed in, as in the download of one file. */
const ACCOUNTS = [0, 1, 2, 3, 4];
const TRIES = 3;
/** A connection that breaks at once costs a third of a try. One that is silent for long costs a whole one. */
const QUICK_MS = 5000;
const PAGE_LIMIT = 64 * 1024;
/** No new bytes for this long: try again. */
const SILENCE_MS = 30_000;

export interface PackDeps {
  fetch: typeof fetch;
  wait(ms: number): Promise<void>;
  now(): Date;
  /** The step, and one mark per file (contracts/zip.ts). */
  onProgress(step: 'download' | 'zip', files: string): void;
  /** A finished zip. Resolves when the browser has saved it. */
  onPart(blob: Blob, part: number, last: boolean): Promise<void>;
  /** Let the browser download this address itself. True when the file is there. Null: this browser can not. */
  saveBeside: ((url: string, path: string) => Promise<boolean>) | null;
  signal: AbortSignal;
}

/** One file of a zip that is ready. */
export interface ZipContent {
  path: string;
  blob: Blob;
  crc: number;
}

/** A zip of files that are all here already. */
export function zipOf(files: readonly ZipContent[], at = new Date()): Blob {
  const parts: BlobPart[] = [];
  const entries: ZipEntry[] = [];
  let size = 0;
  for (const { path, blob, crc } of files) {
    const entry: ZipEntry = { path, crc, size: blob.size, at, offset: size };
    const header = localHeader(entry);
    parts.push(header, blob);
    entries.push(entry);
    size += header.length + blob.size;
  }
  return new Blob([...parts, ...directory(entries, size)], { type: 'application/zip' });
}

const PASSING: PageVerdict = { kind: 'network', tryNextAccount: false, retrySameAccount: true };
/** Before the second round: a short fault of Google or of the connection can pass. */
const SECOND_ROUND_MS = 4000;

/** What arrived of a file before its connection stopped. */
interface Arrived {
  parts: Blob[];
  size: number;
  crc: number;
  /** The whole file. Null: Google did not say. */
  total: number | null;
}

type Fetched = { blob: Blob; crc: number; mime?: string } | { reason: PageVerdict['kind'] };

/** With `into`, the bytes stay there also when the connection stops. */
export async function readBody(response: Response, touch: (bytes: number) => void, into: Arrived = nothing()): Promise<{ blob: Blob; crc: number }> {
  let chunk: Uint8Array<ArrayBuffer>[] = [];
  let held = 0;
  const keep = (): void => {
    if (held > 0) into.parts.push(new Blob(chunk));
    chunk = [];
    held = 0;
  };
  const reader = response.body!.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      touch(value.length);
      into.crc = crc32(value, into.crc);
      into.size += value.length;
      chunk.push(value as Uint8Array<ArrayBuffer>);
      held += value.length;
      // The browser keeps a large Blob on the disk, not in memory.
      if (held > 8e6) keep();
    }
  } finally {
    keep();
  }
  return { blob: new Blob(into.parts), crc: into.crc };
}

const nothing = (): Arrived => ({ parts: [], size: 0, crc: 0, total: null });

/** Google continues at our byte: "bytes 500-999/1000". If not, the file starts again. */
function continues(response: Response, arrived: Arrived): boolean {
  const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
  return response.status === 206 && !!range && Number(range[1]) === arrived.size && (arrived.total === null || Number(range[2]) === arrived.total);
}

async function fetchOnce(url: string, deps: PackDeps, arrived: Arrived): Promise<Fetched | { verdict: PageVerdict }> {
  const silence = new AbortController();
  const stop = (): void => silence.abort();
  let timer = setTimeout(stop, SILENCE_MS);
  const touch = (): void => {
    clearTimeout(timer);
    timer = setTimeout(stop, SILENCE_MS);
  };
  deps.signal.addEventListener('abort', stop);
  try {
    const response = await deps.fetch(inEnglish(url), { credentials: 'include', redirect: 'follow', signal: silence.signal, ...(arrived.size > 0 && { headers: { Range: `bytes=${arrived.size}-` } }) });
    const mime = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const isAttachment = /attachment/i.test(response.headers.get('content-disposition') ?? '');
    if (response.ok && (isAttachment || !mime.includes('html'))) {
      if (!continues(response, arrived)) {
        Object.assign(arrived, nothing());
        // A piece from the middle without its beginning is worth nothing.
        if (response.status === 206) return { verdict: PASSING };
        const length = Number(response.headers.get('content-length'));
        arrived.total = length > 0 && !response.headers.get('content-encoding') ? length : null;
      }
      const { blob, crc } = await readBody(response, touch, arrived);
      if (arrived.total !== null && blob.size < arrived.total) return { verdict: PASSING };
      return { blob, crc, mime };
    }
    // Google is busy, or we asked too often: this passes.
    if (response.status === 416) Object.assign(arrived, nothing());
    if (response.status === 416 || response.status === 429 || response.status >= 500) return { verdict: PASSING };
    const body = (await response.text()).slice(0, PAGE_LIMIT);
    return { verdict: sortFailurePage({ status: response.status, finalUrl: response.url, body }) };
  } catch {
    return { verdict: PASSING };
  } finally {
    clearTimeout(timer);
    deps.signal.removeEventListener('abort', stop);
  }
}

/** The account that opened the last file is the first one for the next file. */
interface Memory {
  last: number | null;
  /** The part of a file that arrived before the first round gave up. */
  parts: Map<ZipFile, { account: number | null; arrived: Arrived }>;
}

async function fetchFile(file: ZipFile, accounts: Memory, deps: PackDeps): Promise<Fetched> {
  const target = resolveTarget(file.url, { ext: file.ext });
  if (!validateDownloadUrl(target.baseUrl).valid) return { reason: 'unknown' };
  const order = target.source === 'direct' ? [null] : [...new Set([accounts.last ?? target.startAccount ?? 0, target.startAccount ?? 0, ...ACCOUNTS])];
  let first: PageVerdict['kind'] | null = null;
  for (const account of order) {
    let url = attemptUrl(target, account);
    let kind: PageVerdict['kind'] | null = null;
    const kept = accounts.parts.get(file);
    const arrived = kept?.account === account ? kept.arrived : nothing();
    // A try that brought more of the file does not count: a weak line gets as many as it needs.
    for (let spent = 0; spent < TRIES; ) {
      if (deps.signal.aborted) return { reason: 'network' };
      const before = arrived.size;
      const startedAt = deps.now().getTime();
      const got = await fetchOnce(url, deps, arrived);
      if ('blob' in got) {
        accounts.last = account;
        accounts.parts.delete(file);
        return got;
      }
      if (!('verdict' in got)) return got;
      const { verdict } = got;
      kind = verdict.kind;
      if (arrived.size > before) spent = 0;
      else spent += deps.now().getTime() - startedAt < QUICK_MS ? 1 / 3 : 1;
      if (verdict.retryUrl) url = withAccountIfMissing(verdict.retryUrl, account);
      else if (verdict.retrySameAccount) await deps.wait(1000 * Math.max(Math.ceil(spent), 1));
      else if (verdict.tryNextAccount) break;
      else return { reason: verdict.kind };
    }
    // The connection is the problem. Another account waits just as long.
    if (kind === 'network') {
      if (arrived.size > 0) accounts.parts.set(file, { account, arrived });
      return { reason: kind };
    }
    first ??= kind;
  }
  return { reason: first ?? 'unknown' };
}

const REASONS: Partial<Record<PageVerdict['kind'], string>> = {
  quota: 'too many people downloaded it today, try again tomorrow',
  'sign-in': 'Google asks you to sign in',
  'no-access': 'your account has no access',
  locked: 'the teacher locked downloads for this file, open the link to read it',
  'not-found': 'the file does not exist any more',
  network: 'the connection stopped',
  unknown: 'Google did not give the file',
};

const folderName = (name = ''): string => toPortableFileName(name.replace(/[/\\:\s]+/g, ' ')).slice(0, 80).trim();

export async function packFiles(job: ZipJob, deps: PackDeps): Promise<{ done: number; failed: number }> {
  const used = new Set<string>();
  const accounts: Memory = { last: null, parts: new Map() };
  const missing: string[] = [];
  let packed: ZipContent[] = [];
  let size = 0;
  let part = 1;
  let done = 0;

  const add = (path: string, blob: Blob, crc: number): void => {
    packed.push({ path: uniquePath(path, used), blob, crc });
    size += blob.size;
  };
  const addText = (path: string, text: string): void => {
    const bytes = new TextEncoder().encode(text);
    add(path, new Blob([bytes]), crc32(bytes));
  };
  const close = async (last: boolean): Promise<void> => {
    const blob = zipOf(packed, deps.now());
    const number = part;
    packed = [];
    size = 0;
    part += 1;
    await deps.onPart(blob, number, last);
  };

  const miss = (file: ZipFile, reason: string | undefined, url = file.url): FileMark => {
    missing.push(`${file.name || file.url}: ${reason ?? 'the file did not download'}\n${url}\n`);
    return '!';
  };

  const marks: FileMark[] = job.files.map(() => '.');
  const mark = (index: number, now: FileMark): void => {
    marks[index] = now;
    deps.onProgress('download', marks.join(''));
  };
  let queue = [...job.files.entries()];
  /** Files for the second round. Null: this is it. */
  let again: typeof queue | null = [];
  const isPassing = (reason: PageVerdict['kind']): boolean => reason === 'network' || reason === 'unknown';
  let saving: Promise<void> = Promise.resolve();
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next && !deps.signal.aborted; next = queue.shift()) {
      const [index, file] = next;
      let result: FileMark = '+';
      mark(index, '>');
      const target = resolveTarget(file.url, { ext: file.ext, asPdf: job.asPdf });
      const isDoc = target.source === 'docs';
      const name = baseFileName({ name: file.name, ext: file.ext, exportExt: isDoc ? target.expectedExt : undefined, url: file.url });
      const folder = [file.topic, file.folder].filter(Boolean).map(folderName).join('/');
      if (isDoc && validateDownloadUrl(target.baseUrl).valid) {
        const address = attemptUrl(target, target.startAccount);
        if (!deps.saveBeside) result = miss(file, 'this browser can not put a Google file in a zip, open the link to download it', address);
        else if (await deps.saveBeside(address, folder ? `${folder}/${name}` : name)) done += 1;
        else if (again) {
          again.push(next);
          result = '.';
        }
        else result = miss(file, REASONS.unknown);
        mark(index, result);
        continue;
      }
      const got = await fetchFile(file, accounts, deps);
      if (deps.signal.aborted) return;
      if ('blob' in got) {
        const typed = withResponseExtension(name, extForMime(got.mime));
        if (size > 0 && size + got.blob.size > PART_BYTES) saving = Promise.all([saving, close(false)]).then(() => undefined);
        add(toSavablePath(folder ? `${folder}/${typed}` : typed), got.blob, got.crc);
        done += 1;
      } else if (again && isPassing(got.reason)) {
        again.push(next);
        result = '.';
      } else {
        result = miss(file, REASONS[got.reason]);
        if (got.reason === 'locked') result = 'L';
      }
      mark(index, result);
    }
  };
  const round = (): Promise<unknown> => Promise.all(Array.from({ length: job.atOnce ?? AT_ONCE }, worker));
  await round();
  if (again.length > 0 && !deps.signal.aborted) {
    queue = again;
    again = null;
    await deps.wait(SECOND_ROUND_MS);
    await round();
  }
  if (!deps.signal.aborted) deps.onProgress('zip', marks.join(''));
  await saving;
  if (deps.signal.aborted) throw new DOMException('cancelled', 'AbortError');
  if (done === 0) return { done, failed: missing.length };
  if (missing.length > 0) {
    addText('Not downloaded.txt', `These files are not in the zip:\n\n${missing.join('\n')}`);
  }
  if (job.note) addText(toSavablePath(folderName(job.note.name)), job.note.text);
  // A class with Google Docs only has nothing for a zip.
  if (packed.length > 0) await close(true);
  return { done, failed: missing.length };
}
