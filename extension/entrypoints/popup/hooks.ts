// filepath: extension/entrypoints/popup/hooks.ts
/** What the popup reads from the rest of the extension, live while it is open. */
import { useCallback, useEffect, useState } from 'react';
import { loadDownloadStats, watchDownloadStats } from '../../src/history/download-stats';
import { HISTORY_KEY } from '../../src/history/history-store';
import { updateTarget } from '../../src/update/update-state';
import { QUEUE_PORT_NAME, type QueueView } from '../../src/ui/popup/queue-port';
import { downloadOnlyTotals } from '../utils/analytics/download-counts';
import { fetchChangelogDetailed, getMatchingRule, getRuleClasses, isVersionSeen, markAsSeen, UPDATE_PILL_RULE, type ChangelogData } from '../utils/changelog';
import { CHANGELOG_SEEN_KEY, UPDATE_STATE_KEY, type UpdateState } from '../utils/update-state';
import { sharesOf, type Share } from '../../src/ui/file-types';
import type { HistoryRow } from './History';

/** Tell the background something. Its answer comes back, or nothing when it is not there. */
export function ask<T>(message: object, done: (answer: T | undefined) => void = () => undefined): void {
  chrome.runtime?.sendMessage?.(message, (answer: T | undefined) => {
    void chrome.runtime.lastError;
    done(answer);
  });
}

/** Runs `change` when one of these keys of the storage changes. */
function watchKeys(keys: readonly string[], change: () => void): () => void {
  const listener = (changes: Record<string, unknown>, area: string): void => {
    if (area === 'local' && keys.some((key) => key in changes)) change();
  };
  chrome.storage?.onChanged?.addListener?.(listener);
  return () => chrome.storage?.onChanged?.removeListener?.(listener);
}

const EMPTY_QUEUE: QueueView = { ok: true, paused: false, rows: [] };
const RECONNECTS = 3;

/** The background pushes the queue. When its worker restarts, connect again, and at last ask once. */
export function useQueue(): QueueView {
  const [queue, setQueue] = useState(EMPTY_QUEUE);
  useEffect(() => {
    if (!chrome.runtime) return;
    let alive = true;
    let port: chrome.runtime.Port | null = null;
    let retries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = (view: QueueView | undefined): void => {
      if (alive && view?.ok) setQueue({ ok: true, paused: !!view.paused, rows: view.rows ?? [] });
    };
    const askOnce = (): void => ask<QueueView>({ type: 'CQD_QUEUE_SNAPSHOT' }, apply);
    const open = (): void => {
      try {
        port = chrome.runtime.connect({ name: QUEUE_PORT_NAME });
      } catch {
        port = null;
      }
      if (!port) {
        askOnce();
        return;
      }
      port.onMessage.addListener((view: QueueView) => {
        retries = 0;
        apply(view);
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        port = null;
        if (!alive) return;
        if (retries >= RECONNECTS) {
          askOnce();
          return;
        }
        retries += 1;
        timer = setTimeout(open, 250 * retries);
      });
    };
    open();
    return () => {
      alive = false;
      clearTimeout(timer);
      port?.disconnect();
    };
  }, []);
  return queue;
}

export function useHistory(query: string): [rows: HistoryRow[], clear: () => void] {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  useEffect(() => {
    let alive = true;
    const load = (): void =>
      ask<{ ok?: boolean; rows?: HistoryRow[] }>({ type: 'CQD_HISTORY_GET', query }, (answer) => {
        if (alive && answer?.ok) setRows(answer.rows ?? []);
      });
    // Not one question for each letter that the user types.
    const timer = setTimeout(load, query ? 200 : 0);
    const stop = watchKeys([HISTORY_KEY], load);
    return () => {
      alive = false;
      clearTimeout(timer);
      stop();
    };
  }, [query]);
  const clear = useCallback(() => {
    ask({ type: 'CQD_HISTORY_CLEAR' });
    setRows([]);
  }, []);
  return [rows, clear];
}

/** All files since the install, and how many of each kind. */
export function useTotals(): { total: number; shares: Share[] } {
  const [total, setTotal] = useState(0);
  const [byType, setByType] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    const loadTypes = (): void => {
      chrome.storage?.local?.get('local_stats', (stored) => {
        void chrome.runtime.lastError;
        const stats = stored?.local_stats as Parameters<typeof downloadOnlyTotals>[0];
        if (alive) setByType(downloadOnlyTotals(stats).byType);
      });
    };
    loadTypes();
    void loadDownloadStats().then(({ stats }) => {
      if (alive) setTotal(stats.lifetimeCount);
    });
    const stopTypes = watchKeys(['local_stats'], loadTypes);
    const stopTotal = watchDownloadStats((stats) => setTotal(stats.lifetimeCount));
    return () => {
      alive = false;
      stopTypes();
      stopTotal();
    };
  }, []);
  return { total, shares: sharesOf(byType, total) };
}

/** The changelog, and the look of the version button while something in it is new. */
export function useChangelog(version: string): { data: ChangelogData | null; newClasses: string; markSeen: () => void } {
  const [data, setData] = useState<ChangelogData | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [isSeen, setSeen] = useState(true);

  useEffect(() => {
    let alive = true;
    void fetchChangelogDetailed(true).then((result) => {
      if (alive) setData(result.data ?? null);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!version) return;
    let alive = true;
    const look = async (): Promise<void> => {
      const stored = await chrome.storage.local.get([UPDATE_STATE_KEY, CHANGELOG_SEEN_KEY]);
      const state = stored[UPDATE_STATE_KEY] as UpdateState | undefined;
      const next = updateTarget({
        pendingVersion: state?.pendingVersion ?? null,
        latestVersion: state?.latestVersion ?? null,
        installedVersion: version,
        seenVersions: (stored[CHANGELOG_SEEN_KEY] as Record<string, string | undefined> | undefined) ?? {},
      });
      const seen = await isVersionSeen(version, data);
      if (!alive) return;
      setTarget(next.version);
      setSeen(seen);
    };
    const refresh = (): void => void look().catch(() => undefined);
    refresh();
    const stop = watchKeys([UPDATE_STATE_KEY, CHANGELOG_SEEN_KEY], refresh);
    return () => {
      alive = false;
      stop();
    };
  }, [version, data]);

  const markSeen = useCallback(() => {
    void (async () => {
      if (version) await markAsSeen(version, data);
      if (target && target !== version) await markAsSeen(target, data);
    })().catch(() => undefined);
  }, [version, target, data]);

  const rule = target ? UPDATE_PILL_RULE : (data && getMatchingRule(data.config, version));
  return { data, newClasses: getRuleClasses(rule ?? null, !target && isSeen), markSeen };
}
