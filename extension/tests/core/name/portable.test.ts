/**
 * Plan R7: names that every desktop file system accepts.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_FILE_NAME_LENGTH,
  sanitizeFileName,
  toPortableFileName,
} from '../../../src/core/name/sanitize';

describe('portable file names (plan R7)', () => {
  it('removes the characters Windows forbids', () => {
    expect(sanitizeFileName('Week 3: What is <light>?.pdf')).toBe('Week 3 What is light.pdf');
    expect(sanitizeFileName('a"b|c*d.docx')).toBe('abcd.docx');
  });

  it('drops trailing dots and spaces', () => {
    expect(toPortableFileName('notes. . ')).toBe('notes');
    expect(toPortableFileName('notes...draft.pdf')).toBe('notes...draft.pdf');
  });

  it('shortens a long name and keeps its extension', () => {
    const long = `${'a'.repeat(400)}.pdf`;
    const out = toPortableFileName(long);
    expect(out.length).toBeLessThanOrEqual(MAX_FILE_NAME_LENGTH);
    expect(out.endsWith('.pdf')).toBe(true);
  });

  it('never cuts an emoji or an Arabic letter in half', () => {
    const long = `${'😀'.repeat(200)}.pdf`;
    const out = toPortableFileName(long);
    expect(out.length).toBeLessThanOrEqual(MAX_FILE_NAME_LENGTH);
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(toPortableFileName('ملاحظات المحاضرة.pdf')).toBe('ملاحظات المحاضرة.pdf');
  });

  it('a name of only forbidden characters becomes empty, so callers fall back', () => {
    expect(sanitizeFileName('???')).toBe('');
  });
});
