// filepath: extension/tests/known-files.test.ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearKnownFiles, knownFileNodes, onKnownFiles, setKnownFiles } from '../src/engines/known-files';
import { EngineV2 } from '../src/engines/v2/engine-v2';
import { ViewKind } from '../src/engines/types';
import { classOf, classworkUrl, keepPosts, knownPosts, streamUrl } from '../src/v2/render/page/class-data';
import { filesForZip } from '../src/v2/render/page/page-download';

const url = (id: string): string => `https://drive.google.com/file/d/${id}/view?authuser=1`;
const ID = 'FILE_ID_LONG_ENOUGH_01';

beforeEach(() => {
  clearKnownFiles();
  sessionStorage.clear();
  document.body.innerHTML = `<main><ol><li data-stream-item-id="p1">
    <div class="jWCzBe"><div role="button" aria-expanded="false" aria-label="Week 1"></div><span>Week 1</span><button aria-haspopup="menu" aria-label="More">x</button></div>
  </li></ol></main>`;
});
afterEach(() => clearKnownFiles());

describe('files of a closed row', () => {
  it('drops an address that is not a file of Google', () => {
    setKnownFiles('p', [{ id: 'x', url: 'https://evil.example/file/d/x', name: 'x' }, { id: ID, url: url(ID), name: 'Notes.pdf' }]);
    const nodes = knownFileNodes('p', document.body);
    expect(nodes.map((n) => [n.canonicalId, n.name, n.ext])).toEqual([[`drive-${ID}`, 'Notes.pdf', 'pdf']]);
  });

  it('gives the row a button when they arrive, and takes it back when the row opens with one file', async () => {
    const engine = new EngineV2({ resilient: true });
    await engine.init(ViewKind.CLASSWORK_LIST, new AbortController().signal);
    const row = document.querySelector('li')!;
    expect(row.querySelector('.cqd-download-all-btn')).toBeNull();
    setKnownFiles('p1', [{ id: ID, url: url(ID), name: 'Notes.pdf' }]);
    expect(row.querySelector<HTMLElement>('.cqd-download-all-btn')?.dataset.cqdGroupCount).toBe('1');

    row.querySelector('[aria-label="Week 1"]')!.setAttribute('aria-expanded', 'true');
    row.insertAdjacentHTML('beforeend', `<div><a href="${url(ID)}" aria-label="Attachment: PDF: Notes.pdf"><div>Notes.pdf</div></a></div>`);
    (engine as unknown as { fullScan(): void }).fullScan();
    expect(row.querySelectorAll('.cqd-download-btn')).toHaveLength(1);
    expect(row.querySelector('.cqd-download-all-btn')).toBeNull();
    engine.destroy();
    // A stopped engine draws nothing.
    setKnownFiles('p1', [{ id: ID, url: url(ID), name: 'Notes.pdf' }]);
    expect(row.querySelector('.cqd-download-all-btn')).toBeNull();
  });

  it('stops telling a listener that left', () => {
    let calls = 0;
    const off = onKnownFiles(() => void (calls += 1));
    setKnownFiles('p', []);
    off();
    setKnownFiles('p', [{ id: ID, url: url(ID), name: 'a' }]);
    expect(calls).toBe(0);
  });
});

describe('what we remember of a class', () => {
  const where = classOf('/u/2/w/ODk1/t/all')!;

  it('reads the class from the address of each page', () => {
    expect(where).toEqual({ account: '/u/2', id: 'ODk1' });
    expect(classOf('/c/ODk1/a/x/details')).toEqual({ account: '', id: 'ODk1' });
    expect(classOf('/u/0/h')).toBeNull();
    expect(classworkUrl(where)).toBe('/u/2/w/ODk1/t/all');
    expect(streamUrl(where)).toBe('/u/2/c/ODk1');
  });

  it('keeps each class and account apart, and forgets "no files" sooner', () => {
    const now = Date.now();
    keepPosts(where, [
      { id: 'a', title: 'A', files: [{ id: ID, url: url(ID), name: 'a' }], state: null },
      { id: 'b', title: 'B', files: [], state: { text: 'Missing', tone: 'bad' } },
    ]);
    expect(knownPosts(where).map((p) => p.id)).toEqual(['a', 'b']);
    expect(knownPosts({ ...where, account: '' })).toEqual([]);
    const key = Object.keys(sessionStorage)[0]!;
    const aged = JSON.parse(sessionStorage.getItem(key)!);
    for (const post of Object.values<{ at: number }>(aged)) post.at = now - 10 * 60_000;
    sessionStorage.setItem(key, JSON.stringify(aged));
    expect(knownPosts(where).map((p) => p.id)).toEqual(['a']);
    sessionStorage.setItem(key, 'not json');
    expect(knownPosts(where)).toEqual([]);
  });
});

it('puts a file of many posts into the zip once, for the account of the page', () => {
  const file = { id: ID, url: `https://drive.google.com/file/d/${ID}/view`, name: 'Notes.pdf' };
  const posts = [{ id: '1', title: 'Week 1', files: [file], state: null }, { id: 'stream', title: 'Stream', files: [file, { ...file, id: 'other' }], state: null }];
  expect(filesForZip(posts, '/u/3').map((f) => [f.folder, new URL(f.url).searchParams.get('authuser')])).toEqual([['Week 1', '3'], ['Stream', '3']]);
  expect(new URL(filesForZip(posts, '')[0]!.url).searchParams.has('authuser')).toBe(false);
});
