// filepath: extension/tests/popup-app.test.ts
/** The popup as a user has it: the real App on a storage that works. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import App from '../entrypoints/popup/App';
import { Board } from '../entrypoints/popup/board-canvas';
import { boardInfo } from '../entrypoints/popup/board-info';
import { kindOf, sharesOf } from '../src/ui/file-types';
import { ago, sizeOf, type HistoryRow } from '../entrypoints/popup/History';
import { loadWords } from '../entrypoints/popup/words';
import { settingsAsText } from '../src/ui/settings/settings-file';
import { DEFAULT_SETTINGS } from '../src/ui/settings/store';
import { CQD_STATS_CLAIM_CELEBRATION, createEmptyStats, DOWNLOAD_STATS_INTEGRITY_KEY, DOWNLOAD_STATS_KEY, type DownloadStats } from '../src/history/download-stats';
import { recordChecksum } from '../src/history/history-store';

const row = (id: string, change: Partial<HistoryRow> = {}): HistoryRow => ({ id, ts: Date.now(), filename: `${id}.pdf`, bytes: 2_500_000, status: 'success', host: 'drive.google.com', url: `https://drive.google.com/file/d/${id}/view`, ...change });

let container: HTMLDivElement;
let root: Root;
let store: Record<string, unknown>;
let rows: HistoryRow[];
let sent: Array<Record<string, unknown>>;
let toPage: unknown[];
let tabUrl: string;
let watchers: Array<(changes: object, area: string) => void>;
/** The sites that the browser gives us, and what the popup asked for. */
let granted: Set<string>;
let askedFor: string[][];
let answersYes: boolean;
let accessWatchers: Array<() => void>;
let reloaded: number[];
const CLASSROOM = 'https://classroom.google.com/*';
const HOSTS = ['https://drive.google.com/*', CLASSROOM];
const real = globalThis.chrome;

const setStats = (count: number, change: Partial<DownloadStats> = {}): Record<string, unknown> => {
  const stats = { ...createEmptyStats(), lifetimeCount: count, ...change };
  return { [DOWNLOAD_STATS_KEY]: stats, [DOWNLOAD_STATS_INTEGRITY_KEY]: recordChecksum(stats) };
};
const write = (values: Record<string, unknown>): void => {
  Object.assign(store, values);
  const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }]));
  for (const tell of watchers) tell(changes, 'local');
};

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  [store, rows, sent, toPage, watchers] = [setStats(137), [], [], [], []];
  store.local_stats = { total: 130, byType: { pdf: 64, pptx: 30, ppt: 6, docx: 21, xlsx: 5, zip: 4 } };
  tabUrl = 'https://classroom.google.com/c/1';
  [granted, askedFor, answersYes, accessWatchers, reloaded] = [new Set(HOSTS), [], true, [], []];
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'me',
      lastError: null,
      getManifest: () => ({ version: '1.9.27', host_permissions: HOSTS }),
      connect: () => undefined,
      sendMessage: (message: Record<string, unknown>, done?: (answer: unknown) => void) => {
        sent.push(message);
        if (message.type === 'CQD_HISTORY_GET') done?.({ ok: true, rows: rows.filter(({ filename }) => filename.includes(String(message.query))) });
        else if (message.type === CQD_STATS_CLAIM_CELEBRATION) {
          const { milestonePending } = store[DOWNLOAD_STATS_KEY] as DownloadStats;
          done?.({ ok: true, claimed: milestonePending !== null, milestone: milestonePending });
        } else done?.(undefined);
      },
    },
    permissions: {
      contains: async ({ origins }: { origins: string[] }) => origins.every((origin) => granted.has(origin)),
      request: async ({ origins }: { origins: string[] }) => {
        askedFor.push(origins);
        if (!answersYes) return false;
        for (const origin of origins) granted.add(origin);
        for (const tell of accessWatchers) tell();
        return true;
      },
      onAdded: { addListener: (tell: () => void) => accessWatchers.push(tell), removeListener: () => undefined },
      onRemoved: { addListener: (tell: () => void) => accessWatchers.push(tell), removeListener: () => undefined },
    },
    tabs: {
      reload: (id: number) => void reloaded.push(id),
      query: (_query: unknown, done: (tabs: object[]) => void) => done([{ id: 7, url: tabUrl }]),
      sendMessage: (_id: number, message: unknown) => toPage.push(message),
    },
    storage: {
      local: {
        get: (keys: string | string[] | null, done?: (values: object) => void) => {
          const wanted = keys === null ? Object.keys(store) : [keys].flat();
          const values = Object.fromEntries(wanted.filter((key) => key in store).map((key) => [key, store[key]]));
          done?.(values);
          return Promise.resolve(values);
        },
        set: (values: Record<string, unknown>, done?: () => void) => {
          write(values);
          done?.();
          return Promise.resolve();
        },
      },
      onChanged: { addListener: (tell: (typeof watchers)[number]) => watchers.push(tell), removeListener: (tell: (typeof watchers)[number]) => void watchers.splice(watchers.indexOf(tell), 1) },
    },
  });
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  globalThis.chrome = real;
  vi.useRealTimers();
});

