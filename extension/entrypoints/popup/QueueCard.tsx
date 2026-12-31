// filepath: extension/entrypoints/popup/QueueCard.tsx
/** The downloads that run or wait now. Not there when nothing does. */
import type { QueueView } from '../../src/ui/popup/queue-port';
import { ask } from './hooks';

export function QueueCard({ queue: { rows, paused } }: { queue: QueueView }) {
  if (rows.length === 0) return null;
  const waiting = rows.filter(({ queued }) => queued).length;
  return (
    <section className="cqd-card cqd-queue" aria-label="Download queue">
      <div className="cqd-fold-head">
        <h2>Downloads <small>({rows.length - waiting} active · {waiting} queued)</small></h2>
        <button type="button" className="cqd-link" onClick={() => ask({ type: 'CQD_QUEUE_PAUSE', paused: !paused })}>{paused ? 'Resume' : 'Pause'}</button>
      </div>
      <ul>
        {rows.map(({ requestId, queued, filename }) => (
          <li key={requestId}>
            <span className="cqd-queue-mark" data-waiting={queued} title={queued ? 'Queued' : 'Downloading'} />
            <span className="cqd-file-name" title={filename}>{filename}</span>
            <button type="button" className="cqd-link" aria-label={`Cancel ${filename}`} onClick={() => ask({ type: 'CQD_CANCEL_DOWNLOAD', requestId })}>Cancel</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
