import { describe, expect, it } from 'vitest';
import { scanFormUrl, sortFailurePage } from '../../src/core/acquire/page-sort';

const SCAN_PAGE = `<html><body><form id="download-form" action="https://drive.usercontent.google.com/download" method="get">
<input type="hidden" name="id" value="big1"><input type="hidden" name="export" value="download">
<input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="u-1">
<input type="submit" value="Download anyway"></form></body></html>`;

describe('new engine: failure page sorting', () => {
  it('sends a sign-in redirect to the next account', () => {
    const verdict = sortFailurePage({ status: 200, finalUrl: 'https://accounts.google.com/ServiceLogin?x' });
    expect(verdict).toEqual({ kind: 'sign-in', tryNextAccount: true });
  });

  it('reads the virus-scan form into a Drive URL', () => {
    const verdict = sortFailurePage({ status: 200, body: SCAN_PAGE });
    expect(verdict.kind).toBe('virus-scan');
    expect(verdict.tryNextAccount).toBe(false);
    const url = new URL(verdict.retryUrl!);
    expect(url.hostname).toBe('drive.usercontent.google.com');
    expect(url.searchParams.get('id')).toBe('big1');
    expect(url.searchParams.get('uuid')).toBe('u-1');
  });

  it('ignores a scan form that posts anywhere but Drive', () => {
    expect(scanFormUrl(SCAN_PAGE.replace('drive.usercontent.google.com', 'evil.example'))).toBeUndefined();
  });

  it('decodes HTML entities in the form once, never twice', () => {
    const page = SCAN_PAGE.replace('value="u-1"', 'value="a&amp;quot;b&amp;amp;c"');
    const url = new URL(scanFormUrl(page)!);
    expect(url.searchParams.get('uuid')).toBe('a&quot;b&amp;c');
  });

  it('stops on quota and on a deleted file', () => {
    expect(sortFailurePage({ status: 200, body: 'Sorry, you can\'t view or download this file at this time. Too many users have viewed or downloaded this file recently.' }).kind).toBe('quota');
    expect(sortFailurePage({ status: 404 }).kind).toBe('not-found');
    expect(sortFailurePage({ status: 404 }).tryNextAccount).toBe(false);
  });

  it('tries the next account on no access, and on anything unknown', () => {
    expect(sortFailurePage({ status: 403 })).toEqual({ kind: 'no-access', tryNextAccount: true });
    expect(sortFailurePage({})).toEqual({ kind: 'unknown', tryNextAccount: true });
  });

  it('retries the same account when the second look got the file', () => {
    expect(sortFailurePage({ status: 200, servedFile: true }).retrySameAccount).toBe(true);
  });
});
