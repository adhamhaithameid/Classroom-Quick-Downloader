// filepath: tests/e2e/live/lab/languages.mjs
/**
 * LANGUAGES: the same posts in many Classroom languages.
 *
 * The English page is the truth: a post that has 2 comments in English has 2
 * comments in every language. For each miss, the script also saves the short
 * label that Google wrote, because that is the text the keyword lists need.
 *
 *   node tests/e2e/live/lab/languages.mjs <label> <browser> <role> <engine> <class index,...> [lang,...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { OUT, launch } from './browsers.mjs';
import { measure, setEngine } from './matrix.mjs';

const ALL = 'ar,fa,he,ur,es,fr,de,pt-BR,pt-PT,it,nl,pl,cs,sk,hu,ro,bg,ru,uk,sr,hr,sl,el,tr,sv,da,no,fi,et,lv,lt,id,ms,vi,th,hi,bn,ta,te,mr,gu,kn,ml,ja,ko,zh-CN,zh-TW,fil,ca,eu,gl,is,sw,af,cy';
const [label, browser, role, engine, indexes = '0', langs = ALL] = process.argv.slice(2);
const classes = JSON.parse(fs.readFileSync(path.join(OUT, `pages-${role}.json`), 'utf8'));
const file = path.join(OUT, `${label}-${browser}-${role}-languages.jsonl`);

/** Labels in a post that hold exactly this number, plus the short text next to the date. */
function labelsOf({ id, comments, edited }) {
  const root = [...document.querySelectorAll(`[data-stream-item-id="${id}"]`)].find((e) => e.getClientRects().length);
  if (!root) return null;
  const out = { comment: [], date: [] };
  for (const el of root.querySelectorAll('span, div, h2')) {
    const text = el.textContent.trim();
    if (el.children.length || !text || text.length > 60 || el.closest('.cqd-btn, [data-cqd-injected]')) continue;
    const digits = text.replace(/\p{Nd}/gu, (d) => { let z = d.codePointAt(0); while (/\p{Nd}/u.test(String.fromCodePoint(z - 1)) && d.codePointAt(0) - z < 9) z -= 1; return String(d.codePointAt(0) - z); }).match(/\d+/g);
    if (comments && el.closest('h2, button, [role="button"]') && (!digits || digits.join() === String(comments))) out.comment.push(text);
    if (edited && /[(（]/.test(text) && digits) out.date.push(text);
  }
  return out;
}

const driver = await launch(browser);
try {
  await setEngine(driver, engine);
  for (const index of indexes.split(',')) {
    const url = `https://classroom.google.com${classes[index].pages.find((p) => p.kind === 'stream').url}`;
    let english;
    for (let i = 0; i < 3 && !english?.posts.some((p) => p.truth.comments); i += 1) english = (await measure(driver, `${url}?hl=en`)).snapshot;
    if (!english.posts.some((p) => p.truth.comments)) throw new Error(`class ${index}: the English page shows no comments, so there is nothing to compare`);
    const truth = new Map(english.posts.map((p) => [p.id, p]));
    for (const lang of langs.split(',')) {
      let snapshot;
      for (let i = 0; i < 3 && !snapshot?.posts.some((p) => truth.has(p.id)); i += 1) {
        ({ snapshot } = await measure(driver, `${url}?hl=${lang}`, { minMs: 3500 + 2500 * i, quietMs: 1200, maxMs: 15000 }));
      }
      const row = { engine, index, asked: lang, got: snapshot.lang, dir: snapshot.dir, buttonLabels: snapshot.labels, comments: 0, commentsRight: 0, edited: 0, editedRight: 0, cards: 0, buttons: 0, falseFlags: 0, misses: [] };
      for (const p of snapshot.posts) {
        const t = truth.get(p.id)?.truth;
        if (!t) continue;
        row.cards += p.cards.length;
        row.buttons += p.buttonFor.length;
        if (t.comments) { row.comments += 1; row.commentsRight += Number(p.drawn.comments === t.comments); }
        if (t.edited) { row.edited += 1; row.editedRight += Number(p.drawn.edited); }
        row.falseFlags += Number(!t.comments && !!p.drawn.comments) + Number(!t.edited && p.drawn.edited);
        if ((t.comments && p.drawn.comments !== t.comments) || (t.edited && !p.drawn.edited)) row.misses.push({ ...t, drawn: p.drawn, labels: await driver.evaluate(labelsOf, { id: p.id, ...t }) });
      }
      fs.appendFileSync(file, JSON.stringify(row) + '\n');
      console.log(lang, snapshot.lang, `comments ${row.commentsRight}/${row.comments}`, `edited ${row.editedRight}/${row.edited}`, `buttons ${row.buttons}/${row.cards}`, `false ${row.falseFlags}`, JSON.stringify(row.misses.slice(0, 2).map((m) => m.labels)));
    }
  }
} finally {
  await driver.close();
}
