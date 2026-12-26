/**
 * Details pages, faults found by the live lab on 2026-12-25. "Your work": Google
 * draws the submitted file twice: hidden in the main column (for a narrow
 * window) and shown at the side. The button must be on the copy that is shown.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EngineV4 } from '../../src/engines/v4/engine-v4';
import { engineRegistry } from '../../src/engines/engine-registry';
import { ViewKind } from '../../src/engines/types';

const FILE = 'https://drive.google.com/file/d/submittedfilexxxxxxxxxxxxx/view';
const card = `<div data-attachment-id="1"><div><a aria-label="Attachment: PDF: mine.pdf" href="${FILE}">mine.pdf</a></div></div>`;

let engine: EngineV4;

async function run(html: string, view = ViewKind.ASSIGNMENT_DETAILS) {
  // jsdom has no layout, so the test says what is on screen.
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (this.closest('.off') ? [] : [{}]) as unknown as DOMRectList;
  });
  document.body.innerHTML = html;
  engine = new EngineV4(async () => false);
  engineRegistry.register(engine);
  engineRegistry.setMode('v4');
  await engine.init(view, new AbortController().signal);
  engine.fullScan();
}

afterEach(() => {
  engine.destroy();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const buttonsIn = (selector: string) => document.querySelectorAll(`${selector} .cqd-download-btn`).length;

describe('a file that Google draws twice', () => {
  it('has its button on the shown copy', async () => {
    await run(`<main><div class="off">${card}</div></main><aside>${card}</aside>`);
    expect([buttonsIn('main'), buttonsIn('aside')]).toEqual([0, 1]);
  });

  it('moves its button when the shown copy arrives later', async () => {
    await run(`<main><div class="off">${card}</div></main><aside></aside>`);
    document.querySelector('aside')!.innerHTML = card;
    engine.fullScan();
    expect([buttonsIn('main'), buttonsIn('aside')]).toEqual([0, 1]);
  });

  it('keeps one button on the first copy when both are shown', async () => {
    await run(`<main><div>${card}</div></main><aside>${card}</aside>`);
    expect([buttonsIn('main'), buttonsIn('aside')]).toEqual([1, 0]);
  });
});

describe('a card with two links to its file, one hidden (class stream)', () => {
  it('keeps the same button on every scan', async () => {
    await run(`<main><div data-stream-item-id="7"><p>Read this.</p><div data-attachment-id="1">
      <div class="off"><a aria-label="Attachment: PDF: a.pdf" href="${FILE}"></a></div>
      <div><a aria-label="Attachment: PDF: a.pdf" href="${FILE}">a.pdf</a></div></div></div></main>`, ViewKind.STREAM);
    const button = document.querySelector('.cqd-download-btn');
    // Google redraws the part with the shown link after the page loads.
    expect(button?.parentElement?.className).toBe('off');
    for (let i = 0; i < 4; i += 1) {
      engine.fullScan();
      expect([...document.querySelectorAll('.cqd-download-btn')]).toEqual([button]);
    }
  });
});

describe('Google redraws the inside of a card and wipes our button', () => {
  it.each([
    ['class stream', ViewKind.STREAM, `<main><div data-stream-item-id="7"><p>Read this.</p>${card}</div></main>`],
    ['class stream, id repeated inside the post', ViewKind.STREAM, `<main><div data-stream-item-id="7"><p>Read this.</p><div data-stream-item-id="7">${card}</div></div></main>`],
    ['details page', ViewKind.ASSIGNMENT_DETAILS, `<main>${card}</main>`],
  ])('the button comes back (%s)', async (_page, view, html) => {
    await run(html, view);
    const observer = new MutationObserver(() => undefined);
    observer.observe(document, { childList: true, subtree: true });
    document.querySelector('.cqd-download-btn')!.remove();
    engine.handleMutations(observer.takeRecords());
    expect(buttonsIn('main')).toBe(1);
    // Our own drawing must not start another round.
    const scan = vi.spyOn(engine, 'fullScan');
    engine.handleMutations(observer.takeRecords());
    expect(scan).not.toHaveBeenCalled();
    expect(buttonsIn('main')).toBe(1);
    observer.disconnect();
  });
});

describe('a details page that also holds a post of Google', () => {
  it('keeps its file on every scan, not on every second scan', async () => {
    await run(`<main><div data-stream-item-id="7">Title</div>${card}</main>`);
    const filesPerScan = [1, 2, 3, 4].map(() => {
      engine.fullScan();
      return engine.getTrackedPosts().reduce((sum, post) => sum + post.files.length, 0);
    });
    expect(filesPerScan).toEqual([1, 1, 1, 1]);
    expect(buttonsIn('main')).toBe(1);
  });
});

describe('the "Download post" button in the header of a details page', () => {
  const second = card.replaceAll('submittedfile', 'anotherfilexx').replaceAll('mine.pdf', 'other.pdf');
  const page = `<main><div data-stream-item-id="7"><h1>Title</h1><div role="button" aria-haspopup="menu" aria-label="Options"></div></div>${card}${second}</main>`;
  const postButton = () => document.querySelectorAll('.cqd-download-all-btn').length;

  /** jsdom has no layout, so the test puts the button beside the menu, as the browser does. */
  async function openPage() {
    await run(page);
    document.querySelector('[aria-haspopup]')!.before(document.querySelector('.cqd-download-all-btn')!);
  }

  it('stays when Google changes something in that header', async () => {
    await openPage();
    const observer = new MutationObserver(() => undefined);
    observer.observe(document, { childList: true, attributes: true, subtree: true });
    document.querySelector('[aria-haspopup]')!.setAttribute('aria-label', 'More options');
    engine.handleMutations(observer.takeRecords());
    engine.handleMutations(observer.takeRecords());
    observer.disconnect();
    expect(postButton()).toBe(1);
  });

  it('comes back when Google redraws that header', async () => {
    await openPage();
    const observer = new MutationObserver(() => undefined);
    observer.observe(document, { childList: true, subtree: true });
    document.querySelector('.cqd-download-all-btn')!.remove();
    engine.handleMutations(observer.takeRecords());
    observer.disconnect();
    expect(postButton()).toBe(1);
  });
});

describe('Google fills in the comment section after the post is on the page', () => {
  it.each([
    ['the section is filled', '', '<h2><span>6 تعليقات من الصف</span></h2>', '6'],
    ['the hidden "no comments" heading changes and shows', '<h2 style="display:none"><span>クラスのコメントなし</span></h2>', '<h2><span>クラスのコメント 1 件</span></h2>', '1'],
  ])('the badge appears (%s)', async (_what, before, after, count) => {
    await run(`<main><div data-stream-item-id="7"><p>Read this.</p><div data-type="2" data-visibility="2" data-stream-item-id="7">${before}</div></div></main>`, ViewKind.STREAM);
    expect(document.querySelector('.cqd-comment-badge')).toBeNull();
    const observer = new MutationObserver(() => undefined);
    observer.observe(document, { childList: true, attributes: true, subtree: true });
    document.querySelector('[data-type="2"]')!.innerHTML = after;
    engine.handleMutations(observer.takeRecords());
    observer.disconnect();
    expect(document.querySelector<HTMLElement>('.cqd-comment-badge')?.dataset.cqdCommentCount).toBe(count);
  });
});