const settle = (ms = 250): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function open(): Promise<void> {
  root = createRoot(container);
  await act(async () => root.render(createElement(App)));
  await settle();
}
const get = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const found = container.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const button = (name: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll('button')].find((el) => (el.getAttribute('aria-label') ?? el.textContent) === name);
  if (!found) throw new Error(`no button "${name}"`);
  return found;
};
const click = async (el: HTMLElement): Promise<void> => {
  await act(async () => el.click());
  await settle();
};

describe('the board', () => {
  it('says the level, its name and the way to the next one', async () => {
    await open();
    expect(get('.cqd-board-text').textContent).toBe('Level 5, Curious Mind. 113 files to Level 6.');
    await act(async () => write(setStats(249)));
    expect(get('.cqd-board-text').textContent).toContain('1 file to Level 6');
  });

  it.each([
    [0, { level: 0, name: '', from: 0, to: 1, part: 0, line: 'Download your first file' }],
    [10, { level: 2, name: 'Casual Reader', from: 10, to: 25, part: 0, line: '15 files to Level 3' }],
    [2_000_000, { level: 20, name: 'Eternal Scholar', from: 1_000_000, to: null, part: 1, line: 'Every level reached' }],
  ])('knows what to write for %i files', (count, want) => expect(boardInfo(count)).toEqual(want));

  it('tells a new level once, and only when the background gives it to this popup', async () => {
    store = { ...store, ...setStats(250, { milestonePending: 250 }) };
    await open();
    expect(get('.cqd-level-news').textContent).toBe('Level 6 reached: Dedicated Student');
    await act(async () => write(setStats(250, { milestonePending: 250 })));
    expect(sent.filter(({ type }) => type === CQD_STATS_CLAIM_CELEBRATION)).toHaveLength(1);
  });

  it('stays quiet without a new level', async () => {
    await open();
    expect(get('.cqd-level-news').textContent).toBe('');
    expect(sent.some(({ type }) => type === CQD_STATS_CLAIM_CELEBRATION)).toBe(false);
  });
});

