// filepath: extension/tests/settings-effects.test.ts
/** What the settings of 1.9.36 change outside the popup. */
import { readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRANSLATIONS } from '../entrypoints/content/i18n';
import { readJob } from '../entrypoints/background/class-zip';
import { resetNameTemplateForTests, startNameTemplateWatcher } from '../entrypoints/background/name-template';
import { resolveTarget } from '../src/core/acquire/resolve-target';
import { renderNamingTemplate } from '../src/core/name/template';
import { recordDownloadHistory } from '../src/history/history-store';
import { LANGUAGES, languageName } from '../src/ui/languages';
import { defaultSettings, settingsAsText, settingsFromText } from '../src/ui/settings/settings-file';
import { DEFAULT_SETTINGS } from '../src/ui/settings/store';
import { gradesOf } from '../src/v2/render/page/class-run';
import { postAround } from '../src/v2/render/page/post-name';

function useStore(values: Record<string, unknown>): ReturnType<typeof vi.fn> {
  const set = vi.fn((_values: object, done?: () => void) => Promise.resolve(done?.()));
  vi.stubGlobal('chrome', {
    runtime: {},
    storage: {
      local: { get: (_keys: unknown, done?: (values: object) => void) => (done?.(values), Promise.resolve(values)), set },
      onChanged: { addListener: () => undefined, removeListener: () => undefined },
    },
  });
  return set;
}
afterEach(() => {
  vi.unstubAllGlobals();
  resetNameTemplateForTests();
  document.body.innerHTML = '';
});

describe('the languages', () => {
  it('lists each file, and English', () => {
    const files = readdirSync('public/popup-words').map((file) => file.replace('.json', ''));
    expect([...LANGUAGES].sort()).toEqual(['en', ...files].sort());
  });
  it('has words for the buttons in each of them', () => {
    expect(LANGUAGES.filter((tag) => !TRANSLATIONS[tag])).toEqual([]);
  });
  it('writes a name as its own readers do', () => {
    expect([languageName('ar'), languageName('de'), languageName('not a tag')]).toEqual(['العربية', 'Deutsch', 'Not a tag']);
  });
});

describe('the settings file', () => {
  it('brings the settings to another computer', () => {
    const mine = { ...DEFAULT_SETTINGS, downloadFolder: 'Uni', photoZoomEnabled: false, usageStatsEnabled: false };
    const back = settingsFromText(settingsAsText(mine))!;
    expect(back).toMatchObject({ downloadFolder: 'Uni', photoZoomEnabled: false });
    expect(back).not.toHaveProperty('usageStatsEnabled');
    expect(defaultSettings()).not.toHaveProperty('copyrightReminderAcknowledged');
  });
  it.each(['', '[]', 'null', '{"settings":{}}', '{"file":"classroom-quick-downloader-settings","settings":null}', JSON.stringify({ file: 'classroom-quick-downloader-settings', settings: { downloadFolder: 'x'.repeat(300) } })])('refuses %s', (text) => {
    expect(settingsFromText(text)).toBeNull();
  });
  it('takes no value or key that it does not know', () => {
    const text = JSON.stringify({ file: 'classroom-quick-downloader-settings', settings: { zipFolders: 'evil', photoZoomEnabled: 'yes', strange: 1, usageStatsEnabled: true } });
    expect(settingsFromText(text)).toEqual({ zipFolders: 'topic', photoZoomEnabled: true });
  });
});

