import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { walkVisibleText, type VisibleTextOptions } from '../../src/detect/shared/visible-text';

/** The filter the detectors used before (reference for parity). */
function oldFilterText(root: HTMLElement, opts: VisibleTextOptions): string[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node.nodeType === 1) {
        const el = node as HTMLElement;
        const tag = el.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style' || tag === 'noscript') return NodeFilter.FILTER_REJECT;
        if (opts.userContentSelector && el.matches(opts.userContentSelector)) return NodeFilter.FILTER_REJECT;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return NodeFilter.FILTER_REJECT;
        if (opts.rejectElement?.(el)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_SKIP;
      }
      return node.nodeType === 3 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const out: string[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) out.push(n.textContent ?? '');
  return out;
}

function newWalkText(root: HTMLElement, opts: VisibleTextOptions): string[] {
  const walk = walkVisibleText(root, opts);
  const out: string[] = [];
  let n: Text | null;
  while ((n = walk.next())) if (walk.isVisible(n)) out.push(n.textContent ?? '');
  return out;
}

const OPTS: VisibleTextOptions = {
  userContentSelector: '.user-content, [data-user]',
  rejectElement: (el) => el.tagName === 'BUTTON' && /more/i.test(el.textContent ?? ''),
};

const HIDDEN_CASES = `
<article id="root" style="display:block">
  root text
  <div style="display:none">hidden by display <span>deep hidden</span></div>
  <div style="visibility:hidden">hidden by visibility <span style="visibility:visible">still skipped</span></div>
  <script>var x = 1;</script><style>.a{}</style><noscript>noscript</noscript>
  <div class="user-content">user text <b>bold user</b></div>
  <p data-user="1">attr user</p>
  <button>Show more</button><button>3 comments</button>
  <section><div><span>5 class comments</span></div></section>
</article>`;

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('walkVisibleText', () => {
  it('skips hidden, script, user content and rejected subtrees', () => {
    document.body.innerHTML = HIDDEN_CASES;
    const root = document.getElementById('root')!;
    const texts = newWalkText(root, OPTS).map((t) => t.trim()).filter(Boolean);
    expect(texts).toEqual(['root text', '3 comments', '5 class comments']);
  });

  it('never tests the root itself (a TreeWalker never filters its root)', () => {
    document.body.innerHTML = '<div id="root" style="display:none"><span>inside</span></div>';
    const texts = newWalkText(document.getElementById('root')!, OPTS);
    expect(texts).toEqual(['inside']);
  });

  it('matches the old filter on the synthetic cases', () => {
    document.body.innerHTML = HIDDEN_CASES;
    const root = document.getElementById('root')!;
    expect(newWalkText(root, OPTS)).toEqual(oldFilterText(root, OPTS));
  });

  it('matches the old filter on every Classroom fixture', () => {
    const dir = resolve(__dirname, '../fixtures/classroom');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.html'))) {
      document.body.innerHTML = `<div id="root">${readFileSync(resolve(dir, file), 'utf8')}</div>`;
      const root = document.getElementById('root')!;
      expect(newWalkText(root, OPTS), file).toEqual(oldFilterText(root, OPTS));
    }
  });

  it('styles each element at most once, and only for candidates', () => {
    document.body.innerHTML = '<div id="root"><div><p>a</p><p>b</p><p>c</p></div><div><p>d</p></div></div>';
    const root = document.getElementById('root')!;
    const spy = vi.spyOn(window, 'getComputedStyle');
    const walk = walkVisibleText(root, { userContentSelector: '' });
    let n: Text | null;
    const seen: string[] = [];
    while ((n = walk.next())) {
      seen.push(n.textContent ?? '');
      if (n.textContent === 'b' || n.textContent === 'c') walk.isVisible(n);
    }
    expect(seen).toEqual(['a', 'b', 'c', 'd']);
    // b: its <p> + the outer <div>; c: only its own <p> (the div is memoized).
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('treats an invalid user content selector as no match', () => {
    document.body.innerHTML = '<div id="root"><p>text</p></div>';
    const texts = newWalkText(document.getElementById('root')!, { userContentSelector: '[[bad' });
    expect(texts).toEqual(['text']);
  });
});
