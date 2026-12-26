/**
 * Faults that the live engine lab found on real Classroom pages (2026-12-25).
 * The markup copies the shape of the real page, with invented text.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewKind } from '../src/engines/types';
import { scoreFlagsForPost } from '../src/v2/decision/flag-scoring';
import { renderFlagBadge } from '../src/v2/render/flag-renderer';
import { renderBatch } from '../src/v2/render/button-renderer';
import { isPageDark, syncTheme } from '../src/ui/theme';

function post(inner: string): HTMLElement {
  document.body.innerHTML = `<main><div data-stream-item-id="100000000001">${inner}</div></main>`;
  return document.querySelector<HTMLElement>('[data-stream-item-id]')!;
}

afterEach(() => {
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  document.documentElement.removeAttribute('data-darkreader-scheme');
  vi.unstubAllGlobals();
});

describe('the edited mark on a post page of its own', () => {
  const page = (date: string) => post(`<div><h1>Project Submission</h1></div><div><div>Teacher</div><div>•</div><div>${date}</div></div>`);
  it.each([
    ['en', 'Dec 11&nbsp;(Edited 12:10 AM)'], ['en', 'Dec 11 (Edited Dec 12)'], ['ar', '21 ديسمبر (وقت آخر تعديل: 21 ديسمبر)'],
  ])('%s: %s', (lang, date) => {
    document.documentElement.lang = lang;
    expect(scoreFlagsForPost(page(date), 'p', ViewKind.ASSIGNMENT_DETAILS).finalVerdict).toBe('edited');
    document.documentElement.lang = '';
  });
  it('the line in two text nodes, as Google writes it', () => {
    const el = page('Dec 11&nbsp;');
    [...el.querySelectorAll('div')].find((d) => d.textContent === 'Dec 11\u00a0')!.append('(Edited 12:10\u202fAM)');
    expect(scoreFlagsForPost(el, 'p', ViewKind.ASSIGNMENT_DETAILS).finalVerdict).toBe('edited');
  });
  it('a post without the mark stays clean', () => {
    expect(scoreFlagsForPost(page('Dec 11'), 'p', ViewKind.ASSIGNMENT_DETAILS).finalVerdict).toBe('none');
  });
});

describe('comment count of a post, in the language of the page', () => {
  /** Google's comment section. The words are the ones Classroom wrote on 2026-12-25. */
  const section = (inner: string) => post(`<p>Read this.</p><div data-type="2" data-visibility="2">${inner}</div>`);
  const heading = (label: string, style = '') => section(`<h2 style="${style}"><span>${label}</span></h2><div><button>+</button></div><div>I have 7 questions</div>`);
  const button = (label: string) => section(`<div><button aria-label="Open"><span aria-hidden="true">${label}</span></button></div>`);
  const read = (el: HTMLElement, lang: string) => {
    document.documentElement.lang = lang;
    const { finalVerdict, commentCount } = scoreFlagsForPost(el, 'p', ViewKind.STREAM);
    return [finalVerdict, commentCount];
  };
  afterEach(() => { document.documentElement.lang = ''; });

  it.each([
    ['en', '1 class comment'], ['ar', 'تعليق واحد من الصف'], ['he', 'תגובה אחת במסגרת הכיתה'], ['fa', '۱ نظر کلاسی'],
    ['sv', 'En klasskommentar'], ['is', 'Ein athugasemd til bekkjar'], ['ml', 'ഒരു ക്ലാസ് കമന്റ്'], ['mr', 'वर्गासंबंधी एक टिप्पणी'],
    ['th', 'ความคิดเห็นในชั้นเรียน 1 รายการ'], ['ja', 'クラスのコメント 1 件'], ['zh-CN', '1 条课程评论'], ['tr', '1 sınıf yorumu'],
  ])('one comment is a heading (%s)', (lang, label) => {
    expect(read(heading(label), lang)).toEqual(['comment', 1]);
  });

  it.each([
    ['en', '4 class comments', 4], ['es', '4 comentarios de la clase', 4], ['sk', '3 príspevky v rámci triedy', 3], ['ta', 'வகுப்புக் கருத்துரைகள்: 4', 4],
    ['bn', '১টি ক্লাস কমেন্ট আছে', 1], ['ko', '수업 댓글 1개', 1], ['ro', 'un comentariu la curs', 1], ['eu', 'Iruzkin bat dago ikasgelan', 1],
  ])('the button of a material post (%s)', (lang, label, count) => {
    expect(read(button(label), lang)).toEqual(['comment', count]);
  });

  it('more comments: the heading holds a button', () => {
    expect(read(heading('<button aria-expanded="false">6 klasskommentarer</button>'), 'sv')).toEqual(['comment', 6]);
  });

  it('a closed Classwork row shows only the number', () => {
    expect(read(section('<div><i aria-hidden="true"></i></div><span>2</span>'), 'sv')).toEqual(['comment', 2]);
  });

  it('no badge when only the "add a comment" button is left (Romanian: "un" is "a", not 1)', () => {
    const el = section('<h2 style="display:none"><span>Nu sunt comentarii la curs</span></h2><div><button aria-label="Adăugați un comentariu">+</button></div>');
    expect(read(el, 'ro')).toEqual(['none', null]);
  });

  it.each([['Add class comment', ['none', null]], ['2 class comments', ['comment', 2]]])(
    'the comment link in the header of an assignment: "%s"',
    (label, expected) => {
      const el = post(`<div data-type="2" data-visibility="2" data-with-icon="true" data-show-add-comments-link="true"><button>${label}</button></div>`);
      expect(read(el, 'en')).toEqual(expected);
    },
  );

  it.each([
    ['an empty section', () => section('')],
    ['a hidden heading "No class comments"', () => heading('Inga klasskommentarer', 'display:none')],
    ['a details page title "Class comments"', () => section('<div><h2>Klasskommentarer</h2><button>Add</button></div>')],
    ['the words in the text of a post', () => post('<h2>Read 1 class comment before Sunday</h2>')],
  ])('no badge: %s', (_what, build) => {
    expect(read(build(), 'sv')).toEqual(['none', null]);
  });
});