describe('the files', () => {
  it('asks Google for a PDF of a Doc, but not of a drawing', () => {
    const doc = resolveTarget('https://docs.google.com/document/d/abc/edit', { asPdf: true });
    expect(doc).toMatchObject({ baseUrl: 'https://docs.google.com/document/d/abc/export?format=pdf', expectedExt: 'pdf' });
    expect(resolveTarget('https://docs.google.com/drawings/d/abc/edit', { asPdf: true }).expectedExt).toBe('png');
    expect(resolveTarget('https://drive.google.com/file/d/abc/view', { kind: 'gsheet', asPdf: true }).expectedExt).toBe('pdf');
    expect(resolveTarget('https://docs.google.com/document/d/abc/edit').expectedExt).toBe('docx');
  });

  it('names a file by its class, topic and post', () => {
    const facts = { course: 'Biology', topic: 'Week 1: cells?', post: '', filename: 'a.pdf', now: new Date(2027, 0, 2) };
    expect(renderNamingTemplate('{class}/{topic}/{post}/{filename}', facts)).toBe('Biology/Week 1 cells/a.pdf');
    expect(renderNamingTemplate('{date}/{filename}', facts)).toBe('2027-01-02/a.pdf');
    const long = 'x'.repeat(90);
    expect(renderNamingTemplate('{class}/{filename}', { ...facts, course: long })).toBe(`${'x'.repeat(60)}/a.pdf`);
    // Windows refuses a longer path.
    expect(renderNamingTemplate('{class}/{topic}/{post}/{filename}', { ...facts, course: long, topic: long, post: long, filename: `${long}.pdf` })).toBe(`${long}.pdf`);
  });

  const ask = { id: 'z', title: 'Bio', files: [{ url: 'https://drive.google.com/file/d/1/view', name: 'a.pdf', folder: 'Post', topic: 'Week 1' }], note: { name: 'Grades.csv', text: 'x' } };
  it.each([
    [{}, { topic: 'Week 1', folder: 'Post' }, { asPdf: false, atOnce: undefined }],
    [{ zipFolders: 'post', filesAtOnce: '2' }, { topic: undefined, folder: 'Post' }, { asPdf: false, atOnce: 2 }],
    [{ zipFolders: 'none', googleFileFormat: 'pdf' }, { topic: undefined, folder: undefined }, { asPdf: true, atOnce: undefined }],
  ])('packs a zip as the settings %j say', async (settings, file, job) => {
    useStore(settings);
    startNameTemplateWatcher();
    await Promise.resolve();
    await Promise.resolve();
    await vi.waitFor(() => expect(readJob(ask, 1)!.files[0]).toMatchObject(file));
    expect(readJob(ask, 1)).toMatchObject({ ...job, note: { name: 'Grades.csv', text: 'x' } });
  });

  it('writes the grades as a table, and never as a formula', async () => {
    const post = (title: string, text?: string, topic?: string) => ({ id: title, title, files: [], topic, state: text ? { text, tone: 'plain' as const } : null });
    const note = await gradesOf([post('Essay "one"', '18/20', 'Week 1'), post('=HYPERLINK("x")')]);
    expect(note).toEqual({ name: 'Grades.csv', text: '\ufeff"Post","Topic","Grade"\r\n"Essay ""one""","Week 1","18/20"\r\n"\'=HYPERLINK(""x"")","",""\r\n' });
  });
});

it('keeps no history when the user does not want it', async () => {
  const facts = { requestId: 'a', baseUrl: 'https://drive.google.com/a', originalUrl: 'https://drive.google.com/a' };
  const off = useStore({ historyEnabled: false });
  await recordDownloadHistory(facts, 'success');
  expect(off).not.toHaveBeenCalled();
  const on = useStore({});
  await recordDownloadHistory(facts, 'success');
  expect(on).toHaveBeenCalled();
});

describe('the post around a file', () => {
  it('reads the title and the topic of a row in Classwork', () => {
    document.body.innerHTML = '<div role="region" data-topic-id="1"><div><button>x</button><h2>Week 1</h2></div><ul><li data-stream-item-id="9"><div aria-expanded="true" aria-label="Lab report"></div><a id="file">a.pdf</a></li></ul></div>';
    expect(postAround(document.getElementById('file')!)).toEqual({ post: 'Lab report', topic: 'Week 1' });
  });
  it('knows nothing outside a post', () => {
    document.body.innerHTML = '<a id="file">a.pdf</a>';
    expect(postAround(document.getElementById('file')!)).toEqual({});
  });
});
