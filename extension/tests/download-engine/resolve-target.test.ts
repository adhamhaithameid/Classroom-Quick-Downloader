import { describe, expect, it } from 'vitest';
import {
  accountFromUrl,
  attemptUrl,
  fileKeyOf,
  kindFromUrl,
  resolveTarget,
} from '../../src/core/acquire/resolve-target';

describe('new engine: resolveTarget', () => {
  it('sends a Drive file to the byte endpoint and keeps the account out of the base URL', () => {
    const target = resolveTarget('https://drive.google.com/file/d/abc123/view?authuser=2', { ext: 'pdf' });
    expect(target.source).toBe('drive');
    expect(target.fileId).toBe('abc123');
    expect(target.baseUrl).toBe(
      'https://drive.usercontent.google.com/download?id=abc123&export=download&confirm=t',
    );
    expect(target.startAccount).toBe(2);
    expect(target.expectedExt).toBe('pdf');
  });

  it('exports a native Doc instead of asking the byte endpoint for it', () => {
    const target = resolveTarget('https://docs.google.com/document/d/doc9/edit');
    expect(target.source).toBe('docs');
    expect(target.baseUrl).toBe('https://docs.google.com/document/d/doc9/export?format=docx');
    expect(target.expectedExt).toBe('docx');
  });

  it('exports a Drive link whose page kind says it is a native Sheet', () => {
    const target = resolveTarget('https://drive.google.com/open?id=sheet1', { kind: 'gsheet' });
    expect(target.source).toBe('docs');
    expect(target.baseUrl).toBe('https://docs.google.com/spreadsheets/d/sheet1/export?format=xlsx');
  });

  it('passes a direct link through', () => {
    const target = resolveTarget('https://lh3.googleusercontent.com/x.png');
    expect(target.source).toBe('direct');
    expect(target.baseUrl).toBe('https://lh3.googleusercontent.com/x.png');
  });

  it('reads the account from authuser or a /u/{n}/ path', () => {
    expect(accountFromUrl('https://classroom.google.com/u/3/c/abc')).toBe(3);
    expect(accountFromUrl('https://drive.google.com/file/d/x/view?authuser=1')).toBe(1);
    expect(accountFromUrl('https://drive.google.com/file/d/x/view')).toBeNull();
    expect(accountFromUrl('not a url')).toBeNull();
  });

  it('adds the account per attempt', () => {
    const target = resolveTarget('https://drive.google.com/file/d/abc/view');
    expect(attemptUrl(target, null)).toBe(target.baseUrl);
    expect(attemptUrl(target, 4)).toContain('authuser=4');
  });

  it('keys two links to the same Drive file together', () => {
    const a = resolveTarget('https://drive.google.com/file/d/same/view?authuser=0');
    const b = resolveTarget('https://drive.google.com/open?id=same&authuser=1');
    expect(fileKeyOf(a)).toBe(fileKeyOf(b));
  });

  it('reads only a plain one- or two-digit account', () => {
    expect(accountFromUrl('https://drive.google.com/file/d/x/view?authuser=12')).toBe(12);
    expect(accountFromUrl('https://drive.google.com/file/d/x/view?authuser=123')).toBeNull();
    expect(accountFromUrl('https://drive.google.com/file/d/x/view?authuser=a1')).toBeNull();
    expect(accountFromUrl('https://drive.google.com/file/d/x/view?authuser=1a')).toBeNull();
    expect(accountFromUrl('https://drive.google.com/file/d/x/view?authuser=me%40x.com')).toBeNull();
    expect(accountFromUrl('https://classroom.google.com/u/12/c/abc')).toBe(12);
    expect(accountFromUrl('https://classroom.google.com/u/123/c/abc')).toBeNull();
    expect(accountFromUrl('https://classroom.google.com/c/u/3/abc')).toBeNull();
  });

  it("keeps a direct link's own account and strips it from the base URL", () => {
    const target = resolveTarget('https://example.com/files/a.PDF?authuser=3&v=1', { ext: 'PDF' });
    expect(target).toEqual({
      source: 'direct',
      baseUrl: 'https://example.com/files/a.PDF?v=1',
      expectedExt: 'pdf',
      startAccount: 3,
    });
    expect(attemptUrl(target, null)).toBe('https://example.com/files/a.PDF?v=1&authuser=3');
    expect(attemptUrl(target, 5)).toBe('https://example.com/files/a.PDF?v=1&authuser=3');
    expect(fileKeyOf(target)).toBe('url:https://example.com/files/a.PDF?v=1');
    const plain = resolveTarget('https://example.com/files/b.pdf');
    expect(plain.expectedExt).toBeUndefined();
    expect(attemptUrl(plain, 2)).toBe('https://example.com/files/b.pdf');
  });

  it('adds the account to a Drive attempt, and none when there is none', () => {
    const target = resolveTarget('https://drive.google.com/file/d/abc/view?authuser=1', { ext: '' });
    expect(target.expectedExt).toBeUndefined();
    expect(attemptUrl(target, null)).toBe(
      'https://drive.usercontent.google.com/download?id=abc&export=download&confirm=t',
    );
    expect(attemptUrl(target, 4)).toBe(
      'https://drive.usercontent.google.com/download?id=abc&export=download&confirm=t&authuser=4',
    );
    expect(fileKeyOf(target)).toBe('drive:abc');
  });

  it('exports a Doc opened under a /u/{n}/ path and skips unknown Docs kinds', () => {
    const target = resolveTarget('https://docs.google.com/u/1/presentation/d/p7/edit');
    expect(target).toEqual({
      source: 'docs',
      fileId: 'p7',
      baseUrl: 'https://docs.google.com/presentation/d/p7/export?format=pptx',
      expectedExt: 'pptx',
      startAccount: 1,
    });
    expect(resolveTarget('https://docs.google.com/forms/d/f1/viewform').source).toBe('direct');
    expect(resolveTarget('https://docs.google.com/x/document/d/d1/edit').source).toBe('direct');
    expect(resolveTarget('https://example.com/document/d/d1/edit').source).toBe('direct');
  });

  it('resolves a URL it cannot parse as a direct link, as is', () => {
    expect(resolveTarget('not a url')).toEqual({
      source: 'direct',
      baseUrl: 'not a url',
      expectedExt: undefined,
      startAccount: null,
    });
    expect(attemptUrl(resolveTarget('not a url'), 2)).toBe('not a url');
  });
});

describe('new engine: kindFromUrl ({type} for V2 page downloads, #1006)', () => {
  it('names native Docs kinds from the Docs URL', () => {
    expect(kindFromUrl('https://docs.google.com/document/d/d1/edit')).toBe('google-doc');
    expect(kindFromUrl('https://docs.google.com/u/1/spreadsheets/d/s1/edit')).toBe('google-sheet');
    expect(kindFromUrl('https://docs.google.com/presentation/d/p1/edit')).toBe('google-slides');
    expect(kindFromUrl('https://docs.google.com/drawings/d/g1/edit')).toBe('google-drawing');
  });

  it('calls a Drive file a drive-file and anything else other', () => {
    expect(kindFromUrl('https://drive.google.com/file/d/abc/view')).toBe('drive-file');
    expect(kindFromUrl('https://drive.usercontent.google.com/download?id=abc&export=download')).toBe('drive-file');
    expect(kindFromUrl('https://example.com/notes.pdf')).toBe('other');
    expect(kindFromUrl('not a url')).toBe('other');
  });
});
