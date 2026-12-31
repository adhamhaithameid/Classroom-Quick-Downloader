// filepath: extension/entrypoints/background/download-engine/fetch-page.ts
/**
 * ============================================================================
 * FETCH FAILURE PAGE — one look at what Drive served instead of the file
 * ============================================================================
 *
 * When a transfer turns out to be an HTML page (or Drive refuses it), the
 * engine fetches the same URL once, with the same cookies, and hands the
 * facts to sortFailurePage. Only the start of the body is read; if the
 * answer is the file itself, the read stops at once and the job retries.
 *
 * A tab in a Firefox/Zen container has its own cookies, which a background
 * fetch cannot use; those jobs skip the look and fall back to the account
 * sweep, as before.
 */

import { DEFAULT_COOKIE_STORE } from '../../../src/adapters/download/browser-save';
import { inEnglish, type PageFacts } from '../../../src/core/acquire/page-sort';

/** Enough for Drive's error and virus-scan pages. */
export const PAGE_READ_LIMIT = 64 * 1024;
export const PAGE_FETCH_TIMEOUT_MS = 10_000;

async function readStart(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return (await response.text()).slice(0, PAGE_READ_LIMIT);
  const decoder = new TextDecoder();
  let text = '';
  while (text.length < PAGE_READ_LIMIT) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  void reader.cancel().catch(() => undefined);
  return text.slice(0, PAGE_READ_LIMIT);
}

export async function fetchFailurePage(url: string, cookieStoreId?: string): Promise<PageFacts | null> {
  if (cookieStoreId && cookieStoreId !== DEFAULT_COOKIE_STORE) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(inEnglish(url), {
      credentials: 'include',
      redirect: 'follow',
      signal: controller.signal,
    });
    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    if (response.ok && !type.includes('html')) {
      void response.body?.cancel().catch(() => undefined);
      return { status: response.status, finalUrl: response.url, servedFile: true };
    }
    return { status: response.status, finalUrl: response.url, body: await readStart(response) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
