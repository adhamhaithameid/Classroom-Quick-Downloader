// filepath: tests/e2e/live/lab/survey.mjs
/**
 * SURVEY: open every class of every signed-in account and write the list of
 * pages to test (qa-artifacts/live/lab/pages-<role>.json, never committed).
 *
 *   node tests/e2e/live/lab/survey.mjs <browser> [authuser,...] [student|teacher]
 *
 * Read-only. The role comes from the page: only a teacher can announce
 * something to the class or open the Grades tab.
 */
import fs from 'node:fs';
import path from 'node:path';
import { OUT, launch } from './browsers.mjs';

const [browser = 'chrome', users = '0', only] = process.argv.slice(2);
const ORIGIN = 'https://classroom.google.com';
const DETAILS_PER_CLASS = 1;

async function settle(driver, url, ms = 3500) {
  await driver.goto(ORIGIN + url);
  await driver.evaluate((wait) => new Promise((r) => setTimeout(r, wait)), ms);
}
const classIds = () => [...new Set([...document.querySelectorAll('a[href*="/c/"]')].map((a) => /\/c\/([\w-]+)/.exec(a.pathname)?.[1]).filter(Boolean))];

const driver = await launch(browser);
try {
  console.log(browser, driver.version);
  for (const user of users.split(',').map(Number)) {
    const found = [];
    for (const [list, archived] of [[`/u/${user}/h?hl=en`, false], [`/u/${user}/h/archived?hl=en`, true]]) {
      await settle(driver, list, 6000);
      const at = await driver.evaluate(() => ({ host: location.host, path: location.pathname }));
      if (at.host !== 'classroom.google.com' || !at.path.startsWith(`/u/${user}/`)) { console.log(`u/${user}: not signed in (${at.host}${at.path})`); break; }
      for (const id of await driver.evaluate(classIds)) if (!found.some((c) => c.id === id)) found.push({ id, archived });
    }
    for (const c of found) {
      const pages = [];
      const items = () => {
        const seen = new Map(); // Google repeats the item id on several nested elements
        for (const el of document.querySelectorAll('[data-stream-item-id]')) {
          const id = el.getAttribute('data-stream-item-id');
          if (!seen.has(id)) seen.set(id, el.getAttribute('data-stream-item-type'));
        }
        return [...seen];
      };
      await settle(driver, `/u/${user}/c/${c.id}`);
      const posts = await driver.evaluate(items);
      const teacher = await driver.evaluate(() => /announce something to your class/i.test(document.body.innerText) || !!document.querySelector('a[href*="/gb/"], a[href*="/g/"]'));
      c.role = teacher ? 'teacher' : 'student';
      if (only && c.role !== only) continue;
      pages.push({ kind: 'stream', url: `/u/${user}/c/${c.id}` });
      await settle(driver, `/u/${user}/w/${c.id}/t/all`);
      const rows = await driver.evaluate(items);
      pages.push({ kind: 'classwork', url: `/u/${user}/w/${c.id}/t/all` });
      // The address of an item is its number in base64. Item type 5 is a material, 1 an assignment.
      const add = (kind, part, list) => { for (const [id] of list.slice(0, DETAILS_PER_CLASS)) pages.push({ kind, url: `/u/${user}/c/${c.id}/${part}/${btoa(id)}${part === 'p' ? '' : '/details'}` }); };
      add('assignment', 'a', rows.filter(([, type]) => type === '1'));
      add('material', 'm', rows.filter(([, type]) => type === '5'));
      add('post', 'p', posts.filter(([id]) => !rows.some(([r]) => r === id)));
      // The files that students handed in: the board of all students, then each student.
      for (const [id] of teacher ? rows.filter(([, type]) => type === '1') : []) {
        const work = `/u/${user}/c/${c.id}/a/${btoa(id)}/submissions/by-status/and-sort-name`;
        await settle(driver, `${work}/all/all`, 5000);
        const students = await driver.evaluate(() => [...new Set([...document.querySelectorAll('a[href*="/and-sort-name/student/"]')].map((a) => a.pathname))]);
        pages.push({ kind: 'work-board', url: `${work}/all/all` });
        for (const url of students.slice(0, 4)) pages.push({ kind: 'work-student', url });
      }
      Object.assign(c, { user, posts: posts.length, rows: rows.length, types: [...new Set(rows.map(([, type]) => type))], pages });
      console.log(`u/${user} ${c.id.slice(0, 6)}… ${c.role}${c.archived ? ' archived' : ''}: ${c.posts} posts, ${c.rows} rows, types ${c.types}`);
    }
    for (const role of ['student', 'teacher']) {
      const classes = found.filter((c) => c.role === role && c.pages);
      if (classes.length) fs.writeFileSync(path.join(OUT, `pages-${role}.json`), JSON.stringify(classes, null, 1));
    }
  }
} finally {
  await driver.close();
}