describe('the history', () => {
  it('shows one total, and parts that add up to it', async () => {
    await open();
    expect(get('.cqd-total').textContent).toBe('137');
    const parts = [...container.querySelectorAll('.cqd-totals li')].map((li) => li.textContent);
    expect(parts).toEqual(['PDF 64', 'PowerPoint 36', 'Word 21', 'Excel 5', 'Other 11']);
    expect(container.querySelectorAll('.cqd-ring-segment')).toHaveLength(5);
  });

  it('says what happened to each file, and what the user can do', async () => {
    rows = [row('a'), row('b', { status: 'failed', errorCode: 'DRIVE_LOCKED' }), row('c', { status: 'failed', errorCode: 'NETWORK_FAILED' }), row('d', { ts: Number.NaN })];
    await open();
    expect([...container.querySelectorAll('.cqd-file-note')].map((el) => el.textContent)).toEqual(['2.5 MB', 'Locked by the teacher · Open', 'Not downloaded · Try again', '2.5 MB']);
    expect(get<HTMLAnchorElement>('.cqd-file-note a').href).toBe(rows[1]!.url);
    await click(button('Try again: c.pdf'));
    expect(sent.at(-1)).toEqual({ type: 'CQD_HISTORY_REDOWNLOAD', id: rows[2]!.id });
    await click(button('Download again: a.pdf'));
    expect(sent.at(-1)).toEqual({ type: 'CQD_HISTORY_REDOWNLOAD', id: rows[0]!.id });
  });

  it('folds whole, and only the files, and remembers it', async () => {
    rows = [row('a')];
    await open();
    const [whole, files] = [...container.querySelectorAll<HTMLButtonElement>('.cqd-fold')];
    await click(files!);
    expect(files!.getAttribute('aria-expanded')).toBe('false');
    expect(whole!.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.cqd-history-clear')).toBeNull();
    await click(whole!);
    expect(whole!.textContent).toBe('History137 files');
    expect(store).toMatchObject({ cqdHistoryOpen: false, cqdFilesOpen: false });
    await act(async () => root.unmount());
    await open();
    expect([...container.querySelectorAll('.cqd-fold')].map((el) => el.getAttribute('aria-expanded'))).toEqual(['false', 'false']);
  });

  it('finds a file by name, and clears all', async () => {
    rows = [row('alpha'), row('beta')];
    await open();
    await click(button('Search history'));
    const input = get<HTMLInputElement>('.cqd-find');
    const type = async (value: string): Promise<void> => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await settle();
    };
    await type('bet');
    expect([...container.querySelectorAll('.cqd-files .cqd-file-name')].map((el) => el.textContent)).toEqual(['beta.pdf']);
    await type('nothing');
    expect(get('.cqd-none').textContent).toBe('No file with that name');
    await click(button('Search history'));
    await click(button('Clear all'));
    expect(sent.at(-1)).toEqual({ type: 'CQD_HISTORY_CLEAR' });
  });

  it('has a page of its own for a new user', async () => {
    store = setStats(0);
    await open();
    expect(get('.cqd-empty').textContent).toContain('No downloads yet');
    expect(container.querySelector('.cqd-totals')).toBeNull();
  });

  it('writes sizes and times short', () => {
    expect([undefined, 0, 300, 88_000, 4_200_000, 3.1e9].map(sizeOf)).toEqual(['', '', '1 KB', '88 KB', '4.2 MB', '3.1 GB']);
    const now = new Date(2026, 11, 31, 15, 0).getTime();
    const before = (hours: number): string => ago(now - hours * 3_600_000, now);
    expect([before(0), before(0.2), before(3), before(16), before(40), before(75)]).toEqual(['Now', '12 min', '3h', 'Yesterday', '2 days', '3 days']);
    expect(before(24 * 30)).toBe(new Date(now - 24 * 30 * 3_600_000).toLocaleDateString());
  });

  it('puts old and new types of one program together, and gives strange types a name', () => {
    expect(kindOf('.PPTX')).toBe(kindOf('ppt'));
    expect(kindOf('ipynb')).toMatchObject({ name: 'IPYNB', short: 'IPYN' });
    expect([kindOf(undefined), kindOf('unknown'), kindOf('../x')].map(({ name }) => name)).toEqual(['Other', 'Other', 'Other']);
    const shares = sharesOf({ zip: 5, mp4: 4, pdf: 3, txt: 2, jpg: 1 }, 15);
    expect(shares.map(({ name, count }) => `${name} ${count}`)).toEqual(['ZIP 5', 'MP4 4', 'PDF 3', 'TXT 2', 'Other 1']);
    expect(new Set(shares.map(({ color }) => color)).size).toBe(5);
  });
});

describe('the bars and the pages', () => {
  it('flips the theme of the popup and of Classroom together', async () => {
    await open();
    expect(get('.cqd-app').classList).not.toContain('cqd-dark');
    await click(button('Dark theme'));
    expect(get('.cqd-app').classList).toContain('cqd-dark');
    expect(store.classroomTheme).toBe('dark');
    await click(button('Dark theme'));
    expect(store.classroomTheme).toBe('light');
  });

  it('follows the device when the user wants that', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
    store.classroomTheme = 'auto';
    await open();
    expect(get('.cqd-app').classList).toContain('cqd-dark');
  });

  it('opens the changelog from the version', async () => {
    await open();
    await click(button('Version 1.9.27 - View changelog'));
    expect(get('#cqd-changelog').dataset.open).toBe('true');
  });

  it('opens the changelog from the settings, and goes back step by step', async () => {
    await open();
    const isOpen = (id: string): boolean => get(`#cqd-${id}`).dataset.open === 'true';
    await click(button('Extension Settings'));
    await click(button('Changelog'));
    expect([isOpen('settings'), isOpen('changelog')]).toEqual([false, true]);
    const installed = [...container.querySelectorAll('#cqd-changelog article')].map((el) => el.textContent).filter((text) => text?.includes('Current'));
    expect(installed).toEqual([expect.stringMatching(/^v1\.9\.27Current2026-12-26/)]);
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })));
    expect([isOpen('settings'), isOpen('changelog')]).toEqual([true, false]);
    await click(get('#cqd-settings .cqd-round'));
    expect(isOpen('settings')).toBe(false);
    expect(get('.cqd-body').hasAttribute('inert')).toBe(false);
  });

  it('is honest about data, and says what the extension is not', async () => {
    await open();
    await click(button('Privacy & data'));
    const text = get('#cqd-privacy').textContent;
    expect(text).toContain('We get counts of downloads, features, settings and errors, with browser, language and country.');
    expect(text).toContain('Never names of files, classes or people. If you say no, we count only that answer.');
    // The two lines about Google and owners end this page. The first screen keeps only the maker.
    expect(text.endsWith("Not affiliated with Google.Downloads belong to their owners. Follow your school's policies.")).toBe(true);
    expect(get('footer p').textContent).toBe('Designed & built by Adham Haitham');
    expect(get('footer').textContent).not.toContain('Not affiliated');
  });

  it('every link goes where it says', async () => {
    await open();
    const links = [...container.querySelectorAll<HTMLAnchorElement>('header a, footer a')].map((a) => [a.getAttribute('aria-label') ?? a.textContent, a.href]);
    expect(links).toEqual([
      ['Open the website', expect.stringMatching(/^https:\/\/classroom-quick-downloader/)],
      ['GitHub', 'https://github.com/adhamhaithameid/classroom-quick-downloader'],
      ['Buy me a coffee', 'https://buymeacoffee.com/adhamhaithameid'],
      ['Report a problem', 'https://forms.gle/wPU2b1Qxa7svHqJa6'],
      ['Adham Haitham', 'https://github.com/adhamhaithameid'],
    ]);
  });

  it('copies the link of a store', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await open();
    await click(button('Share'));
    await click(button('Copy link: Firefox'));
    expect(writeText).toHaveBeenCalledWith('https://addons.mozilla.org/en-US/firefox/addon/classroom-quick-downloader/');
    expect(get('.cqd-copied').textContent).toContain('Copied!');
    await settle(2100);
    expect(container.querySelector('.cqd-copied')).toBeNull();
  });
});

