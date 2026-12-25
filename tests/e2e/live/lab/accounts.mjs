// filepath: tests/e2e/live/lab/accounts.mjs
/**
 * ACCOUNTS: the sign-in of the test profiles.
 *
 *   node tests/e2e/live/lab/accounts.mjs open  [chrome|brave|firefox ...]   a person signs in, then quits the window
 *   node tests/e2e/live/lab/accounts.mjs check [browser ...]                exit code 1 when an account is missing
 *   node tests/e2e/live/lab/accounts.mjs signout <browser>                  deletes the test profile and its session
 *
 * Google does not allow a scripted sign-in, so `open` starts the plain browser,
 * without automation, on the test profile. Sign in with the student account
 * first (u/0), then with the teacher account (u/1). After that every other lab
 * step runs without a person and without a window, until Google ends the session.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { APPS, BROWSERS, PROFILES, launch } from './browsers.mjs';

const ADD_ACCOUNT = 'https://accounts.google.com/AddSession?continue=https%3A%2F%2Fclassroom.google.com%2F';
/** Role of each account number, in the order of the sign-in. */
export const ROLES = ['student', 'teacher'];

function open(browser) {
  const profile = path.join(PROFILES, `lab-${browser}`);
  fs.mkdirSync(profile, { recursive: true });
  // The same key store as the lab run, or the browser could not read its own cookies later.
  const args = browser === 'firefox'
    ? ['-no-remote', '-profile', profile, ADD_ACCOUNT]
    : [`--user-data-dir=${profile}`, '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', ADD_ACCOUNT];
  console.log(`${browser}: sign in as ${ROLES.join(', then as ')}, then quit the window`);
  return new Promise((resolve) => spawn(APPS[browser], args, { stdio: 'ignore' }).once('exit', resolve));
}

/** ['student', 'teacher'] for the accounts that are signed in. */
export async function signedIn(browser) {
  const driver = await launch(browser);
  try {
    const found = [];
    for (const [user, role] of ROLES.entries()) {
      await driver.goto(`https://classroom.google.com/u/${user}/h?hl=en`);
      const at = await driver.evaluate(async () => {
        await new Promise((r) => setTimeout(r, 5000));
        return location.host + location.pathname;
      });
      if (at.startsWith(`classroom.google.com/u/${user}/`)) found.push(role);
    }
    return found;
  } finally {
    await driver.close();
  }
}

if (import.meta.filename === process.argv[1]) {
  const [command, ...names] = process.argv.slice(2);
  const browsers = names.length ? names : BROWSERS;
  if (command === 'open') {
    for (const browser of browsers) await open(browser);
  } else if (command === 'check') {
    for (const browser of browsers) {
      const found = await signedIn(browser);
      console.log(`${browser}: ${found.join(', ') || 'nobody'}`);
      if (found.length < ROLES.length) process.exitCode = 1;
    }
  } else if (command === 'signout' && names.length === 1 && BROWSERS.includes(names[0])) {
    fs.rmSync(path.join(PROFILES, `lab-${names[0]}`), { recursive: true, force: true });
    console.log(`${names[0]}: the test profile is deleted`);
  } else {
    console.error('usage: accounts.mjs open|check [browser ...] | signout <browser>');
    process.exitCode = 2;
  }
}
