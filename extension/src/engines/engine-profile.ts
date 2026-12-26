// filepath: extension/src/engines/engine-profile.ts
/**
 * ENGINE PROFILE: everything that follows from the chosen engine mode, in one
 * table. Before this, six files each asked `mode === 'v2' || mode === 'v3'`,
 * and a new mode had to be added to all of them.
 */

import type { EngineMode } from './types';

export interface EngineProfile {
  /** Who draws the buttons and badges on the page. */
  readonly renderer: 'v1' | 'v2';
  /**
   * Which engine saves the files. 'setting' follows the classic/new switch in
   * Options; V4 always uses the new one, so page and download are one engine.
   */
  readonly save: 'setting' | 'new';
}

const PROFILES: Record<EngineMode, EngineProfile> = {
  legacy: { renderer: 'v1', save: 'setting' },
  shadow: { renderer: 'v1', save: 'setting' },
  v2: { renderer: 'v2', save: 'setting' },
  v3: { renderer: 'v2', save: 'setting' },
  v4: { renderer: 'v2', save: 'new' },
};

export const ENGINE_MODES = Object.keys(PROFILES) as readonly EngineMode[];

export function isEngineMode(value: unknown): value is EngineMode {
  return typeof value === 'string' && Object.hasOwn(PROFILES, value);
}

export function profileOf(mode: EngineMode): EngineProfile {
  return PROFILES[mode];
}

/** The one engine that users get. */
export const DEFAULT_ENGINE_MODE: EngineMode = 'v4';

/**
 * ARCHIVE (2026-12-26): Legacy (V1), V2, V3 and Shadow are kept in the code but
 * never run in a shipped build. The unit tests and the lab build still start
 * them, to compare. V4 is built on the V2 and V3 classes, so those two files
 * stay in use as parts of V4. See docs/engine/ARCHIVED_ENGINES.md.
 */
export const ARCHIVED_ENGINES_RUN: boolean = import.meta.env.MODE !== 'production';

/** Turn a raw storage value into the mode that runs. */
export function resolveStoredMode(stored: unknown, archivedRun = ARCHIVED_ENGINES_RUN): EngineMode {
  return archivedRun && isEngineMode(stored) ? stored : DEFAULT_ENGINE_MODE;
}
