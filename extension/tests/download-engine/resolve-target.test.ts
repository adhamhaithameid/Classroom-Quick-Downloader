import { describe, expect, it } from 'vitest';
import {
  accountFromUrl,
  attemptUrl,
  fileKeyOf,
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
});
