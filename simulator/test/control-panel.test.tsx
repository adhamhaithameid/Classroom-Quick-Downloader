// CQD Simulator tests — the live settings panel must only offer on/off
// switches for boolean settings. namingTemplate is a string key; a checkbox
// for it once wrote `true` into the template.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BOOLEAN_SETTINGS_KEYS,
  STRING_SETTINGS_KEYS,
} from '../../extension/src/ui/settings/store';
import { fixture, installFixtureChrome } from '../src/fixtures/fixture-chrome';
import { firstRunFixture } from '../src/fixtures/fixture-state';

let root: Root | null = null;

afterEach(async () => {
  const currentRoot = root;
  await act(async () => {
    currentRoot?.unmount();
  });
  root = null;
  document.body.innerHTML = '';
});

async function renderPanel(): Promise<HTMLElement> {
  installFixtureChrome(firstRunFixture());
  const container = document.createElement('div');
  document.body.appendChild(container);
  const { ControlPanel } = await import('../src/ui/ControlPanel');
  await act(async () => {
    root = createRoot(container);
    root.render(<ControlPanel activeStateId="first-run" onRemount={() => {}} />);
  });
  return container;
}

function settingsGroup(container: HTMLElement): HTMLFieldSetElement {
  const group = [...container.querySelectorAll('fieldset')].find(
    (fieldset) => fieldset.querySelector('legend')?.textContent === 'Settings (live)',
  );
  if (!group) throw new Error('settings fieldset not rendered');
  return group;
}

describe('control panel settings', () => {
  it('renders one checkbox per boolean setting and none for string settings', async () => {
    const container = await renderPanel();
    const boxes = settingsGroup(container).querySelectorAll('input[type="checkbox"]');
    expect(boxes.length).toBe(BOOLEAN_SETTINGS_KEYS.length);
    expect(STRING_SETTINGS_KEYS).toContain('namingTemplate');
    expect(settingsGroup(container).textContent).not.toMatch(/naming/i);
  });

  it('writes a real boolean through the production store', async () => {
    const container = await renderPanel();
    const first = settingsGroup(container).querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    expect(first).not.toBeNull();
    const before = first!.checked;
    await act(async () => {
      first!.click();
    });
    const stored = fixture().storage[BOOLEAN_SETTINGS_KEYS[0]];
    expect(typeof stored).toBe('boolean');
    expect(stored).toBe(!before);
    expect(typeof (fixture().storage.namingTemplate ?? '')).toBe('string');
  });
});
