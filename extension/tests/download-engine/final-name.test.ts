import { describe, expect, it } from 'vitest';
import { baseFileName, finalFileName, withResponseExtension } from '../../src/core/name/final-name';

const now = new Date(2026, 11, 17);

describe('new engine: final name', () => {
  it('gives an exported Doc its export extension, on every browser', () => {
    expect(baseFileName({ name: 'Essay', exportExt: 'docx' })).toBe('Essay.docx');
    expect(baseFileName({ name: 'Essay.gdoc', exportExt: 'docx' })).toBe('Essay.docx');
    expect(baseFileName({ name: 'Essay.docx', exportExt: 'docx' })).toBe('Essay.docx');
    expect(baseFileName({ name: 'Week 1.2', exportExt: 'xlsx' })).toBe('Week 1.2.xlsx');
  });

  it('keeps a binary title that already has an extension', () => {
    expect(baseFileName({ name: 'notes.pdf', ext: 'pdf' })).toBe('notes.pdf');
    expect(baseFileName({ name: 'notes', ext: 'pdf' })).toBe('notes.pdf');
  });

  it('falls back to the URL name, then a fixed name', () => {
    expect(baseFileName({ url: 'https://lh3.googleusercontent.com/a/photo.png' })).toBe('photo.png');
    expect(baseFileName({})).toBe('classroom_download');
  });

  it('falls back to the fixed name when a title has nothing that can be saved', () => {
    expect(finalFileName({ name: '\ud83d', template: '', folder: 'School', now })).toBe('School/classroom_download');
  });

  it('applies the template with course and type', () => {
    expect(
      finalFileName({ name: 'Lab', ext: 'pdf', course: 'Biology', template: '{course}/{filename}', now }),
    ).toBe('Biology/Lab.pdf');
  });

  it('keeps the flat name when no template is set', () => {
    expect(finalFileName({ name: 'Lab.pdf', template: '', now })).toBe('Lab.pdf');
  });

  it('never lets a title climb out of the downloads folder', () => {
    const name = finalFileName({ name: '../../etc/passwd', template: '{course}/{filename}', course: '..', now });
    expect(name).not.toContain('..');
    expect(name.startsWith('/')).toBe(false);
  });

  it('adds a response extension only when the name has none', () => {
    expect(withResponseExtension('Biology/Lab', 'pdf')).toBe('Biology/Lab.pdf');
    expect(withResponseExtension('Biology/Lab.pdf', 'docx')).toBe('Biology/Lab.pdf');
    expect(withResponseExtension('Lab', undefined)).toBe('Lab');
  });

  it('gives every browser a name it can save, in the folder too', () => {
    const input = { name: '\u200fملخص\u202f1.pdf', course: 'Math\u200e 101', now: new Date(0) };
    expect(finalFileName({ ...input, template: '' })).toBe('ملخص 1.pdf');
    expect(finalFileName({ ...input, template: '{course}/{filename}' })).toBe('Math 101/ملخص 1.pdf');
  });

  it.each([
    ['', '', 'notes.pdf'],
    ['School', '', 'School/notes.pdf'],
    ['School', '{course}/{filename}', 'School/Biology/notes.pdf'],
    ['../../etc', '', 'etc/notes.pdf'],
    ['C:\\x', '', 'Cx/notes.pdf'],
    ['..', '', 'notes.pdf'],
  ])('puts the file in the folder "%s" with the template "%s" (#865)', (folder, template, path) => {
    expect(finalFileName({ name: 'notes', ext: 'pdf', course: 'Biology', template, folder, now: new Date(0) })).toBe(path);
  });
});
