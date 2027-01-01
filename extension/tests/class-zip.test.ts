// filepath: extension/tests/class-zip.test.ts
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 as nodeCrc } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packFiles, type PackDeps } from '../src/zip/pack-files';
import type { ZipFile, ZipJob } from '../src/contracts/zip';
import { extForMime } from '../src/core/name/mime-ext';
import { crc32, directory, localHeader, uniquePath, type ZipEntry } from '../src/core/zip/zip';
import { readJob } from '../entrypoints/background/class-zip';

const drive = (id: string): string => `https://drive.google.com/file/d/${id}/view?authuser=1`;

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'cqd-zip-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Served {
  body: BodyInit;
  type?: string;
  status?: number;
  /** Only this account may open the file. */
  account?: string;
}

async function pack(files: ZipFile[], served: Record<string, Served>, abort?: AbortController, more: Partial<ZipJob> = {}) {
  const marks: string[] = [];
  const zips: Blob[] = [];
  const asked: string[] = [];
  const beside: string[] = [];
  const deps: PackDeps = {
    fetch: (async (input: string) => {
      const url = new URL(input);
      asked.push(input);
      const id = url.searchParams.get('id') ?? url.pathname.split('/')[3]!;
      const hit = served[id];
      if (!hit) throw new TypeError('network');
      if (hit.account && url.searchParams.get('authuser') !== hit.account) {
        return new Response('You need access', { status: 403, headers: { 'content-type': 'text/html' } });
      }
      return new Response(hit.body, { status: hit.status ?? 200, headers: { 'content-type': hit.type ?? 'application/pdf' } });
    }) as typeof fetch,
    wait: async () => undefined,
    now: () => new Date(2026, 11, 31, 13, 30, 20),
    onProgress: (step, now) => void marks.push(`${step} ${now}`),
    onPart: async (blob) => void zips.push(blob),
    saveBeside: async (url, path) => {
      beside.push(`${path} <- ${url}`);
      return !path.includes('locked');
    },
    signal: (abort ?? new AbortController()).signal,
  };
  const result = await packFiles({ id: 'z', title: 'Biology', files, ...more }, deps);
  return { result, zips, asked, beside, marks };
}

