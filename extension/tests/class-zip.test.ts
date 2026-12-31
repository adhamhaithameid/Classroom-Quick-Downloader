// filepath: extension/tests/class-zip.test.ts
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 as nodeCrc } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packFiles, type PackDeps } from '../src/zip/pack-files';
import type { ZipFile } from '../src/contracts/zip';
import { crc32, uniquePath } from '../src/core/zip/zip';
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

async function pack(files: ZipFile[], served: Record<string, Served>, abort?: AbortController) {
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
    onProgress: () => undefined,
    onPart: async (blob) => void zips.push(blob),
    saveBeside: async (url, path) => {
      beside.push(`${path} <- ${url}`);
      return !path.includes('locked');
    },
    signal: (abort ?? new AbortController()).signal,
  };
  const result = await packFiles({ id: 'z', title: 'Biology', files }, deps);
  return { result, zips, asked, beside };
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
    expect(read('').split('\n').sort()).toEqual(['Week 1  cells   tissue/Notes (2).pdf', 'Week 1  cells   tissue/Notes.pdf', 'الأسبوع الأول/ملخص الدرس.pdf'].sort());
    expect([read('Week 1  cells   tissue/Notes.pdf'), read('Week 1  cells   tissue/Notes (2).pdf')].sort()).toEqual(['first', 'second']);
  });

  it('finds the account that may open the files, and starts with it the next time', async () => {
    const { result, asked } = await pack(
      Array.from({ length: 5 }, (_, n) => ({ url: drive(`f${n}`), name: `${n}.pdf` })),
      Object.fromEntries(Array.from({ length: 5 }, (_, n) => [`f${n}`, { body: 'x', account: '3' }])),
    );
    expect(result.done).toBe(5);
    expect(asked.at(-1)).toContain('authuser=3');
    // Three start at once and search; the last two know the account.
    expect(asked.length).toBeLessThanOrEqual(3 * 4 + 2);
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
      id: 'a', title: 'Google Classroom', tabId: 7, files: [{ url: 'u', name: '', ext: undefined, folder: undefined }],
    });
    expect(readJob({ id: 'a', files: [] }, 7)).toBeNull();
  });
});
