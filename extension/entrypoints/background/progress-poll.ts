/**
 * Plan R2 and R11: byte progress for tracked downloads.
 *
 * Chrome's downloads.onChanged reports state and filename changes, but not
 * byte counts. A large file on a slow link therefore looked silent, and the
 * stall deadline (ADR-0010) cancelled it mid-transfer. The poller reads the
 * byte counters with downloads.search while tracked downloads are in flight,
 * and reports growth as activity. It makes no browser calls when nothing is
 * tracked.
 */

type DownloadQuery = { state: 'in_progress' };
type DownloadItemLike = { id: number; bytesReceived?: number };

export type ProgressPollerDeps<P extends object> = {
  search: (query: DownloadQuery, callback: (items: DownloadItemLike[]) => void) => void;
  findPending: (downloadId: number) => P | undefined;
  hasBound: () => boolean;
  /** Called when a tracked download received more bytes than last seen. */
  onActivity: (pending: P, received: number) => void;
  intervalMs?: number;
};

export const PROGRESS_POLL_INTERVAL_MS = 3_000;

export function createProgressPoller<P extends object>(deps: ProgressPollerDeps<P>) {
  const lastSeen = new Map<number, number>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;

  function tick(): void {
    if (inFlight) return;
    if (!deps.hasBound()) {
      lastSeen.clear();
      return;
    }
    inFlight = true;
    try {
      deps.search({ state: 'in_progress' }, (items) => {
        inFlight = false;
        const live = new Set<number>();
        for (const item of items ?? []) {
          const pending = deps.findPending(item.id);
          if (!pending) continue;
          live.add(item.id);
          const received = item.bytesReceived ?? 0;
          const before = lastSeen.get(item.id);
          lastSeen.set(item.id, received);
          if (before === undefined ? received > 0 : received > before) {
            deps.onActivity(pending, received);
          }
        }
        for (const id of lastSeen.keys()) if (!live.has(id)) lastSeen.delete(id);
      });
    } catch {
      inFlight = false;
    }
  }

  return {
    tick,
    start(): void {
      if (timer == null) timer = setInterval(tick, deps.intervalMs ?? PROGRESS_POLL_INTERVAL_MS);
    },
    stop(): void {
      if (timer != null) clearInterval(timer);
      timer = null;
      lastSeen.clear();
    },
  };
}

type FinishedItemLike = { totalBytes?: number; bytesReceived?: number; fileSize?: number };

/**
 * Plan R11: a finished download is truncated only when fewer bytes arrived
 * than the server declared. More bytes than declared, an unknown size, or a
 * file on disk at least as large as declared (a compressed response that the
 * browser decoded) is a complete file.
 */
export function isTruncatedDownload(item: FinishedItemLike | undefined): boolean {
  const declared = item?.totalBytes ?? 0;
  if (!(declared > 0)) return false;
  const received = item?.bytesReceived ?? 0;
  if (received >= declared) return false;
  const onDisk = item?.fileSize ?? 0;
  return !(onDisk > 0 && onDisk >= declared);
}
