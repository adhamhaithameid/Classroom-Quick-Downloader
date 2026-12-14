import { describe, expect, it, vi } from 'vitest';
import {
  installSettingsSync,
  type SettingsStorage,
} from '../src/v2/orchestrator/settings-sync';

type Listener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;

function fakeStorage(saved: Record<string, unknown>, failRead = false) {
  const listeners = new Set<Listener>();
  const storage: SettingsStorage = {
    local: {
      get: vi.fn(async () => {
        if (failRead) throw new Error('storage unavailable');
        return saved;
      }),
    },
    onChanged: {
      addListener: (cb) => listeners.add(cb),
      removeListener: (cb) => listeners.delete(cb),
    },
  };
  const emit = (changes: Record<string, { newValue?: unknown }>, area = 'local') => {
    for (const cb of listeners) cb(changes, area);
  };
  return { storage, emit, listeners };
}

function handlers() {
  return { onEnabledChange: vi.fn(), onFlagChange: vi.fn() };
}

describe('v2 settings sync (plan R1)', () => {
  it('does not start the engine when the master switch is saved as off', async () => {
    const { storage } = fakeStorage({ extensionEnabled: false });
    const h = handlers();
    await installSettingsSync(storage, h);
    expect(h.onEnabledChange).toHaveBeenCalledTimes(1);
    expect(h.onEnabledChange).toHaveBeenCalledWith(false);
  });

  it('defaults every key to on when nothing is saved', async () => {
    const { storage } = fakeStorage({});
    const h = handlers();
    await installSettingsSync(storage, h);
    expect(h.onEnabledChange).toHaveBeenCalledWith(true);
    expect(h.onFlagChange).toHaveBeenCalledWith('commentsFlagEnabled', true);
    expect(h.onFlagChange).toHaveBeenCalledWith('editedFlagEnabled', true);
    expect(h.onFlagChange).toHaveBeenCalledWith('combinedFlagEnabled', true);
  });

  it('applies saved flag switches before the engine starts', async () => {
    const order: string[] = [];
    const { storage } = fakeStorage({ editedFlagEnabled: false });
    await installSettingsSync(storage, {
      onFlagChange: (flag, on) => order.push(`${flag}:${on}`),
      onEnabledChange: (on) => order.push(`enabled:${on}`),
    });
    expect(order.at(-1)).toBe('enabled:true');
    expect(order).toContain('editedFlagEnabled:false');
  });

  it('keeps the defaults when the storage read fails', async () => {
    const { storage } = fakeStorage({}, true);
    const h = handlers();
    await installSettingsSync(storage, h);
    expect(h.onEnabledChange).toHaveBeenCalledWith(true);
  });

  it('follows later changes from other tabs and the options page', async () => {
    const { storage, emit } = fakeStorage({});
    const h = handlers();
    await installSettingsSync(storage, h);
    h.onEnabledChange.mockClear();
    h.onFlagChange.mockClear();

    emit({ extensionEnabled: { newValue: false } });
    emit({ commentsFlagEnabled: { newValue: false } });
    emit({ extensionEnabled: { newValue: true } });

    expect(h.onEnabledChange.mock.calls).toEqual([[false], [true]]);
    expect(h.onFlagChange).toHaveBeenCalledWith('commentsFlagEnabled', false);
  });

  it('ignores sync-area changes and unrelated keys', async () => {
    const { storage, emit } = fakeStorage({});
    const h = handlers();
    await installSettingsSync(storage, h);
    h.onEnabledChange.mockClear();
    h.onFlagChange.mockClear();

    emit({ extensionEnabled: { newValue: false } }, 'sync');
    emit({ cqdV2Mode: { newValue: 'legacy' } });

    expect(h.onEnabledChange).not.toHaveBeenCalled();
    expect(h.onFlagChange).not.toHaveBeenCalled();
  });

  it('returns a dispose function that removes the listener', async () => {
    const { storage, listeners } = fakeStorage({});
    const dispose = await installSettingsSync(storage, handlers());
    expect(listeners.size).toBe(1);
    dispose();
    expect(listeners.size).toBe(0);
  });
});