describe('light and dark', () => {
  const darkSystem = () => vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const file = () => ({ canonicalId: 'drive:1', element: document.createElement('a'), idSource: 'url-parse' as const, name: 'a.pdf', ext: 'pdf', downloadUrl: '' });

  function drawnDark(host: HTMLElement): boolean[] {
    const target = document.createElement('div');
    host.append(target);
    const [button] = renderBatch(
      [{ fileId: 'drive:1', targetElement: target, insertionPoint: 'append', reasonCodes: [] } as never],
      new Map([['drive:1', file() as never]]),
    );
    renderFlagBadge({ finalVerdict: 'comment', commentCount: 2 } as never, host);
    return [button, host.querySelector('.cqd-comment-badge')!].map((el) => el.classList.contains('cqd-theme-dark'));
  }

  it('a light page stays light when the computer is in dark mode', () => {
    darkSystem();
    const host = post('');
    host.style.backgroundColor = 'rgb(240, 244, 249)';
    document.body.style.backgroundColor = 'rgba(0, 0, 0, 0)';
    expect(drawnDark(host)).toEqual([false, false]);
  });

  it('a dark page gets dark buttons and dark badges, whatever made it dark', () => {
    const host = post('');
    host.style.backgroundColor = 'rgb(30, 31, 32)';
    expect(drawnDark(host)).toEqual([true, true]);
  });

  it('buttons and badges follow when Dark Reader starts after them', () => {
    const host = post('');
    expect(drawnDark(host)).toEqual([false, false]);
    document.documentElement.setAttribute('data-darkreader-scheme', 'dark');
    syncTheme();
    expect([...host.querySelectorAll('.cqd-btn, .cqd-flag')].every((el) => el.classList.contains('cqd-theme-dark'))).toBe(true);
  });

  it('a random Google class name that contains "dark" is not a dark page', () => {
    post('');
    document.body.className = 'xDarkq';
    expect(isPageDark()).toBe(false);
    document.body.className = '';
  });
});
