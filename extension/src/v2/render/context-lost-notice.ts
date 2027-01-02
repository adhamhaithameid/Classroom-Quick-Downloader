// filepath: extension/src/v2/render/context-lost-notice.ts
/**
 * Plan R5: after the extension updates or reloads, buttons in a tab that was
 * already open can no longer reach the extension. The first click in such a
 * tab shows this small notice with a Reload button, so the user knows why
 * nothing happens and what fixes it.
 *
 * Light DOM, inline styles, and hard-coded English, like the other page
 * surfaces (copyright-reminder.ts). role="status" announces it politely.
 */

import { lineIcon } from '../../ui/download-button/icons';

export const CONTEXT_LOST_NOTICE_ID = 'cqd-context-lost-notice';
export const CONTEXT_LOST_MESSAGE =
  'Classroom Quick Downloader was updated. Reload this tab to keep downloading.';

export interface ContextLostNoticeDeps {
  doc?: Document;
  reload?: () => void;
}

export function showContextLostNotice(deps: ContextLostNoticeDeps = {}): HTMLElement | null {
  const doc = deps.doc ?? document;
  const existing = doc.getElementById(CONTEXT_LOST_NOTICE_ID);
  if (existing) return existing;
  if (!doc.body) return null;

  const notice = doc.createElement('div');
  notice.id = CONTEXT_LOST_NOTICE_ID;
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-live', 'polite');
  notice.style.cssText = [
    'position:fixed',
    'inset-inline-end:16px', // U9: bottom corner on the reading side's end
    'bottom:16px',
    'z-index:2147483646',
    'max-width:360px',
    'display:flex',
    'gap:12px',
    'align-items:center',
    'padding:12px 14px',
    'border-radius:12px',
    'background:#202124',
    'color:#fff',
    'border:1px solid #8e918f', // the edge, also on a dark page
    'font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
    'box-shadow:0 4px 16px rgba(0,0,0,.25)',
  ].join(';');

  const text = doc.createElement('span');
  text.textContent = CONTEXT_LOST_MESSAGE;
  text.style.flex = '1';

  const buttonStyle = [
    'border:0',
    'border-radius:8px',
    'padding:6px 12px',
    'font:inherit',
    'font-weight:600',
    'cursor:pointer',
  ].join(';');

  const reload = doc.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Reload tab';
  reload.style.cssText = `${buttonStyle};background:#8ab4f8;color:#202124`;
  reload.addEventListener('click', () => (deps.reload ?? (() => doc.defaultView?.location.reload()))());

  const close = doc.createElement('button');
  close.type = 'button';
  close.innerHTML = lineIcon('x', 16);
  close.setAttribute('aria-label', 'Dismiss');
  close.style.cssText = `${buttonStyle};background:transparent;color:#fff;display:flex;padding:6px 8px`;
  close.addEventListener('click', () => notice.remove());

  notice.append(text, reload, close);
  doc.body.appendChild(notice);
  return notice;
}
