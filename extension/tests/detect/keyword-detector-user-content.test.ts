// filepath: extension/tests/detect/keyword-detector-user-content.test.ts
/**
 * #614: a user comment is not Classroom metadata. A student who types
 * "I edited the assignment" in a comment must not set the edited flag. A
 * comment that mentions a count must not set the comment flag. The third
 * case pairs the two negative cases with a metadata line that does set the
 * flag, so the detector is proved to work and not merely silent.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { KeywordDetector } from '../../src/detect/keyword/keyword-detector';
import { clearKeywordCache } from '../../src/v2/decision/keyword-loader';
import { ViewKind } from '../../src/engines/types';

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
