/**
 * Plan R7: names that every desktop file system accepts.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_FILE_NAME_LENGTH,
  sanitizeFileName,
  toSavablePath,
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

describe('names that every browser accepts (live lab, 2026-12-25)', () => {
  it.each([
    ['a Mac screenshot', 'Screenshot 2026-02-16 at 10.49.17\u202fPM.png', 'Screenshot 2026-02-16 at 10.49.17 PM.png'],
    ['a non-breaking space', 'Week\u00a01.pdf', 'Week 1.pdf'],
    ['Arabic with direction marks', '\u200fمحاضرة\u200e 1.pdf', 'محاضرة 1.pdf'],
    ['Persian with a joiner', 'می\u200cخواهم.pdf', 'میخواهم.pdf'],
    ['a folder and a file', 'Math\u00a0101\u200e/\u200eNotes\u202f.pdf', 'Math 101/Notes .pdf'],
    ['a normal name', 'Übung 1 (final) 😀.pdf', 'Übung 1 (final) 😀.pdf'],
  ])('%s', (_what, name, expected) => {
    expect(toSavablePath(name)).toBe(expected);
  });
});