describe('the settings', () => {
  const tab = async (name: string): Promise<void> => click([...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent === name)!);
  const switches = (): Array<string | null> => [...container.querySelectorAll('#cqd-settings [role="switch"]')].map((el) => el.getAttribute('aria-label'));
  const pick = async (label: string, value: string): Promise<void> => {
    const select = get<HTMLSelectElement>(`select[aria-label="${label}"]`);
    expect([...select.options].map((option) => option.value)).toContain(value);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
  };
  const fillIn = async (label: string, value: string): Promise<void> => {
    const input = get<HTMLInputElement>(`input[aria-label="${label}"]`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => void input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await settle();
  };
  const note = (label: string): string | null | undefined => [...container.querySelectorAll('.cqd-setting > span')].find((el) => el.firstChild?.textContent === label)?.querySelector('small')?.textContent;
  const openSettings = async (): Promise<void> => {
    await open();
    await click(button('Extension Settings'));
  };

  it('has every switch in one of five tabs', async () => {
    await openSettings();
    expect([...container.querySelectorAll('[role="tab"]')].map((el) => el.textContent)).toEqual(['General', 'Downloads', 'Classroom', 'Privacy', 'Advanced']);
    expect(switches()).toEqual(['Enable Extension', 'Level celebrations', 'Live toolbar icon', 'Reduce motion']);
    await tab('Downloads');
    expect(switches()).toEqual(['Grades file', 'Copyright reminder']);
    await tab('Classroom');
    expect(switches()).toEqual(['Button on each file', 'Download All button', 'Download topic button', 'Status tags', 'Due date highlights', 'Comment flags', 'Edited flags', 'Combined flags', 'Large photos']);
    await tab('Privacy');
    expect(switches()).toEqual(['Share anonymous usage stats']);
    await tab('Advanced');
    // Containers are for Firefox only.
    expect(switches()).toEqual([]);
  });

  it('saves a switch, and tells the page about a flag at once', async () => {
    await openSettings();
    await click(get('[aria-label="Reduce motion"]'));
    expect(get('.cqd-app').classList).toContain('cqd-reduce-motion');
    await tab('Classroom');
    await click(get('[aria-label="Edited flags"]'));
    expect(store.editedFlagEnabled).toBe(false);
    expect(toPage).toEqual([{ type: 'cqd-flag-toggle', flag: 'editedFlagEnabled', enabled: false }]);
  });

  it('moves between the tabs with the arrow keys', async () => {
    await openSettings();
    const press = (key: string): Promise<void> => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    get('[role="tab"]').focus();
    await press('ArrowRight');
    expect(document.activeElement?.textContent).toBe('Downloads');
    await press('End');
    await press('ArrowRight');
    expect(document.activeElement?.textContent).toBe('General');
    expect(get('[role="tabpanel"]').getAttribute('aria-labelledby')).toBe(document.activeElement?.id);
  });

  it('keeps one pattern for the folder menu and the name field', async () => {
    await openSettings();
    await tab('Downloads');
    await fillIn('Folder', ' Uni/: ');
    expect(store.downloadFolder).toBe('Uni');
    await pick('Single files go in', '{class}/{filename}');
    expect(store.namingTemplate).toBe('{class}/{filename}');
    await pick('A zip has folders for', 'none');
    await pick('Google Docs, Sheets and Slides', 'pdf');
    expect(store).toMatchObject({ zipFolders: 'none', googleFileFormat: 'pdf' });
    await tab('Advanced');
    await fillIn('Name pattern', '{topic} {filename}');
    await pick('Files at the same time', '1');
    expect(store.filesAtOnce).toBe('1');
    await tab('Downloads');
    const select = get<HTMLSelectElement>('select[aria-label="Single files go in"]');
    expect(select.selectedOptions[0]!.textContent).toBe('Name pattern');
  });

  it('shows the popup in the language that the user picks, at once', async () => {
    vi.stubGlobal('fetch', async (url: string) => ({ ok: url.includes('/de.'), json: async () => ({ tabGeneral: 'Allgemein' }) }));
    await openSettings();
    expect(get('select[aria-label="Language"]').textContent).toContain('العربية');
    await pick('Language', 'de');
    expect(get('[role="tab"]').textContent).toBe('Allgemein');
    expect(document.documentElement.lang).toBe('de');
    await pick('Language', 'en');
    expect(get('[role="tab"]').textContent).toBe('General');
  });

  it('copies a report without names, and clears the history', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal('navigator', { languages: ['en'], userAgent: 'test', clipboard: { writeText } });
    rows = [row('secret-name'), row('other', { status: 'failed', errorCode: 'NETWORK_FAILED' })];
    await openSettings();
    await tab('Advanced');
    await click(button('Copy: Report for support'));
    const report = writeText.mock.calls[0]![0];
    expect(JSON.parse(report)).toMatchObject({ extension: { version: '1.9.27' }, history: { total: 2, failureDigest: [{ code: 'NETWORK_FAILED', count: 1 }] } });
    expect(report).not.toContain('secret-name');
    expect(note('Report for support')).toBe('Copied!');
    await settle(2300);
    expect(note('Report for support')).toBe('Without names of files or classes.');
    await tab('Privacy');
    await click(button('Clear: Clear the history'));
    expect(sent.at(-1)).toEqual({ type: 'CQD_HISTORY_CLEAR' });
  });

  it('puts all settings back, but not what the user agreed to', async () => {
    Object.assign(store, { photoZoomEnabled: false, downloadFolder: 'Uni', usageStatsEnabled: false, copyrightReminderAcknowledged: true });
    await openSettings();
    await tab('Advanced');
    await click(button('Reset: Reset all settings'));
    expect(store).toMatchObject({ photoZoomEnabled: true, downloadFolder: '', usageStatsEnabled: false, copyrightReminderAcknowledged: true });
    await tab('Downloads');
    expect(get<HTMLInputElement>('input[aria-label="Folder"]').value).toBe('');
  });

  it('saves the settings as a file, and loads them from one', async () => {
    store.downloadFolder = 'Uni';
    let saved: Blob | undefined;
    let chosen: File | undefined;
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: (blob: Blob) => ((saved = blob), 'blob:x'), revokeObjectURL: vi.fn() }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      if (!chosen) return void this.dispatchEvent(new Event('cancel'));
      Object.defineProperty(this, 'files', { value: [chosen] });
      this.dispatchEvent(new Event('change'));
    });
    await openSettings();
    await tab('Advanced');
    await click(button('Export: Save the settings'));
    expect(names).toEqual(['cqd-settings.json']);
    expect(note('Save the settings')).toBe('Saved as cqd-settings.json.');
    const text = settingsAsText({ ...DEFAULT_SETTINGS, downloadFolder: 'Uni' });
    expect(saved!.size).toBe(text.length);
    await settle(10_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');

    const load = async (content?: string): Promise<void> => {
      chosen = content === undefined ? undefined : Object.assign(new File([content], 'x.json'), { text: async () => content });
      await click(button('Import: Load the settings'));
    };
    await load();
    expect(note('Load the settings')).toBe('From a file that you saved.');
    for (const strange of ['{}', ' '.repeat(50_001)]) {
      await load(strange);
      expect(note('Load the settings')).toBe('This is not a settings file.');
    }
    store.downloadFolder = '';
    await load(text);
    expect(note('Load the settings')).toBe('Loaded.');
    expect(store.downloadFolder).toBe('Uni');
    vi.restoreAllMocks();
  });

  it('opens on the settings when the browser asks for them', async () => {
    location.hash = '#settings';
    await open();
    expect(get('#cqd-settings').dataset.open).toBe('true');
    await click([...container.querySelectorAll<HTMLElement>('[role="tab"]')][3]!);
    await click(button('Where your files and data go'));
    expect(get('#cqd-privacy').dataset.open).toBe('true');
    await click(get('#cqd-privacy .cqd-round'));
    expect(get('#cqd-settings').dataset.open).toBe('true');
    location.hash = '';
  });
});

