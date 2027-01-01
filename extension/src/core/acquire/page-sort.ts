// filepath: extension/src/core/acquire/page-sort.ts
/**
 * ============================================================================
 * PAGE SORT — what was that HTML page instead of the file?
 * ============================================================================
 *
 * New download engine, step 7. When Drive answers with a web page instead of
 * bytes, the old flow treated every page the same: sweep accounts 0–9, then
 * report AUTH_ALL_FAILED. That told a student with a quota-limited file to
 * "sign in to the right account".
 *
 * The shell fetches the attempt URL once (same cookies) and hands the result
 * here. This module only reads plain data and answers:
 *
 *   quota       too many people downloaded the file today: no account helps
 *   virus-scan  file too large to scan: the page's own form gives the URL
 *               that serves the bytes (retryUrl), checked to stay on Drive
 *   sign-in     redirected to the Google sign-in page: try the next account
 *   no-access   "you need access": try the next account, then stop
 *   locked      the owner turned downloads off: only the owner and editors may
 *   not-found   the file was deleted or the link is wrong: stop now
 *   network     the second look got the file itself: retry the same account
 *   unknown     anything else: fall back to the account sweep
 *
 * Signals prefer structure (hosts, form ids, status codes) over wording,
 * because Drive localizes its pages. The English phrases are a second check, so
 * the shell asks for the page in English (inEnglish).
 */

import type { FailureKind } from '../../contracts/download';

export interface PageFacts {
  /** HTTP status of the fetched page, when known. */
  status?: number;
  /** URL the fetch ended on after redirects. */
  finalUrl?: string;
  /** First part of the page body (the shell caps the size). */
  body?: string;
  /** The fetch got file bytes, not a page: the failure was passing. */
  servedFile?: boolean;
}

export interface PageVerdict {
  kind: FailureKind;
  /** Whether trying the next signed-in account can help. */
  tryNextAccount: boolean;
  /** For virus-scan pages: the URL Drive's own "Download anyway" posts to. */
  retryUrl?: string;
  /** The same account now serves the file: retry it as a passing failure. */
  retrySameAccount?: boolean;
}

const QUOTA_RE =
  /quota\s+exceeded|too many users have (viewed|downloaded)|download quota for this file has been exceeded/i;
const NOT_FOUND_RE = /file you have requested does not exist|sorry, the file .* does not exist/i;
const NO_ACCESS_RE = /you need (permission|access)|request access|access denied/i;
const LOCKED_RE = /owner hasn(?:'|&#39;|’)t given you permission to download|only the owner and editors can download/i;
const SIGN_IN_HOST_RE = /^accounts\.google\.com$/i;
const SCAN_FORM_RE = /<form[^>]*id=["']download-form["'][^>]*>([\s\S]*?)<\/form>/i;
const FORM_ACTION_RE = /action=["']([^"']+)["']/i;
const HIDDEN_INPUT_RE = /<input[^>]*type=["']hidden["'][^>]*>/gi;
const ATTR_RE = (name: string): RegExp => new RegExp(`${name}=["']([^"']*)["']`, 'i');

/** The same address, with the page in English when Drive answers with one. A file does not change. */
export function inEnglish(address: string): string {
  const url = new URL(address);
  if (/^(drive|drive\.usercontent)\.google\.com$/.test(url.hostname)) url.searchParams.set('hl', 'en');
  return url.toString();
}

function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const ENTITIES: Readonly<Record<string, string>> = { '&amp;': '&', '&#39;': "'", '&quot;': '"' };

/** One pass, so "&amp;quot;" decodes to "&quot;" and never further. */
function decodeEntities(value: string): string {
  return value.replace(/&(?:amp|#39|quot);/g, (entity) => ENTITIES[entity] ?? entity);
}

/**
 * Rebuild the virus-scan page's "Download anyway" URL from its form. Only a
 * form that posts to drive.usercontent.google.com is trusted; any other
 * action is ignored so a page can never steer the engine elsewhere.
 */
export function scanFormUrl(body: string): string | undefined {
  const form = body.match(SCAN_FORM_RE);
  if (!form) return undefined;
  const open = body.slice(form.index ?? 0, (form.index ?? 0) + form[0].indexOf('>') + 1);
  const action = open.match(FORM_ACTION_RE)?.[1];
  if (!action) return undefined;
  let url: URL;
  try {
    url = new URL(decodeEntities(action));
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'drive.usercontent.google.com') return undefined;
  for (const input of form[1]!.match(HIDDEN_INPUT_RE) ?? []) {
    const name = input.match(ATTR_RE('name'))?.[1];
    const value = input.match(ATTR_RE('value'))?.[1];
    if (name && value !== undefined) url.searchParams.set(name, decodeEntities(value));
  }
  return url.searchParams.has('id') ? url.toString() : undefined;
}

/** Sort a fetched failure page. Never throws. */
export function sortFailurePage(facts: PageFacts): PageVerdict {
  const body = facts.body ?? '';

  if (facts.servedFile) {
    return { kind: 'network', tryNextAccount: false, retrySameAccount: true };
  }

  if (SIGN_IN_HOST_RE.test(hostOf(facts.finalUrl))) {
    return { kind: 'sign-in', tryNextAccount: true };
  }

  const retryUrl = body ? scanFormUrl(body) : undefined;
  if (retryUrl) return { kind: 'virus-scan', tryNextAccount: false, retryUrl };

  if (facts.status === 429 || QUOTA_RE.test(body)) {
    return { kind: 'quota', tryNextAccount: false };
  }

  if (LOCKED_RE.test(body)) {
    // Another account of the user can be an editor.
    return { kind: 'locked', tryNextAccount: true };
  }

  if (facts.status === 404 || NOT_FOUND_RE.test(body)) {
    return { kind: 'not-found', tryNextAccount: false };
  }

  if (facts.status === 401 || facts.status === 403 || NO_ACCESS_RE.test(body)) {
    return { kind: 'no-access', tryNextAccount: true };
  }

  return { kind: 'unknown', tryNextAccount: true };
}
