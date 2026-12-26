/**
 * Classroom hides the class page and keeps it in the document when the user
 * opens a post. V4 must put its buttons on the page that is shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findShownPage } from '../../src/detect/structure/shown-page';
import { engineRegistry } from '../../src/engines/engine-registry';
import type { ViewKind } from '../../src/engines/types';
import { EngineV2 } from '../../src/engines/v2/engine-v2';

const file = (id: string) =>
  `<div class="tile"><a href="https://drive.google.com/file/d/${id}/view" aria-label="Attachment: PDF: ${id}.pdf" title="${id}.pdf">${id}.pdf</a></div>`;
const A = 'file-aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'file-bbbbbbbbbbbbbbbbbbbbbbbb';
const classwork = `<main><ol><li data-stream-item-id="7"><h2>Lectures</h2><div data-stream-item-id="7">${file(A)}${file(B)}</div></li></ol></main>`;
const details = `<div style="display:flex"><h1>Lectures</h1><div><button aria-haspopup="menu"></button></div></div><section>${file(A)}${file(B)}</section>`;
const show = (oldHidden: boolean) => {
  document.body.innerHTML = `<div id="app"><div id="old" style="${oldHidden ? 'display:none' : ''}">${classwork}</div><div id="new">${details}</div></div>`;
};
const shownId = () => findShownPage().root?.id;

describe('the page that is shown', () => {
  let abort: AbortController;
  let engine: EngineV2;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(engineRegistry, 'getMode').mockReturnValue('v4');
    abort = new AbortController();
    engine = new EngineV2({ resilient: true });
  });
  afterEach(() => {
    abort.abort();
    engine.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('is the body, or the part without the hidden earlier page', () => {
    show(false);
    expect(findShownPage().root).toBe(document.body);
    show(true);
    expect(shownId()).toBe('new');
    document.getElementById('new')!.innerHTML = 'Loading';
    expect(findShownPage().root).toBeNull();
  });

  it('does not take the closed part of a post, or a closed topic, for an earlier page', () => {
    document.body.innerHTML = `<main><h2>Topic</h2><ol style="display:none"><li data-stream-item-id="1">${file(A)}</li></ol></main>`;
    expect(findShownPage().hidden.size).toBe(0);
    document.body.innerHTML = `<main><li data-stream-item-id="1"><h2>Closed</h2><div style="display:none"><h1>Body</h1>${file(A)}</div></li></main>`;
    expect(findShownPage().hidden.size).toBe(0);
  });

  const start = async () => {
    const ready = engine.init('material_details' as ViewKind, abort.signal);
    await vi.advanceTimersByTimeAsync(50);
    await ready;
  };
  const buttons = (id: string) => document.querySelectorAll(`#${id} .cqd-download-btn`).length;

  it('puts the buttons of an opened post on the shown page', async () => {
    show(true);
    await start();
    expect([buttons('old'), buttons('new')]).toEqual([0, 2]);
    expect(document.querySelectorAll('#new .cqd-download-all-btn')).toHaveLength(1);
    expect(document.querySelector('.cqd-overlay-container')).toBeNull();
  });

  it('follows when Google hides the earlier page after the address changed', async () => {
    show(false);
    await start();
    document.getElementById('old')!.style.display = 'none';
    await vi.advanceTimersByTimeAsync(1200);
    expect([buttons('old'), buttons('new')]).toEqual([0, 2]);
    expect(document.querySelectorAll('#new .cqd-download-all-btn')).toHaveLength(1);
  });
});
