// filepath: extension/entrypoints/popup/QueueCard.tsx
/** The downloads that run or wait now. Not there when nothing does. */
import type { QueueView } from '../../src/ui/popup/queue-port';
import { ask } from './hooks';
import { say, sayOf } from './words';

export function QueueCard({ queue: { rows, paused } }: { queue: QueueView }) {
  if (rows.length === 0) return null;
  const waiting = rows.filter(({ queued }) => queued).length;
  return (
    <section className="cqd-card cqd-queue" aria-label={say('downloads')}>
      <div className="cqd-fold-head">
        <h2>{say('downloads')} <small>{say('activeQueued', { active: rows.length - waiting, queued: waiting })}</small></h2>
        <button type="button" className="cqd-link" onClick={() => ask({ type: 'CQD_QUEUE_PAUSE', paused: !paused })}>{say(paused ? 'resume' : 'pause')}</button>
      </div>
      <ul>
        {rows.map(({ requestId, queued, filename }) => (
          <li key={requestId}>
            <span className="cqd-queue-mark" data-waiting={queued} title={say(queued ? 'queued' : 'downloading')} />
            <span className="cqd-file-name" dir="auto" title={filename}>{filename}</span>
            <button type="button" className="cqd-link" aria-label={sayOf('cancel', filename)} onClick={() => ask({ type: 'CQD_CANCEL_DOWNLOAD', requestId })}>{say('cancel')}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
