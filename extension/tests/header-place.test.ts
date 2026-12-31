/**
 * Where "Download post" goes in a header. jsdom has no layout, so the last part
 * here gives it a simple one. The real layout is checked in a browser:
 * tests/e2e/qa/qa-02-*.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findMenu, findMenuBefore, placeAfterTitle, placeInHeader } from '../src/ui/download-button/header-place';

// Google draws the dots with an icon font: the word is not header text.
const MENU =
  '<div class="slot"><div><button aria-haspopup="menu"><i>more_vert</i></button><div role="tooltip">Options</div></div></div>';
const button = () => Object.assign(document.createElement('button'), { className: 'cqd-btn' });
const show = (html: string) => {
  document.body.innerHTML = html;
  return button();
};
const place = (btn: HTMLElement) => placeInHeader(btn, findMenu(document.querySelector('.post')!));

describe('placeInHeader', () => {
  it('puts the button in the title row, just before the three dots', () => {
    const btn = show(`<div class="post"><div style="display:flex"><h1>Title</h1><div></div>${MENU}</div><p>Body</p></div>`);
    expect(place(btn)).toBe(true);
    expect(btn.nextElementSibling?.className).toBe('slot');
    expect(btn.classList).not.toContain('cqd-own-line');
  });

  it('keeps the place of a menu that floats over the header free', () => {
    const btn = show(`<div class="post"><div id="head" style="display:flex"><b>Ms. Lee</b></div><div style="position:absolute">${MENU}</div><p>Body</p></div>`);
    place(btn);
    expect(btn.parentElement?.id).toBe('head');
    expect(btn.classList).toContain('cqd-beside-menu');
  });

  it('uses its own line under a header that is not a row', () => {
    const btn = show(`<div class="post"><div id="head">Ms. Lee posted</div>${MENU}<p>Body</p></div>`);
    place(btn);
    expect(btn.previousElementSibling?.id).toBe('head');
    expect(btn.classList).toContain('cqd-own-line');
  });

  it('says no when there is no menu, or no text next to it', () => {
    expect(place(show('<div class="post"><h1>Title</h1></div>'))).toBe(false);
    expect(place(show(`<div class="post">${MENU}</div>`))).toBe(false);
  });

  it('stays in its post on a page that Google has hidden', () => {
    const btn = show(`<nav>Classroom</nav><div aria-hidden="true"><div class="post" data-stream-item-id="1"><div id="head" style="display:flex"><h1>Title</h1>${MENU}</div></div></div>`);
    expect(place(btn)).toBe(true);
    expect(btn.parentElement?.id).toBe('head');
    expect(place(show(`<nav>Classroom</nav><div><div class="post" data-stream-item-id="1">${MENU}</div><p>Next post</p></div>`))).toBe(false);
  });

  it('finds the header menu before the files, but not one outside the main part', () => {
    show(`<nav><button aria-haspopup="menu" id="apps"></button></nav>
      <div role="main"><div><h1>Title</h1><button aria-haspopup="menu" id="post"></button></div><div id="files"></div></div>`);
    const files = document.getElementById('files')!;
    expect(findMenuBefore(files)?.id).toBe('post');
    document.getElementById('post')!.remove();
    expect(findMenuBefore(files)).toBeNull();
  });
});

/**
 * A header `width` px wide: the title takes the first 200, the menu the last 40,
 * and the 100 px button ends 10 px before the menu.
 */
