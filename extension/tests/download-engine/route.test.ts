import { describe, expect, it, vi } from 'vitest';
import type { DownloadAsk } from '../../src/contracts/download';
import {
  bridgeRefusal,
  clickReply,
  routeToEngine,
  staysClassic,
  type EngineRoute,
} from '../../entrypoints/background/download-engine/route';

const ask: DownloadAsk = { requestId: 'r1', url: 'https://drive.google.com/file/d/a/view' };

function route(choice: 'classic' | 'new', accepted = true, ready = true) {
  const engineAsk = vi.fn(async () => ({ accepted }));
  const value: EngineRoute = {
    choice: async () => choice,
    ready: Promise.resolve(ready ? { engine: { ask: engineAsk } } : null),
  };
  return { value, engineAsk };
}

describe('new engine: routing', () => {
  it('keeps classic synchronous unless the switch or the click says new', () => {
    expect(staysClassic('classic', 'new')).toBe(true);
    expect(staysClassic(null, undefined)).toBe(true);
    expect(staysClassic(null, 'new')).toBe(false);
    expect(staysClassic('new', undefined)).toBe(false);
  });

  it('hands the ask to the new engine only when the switch is on new', async () => {
    const off = route('classic');
    expect(await routeToEngine(off.value, () => ask)).toBeNull();
    expect(off.engineAsk).not.toHaveBeenCalled();

    const on = route('new');
    expect(await routeToEngine(on.value, () => ask)).toEqual({ ask, result: { accepted: true } });
  });

  it('falls back to classic with no ask or no engine', async () => {
    expect(await routeToEngine(route('new').value, () => null)).toBeNull();
    expect(await routeToEngine(route('new', true, false).value, () => ask)).toBeNull();
  });

  it('answers a click and the bridge from the engine result', () => {
    expect(clickReply(ask, { accepted: true, joined: true })).toEqual({ started: true, requestId: 'r1', joined: true });
    expect(clickReply(ask, { accepted: true })).toEqual({ started: true, requestId: 'r1' });
    expect(clickReply(ask, { accepted: false, errorCode: 'NOT_A_CODE' })).toEqual({
      started: false,
      userMessage: 'Download blocked.',
    });
    expect(bridgeRefusal({ accepted: true })).toBeNull();
    expect(bridgeRefusal({ accepted: false })).toEqual({ status: 'blocked', detail: 'Download blocked.' });
  });
});
