import { describe, expect, it } from 'vitest';
import { parseFileLink } from '../../src/detect/structure/file-link';
import { accountFromUrl, resolveTarget } from '../../src/core/acquire/resolve-target';

const ID = '1nYQPtJQJXW_LvVfo2jMLJmQlVC17zmRX';

describe('file links', () => {
  it.each([
    `https://drive.google.com/file/d/${ID}/view?usp=classroom_web&authuser=0`,
    `https://drive.google.com/file/u/1/d/${ID}/view`,
    `https://drive.google.com/u/2/file/d/${ID}/view`,
    `https://drive.google.com/a/school.edu/file/d/${ID}/view`,
    `https://drive.google.com/open?id=${ID}`,
    `https://docs.google.com/document/d/${ID}/edit`,
    `https://docs.google.com/spreadsheets/u/1/d/${ID}/edit#gid=0`,
    `https://docs.google.com/a/school.edu/presentation/d/${ID}/edit`,
    `https://www.google.com/url?q=${encodeURIComponent(`https://drive.google.com/file/d/${ID}/view`)}&sa=D`,
  ])('reads the file id from %s', (href) => {
    expect(parseFileLink(href)?.id).toBe(ID);
  });

  it.each([
    `https://docs.google.com/forms/d/e/${ID}/viewform`,
    `https://drive.google.com/drive/folders/${ID}`,
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    `https://evil.example/file/d/${ID}/view`,
    'not a url',
  ])('is no file: %s', (href) => {
    expect(parseFileLink(href)).toBeNull();
  });

  it('exports a Doc and keeps its account when the account is inside the path', () => {
    const href = `https://docs.google.com/document/u/3/d/${ID}/edit`;
    expect(resolveTarget(href)).toMatchObject({ source: 'docs', fileId: ID, expectedExt: 'docx', startAccount: 3 });
    expect(accountFromUrl(href)).toBe(3);
  });
});
