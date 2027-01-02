// filepath: extension/tests/fakes/fake-save-port.ts
/**
 * SavePort fake: records every start and discard, hands out increasing
 * download ids, and answers `read` from a caller-supplied function. No
 * chrome.* anywhere.
 */
import type { SavedItemFacts, SavePort, SaveRequest, SaveStartResult } from '../../src/contracts/download';

export interface FakeSavePort {
  port: SavePort;
  starts: SaveRequest[];
  discarded: number[];
}

export function createFakeSavePort(
  itemFor: (id: number) => SavedItemFacts | null,
  /** An answer other than a good start, or undefined. */
  refuse: (request: SaveRequest) => SaveStartResult | undefined = () => undefined,
): FakeSavePort {
  const starts: SaveRequest[] = [];
  const discarded: number[] = [];
  let next = 100;
  const port: SavePort = {
    capabilities: { determiningFilename: true, containers: false, resume: true },
    start: async (request) => {
      starts.push(request);
      const refused = refuse(request);
      if (refused) return refused;
      next += 1;
      return { ok: true, downloadId: next };
    },
    read: async (id) => itemFor(id),
    discard: async (id) => {
      discarded.push(id);
    },
    resume: async () => true,
  };
  return { port, starts, discarded };
}
