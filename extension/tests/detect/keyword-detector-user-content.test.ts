// filepath: extension/tests/detect/keyword-detector-user-content.test.ts
/**
 * #614: a user comment is not Classroom metadata. A student who types
 * "I edited the assignment" in a comment must not set the edited flag. A
 * comment that mentions a count must not set the comment flag. The third
 * case pairs the two negative cases with a metadata line that does set the
 * flag, so the detector is proved to work and not merely silent.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { scoreEdited } from '../../src/detect/keyword/keyword-scoring';
import { KeywordDetector } from '../../src/detect/keyword/keyword-detector';
import { clearKeywordCache } from '../../src/v2/decision/keyword-loader';
import { ViewKind } from '../../src/engines/types';
import { THRESHOLDS } from '../../src/decide/thresholds';

function createPost(html: string): HTMLElement {
  const div = document.createElement('div');
  div.setAttribute('data-stream-item-id', 'kd-user-content');
  div.innerHTML = html;
  document.body.appendChild(div);
  return div;
}

describe('KeywordDetector and user content (#614)', () => {
  let detector: KeywordDetector;

  beforeEach(() => {
    clearKeywordCache();
    document.body.innerHTML = '';
    detector = new KeywordDetector();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('does not set the edited flag for a user comment that contains the word edited', () => {
    const post = createPost('<div>I edited the assignment last night</div>');

    const obs = detector.observe(post, { postId: 'u1', viewKind: ViewKind.STREAM, lang: 'en' });

    expect(obs.edited.present).toBe(false);
  });

  it('does not set the comment flag for a user comment that mentions a count', () => {
    const post = createPost('<div>I left 5 comments on this post</div>');

    const obs = detector.observe(post, { postId: 'u2', viewKind: ViewKind.STREAM, lang: 'en' });

    expect(obs.comment.present).toBe(false);
  });

  it('sets the edited flag when the metadata line contains the word edited', () => {
    const post = createPost('<div class="IMvYId Vu2fZd">Edited Mar 10</div>');

    const obs = detector.observe(post, { postId: 'u3', viewKind: ViewKind.STREAM, lang: 'en' });

    expect(obs.edited.present).toBe(true);
  });
});

describe('comment count labels in plain text (#614)', () => {
  beforeEach(() => {
    clearKeywordCache();
    document.body.innerHTML = '';
  });

  it.each([
    ['5 class comments', 5],
    ['٥ تعليقات صفية', 5],
    ['Two class comments', 2],
  ])('still reads the count from the label "%s"', (label, count) => {
    const post = createPost(`<div><span>${label}</span></div>`);
    const lang = /[؀-ۿ]/.test(label) ? 'ar' : 'en';

    const obs = new KeywordDetector().observe(post, { postId: 'lbl', viewKind: ViewKind.STREAM, lang });

    expect(obs.comment.present).toBe(true);
    expect(obs.comment.count).toBe(count);
  });

  it('ignores a long sentence that ends with a number', () => {
    const post = createPost('<div>we talked about the comments in class number 5</div>');

    const obs = new KeywordDetector().observe(post, { postId: 'long', viewKind: ViewKind.STREAM, lang: 'en' });

    expect(obs.comment.present).toBe(false);
  });
});

/** Markup copied from the live Stream and post pages in December 2026. */
describe('file names and typed comments are not Classroom metadata (#614)', () => {
  const verdict = (html: string) => {
    const obs = new KeywordDetector().observe(createPost(html), {
      postId: 'u4',
      viewKind: ViewKind.STREAM,
      lang: 'en',
    });
    return { comment: obs.comment.present, edited: obs.edited.present };
  };
  const file = (name: string) =>
    `<div jsaction="click:x"><a href="https://drive.google.com/file/d/abc/view" title="${name}" aria-label="Attachment: PDF: ${name}"><div>${name}</div><div>PDF</div></a></div>`;
  const typedComment = (text: string) =>
    `<div class="IMeGIf"><div class="VSWCL QUEiXc j70YMc"><span>${text}</span></div></div>`;

  beforeEach(() => {
    clearKeywordCache();
    document.body.innerHTML = '';
  });

  it.each(['3 comments on Hamlet.pdf', 'Essay edited 5 May.pdf', 'Modified syllabus 2026.pdf'])(
    'ignores the file name "%s"',
    (name) => {
      expect(verdict(file(name))).toEqual({ comment: false, edited: false });
    },
  );

  it.each(['3 comments please', 'The teacher edited the file yesterday, 5 May 2026'])(
    'ignores the typed comment "%s"',
    (text) => {
      expect(verdict(typedComment(text))).toEqual({ comment: false, edited: false });
    },
  );

  it('still reads the real labels beside such names and comments', () => {
    const html = `<span class="IMvYId Vu2fZd">Edited Mar 10</span>${file('Essay.pdf')}
      <a href="https://classroom.google.com/c/1/p/2"><span>5 class comments</span></a>${typedComment('2 comments')}`;

    expect(verdict(html)).toEqual({ comment: true, edited: true });
  });
});

describe('a Classwork row: the date column decides, not the title', () => {
  const row = (title: string, date: string) => {
    document.body.innerHTML = `<ul><li data-stream-item-id="row"><div class="jWCzBe gmNu1d">
      <div class="lio3ib"><div class="kByKEb gmNu1d qoXqmb"><span class="Vu2fZd Cx437e">${title}</span></div></div>
      <span class="nZCyt T3FW5d qoXqmb"><div class="Vu2fZd HM4nYe"></div></span>
      <div class="wCDkmf T3FW5d Vu2fZd qoXqmb">${date}</div></div></li></ul>`;
    const post = document.querySelector<HTMLElement>('li')!;
    return scoreEdited(post, 'en').score >= THRESHOLDS.edited_show;
  };

  it('shows the edited badge on a row that says when it was edited', () => {
    expect(row('Week 1', 'Edited Aug 14')).toBe(true);
  });

  it.each(['Edited essays', 'Modified syllabus 5 May'])('shows none for the title "%s"', (title) => {
    expect(row(title, 'Due Dec 18, 2026, 11:59 PM')).toBe(false);
  });
});