const tabNamed = (name: string): HTMLElement => [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent === name)!;
const selectAs = async (label: string, value: string): Promise<void> => {
  const select = get<HTMLSelectElement>(`select[aria-label="${label}"]`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
};
const css = (): string => readFileSync(path.resolve(__dirname, '../entrypoints/popup/App.css'), 'utf8');

describe('the look', () => {
  it('has a square logo, gray away from Classroom', async () => {
    await open();
    const src = (): string => get('.cqd-logo img').getAttribute('src')!;
    expect(src()).toBe('/icon/96.png');
    for (const file of ['96.png', '96-gray.png']) {
      const head = readFileSync(path.resolve(__dirname, '../public/icon', file));
      expect(head.readUInt32BE(16)).toBe(head.readUInt32BE(20));
    }
    await act(async () => root.unmount());
    tabUrl = 'https://example.com/';
    await open();
    expect(src()).toBe('/icon/96-gray.png');
  });

  it('rounds the hover of the first and last row of a card', () => {
    expect(css()).toMatch(/\.cqd-card > button\.cqd-setting:first-child \{ border-start-start-radius: 11px; border-start-end-radius: 11px; \}/);
    expect(css()).toMatch(/\.cqd-card > button\.cqd-setting:last-child \{ border-end-start-radius: 11px; border-end-end-radius: 11px; \}/);
  });

  it('draws its own chevron on a menu, at the end of the line', async () => {
    await open();
    await click(button('Extension Settings'));
    expect(get('select[aria-label="Language"]').parentElement!.matches('.cqd-select')).toBe(true);
    expect(get('select[aria-label="Language"] + svg').classList).toContain('cqd-icon');
    expect(css()).toMatch(/select \{[^}]*appearance: none/);
    expect(css()).toMatch(/\.cqd-select \.cqd-icon \{[^}]*inset-inline-end: 10px/);
  });

  it('slides a tab in from the side where it is, and not on the first view', async () => {
    await open();
    await click(button('Extension Settings'));
    const from = (): string | undefined => get('[role="tabpanel"]').dataset.from;
    expect(from()).toBeUndefined();
    await click(tabNamed('Privacy'));
    expect(from()).toBe('end');
    await click(tabNamed('Downloads'));
    expect(from()).toBe('start');
    expect(css()).toContain('.cqd-reduce-motion .cqd-tab-panel { animation: none; }');
    expect(css()).toMatch(/prefers-reduced-motion: reduce\) \{[^@]*\.cqd-tab-panel \{ animation: none; \}/);
  });

  it('swaps the word Copy for a check mark, and only when the copy worked', async () => {
    let fails = false;
    vi.stubGlobal('navigator', { languages: ['en'], userAgent: 'test', clipboard: { writeText: async () => { if (fails) throw new Error('no'); } } });
    await open();
    await click(button('Extension Settings'));
    await click(tabNamed('Advanced'));
    const copy = button('Copy: Report for support');
    expect([copy.querySelector('span')?.textContent, copy.querySelector('svg') !== null, copy.dataset.done]).toEqual(['Copy', true, 'false']);
    await click(copy);
    expect(copy.dataset.done).toBe('true');
    await settle(2300);
    expect(copy.dataset.done).toBe('false');
    fails = true;
    await click(copy);
    expect(copy.dataset.done).toBe('false');
  });
});

describe('two themes', () => {
  const isDark = (): boolean => get('.cqd-app').classList.contains('cqd-dark');

  it('follows Classroom for a user with an old saved theme', async () => {
    store.classroomTheme = 'dark';
    await open();
    expect(isDark()).toBe(true);
    expect(store.popupTheme).toBe('same');
  });

  it('keeps the page alone when the popup has its own theme', async () => {
    store.classroomTheme = 'dark';
    await open();
    await click(button('Extension Settings'));
    await selectAs('Popup theme', 'light');
    expect([isDark(), store.popupTheme, store.classroomTheme]).toEqual([false, 'light', 'dark']);
    // The button at the top changes what the user sees: here only the popup.
    await click(button('Dark theme'));
    expect([isDark(), store.popupTheme, store.classroomTheme]).toEqual([true, 'dark', 'dark']);
    await click(button('Dark theme'));
    expect([isDark(), store.popupTheme, store.classroomTheme]).toEqual([false, 'light', 'dark']);
  });
});

describe('the sites that are not allowed', () => {
  const alert = (): HTMLElement | null => container.querySelector('.cqd-access');
  const permissionsCard = async (): Promise<string> => {
    await click(button('Extension Settings'));
    await click(tabNamed('Privacy'));
    return get('.cqd-permissions').textContent!;
  };

  it('says nothing when all is allowed', async () => {
    await open();
    expect(alert()).toBeNull();
    expect(await permissionsCard()).toBe('PermissionsSite access is complete.');
  });

  it('lists only what is missing, asks for only that inside the click, and offers a reload', async () => {
    granted.delete(CLASSROOM);
    tabUrl = '';
    await open();
    expect(alert()!.textContent).toContain('Classroom access is off');
    expect(get('.cqd-brand').textContent).not.toContain('Not on Classroom');
    expect(container.querySelector('.cqd-open-classroom')).toBeNull();
    const card = await permissionsCard();
    expect(card).toContain('classroom.google.com');
    expect(card).not.toContain('drive.google.com');
    tabUrl = 'https://classroom.google.com/c/1';
    // No wait between the click and the question: the browser refuses it after one.
    get<HTMLButtonElement>('.cqd-access button').focus();
    get<HTMLButtonElement>('.cqd-access button').click();
    expect(askedFor).toEqual([[CLASSROOM]]);
    await settle();
    expect(alert()).toBeNull();
    expect(document.activeElement).toBe(get('main'));
    expect(reloaded).toEqual([]);
    button('Reload').focus();
    await click(button('Reload'));
    expect(reloaded).toEqual([7]);
    expect(document.activeElement).toBe(get('main'));
  });

  it('keeps the line after a no', async () => {
    granted.delete('https://drive.google.com/*');
    answersYes = false;
    await open();
    expect(alert()!.textContent).toContain('Some access is off');
    await click(get('.cqd-access button'));
    expect(alert()).not.toBeNull();
  });
});

describe('the question about usage stats', () => {
  const question = (): HTMLElement | null => container.querySelector('.cqd-ask');

  it('is there until the user answers, and saves a yes', async () => {
    await open();
    expect(question()!.textContent).toContain('Share anonymous usage stats?');
    expect(store.usageStatsAnswered).toBe(false);
    await click(button('Yes, share'));
    expect(question()).toBeNull();
    expect(store).toMatchObject({ usageStatsAnswered: true, usageStatsEnabled: true });
  });

  it.each(['Yes, share', 'No thanks'])('keeps the focus on the page after "%s"', async (answer) => {
    await open();
    button(answer).focus();
    await click(button(answer));
    expect(document.activeElement).toBe(get('main'));
    expect(get('main').tabIndex).toBe(-1);
  });
  it('saves a no', async () => {
    await open();
    await click(button('No thanks'));
    expect(question()).toBeNull();
    expect(store).toMatchObject({ usageStatsAnswered: true, usageStatsEnabled: false });
  });

  it('does not ask a user who said no before', async () => {
    store.usageStatsEnabled = false;
    await open();
    expect(question()).toBeNull();
    expect(store.usageStatsEnabled).toBe(false);
  });

  it('shows the switch off before an answer, and counts the switch as an answer', async () => {
    await open();
    await click(button('Extension Settings'));
    await click(tabNamed('Privacy'));
    const toggle = get<HTMLInputElement>('[aria-label="Share anonymous usage stats"]');
    expect(toggle.checked).toBe(false);
    await click(toggle);
    expect(store).toMatchObject({ usageStatsAnswered: true, usageStatsEnabled: true });
  });
});

describe('where the user is', () => {
  it.each(['https://example.com/', 'https://classroom.google.com.evil.example/', 'about:blank', ''])('is not Classroom: "%s"', async (url) => {
    tabUrl = url;
    await open();
    expect(get('.cqd-brand').textContent).toContain('Not on Classroom');
    expect(get<HTMLAnchorElement>('.cqd-open-classroom').href).toBe('https://classroom.google.com/');
    expect(get('.cqd-total').textContent).toBe('137');
  });

  it('says that the extension is off, and turns it on', async () => {
    Object.assign(store, { extensionEnabled: false, usageStatsAnswered: true });
    await open();
    expect(get('.cqd-app').classList).toContain('cqd-off');
    await click(button('Turn on'));
    expect(store.extensionEnabled).toBe(true);
    expect(container.querySelector('.cqd-notice')).toBeNull();
    expect(get<HTMLElement>('.cqd-dot').dataset.on).toBe('true');
  });
});

describe('the drawing', () => {
  /** jsdom has no canvas: this one writes down what is drawn. */
  const texts: string[] = [];
  let erased = 0;
  let mirrored = 0;
  const directions = new Set<unknown>();
  const fakeContext = (canvas: HTMLCanvasElement): object =>
    new Proxy({ canvas } as Record<string, unknown>, {
      get: (known, key: string) => {
        if (key in known) return known[key];
        if (key === 'measureText') return (text: string) => ({ width: text.length * 9, actualBoundingBoxAscent: 30, actualBoundingBoxDescent: 0 });
        if (key === 'createImageData') return () => ({ data: new Uint8ClampedArray(8) });
        if (key === 'createLinearGradient') return () => ({ addColorStop: () => undefined });
        if (key === 'fillText') return (text: string) => (directions.add(known.direction), void texts.push(text));
        if (key === 'setTransform') return (a: number) => void (mirrored += a === -1 ? 1 : 0);
        if (key === 'fillRect') return () => void (erased += 1);
        return () => undefined;
      },
      set: (known, key: string, value) => ((known[key] = value), true),
    });
  const tools = () => ({ canvas: document.createElement('canvas'), eraser: document.createElement('div'), stick: document.createElement('div') });

  beforeEach(() => {
    root = createRoot(document.createElement('div'));
    texts.length = erased = mirrored = 0;
    directions.clear();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return fakeContext(this) as never;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('gives nothing when the browser has no canvas', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    expect(Board.create(tools())).toBeNull();
  });

  it('writes the level, its name, and where it starts and ends', () => {
    Board.create(tools())!.show(137);
    expect(texts).toEqual(['5', 'Level', 'Curious Mind', '113 files to Level 6', '100', '250']);
    texts.length = 0;
    Board.create(tools())!.show(1_000_000);
    expect(texts).toEqual(['20', 'Level', 'Eternal Scholar', 'Every level reached']);
  });

  it('rubs the old level away before the chalk writes the new one, and puts the tools away', async () => {
    const { canvas, eraser, stick } = tools();
    const board = Board.create({ canvas, eraser, stick })!;
    let isDone = false;
    void board.levelUp(249, 250).then(() => (isDone = true));
    expect(texts).toContain('Curious Mind');
    await vi.advanceTimersByTimeAsync(1500);
    expect(eraser.style.visibility).toBe('visible');
    expect(texts).not.toContain('Dedicated Student');
    const before = erased;
    await vi.advanceTimersByTimeAsync(500);
    expect(erased).toBeGreaterThan(before);
    await vi.advanceTimersByTimeAsync(2500);
    expect([eraser.style.visibility, stick.style.visibility]).toEqual(['hidden', 'visible']);
    expect(texts).toContain('Dedicated Student');
    await vi.advanceTimersByTimeAsync(9000);
    expect(isDone).toBe(true);
    expect(stick.style.visibility).toBe('hidden');
  });

  it('is a mirror image for a right-to-left language, and its letters are not', async () => {
    const eraserAt = async (): Promise<number> => {
      const { canvas, eraser, stick } = tools();
      const board = Board.create({ canvas, eraser, stick })!;
      void board.levelUp(249, 250);
      await vi.advanceTimersByTimeAsync(1000);
      board.stop();
      return Number(/translate\((-?[\d.]+)px/.exec(eraser.style.transform)![1]);
    };
    const left = await eraserAt();
    expect([mirrored, [...directions]]).toEqual([0, ['ltr']]);
    directions.clear();
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ level: 'المستوى' }) }));
    await loadWords(['ar']);
    const right = await eraserAt();
    expect(texts).toContain('المستوى');
    expect(mirrored).toBeGreaterThan(0);
    expect([...directions]).toEqual(['rtl']);
    // The hand starts at the other side. Its path shakes a little.
    expect(Math.abs(left + right - 316)).toBeLessThan(30);
    await loadWords(['en']);
  });

  it('stops when something else must be drawn', async () => {
    const { canvas, eraser, stick } = tools();
    const board = Board.create({ canvas, eraser, stick })!;
    void board.levelUp(249, 250);
    await vi.advanceTimersByTimeAsync(1500);
    board.show(500);
    await vi.advanceTimersByTimeAsync(5000);
    expect(eraser.style.visibility).toBe('hidden');
    expect(texts.at(-1)).toBe('1,000');
    expect(texts).not.toContain('Dedicated Student');
  });
});
