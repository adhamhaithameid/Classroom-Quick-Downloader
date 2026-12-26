/**
 * V4 must keep its buttons when Google changes the page. Each case takes a
 * captured Classroom page, changes one kind of markup (or all of it), and
 * expects the same files to get the same buttons as on the unchanged page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { EngineV4 } from '../../src/engines/v4/engine-v4';
import { engineRegistry } from '../../src/engines/engine-registry';
import { ViewKind } from '../../src/engines/types';
import { FOUND_POST_ATTR } from '../../src/detect/structure/post-root';

// Styles do not matter here, and the live capture carries 1 MB of them.
const load = (name: string) => {
  const page = new DOMParser().parseFromString(readFileSync(`tests/fixtures/classroom/${name}.html`, 'utf8'), 'text/html');
  page.querySelectorAll('style, script').forEach((el) => el.remove());
  return page.body.innerHTML;
};

const DRIVE = (id: string) => `https://drive.google.com/file/d/${id}${'x'.repeat(25 - id.length)}/view`;
const tile = (id: string, name: string) =>
  `<div class="tile"><a class="link" aria-label="Attachment: PDF: ${name}" href="${DRIVE(id)}"><div>${name}</div><div>PDF</div></a></div>`;
const post = (id: string, files: string) => `
  <div class="post" data-stream-item-id="${id}">
    <div class="head"><span>Ms. Lee</span><span>Mar 10</span><div role="button" aria-haspopup="menu" aria-label="Options"></div></div>
    <div class="body"><p>First line.</p><p>Read this before class.</p></div>
    <div class="tiles">${files}</div>
  </div>`;
const FEED = `<main><div class="feed">
  ${post('1', tile('a1', 'one.pdf') + tile('a2', 'two.pdf'))}
  ${post('2', '')}
  ${post('3', tile('c1', 'three.pdf'))}
</div></main>`;

const PAGES: Array<[string, ViewKind, string]> = [
  ['feed of three posts', ViewKind.STREAM, FEED],
  ['mixed links post', ViewKind.STREAM, load('mixed-links-post-en')],
  ['classwork post', ViewKind.CLASSWORK_LIST, load('classwork-material-post-en')],
  ['details page (live capture, 2026-10)', ViewKind.MATERIAL_DETAILS, load('details-aria-cards-2026-10')],
  ['material details', ViewKind.MATERIAL_DETAILS, load('material-details-en')],
  ['Arabic post', ViewKind.STREAM, load('rtl-flagged-post-ar')],
  ['submissions list', ViewKind.STUDENT_SUBMISSIONS, load('student-submissions-en')],
  ['flagged post, no file', ViewKind.STREAM, load('stream-flagged-post-en')],
];

const each = (change: (el: Element) => void) => () => document.body.querySelectorAll('*').forEach(change);
const dropAttributes = (matches: (name: string) => boolean) =>
  each((el) => {
    for (const attr of Array.from(el.attributes)) if (matches(attr.name)) el.removeAttribute(attr.name);
  });
const renameClasses = each((el) => {
  const names = el.getAttribute('class');
  if (names) el.setAttribute('class', names.split(/\s+/).map((c) => `z${[...c].reverse().join('')}`).join(' '));
});
const renamePostAttribute = each((el) => {
  const id = el.getAttribute('data-stream-item-id');
  if (id === null) return;
  el.removeAttribute('data-stream-item-id');
  el.setAttribute('data-card-key', id);
});
const dropData = dropAttributes((n) => n.startsWith('data-'));

const DRIFTS: Array<[string, () => void]> = [
  ['class names', renameClasses],
  ['the post attribute', renamePostAttribute],
  ['every data attribute', dropData],
  ['every ARIA attribute and role', dropAttributes((n) => n.startsWith('aria-') || n === 'role')],
  ['class names and every data attribute', () => { renameClasses(); dropData(); }],
];

let engine: EngineV4;
async function run(view: ViewKind, html: string, drift: () => void = () => undefined) {
  document.body.innerHTML = html;
  drift();
  engine = new EngineV4(async () => false);
  const ready = engine.init(view, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(6_000);
  await ready;
  return {
    files: Array.from(document.querySelectorAll<HTMLElement>('.cqd-download-btn')).map((b) => b.dataset.cqdFileId),
    groups: Array.from(document.querySelectorAll<HTMLElement>('.cqd-download-all-btn')).map((b) =>
      b.getAttribute('data-cqd-group-count'),
    ),
  };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  engineRegistry.setMode('v4');
});
afterEach(() => {
  engine?.destroy();
  document.body.innerHTML = '';
});

describe.each(PAGES)('V4 on the %s', (_name, view, html) => {
  it.each(DRIFTS)('shows the same buttons after Google changes %s', async (_what, drift) => {
    const before = await run(view, html);
    engine.destroy();
    expect(await run(view, html, drift)).toEqual(before);
  });
});

describe('V4 post finding', () => {
  it('keeps one Download All per post, not one for the page', async () => {
    const result = await run(ViewKind.STREAM, FEED, renamePostAttribute);
    expect(result.files).toHaveLength(3);
    expect(result.groups).toEqual(['2']);
  });

  it('stamps nothing while Google marks its posts, and cleans up its stamps', async () => {
    await run(ViewKind.STREAM, FEED);
    expect(document.querySelector(`[${FOUND_POST_ATTR}]`)).toBeNull();
    engine.destroy();
    await run(ViewKind.STREAM, FEED, renamePostAttribute);
    expect(document.querySelectorAll(`[${FOUND_POST_ATTR}]`)).toHaveLength(2);
    engine.destroy();
    expect(document.querySelector(`[${FOUND_POST_ATTR}]`)).toBeNull();
  });

  it('does not draw a second button when it scans again', async () => {
    const first = await run(ViewKind.STREAM, FEED, renamePostAttribute);
    engine.fullScan();
    engine.fullScan();
    expect(document.querySelectorAll('.cqd-download-btn')).toHaveLength(first.files.length);
  });

  it('puts no button on a Form', async () => {
    const form = '<a class="KlRXdf" href="https://docs.google.com/forms/d/e/1FAIpQLSdZBCCxLrM0oZi/viewform">Quiz</a>';
    const result = await run(ViewKind.STREAM, post('9', `<div class="KlRXdf">${form}</div>`));
    expect(result.files).toEqual([]);
  });

  it('names a file by its title, in any language', async () => {
    const card = `<a aria-label="Anhang: PDF: Übung 3.pdf" href="${DRIVE('n1')}"><div>Übung 3.pdf</div><div>PDF</div></a>`;
    await run(ViewKind.STREAM, post('9', card));
    expect(document.querySelector<HTMLElement>('.cqd-download-btn')?.dataset.cqdName).toBe('Übung 3.pdf');
  });

  it('puts "Download post" in the title row of a details page, before the three dots, and frames nothing (#941)', async () => {
    // load() drops Google's styles; the one rule that matters here is back.
    await run(ViewKind.MATERIAL_DETAILS, '<style>.N5dSp { display: flex }</style>' + load('details-aria-cards-2026-10'));
    const post = document.querySelector<HTMLElement>('.cqd-download-all-btn')!;
    expect(post.parentElement!.querySelector('h1')).not.toBeNull();
    expect(post.nextElementSibling!.querySelector('[aria-haspopup="menu"]')).not.toBeNull();
    expect(document.querySelector('.cqd-overlay-container, .cqd-edited-badge')).toBeNull();
  });
});
