// filepath: extension/tests/popup-engine-mode.test.ts
/**
 * The popup's engine picker: a radio group with Auto first (the default) and
 * two rollbacks. The Classroom API is a switch inside Auto, not an engine of its own
 * (tests/popup-api-beta-confirm.test.ts).
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineModeRow, resolveEngineMode, type PopupEngineMode } from '../entrypoints/popup/App';

describe('popup engine picker', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  function render(mode: PopupEngineMode, loading = false) {
    const onSelect = vi.fn();
    flushSync(() => root.render(createElement(EngineModeRow, { mode, loading, onSelect })));
    return onSelect;
  }
  const radios = () => [...container.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const radio = (mode: string) => container.querySelector<HTMLButtonElement>(`[data-mode="${mode}"]`)!;
  const press = (mode: string, key: string) => {
    radio(mode).focus();
    radio(mode).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  };

  it('offers Auto, V2 and Legacy in a named radio group', () => {
    render('auto');
    expect(container.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Engine Mode');
    expect(radios().map((b) => b.dataset.mode)).toEqual(['auto', 'v2', 'legacy']);
  });

  it.each(['auto', 'v2', 'legacy'] as const)('checks %s, and only that one takes the Tab key', (mode) => {
    render(mode);
    for (const b of radios()) {
      expect(b.getAttribute('aria-checked')).toBe(String(b.dataset.mode === mode));
      expect(b.tabIndex).toBe(b.dataset.mode === mode ? 0 : -1);
    }
  });

  it('says in words what each engine does', () => {
    render('auto');
    for (const b of radios()) {
      const note = document.getElementById(b.getAttribute('aria-describedby')!);
      expect(note?.textContent?.length).toBeGreaterThan(20);
    }
  });

  it('reports the engine that was clicked', () => {
    const onSelect = render('auto');
    radio('legacy').click();
    expect(onSelect).toHaveBeenCalledWith('legacy');
  });

  it.each([
    ['auto', 'ArrowRight', 'v2'],
    ['auto', 'ArrowLeft', 'legacy'],
    ['legacy', 'ArrowRight', 'auto'],
    ['v2', 'ArrowUp', 'auto'],
  ] as const)('from %s, %s moves focus and selection to %s', (from, key, to) => {
    const onSelect = render(from);
    press(from, key);
    expect(onSelect).toHaveBeenCalledWith(to);
    expect(document.activeElement).toBe(radio(to));
  });

  it('takes no input while the stored engine is still loading', () => {
    const onSelect = render('auto', true);
    expect(radios().every((b) => b.disabled)).toBe(true);
    press('auto', 'ArrowRight');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each([undefined, null, '', 'shadow', 'v3', 'v4', 'auto', 42])('shows Auto for a stored %s', (stored) => {
    expect(resolveEngineMode(stored)).toBe('auto');
  });

  it('keeps a stored rollback', () => {
    expect(resolveEngineMode('legacy')).toBe('legacy');
    expect(resolveEngineMode('v2')).toBe('v2');
  });
});
