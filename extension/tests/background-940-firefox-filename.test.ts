import { describe, expect, it, vi, beforeEach } from 'vitest';
import { loadFlowHarness } from './helpers/background-flow';

// ============================================================================
// #940: Firefox has no onDeterminingFilename, so nothing named a file after
// the download started. Drive responses then saved as a bare `download`, and
// several files became download, download(1), download(2). Pinned here
// against the REAL background listeners and download handler. The contract
// is what the browser receives: the options of chrome.downloads.download.
// ============================================================================

type DownloadOptions = { url?: string; filename?: string };

/** The options of the nth chrome.downloads.download call, as the browser gets them. */
function downloadOptions(n: number): DownloadOptions {
  return (chrome.downloads.download as ReturnType<typeof vi.fn>).mock.calls[n][0] as DownloadOptions;
}

describe('#940 Firefox filename', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes the Classroom title with its extension to downloads.download on Firefox', async () => {
    const h = await loadFlowHarness({ isFirefox: true });

    h.requestDownload(undefined, 'ff-940-a', { name: 'Lecture 1', ext: 'pdf' });

    expect(downloadOptions(0).filename).toBe('Lecture 1.pdf');
  });

  it('passes a Mac screenshot name in a form that Firefox accepts', async () => {
    const h = await loadFlowHarness({ isFirefox: true });
    h.requestDownload(undefined, 'ff-202f', { name: 'Screenshot at 10.49.17\u202fPM.png', ext: 'png' });
    expect(downloadOptions(0).filename).toBe('Screenshot at 10.49.17 PM.png');
  });

  it('keeps an extension that is already in the title', async () => {
    const h = await loadFlowHarness({ isFirefox: true });

    h.requestDownload(undefined, 'ff-940-b', { name: 'Slides.pdf', ext: 'pdf' });

    expect(downloadOptions(0).filename).toBe('Slides.pdf');
  });

  it('adds the active folder template to the Firefox filename', async () => {
    const h = await loadFlowHarness({ isFirefox: true });
    vi.mocked(chrome.storage.local.get).mockImplementation(((_k: unknown, cb: (r: object) => void) =>
      cb({ extensionEnabled: true, namingTemplate: '{course}/{filename}' })) as never);
    const template = await import('../entrypoints/background/name-template');
    template.resetNameTemplateForTests();
    template.startNameTemplateWatcher();
    await vi.waitFor(() => expect(template.cachedSettings().namingTemplate).not.toBe(''));

    h.requestDownload(undefined, 'ff-940-c', {
      name: 'Lecture 1',
      ext: 'pdf',
      courseTitle: 'Biology',
    });

    expect(downloadOptions(0).filename).toBe('Biology/Lecture 1.pdf');
  });

  it('passes no filename on Chromium, where the naming listener runs', async () => {
    const h = await loadFlowHarness();

    h.requestDownload(undefined, 'cr-940-a', { name: 'Lecture 1', ext: 'pdf' });

    expect(downloadOptions(0).filename).toBeUndefined();
  });

  it('passes no filename on Firefox when the download has no title', async () => {
    const h = await loadFlowHarness({ isFirefox: true });

    h.requestDownload(undefined, 'ff-940-d', { name: '', ext: 'pdf' });

    expect(downloadOptions(0).filename).toBeUndefined();
  });
});