async function unzip(blob: Blob): Promise<(path: string) => string> {
  writeFileSync(join(dir, 'a.zip'), Buffer.from(await blob.arrayBuffer()));
  // The real reader of another tool: it checks each length and checksum.
  const python = 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nz.extractall(sys.argv[2])\nprint("\\n".join(z.namelist()))';
  const list = execFileSync('python3', ['-I', '-c', python, join(dir, 'a.zip'), join(dir, 'out')], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf8' } });
  return (path) => (path === '' ? list.trim() : readFileSync(join(dir, 'out', path), 'utf8'));
}

describe('the zip of a class', () => {
  it('counts a checksum like zlib, in one piece or in many', () => {
    const bytes = new TextEncoder().encode('classroom '.repeat(999));
    expect(crc32(bytes)).toBe(nodeCrc(bytes));
    expect(crc32(bytes.subarray(500), crc32(bytes.subarray(0, 500)))).toBe(nodeCrc(bytes));
  });

  it('writes the date, the size and the place of each file, as another tool reads them', () => {
    const files: Array<[string, string, Date]> = [
      ['a.txt', 'first', new Date(2026, 11, 31, 13, 47, 58)],
      ['ب/b.txt', 'the second', new Date(1975, 5, 9, 1, 2, 4)],
    ];
    const parts: BlobPart[] = [];
    const entries: ZipEntry[] = [];
    let offset = 0;
    for (const [path, text, at] of files) {
      const bytes = new TextEncoder().encode(text);
      const entry = { path, crc: crc32(bytes), size: bytes.length, at, offset };
      const header = localHeader(entry);
      parts.push(header, bytes);
      entries.push(entry);
      offset += header.length + bytes.length;
    }
    const all = Buffer.concat([...parts, ...directory(entries, offset)].map((part) => Buffer.from(part as Uint8Array)));
    writeFileSync(join(dir, 'd.zip'), all);
    const python = 'import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps([[i.filename,i.date_time,i.file_size,i.compress_size,i.compress_type,i.header_offset,i.extract_version,i.create_version,z.read(i).decode()] for i in z.infolist()]))';
    const read = JSON.parse(execFileSync('python3', ['-I', '-c', python, join(dir, 'd.zip')], { encoding: 'utf8' })) as unknown[];
    expect(read).toEqual([
      ['a.txt', [2026, 12, 31, 13, 47, 58], 5, 5, 0, 0, 20, 20, 'first'],
      // A zip knows no year before 1980.
      ['ب/b.txt', [1980, 6, 9, 1, 2, 4], 10, 10, 0, entries[1]!.offset, 20, 20, 'the second'],
    ]);
    // The header before the bytes says the same as the list at the end.
    const list = all.subarray(offset);
    expect(all.subarray(4, 30)).toEqual(list.subarray(6, 32));
  });

  it.each(
    Object.entries({
      pdf: 'application/pdf', zip: 'application/zip application/x-zip-compressed', rtf: 'application/rtf', doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ppt: 'application/vnd.ms-powerpoint',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain', csv: 'text/csv', jpg: 'image/jpeg',
      png: 'image/png', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
    }),
  )('knows the type of a .%s file', (ext, types) => {
    for (const type of types.split(' ')) expect(extForMime(` ${type.toUpperCase()} `)).toBe(ext);
  });

  it('gives no extension for an unknown type', () => {
    expect([extForMime(undefined), extForMime(''), extForMime('application/octet-stream')]).toEqual([undefined, undefined, undefined]);
  });

  it('has a folder for each topic, our own table, and Google files as PDF beside it', async () => {
    const files: ZipFile[] = [
      { url: drive('a'), name: 'a.pdf', folder: 'Lab/1', topic: 'Week 1: cells' },
      { url: drive('b'), name: 'b.pdf', folder: 'Lab 2' },
      { url: 'https://docs.google.com/document/d/c/edit', name: 'Essay', folder: 'Lab 2', topic: 'Week 2' },
    ];
    const { zips, beside, result } = await pack(files, { a: { body: 'A' }, b: { body: 'B' } }, undefined, { asPdf: true, atOnce: 1, note: { name: 'Grades.csv', text: '\ufeff"Post"' } });
    const read = await unzip(zips[0]!);
    expect(read('').split('\n')).toEqual(['Week 1 cells/Lab 1/a.pdf', 'Lab 2/b.pdf', 'Grades.csv']);
    expect(read('Grades.csv')).toBe('\ufeff"Post"');
    expect(beside).toEqual([expect.stringMatching(/^Week 2\/Lab 2\/Essay\.pdf <- .*format=pdf/)]);
    expect(result).toEqual({ done: 3, failed: 0 });
  });

  it('never gives two files one path', () => {
    const used = new Set<string>();
    expect(['a/n.pdf', 'a/N.pdf', 'a/n.pdf', 'b.x/n', 'b.x/n'].map((p) => uniquePath(p, used))).toEqual(['a/n.pdf', 'a/N (2).pdf', 'a/n (3).pdf', 'b.x/n', 'b.x/n (2)']);
  });

  it('puts the files of each post in a folder, and another tool can open it', async () => {
    const { result, zips } = await pack(
      [
        { url: drive('one'), name: 'Notes.pdf', folder: 'Week 1: cells / tissue' },
        { url: drive('two'), name: 'Notes.pdf', folder: 'Week 1: cells / tissue' },
        { url: drive('ar'), name: 'ملخص الدرس', ext: 'pdf', folder: 'الأسبوع الأول' },
      ],
      { one: { body: 'first' }, two: { body: 'second' }, ar: { body: 'arabic' } },
    );
    expect(result).toEqual({ done: 3, failed: 0 });
    const read = await unzip(zips[0]!);
    expect(read('').split('\n').sort()).toEqual(['Week 1 cells tissue/Notes (2).pdf', 'Week 1 cells tissue/Notes.pdf', 'الأسبوع الأول/ملخص الدرس.pdf'].sort());
    expect([read('Week 1 cells tissue/Notes.pdf'), read('Week 1 cells tissue/Notes (2).pdf')].sort()).toEqual(['first', 'second']);
  });

  it('finds the account that may open the files, and starts with it the next time', async () => {
    const { result, asked } = await pack(
      Array.from({ length: 7 }, (_, n) => ({ url: drive(`f${n}`), name: `${n}.pdf` })),
      Object.fromEntries(Array.from({ length: 7 }, (_, n) => [`f${n}`, { body: 'x', account: '3' }])),
    );
    expect(result.done).toBe(7);
    expect(asked.at(-1)).toContain('authuser=3');
    // Five start at once and search; the last two know the account.
    expect(asked.length).toBeLessThanOrEqual(5 * 4 + 2);
  });

  it('does not try the other accounts when the connection is the problem', async () => {
    const { result, asked } = await pack([{ url: drive('silent'), name: 'a.pdf' }], {});
    expect(result).toEqual({ done: 0, failed: 1 });
    expect(asked.length).toBeLessThanOrEqual(20); // two rounds of nine quick tries
    expect(new Set(asked.map((url) => new URL(url).searchParams.get('authuser'))).size).toBe(1);
  });

  it.each([1, 2, 3, 4, 5])('loses no file on a bad day of Google (day %i)', async (day) => {
    // Every file fails 0 to 5 times in a way that passes: no connection, too many requests, a server error.
    let seed = day * 7919;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const faults = new Map(Array.from({ length: 40 }, (_, n) => [`f${n}`, random(6)]));
    const zips: Blob[] = [];
    let waited = 0;
    const deps: PackDeps = {
      fetch: (async (input: string) => {
        const id = new URL(input).searchParams.get('id')!;
        const left = faults.get(id)!;
        if (left === 0) return new Response(`the bytes of ${id}`, { headers: { 'content-type': 'application/pdf' } });
        faults.set(id, left - 1);
        const kind = random(3);
        if (kind === 0) throw new TypeError('network');
        return new Response('<html>try later</html>', { status: kind === 1 ? 429 : 503, headers: { 'content-type': 'text/html' } });
      }) as typeof fetch,
      wait: async (ms) => void (waited += ms),
      now: () => new Date(2026, 11, 31),
      onProgress: () => undefined,
      onPart: async (blob) => void zips.push(blob),
      saveBeside: null,
      signal: new AbortController().signal,
    };
    const files = [...faults.keys()].map((id) => ({ url: drive(id), name: `${id}.pdf` }));
    expect(await packFiles({ id: 'z', title: 'Biology', files }, deps)).toEqual({ done: 40, failed: 0 });
    const read = await unzip(zips[0]!);
    for (const id of faults.keys()) expect(read(`${id}.pdf`)).toBe(`the bytes of ${id}`);
    expect(waited).toBeGreaterThan(0);
  });

  /** A line that breaks after `every` bytes. `ranges`: the server can continue in the middle. */
  const weakLine = (body: Uint8Array<ArrayBuffer>, every: number, ranges = true) => {
    const asked: string[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      const range = new Headers(init.headers).get('range') ?? '';
      asked.push(range);
      const from = ranges ? Number(/\d+/.exec(range)?.[0] ?? 0) : 0;
      const isAll = from + every >= body.length;
      let sentPart = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(out) {
          if (!sentPart) out.enqueue(body.slice(from, from + every));
          else if (isAll) out.close();
          else out.error(new TypeError('network'));
          sentPart = true;
        },
      }, { highWaterMark: 0 });
      return new Response(stream, {
        status: from > 0 ? 206 : 200,
        headers: { 'content-type': 'application/pdf', 'content-length': String(body.length - from), ...(from > 0 && { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` }) },
      });
    }) as typeof globalThis.fetch;
    return { fetch, asked };
  };
  const packOne = async (fetch: typeof globalThis.fetch) => {
    const zips: Blob[] = [];
    const deps: PackDeps = { fetch, wait: async () => undefined, now: () => new Date(2026, 11, 31), onProgress: () => undefined, onPart: async (blob) => void zips.push(blob), saveBeside: null, signal: new AbortController().signal };
    return { result: await packFiles({ id: 'z', title: 'B', files: [{ url: drive('big'), name: 'big.pdf' }] }, deps), zips };
  };
  const BIG = new TextEncoder().encode(Array.from({ length: 2000 }, (_, i) => `line ${i};`).join(''));

  it('finishes a large file on a line that breaks 20 times, and asks for each byte once', async () => {
    const { fetch, asked } = weakLine(BIG, Math.ceil(BIG.length / 20));
    const { result, zips } = await packOne(fetch);
    expect(result).toEqual({ done: 1, failed: 0 });
    expect((await unzip(zips[0]!))('big.pdf')).toBe(new TextDecoder().decode(BIG));
    expect(asked).toHaveLength(20);
    expect(asked[1]).toBe(`bytes=${Math.ceil(BIG.length / 20)}-`);
  });

  it('keeps what arrived for the second round', async () => {
    const { fetch, asked } = weakLine(BIG, Math.ceil(BIG.length / 3));
    let calls = 0;
    // One part arrives, then the line is dead for the rest of the first round.
    const { result } = await packOne((async (url: string, init: RequestInit) => {
      if ((calls += 1) > 1 && calls <= 10) throw new TypeError('network');
      return fetch(url, init);
    }) as typeof globalThis.fetch);
    expect(result).toEqual({ done: 1, failed: 0 });
    expect(asked).toHaveLength(3);
  });

  it('gives up on a server that never gets further, and saves no broken file', async () => {
    const { fetch, asked } = weakLine(BIG, 500, false);
    const { result, zips } = await packOne(fetch);
    expect(result).toEqual({ done: 0, failed: 1 });
    expect(zips).toEqual([]);
    expect(asked.length).toBeLessThan(24);
  });

  it('does not save a file that ends too early without an error', async () => {
    let tries = 0;
    const { result, zips } = await packOne((async () => new Response((tries += 1) < 3 ? 'half' : 'half and half', { headers: { 'content-type': 'application/pdf', 'content-length': '13' } })) as typeof fetch);
    expect(result.done).toBe(1);
    expect((await unzip(zips[0]!))('big.pdf')).toBe('half and half');
  });

  it('tries the other accounts, also when the first answer was a broken connection', async () => {
    let calls = 0;
    const { result } = await packOne((async (url: string) => {
      if ((calls += 1) === 1) throw new TypeError('network');
      return url.includes('authuser=2') ? new Response('x', { headers: { 'content-type': 'application/pdf' } }) : new Response('You need access', { status: 403, headers: { 'content-type': 'text/html' } });
    }) as typeof fetch);
    expect(result).toEqual({ done: 1, failed: 0 });
  });

  it('knows a file that the teacher locked, asks in English, and does not ask twice', async () => {
    const page = '<p class="uc-error-caption">Sorry, the owner hasn&#39;t given you permission to download this file.</p>';
    const { result, zips, marks, asked } = await pack([{ url: drive('ok'), name: 'ok.pdf' }, { url: drive('locked'), name: 'marks.pdf' }], { ok: { body: 'fine' }, locked: { body: page, type: 'text/html' } });
    expect(result).toEqual({ done: 1, failed: 1 });
    expect(marks.at(-1)).toBe('zip +L');
    expect((await unzip(zips[0]!))('Not downloaded.txt')).toContain('marks.pdf: the teacher locked downloads');
    expect(asked.every((url) => url.includes('hl=en'))).toBe(true);
    // Once for each account: one of them can be an editor.
    expect(asked.filter((url) => url.includes('id=locked')).length).toBeLessThanOrEqual(5);
  });

  it('tries a Google Doc again when the browser did not save it', async () => {
    let tries = 0;
    const deps = { fetch, wait: async () => undefined, now: () => new Date(), onProgress: () => undefined, onPart: async () => undefined, saveBeside: async () => (tries += 1) > 1, signal: new AbortController().signal };
    expect(await packFiles({ id: 'z', title: 'B', files: [{ url: 'https://docs.google.com/document/d/doc1/edit', name: 'Essay' }] }, deps)).toEqual({ done: 1, failed: 0 });
  });

  it('says what happens to each file, then that it makes the zip', async () => {
    const { marks } = await pack([{ url: drive('ok'), name: 'ok.pdf' }, { url: drive('gone'), name: 'gone.pdf' }], { ok: { body: 'fine' }, gone: { body: 'no', status: 404, type: 'text/html' } });
    expect(marks.slice(0, 2)).toEqual(['download >.', 'download >>']);
    expect(marks.at(-2)).toBe('download +!');
    expect(marks.at(-1)).toBe('zip +!');
  });

  it('saves the rest when some files fail, and lists what is missing', async () => {
    const { result, zips } = await pack(
      [{ url: drive('ok'), name: 'ok.pdf' }, { url: drive('gone'), name: 'gone.pdf' }, { url: 'https://evil.example/x', name: 'x.pdf' }],
      { ok: { body: 'fine' }, gone: { body: 'no', status: 404, type: 'text/html' } },
    );
    expect(result).toEqual({ done: 1, failed: 2 });
    const read = await unzip(zips[0]!);
    expect(read('Not downloaded.txt')).toContain('gone.pdf: the file does not exist any more');
    expect(read('Not downloaded.txt')).toContain('https://evil.example/x');
  });

  it('saves Google Docs beside the zip, in the format that Google exports', async () => {
    const { result, zips, beside } = await pack(
      [
        { url: 'https://docs.google.com/document/d/doc1/edit?authuser=1', name: 'Essay', folder: 'Week 1' },
        { url: 'https://docs.google.com/spreadsheets/d/doc2/edit', name: 'locked' },
      ],
      {},
    );
    expect(beside[0]).toBe('Week 1/Essay.docx <- https://docs.google.com/document/d/doc1/export?format=docx&authuser=1');
    expect(result).toEqual({ done: 1, failed: 1 });
    expect(zips).toHaveLength(1); // only the list of what is missing
  });

  it('follows "Download anyway" for a file that Drive can not scan', async () => {
    const page = '<form id="download-form" action="https://drive.usercontent.google.com/download"><input type="hidden" name="id" value="real"></form>';
    const { result } = await pack([{ url: drive('big'), name: 'big.zip' }], { big: { body: page, type: 'text/html' }, real: { body: 'bytes' } });
    expect(result.done).toBe(1);
  });

  it('makes no zip when nothing could be fetched, or when the user cancels', async () => {
    expect((await pack([{ url: drive('no'), name: 'a' }], {})).zips).toHaveLength(0);
    const abort = new AbortController();
    abort.abort();
    await expect(pack([{ url: drive('no'), name: 'a' }], {}, abort)).rejects.toThrow();
  });

  it('keeps only what a file needs from the message of a page', () => {
    expect(readJob({ id: 'a', title: '  ', files: [{ url: 'u', name: 5, evil: 1 }, null, { name: 'no url' }] }, 7)).toEqual({
      id: 'a', title: 'Google Classroom', tabId: 7, files: [{ url: 'u', name: '', ext: undefined, folder: undefined }], asPdf: false, atOnce: undefined,
    });
    expect(readJob({ id: 'a', files: [] }, 7)).toBeNull();
  });
});
