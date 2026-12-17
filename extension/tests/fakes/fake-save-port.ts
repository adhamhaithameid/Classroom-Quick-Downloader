// filepath: extension/tests/fakes/fake-save-port.ts
/**
 * SavePort fake: records every start and discard, hands out increasing
 * download ids, and answers `read` from a caller-supplied function. No
 * chrome.* anywhere.
 */
import type { SavedItemFacts, SavePort, SaveRequest } from '../../src/contracts/download';

export interface FakeSavePort {
  port: SavePort;
  starts: SaveRequest[];
  discarded: number[];
}

export function createFakeSavePort(itemFor: (id: number) => SavedItemFacts | null): FakeSavePort {
  const starts: SaveRequest[] = [];
  const discarded: number[] = [];
  let next = 100;
  const port: SavePort = {
    capabilities: { determiningFilename: true, containers: false, resume: true },
    start: async (request) => {
      starts.push(request);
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
