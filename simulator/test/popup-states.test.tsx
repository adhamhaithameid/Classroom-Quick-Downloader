/**
 * Route A smoke tests — the REAL popup App mounts in jsdom against the
 * fixture chrome. One scenario per block; each installs its fixture before
 * the App renders, exactly like the dev simulator does.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixture, installFixtureChrome } from '../src/fixtures/fixture-chrome';
import {
  corruptStatsStorage,
  firstRunFixture,
  historyRowsFixtureHelpers,
  legacyStatsStorage,
  localStatsStorage,
  preSchemaSettingsStorage,
  settingsStorage,
  statsStorage,
  type FixtureState,
} from '../src/fixtures/fixture-state';
import {
  ensureDownloadStatsSeeded,
  setLegacyLifetimeCountProvider,
} from '../../extension/src/history/download-stats';
import {
  resetConfettiBursts,
} from './confetti-stub';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function tick(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function renderApp(fixture: FixtureState): Promise<HTMLDivElement> {
  installFixtureChrome(fixture);
  container = document.createElement('div');
  document.body.appendChild(container);
  const { default: App } = await import('../../extension/entrypoints/popup/App');
  await act(async () => {
    root = createRoot(container!);
    root.render(<App />);
  });
  // The history fetch alone debounces 200ms; settle past every timer.
  await act(async () => {
    await tick(500);
  });
  return container;
}

beforeEach(() => {
  resetConfettiBursts();
  document.body.innerHTML = '';
  container = null;
  root = null;
});

afterEach(async () => {
  const currentRoot = root;
  await act(async () => {
    currentRoot?.unmount();
  });
  document.body.innerHTML = '';
});

describe('simulator route A — real popup App', () => {
  it('first-run: mounts the real App with level 0, empty history, zero stats', async () => {
    const el = await renderApp(firstRunFixture());
    expect(el.querySelector('.cqd-app')).not.toBeNull();
    expect(el.textContent).toContain('Classroom Quick Downloader');
    expect(el.querySelector('.cqd-board-text')?.textContent).toBe('Level 0. Download your first file.');
    expect(el.textContent).toContain('No downloads yet');
    // Zero stats → no ring.
    expect(el.querySelector('.cqd-totals')).toBeNull();
    // Queue idle → no queue panel.
    expect(el.querySelector('.cqd-queue')).toBeNull();
  });

  it('first-download: the board tells the new level', async () => {
    const el = await renderApp({
      ...firstRunFixture(),
      storage: {
        ...settingsStorage(),
        ...statsStorage(1, { pending: 1, last: 1 }),
        ...localStatsStorage({ pdf: 1 }),
      },
      historyRows: historyRowsFixtureHelpers.firstSuccess(),
    });
    expect(el.querySelector('.cqd-level-news')?.textContent).toBe('Level 1 reached: First Day, 1 file');
    // The first download shows up in the history list.
    expect(el.querySelector('.cqd-files')?.textContent).toContain('syllabus.pdf');
  });

  it('history failure surface: failed rows render the error state classes', async () => {
    const el = await renderApp({
      ...firstRunFixture(),
      historyRows: historyRowsFixtureHelpers.mixed(),
    });
    expect(el.querySelector('.cqd-file-note[data-state="failed"]')).not.toBeNull();
    expect(el.querySelectorAll('.cqd-file-note[data-state="saved"]').length).toBe(2);
  });

  it('non-classroom: a card leads to Classroom', async () => {
    const el = await renderApp({
      ...firstRunFixture(),
      tabUrl: 'https://github.com/adhamhaithameid',
    });
    expect(el.textContent).toContain('Use it on Google Classroom');
    expect(el.querySelector('.cqd-open-classroom')).not.toBeNull();
  });

  it('corrupt stats: a checksum-invalid record resets to an honest level 0', async () => {
    const el = await renderApp({
      ...firstRunFixture(),
      storage: {
        ...settingsStorage(),
        ...corruptStatsStorage(),
        ...localStatsStorage({}),
      },
    });
    // The stored record claims 137; the failed integrity check resets it.
    expect(el.querySelector('.cqd-board-text')?.textContent).toContain('Level 0');
  });

  it('veteran update: a missing stats record seeds from the legacy analytics history (bead 9gam)', async () => {
    // The update path (sxtf): local_stats carries the install's real
    // history, the checksummed stats record does not exist yet (new in
    // 1.9.0). The background's startup seeding runs the real function
    // against the real storage surface, then the popup renders the
    // acknowledged level — with NO retroactive celebration.
    const veteran: FixtureState = {
      ...firstRunFixture(),
      storage: {
        ...settingsStorage(),
        ...legacyStatsStorage(523),
      },
    };
    installFixtureChrome(veteran);
    setLegacyLifetimeCountProvider(async () => {
      const ls = fixture().storage['local_stats'] as { success?: number } | undefined;
      return ls?.success ?? 0;
    });
    await ensureDownloadStatsSeeded();

    const el = await renderApp(veteran);
    expect(el.querySelector('.cqd-total')?.textContent).toBe('523');
    expect(el.querySelector('.cqd-board-text')?.textContent).toContain('Level 7');
    // Acknowledged history never re-celebrates: no news on the update path.
    expect(el.querySelector('.cqd-level-news')?.textContent).toBe('');
    setLegacyLifetimeCountProvider(null);
  });

  it('upgraded install: pre-schema storage migrates and stamps v2 on load', async () => {
    const el = await renderApp({
      ...firstRunFixture(),
      storage: {
        ...preSchemaSettingsStorage(),
        ...statsStorage(0),
        ...localStatsStorage({}),
      },
    });
    // The REAL migration write landed in the fixture store: stored values
    // survive (Edited off), the new keys back-fill, and the stamp appears.
    const storage = fixture().storage;
    expect(storage.cqdSettingsSchemaVersion).toBe(2);
    expect(storage.editedFlagEnabled).toBe(false);
    expect(storage.reducedMotionPreferred).toBe(false);
    // The migrated Edited-off value drives the real switch.
    expect(el.querySelector<HTMLInputElement>('[aria-label="Edited flags"]')?.checked).toBe(false);
  });

  it('has no engine section, also when an archived engine is stored', async () => {
    const el = await renderApp({ ...firstRunFixture(), storage: { ...firstRunFixture().storage, cqdV2Mode: 'legacy' } });
    expect(el.querySelector('[aria-label="Edited flags"]')).not.toBeNull();
    expect(el.querySelector('[data-mode]')).toBeNull();
    expect(el.querySelector('input[aria-label="API (beta)"]')).toBeNull();
  });

  it('history corrupt record: renders without crashing', async () => {
    const el = await renderApp({
      ...firstRunFixture(),
      historyRows: [historyRowsFixtureHelpers.corrupt()],
    });
    const list = el.querySelector('.cqd-files');
    expect(list).not.toBeNull();
    expect(list!.textContent).not.toContain('Invalid Date');
  });

  it('options route: the real options page mounts with permissions rows', async () => {
    installFixtureChrome(firstRunFixture());
    container = document.createElement('div');
    document.body.appendChild(container);
    const { OptionsApp } = await import('../../extension/entrypoints/options/OptionsApp');
    await act(async () => {
      root = createRoot(container!);
      root.render(<OptionsApp />);
    });
    await act(async () => {
      await tick(50);
    });
    expect(container!.querySelector('.cqd-options')).not.toBeNull();
    expect(container!.textContent).toContain('Settings apply immediately');
    // The standing Permissions reference renders its rows on this surface.
    expect(container!.querySelector('.cqd-options-perms')?.textContent).toContain('Permissions');
    expect(container!.querySelectorAll('.cqd-perm-row').length).toBeGreaterThan(0);
  });
});
