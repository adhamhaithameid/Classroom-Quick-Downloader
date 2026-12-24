// filepath: extension/tests/v2-ui-text.test.ts
/**
 * Plan P3: the default engine's buttons and badges use the page's language.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  commentsLabel,
  postButtonLabel,
  filesLabel,
  setUiTranslator,
  uiText,
} from '../src/v2/render/ui-text';
import { setDownloadButtonState } from '../src/ui/download-button/button';
import { TRANSLATIONS } from '../entrypoints/content/i18n';

const fr = TRANSLATIONS.fr as Record<string, string>;

afterEach(() => setUiTranslator(null));

describe('ui text (plan P3)', () => {
  it('uses English with no translator installed', () => {
    expect(uiText.download()).toBe('Download');
    expect(filesLabel(1)).toBe('1 file');
    expect(commentsLabel(1)).toBe('1 comment');
    expect(commentsLabel(4)).toBe('4 comments');
    expect(postButtonLabel()).toBe('Download post');
  });

  it('follows the installed page language', () => {
    setUiTranslator((key) => fr[key]);
    expect(uiText.download()).toBe(fr.download);
    expect(filesLabel(2)).toBe(`2 ${fr.files}`);
    expect(uiText.download()).not.toBe('Download');
  });

  it('a button state label is translated too', () => {
    setUiTranslator((key) => fr[key]);
    const button = document.createElement('button');
    const label = document.createElement('span');
    label.className = 'cqd-label';
    button.appendChild(label);
    setDownloadButtonState(button, 'loading');
    expect(label.textContent).toBe(fr.downloading);
  });

  it('falls back to English for a missing or broken lookup', () => {
    setUiTranslator((key) => (key === 'download' ? '' : key));
    expect(uiText.download()).toBe('Download');
    expect(uiText.cancel()).toBe('Cancel');
    setUiTranslator(() => { throw new Error('boom'); });
    expect(uiText.downloaded()).toBe('Downloaded');
  });
});