describe('room in the header', () => {
  let width = 0;
  let resize: () => void = () => undefined;
  const rect = (left: number, right: number) => ({ left, right, width: right - left, top: 0, bottom: 40, height: 40 }) as DOMRect;

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        targets = new Set<Element>();
        constructor(private report: (entries: { target: Element }[]) => void) {}
        observe(el: Element) {
          this.targets.add(el);
          resize = () => this.report([...this.targets].filter((t) => t.isConnected).map((target) => ({ target })));
        }
        unobserve(el: Element) {
          this.targets.delete(el);
        }
      },
    );
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('.cqd-btn')) return rect(width - 50 - (parseFloat((this as HTMLElement).style.minWidth) || 100), width - 50);
      if (this.matches('[aria-haspopup]')) return rect(width - 40, width);
      return rect(0, width);
    });
    Range.prototype.getClientRects = () => [rect(0, 200)] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => rect(0, 200);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (Range.prototype as Partial<Range>).getClientRects;
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  });
  const at = (px: number) => {
    width = px;
    resize();
  };

  it('shows the number of files, then only the words, then uses its own line', () => {
    const btn = show(`<div class="post"><div id="head" style="display:flex"><h1>Title</h1>${MENU}</div><p>Body</p></div>`);
    place(btn);
    const mode = () => (btn.classList.contains('cqd-own-line') ? 'own line' : btn.classList.contains('cqd-tight') ? 'tight' : 'row');
    const seen = [600, 400, 300, 400, 600].map((px) => (at(px), `${mode()} in ${btn.parentElement!.id || 'post'}`));
    expect(seen).toEqual(['row in head', 'tight in head', 'own line in post', 'tight in head', 'row in head']);
    expect(btn.style.minWidth).toBe('');
  });

  it('uses the gap before the due date when the row has no room for it', () => {
    const btn = show(`<div class="post"><div id="head" style="display:flex"><h1>Title</h1><p>Due</p>${MENU}</div><p>Body</p></div>`);
    place(btn);
    // The date takes 330 to 400, so the button would cover it next to the menu.
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      const end = btn.style.insetInlineEnd ? width - parseFloat(btn.style.insetInlineEnd) - 8 : width - 50;
      if (this === btn) return rect(end - 100, end);
      return this.matches('[aria-haspopup]') ? rect(width - 40, width) : rect(0, width);
    });
    let now: Node | null = null;
    vi.spyOn(Range.prototype, 'selectNodeContents').mockImplementation((node) => void (now = node));
    const text = () => (now!.textContent === 'Due' ? rect(330, 400) : rect(0, 200));
    Range.prototype.getClientRects = () => [text()] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = text;
    at(450);
    expect(btn.classList).toContain('cqd-in-gap');
    expect(btn.style.insetInlineEnd).toBe('120px');
  });

  it('does not cut the title short', () => {
    const btn = show(`<div class="post"><div style="display:flex"><h1 style="overflow:hidden">Title</h1>${MENU}</div><p>Body</p></div>`);
    place(btn);
    Range.prototype.getClientRects = () => [rect(0, 700)] as unknown as DOMRectList;
    at(600);
    expect(btn.classList).toContain('cqd-own-line');
  });

  it('shows the icon in a closed row, also when Google already cuts the title', () => {
    const row = (open: boolean) => {
      const btn = show(`<ul><li class="post"><div style="display:flex"><b role="button" aria-expanded="${open}"></b><h1 style="overflow:hidden">Title</h1>${MENU}</div></li></ul>`);
      place(btn);
      Range.prototype.getClientRects = () => [rect(0, 700)] as unknown as DOMRectList;
      const all = vi.mocked(Element.prototype.getBoundingClientRect).getMockImplementation()!;
      vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
        return this.matches('h1') ? rect(0, 200) : all.call(this);
      });
      at(400);
      return btn.classList;
    };
    expect(row(false)).toContain('cqd-compact');
    expect(row(false)).not.toContain('cqd-own-line');
    expect(row(true)).toContain('cqd-own-line');
  });

  it('shows only the icon when the class name leaves no room', () => {
    const btn = show('<nav><h1 id="name">Class</h1></nav>');
    expect(placeAfterTitle(btn, document.getElementById('name')!)).toBe(true);
    at(600);
    expect(btn.classList).not.toContain('cqd-compact');
    at(300);
    expect(btn.classList).toContain('cqd-compact');
    expect(btn.previousElementSibling?.id).toBe('name');
    expect(placeAfterTitle(btn, document.createElement('h1'))).toBe(false);
  });
});
