// filepath: tests/e2e/live/lab/probe.mjs
/**
 * PAGE PROBE: runs inside the Classroom page and reads two things apart from
 * each other: what is on the page (the truth) and what the extension drew.
 * It uses no code of the extension, so an engine cannot mark its own work.
 *
 * PRIVACY: returns counts, ids and labels of the extension only. No names, no
 * post text, no comment text.
 */

/** Waits until the page and the extension are quiet, then returns a snapshot. */
export async function snapshotWhenQuiet({ minMs, maxMs, quietMs }) {
  const FILE = /\/file\/d\/([\w-]+)|drive\.google\.com\/open\?id=([\w-]+)|\/submissions\/[\w-]+\/[\w-]+\/student\/([\w-]+\/(?:tg|m\/[\w-]+))|docs\.google\.com\/(?:document|presentation|spreadsheets|drawings)\/(?:u\/\d+\/)?d\/([\w-]+)/;
  const OURS = '[data-cqd-injected], .cqd-btn, .cqd-overlay-container, .cqd-flag, .cqd-both-badge';
  const shown = (el) => el.getClientRects().length > 0;
  const fileId = (a) => { const m = FILE.exec(a.href); return m ? m[1] ?? m[2] ?? m[3] ?? m[4] : null; };
  const toDigits = (s) => s.replace(/\p{Nd}/gu, (d) => {
    let zero = d.codePointAt(0);
    while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1)) && d.codePointAt(0) - zero < 9) zero -= 1;
    return String(d.codePointAt(0) - zero);
  });

  function brightness(el) {
    for (let n = el; n; n = n.parentElement) {
      const m = getComputedStyle(n).backgroundColor.match(/[\d.]+/g);
      if (m && (m.length < 4 || Number(m[3]) > 0.5)) return Math.round(0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]);
    }
    return 255;
  }

  /** The short texts Google wrote in a post: no user text blocks, no file names, nothing of ours. */
  function ownTexts(root) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.nodeValue.trim();
      const p = n.parentElement;
      if (!text || text.length > 60 || !p || p.closest(OURS) || p.closest('a[href*="/d/"]') || !shown(p)) continue;
      out.push(text);
    }
    return out;
  }

  function readPost(root) {
    const files = new Map(); // id -> is it an attachment card (true) or a link in the text (false)
    for (const a of root.querySelectorAll('a[href]')) {
      const id = fileId(a);
      if (!id || !shown(a) || a.closest(OURS)) continue;
      const card = a.hasAttribute('aria-label') || !!a.closest('[data-attachment-id], [data-submission-attachment-id]');
      files.set(id, files.get(id) || card);
    }
    const fileButtons = [...root.querySelectorAll('.cqd-download-btn')].filter(shown);
    // Climb from a button to the first ancestor that holds a file: that is its file.
    const buttonFor = fileButtons.map((b) => {
      for (let n = b; n && n !== root.parentElement; n = n.parentElement) {
        const ids = [...n.querySelectorAll('a[href]')].map(fileId).filter(Boolean);
        if (n.matches('a[href]') && fileId(n)) ids.push(fileId(n));
        if (ids.length) return [...new Set(ids)];
      }
      return [];
    });
    const texts = ownTexts(root);
    // An open post writes "2 class comments". A closed Classwork row shows only the number, and an open row hides it.
    const chip = [...root.querySelectorAll('[data-type="2"][data-visibility]')].map((e) => /^\D*(\d+)$/.exec(e.textContent.trim())).find(Boolean);
    const commentText = texts.map((t) => /^(\d+) class comments?$/i.exec(t)).find(Boolean) ?? chip;
    const editedText = texts.some((t) => /\(Edited\b[^)]*\)?|^Edited\b/i.test(t));
    const badges = [...root.querySelectorAll('.cqd-comment-badge, .cqd-edited-badge, .cqd-both-badge')].filter(shown);
    const kinds = new Set();
    for (const b of badges) {
      if (b.matches('.cqd-both-badge')) { kinds.add('comment'); kinds.add('edited'); }
      else kinds.add(b.matches('.cqd-comment-badge') ? 'comment' : 'edited');
    }
    const counted = badges.find((b) => !b.matches('.cqd-edited-badge'));
    const shownCount = counted ? Number(toDigits(counted.dataset.cqdCommentCount ?? counted.textContent).match(/\d+/)?.[0] ?? NaN) : null;
    const themed = [...root.querySelectorAll('.cqd-btn, .cqd-comment-badge, .cqd-edited-badge, .cqd-both-badge')].filter(shown);
    return {
      id: root.getAttribute('data-stream-item-id') ?? root.getAttribute('data-cqd-post') ?? 'page',
      cards: [...files].filter(([, card]) => card).map(([id]) => id),
      textLinks: [...files].filter(([, card]) => !card).map(([id]) => id),
      buttonFor,
      postButtons: [...root.querySelectorAll('.cqd-download-all-btn')].filter(shown).map((b) => Number(b.dataset.cqdGroupCount)),
      truth: { comments: commentText ? Number(commentText[1]) : 0, edited: editedText },
      drawn: { comments: kinds.has('comment') ? shownCount : 0, edited: kinds.has('edited'), badges: badges.length },
      surface: brightness(root),
      darkParts: themed.filter((b) => b.classList.contains('cqd-theme-dark')).length,
      parts: themed.length,
    };
  }

  function snapshot() {
    const roots = [...document.querySelectorAll('[data-stream-item-id], [data-cqd-post]')].filter(
      (el) => shown(el) && !el.parentElement.closest('[data-stream-item-id], [data-cqd-post]'));
    // A details page is one post: Google puts the item id on a small part of it only.
    const isDetails = /\/details$|\/p\/[\w-]+$|\/submissions\//.test(location.pathname);
    const main = [...document.querySelectorAll('[role="main"], main')].find(shown) ?? document.body;
    const posts = isDetails ? [readPost(main)] : roots.map(readPost);
    const everyButton = [...document.querySelectorAll('.cqd-download-btn')].filter(shown);
    const outside = everyButton.filter((b) => !roots.some((r) => r.contains(b))).length;
    const visibleCards = new Set([...document.querySelectorAll('a[href]')].filter((a) => shown(a) && fileId(a) && (a.hasAttribute('aria-label') || a.closest('[data-attachment-id], [data-submission-attachment-id]'))).map(fileId));
    return {
      path: location.pathname,
      lang: document.documentElement.lang,
      dir: getComputedStyle(document.body).direction,
      realPosts: roots.length,
      posts,
      pageCards: visibleCards.size,
      pageButtons: everyButton.length,
      buttonsOutsidePosts: outside,
      classButtons: [...document.querySelectorAll('.cqd-download-class-btn, [data-cqd-scope="class"]')].filter(shown).length,
      labels: [...new Set([...document.querySelectorAll('.cqd-btn .cqd-label')].filter(shown).map((e) => e.textContent.trim()))].slice(0, 5),
      bootstrap: document.documentElement.dataset.cqdBootstrap ?? null,
    };
  }

  // Compare only what matters for "is it quiet": cards, buttons and badges.
  const signature = () => ['a[href*="/d/"]', '.cqd-btn', '.cqd-comment-badge, .cqd-edited-badge, .cqd-both-badge', '[data-stream-item-id]']
    .map((s) => document.querySelectorAll(s).length).join('/');
  let firstCard = null;
  let firstButton = null;
  let last = '';
  let changedAt = performance.now();
  for (;;) {
    const now = performance.now();
    if (firstCard === null && [...document.querySelectorAll('a[href]')].some((a) => fileId(a) && shown(a))) firstCard = now;
    if (firstButton === null && [...document.querySelectorAll('.cqd-btn')].some(shown)) firstButton = now;
    const sig = signature();
    // On a busy computer the extension starts late. A picture before that says nothing about an engine.
    const started = document.documentElement.dataset.cqdBootstrap === 'done';
    if (sig !== last || !started) { last = sig; changedAt = now; }
    if ((now > minMs && now - changedAt > quietMs) || now > maxMs) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return { ...snapshot(), ms: { firstCard, firstButton, quiet: changedAt } };
}

/** Centre of the first visible element, scrolled into view. */
export async function locate({ selector, index = 0 }) {
  const el = [...document.querySelectorAll(selector)].filter((e) => e.getClientRects().length)[index];
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  await new Promise((r) => setTimeout(r, 400));
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, state: el.dataset.state ?? null, className: el.className, text: el.innerText.slice(0, 80), count: Number(el.dataset.cqdGroupCount ?? 0) };
}
