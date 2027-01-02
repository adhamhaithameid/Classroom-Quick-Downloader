import { describe, expect, it } from 'vitest';
import {
  buildUrlWithAuthUser,
  composeSuggestedFilename,
  extForMime,
  getFilenameExt,
  normalizeUrl,
} from '../entrypoints/background/url-helpers';

describe('background url helpers', () => {
  it('normalizes Google Drive URLs by removing authuser and forcing export download', () => {
    const input = 'https://drive.google.com/open?id=abc123&authuser=2';
    const result = normalizeUrl(input);
    expect(result.isDrive).toBe(true);
    expect(result.baseUrl.includes('authuser=')).toBe(false);
    expect(result.baseUrl.includes('drive.usercontent.google.com/download')).toBe(true);
    expect(result.baseUrl.includes('export=download')).toBe(true);
    expect(result.baseUrl.includes('confirm=t')).toBe(true);
  });

  it('keeps export values when already normalized to the usercontent endpoint', () => {
    const input = 'https://drive.usercontent.google.com/download?id=abc123&export=download&confirm=t';
    const result = normalizeUrl(input);
    expect(result.isDrive).toBe(true);
    expect(result.baseUrl.includes('drive.usercontent.google.com/download')).toBe(true);
    expect(result.baseUrl.includes('export=download')).toBe(true);
  });

  it('normalizes Google Drive /u/N paths before download', () => {
    const input = 'https://drive.google.com/u/1/file/d/abc123/view?authuser=1';
    const result = normalizeUrl(input);
    expect(result.isDrive).toBe(true);
    expect(result.baseUrl).toContain('drive.usercontent.google.com/download');
    expect(result.baseUrl).toContain('id=abc123');
    expect(result.baseUrl).not.toContain('/u/1/');
    expect(result.baseUrl).not.toContain('authuser=');
  });

  it('plan R6: sends native Docs files to their export endpoint and treats them as Drive', () => {
    expect(normalizeUrl('https://docs.google.com/document/d/DOC1/edit?usp=sharing')).toEqual({
      baseUrl: 'https://docs.google.com/document/d/DOC1/export?format=docx',
      isDrive: true,
    });
    expect(normalizeUrl('https://docs.google.com/u/2/spreadsheets/d/SH1/edit#gid=0')).toEqual({
      baseUrl: 'https://docs.google.com/spreadsheets/d/SH1/export?format=xlsx',
      isDrive: true,
    });
    const exported = 'https://docs.google.com/presentation/d/P1/export?format=pptx&authuser=1';
    expect(normalizeUrl(exported)).toEqual({ baseUrl: exported, isDrive: true });
    expect(normalizeUrl('https://docs.google.com/forms/d/F1/viewform')).toEqual({
      baseUrl: 'https://docs.google.com/forms/d/F1/viewform',
      isDrive: false,
    });
  });

  it('returns non-drive URLs untouched', () => {
    const input = 'https://classroom.google.com/u/0/h';
    const result = normalizeUrl(input);
    expect(result.isDrive).toBe(false);
    expect(result.baseUrl).toBe(input);
  });

  it('flags drive hosts without a resolvable file id as drive and keeps the raw url', () => {
    const input = 'https://drive.google.com/drive/my-drive';
    const result = normalizeUrl(input);
    expect(result).toEqual({ baseUrl: input, isDrive: true });
  });

  it('handles invalid URL values safely', () => {
    const input = 'not-a-url';
    const result = normalizeUrl(input);
    expect(result).toEqual({ baseUrl: input, isDrive: false });
  });

  it('builds authuser URL for valid URLs', () => {
    const input = 'https://drive.google.com/uc?id=abc123';
    const result = buildUrlWithAuthUser(input, 7);
    expect(result.includes('authuser=7')).toBe(true);
  });

  it('returns original string if URL parsing fails', () => {
    expect(buildUrlWithAuthUser('bad:// url', 3)).toBe('bad:// url');
  });

  it('extracts and normalizes filename extension', () => {
    expect(getFilenameExt('report.PDF')).toBe('pdf');
    expect(getFilenameExt('archive.tar.gz')).toBe('gz');
    expect(getFilenameExt('filename-without-ext')).toBeUndefined();
    expect(getFilenameExt(undefined)).toBeUndefined();
  });

  it('normalizes drive urls to the usercontent byte-serving endpoint (#manual-403 regression)', () => {
    const result = normalizeUrl('https://drive.google.com/file/d/abc123/view');
    expect(result.isDrive).toBe(true);
    expect(result.baseUrl).toContain('https://drive.usercontent.google.com/download');
    expect(result.baseUrl).toContain('id=abc123');
    expect(result.baseUrl).toContain('export=download');
    expect(result.baseUrl).toContain('confirm=t');
    expect(result.baseUrl).not.toContain('authuser=');
  });

  it('is idempotent for already-usercontent urls', () => {
    const input = 'https://drive.usercontent.google.com/download?id=abc123&export=download&confirm=t';
    const result = normalizeUrl(input);
    expect(result.isDrive).toBe(true);
    expect(result.baseUrl).toBe(input);
  });

  it('rewrites legacy uc download urls to the usercontent endpoint', () => {
    const result = normalizeUrl('https://drive.google.com/uc?export=download&id=abc123&authuser=2');
    expect(result.isDrive).toBe(true);
    expect(result.baseUrl).toContain('drive.usercontent.google.com/download');
    expect(result.baseUrl).toContain('id=abc123');
    expect(result.baseUrl).not.toContain('authuser=');
  });
});

describe('composeSuggestedFilename (survey #821)', () => {
  it('has a fixed name when nothing gives one', () => {
    expect(composeSuggestedFilename({ knownExt: 'pdf' })).toBe('classroom_download.pdf');
    expect(composeSuggestedFilename({ name: ' ', fallbackName: ' ' })).toBe('classroom_download');
    expect(composeSuggestedFilename({ fallbackName: ' notes.pdf ' })).toBe('notes.pdf');
  });

  it('keeps a name that already carries an extension', () => {
    expect(
      composeSuggestedFilename({
        name: 'Lecture 5.pptx',
        knownExt: 'pptx',
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      }),
    ).toBe('Lecture 5.pptx');
  });

  it('appends the known extension to an extension-less Classroom title', () => {
    expect(
      composeSuggestedFilename({ name: 'Unit V. Socialization', knownExt: 'pptx' }),
    ).toBe('Unit V. Socialization.pptx');
  });

  it('falls back to the download MIME when nothing else knows the extension', () => {
    expect(
      composeSuggestedFilename({
        name: 'Worksheet',
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    ).toBe('Worksheet.xlsx');
  });

  it('prefers the wire-known extension over the MIME mapping', () => {
    expect(
      composeSuggestedFilename({
        name: 'Slides',
        knownExt: 'pdf',
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      }),
    ).toBe('Slides.pdf');
  });

  it('gives the no-name fallback both a base and an extension', () => {
    expect(
      composeSuggestedFilename({ mime: 'application/pdf' }),
    ).toBe('classroom_download.pdf');
    expect(composeSuggestedFilename({})).toBe('classroom_download');
  });

  it('maps common Classroom MIME types and leaves unknown ones alone', () => {
    expect(extForMime('application/vnd.ms-powerpoint')).toBe('ppt');
    expect(extForMime('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('docx');
    expect(extForMime('application/pdf')).toBe('pdf');
    expect(extForMime('image/png')).toBe('png');
    expect(extForMime('video/mp4')).toBe('mp4');
    expect(extForMime('application/octet-stream')).toBeUndefined();
    expect(extForMime(undefined)).toBeUndefined();
  });
});
