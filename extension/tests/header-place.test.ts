/**
 * Where "Download post" goes in a header. jsdom has no layout, so the measured
 * part (no text covered, own line when there is no room) runs in a real browser:
 * tests/e2e/qa/qa-10-engine-v4.spec.ts.
 */
import { describe, expect, it } from 'vitest';
import { findMenu, findMenuBefore, placeInHeader } from '../src/ui/download-button/header-place';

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

  it('finds the header menu before the files, but not one outside the main part', () => {
    show(`<nav><button aria-haspopup="menu" id="apps"></button></nav>
      <div role="main"><div><h1>Title</h1><button aria-haspopup="menu" id="post"></button></div><div id="files"></div></div>`);
    const files = document.getElementById('files')!;
    expect(findMenuBefore(files)?.id).toBe('post');
    document.getElementById('post')!.remove();
    expect(findMenuBefore(files)).toBeNull();
  });
});
