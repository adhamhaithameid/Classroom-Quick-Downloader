// filepath: extension/entrypoints/popup/History.tsx
/**
 * HISTORY: the ring with all files since the install, then the last files. The
 * whole part folds, and so does the list of files. The popup remembers both.
 */
import { useEffect, useId, useState, type ReactNode } from 'react';
import { formatMilestoneCount } from '../../src/history/download-stats';
import { IMAGES, kindOf, OTHER, type Share } from '../../src/ui/file-types';
import { Icon } from './icons';
import { intlTag, say, sayOf } from './words';

export interface HistoryRow {
  id: string;
  ts: number;
  filename: string;
  ext?: string;
  bytes?: number;
  status: string;
  errorCode?: string;
  host: string;
  url: string;
}

interface HistoryProps {
  total: number;
  shares: Share[];
  rows: HistoryRow[];
  query: string;
  onQuery: (query: string) => void;
  onClear: () => void;
  onDownload: (url: string) => void;
}

/** Open, until the user folds it. */
function useFold(key: string): [boolean, () => void] {
  const [isOpen, setOpen] = useState(true);
  useEffect(() => {
    chrome.storage?.local?.get(key, (stored) => {
      void chrome.runtime.lastError;
      if (stored?.[key] === false) setOpen(false);
    });
  }, [key]);
  const toggle = (): void => {
    setOpen(!isOpen);
    void chrome.storage?.local?.set({ [key]: !isOpen });
  };
  return [isOpen, toggle];
}

const files = (count: number): string => `${formatMilestoneCount(count)} ${say(count === 1 ? 'file' : 'files')}`;

function Fold({ isOpen, onToggle, title, note, children, extra }: { isOpen: boolean; onToggle: () => void; title: ReactNode; note?: string; children: ReactNode; extra?: ReactNode }) {
  const id = useId();
  return (
    <>
      <div className="cqd-fold-head">
        <button type="button" className="cqd-fold" aria-expanded={isOpen} aria-controls={id} onClick={onToggle}>
          {title}
          {note && <small>{note}</small>}
          <Icon name="down" />
        </button>
        {isOpen && extra && <div className="cqd-fold-extra">{extra}</div>}
      </div>
      <div id={id} className="cqd-fold-body" data-open={isOpen} inert={!isOpen}>
        <div>{children}</div>
      </div>
    </>
  );
}

export function History({ total, shares, rows, query, onQuery, onClear, onDownload }: HistoryProps) {
  const [isOpen, toggle] = useFold('cqdHistoryOpen');
  const [isListOpen, toggleList] = useFold('cqdFilesOpen');
  const [isFinding, setFinding] = useState(false);
  const isEmpty = total === 0 && rows.length === 0 && !query;

  const toggleFind = (): void => {
    if (isFinding) onQuery('');
    setFinding(!isFinding);
  };

  return (
    <section className="cqd-card cqd-history" aria-label={say('history')}>
      <Fold isOpen={isOpen} onToggle={toggle} title={<h2>{say('history')}</h2>} note={isOpen ? undefined : files(total)}>
        {isEmpty ? (
          <Empty />
        ) : (
          <>
            <Ring total={total} shares={shares} />
            <Fold
              isOpen={isListOpen}
              onToggle={toggleList}
              title={<h3>{say('filesTitle')}</h3>}
              note={String(rows.length)}
              extra={
                <>
                  {rows.length > 0 && <button type="button" className="cqd-link cqd-history-clear" onClick={onClear}>{say('clearAll')}</button>}
                  <button type="button" className="cqd-round" aria-label={say('searchHistory')} aria-expanded={isFinding} onClick={toggleFind}><Icon name="search" /></button>
                </>
              }
            >
              {isFinding && (
                <input type="search" className="cqd-find" placeholder={say('searchHistory')} aria-label={say('searchHistory')} value={query} autoFocus onChange={(event) => onQuery(event.target.value)} />
              )}
              {rows.length === 0 ? (
                <p className="cqd-none">{say(query ? 'noFile' : 'noDownloads')}</p>
              ) : (
                <ul className="cqd-files">
                  {rows.map((row) => <FileRow key={row.id} row={row} onDownload={onDownload} />)}
                </ul>
              )}
            </Fold>
          </>
        )}
      </Fold>
    </section>
  );
}

function Empty() {
  return (
    <div className="cqd-empty">
      <svg viewBox="0 0 92 62" aria-hidden="true">
        <path d="M27 8h22l10 10v36H27z" fill="var(--cqd-back)" />
        <path d="M49 8v10h10M34 28h18M34 35h18M34 42h11M10 54h72" />
        <path className="cqd-empty-arrow" d="M71 22v17M64 33l7 7 7-7" />
      </svg>
      <b>{say('noDownloads')}</b>
      <p>{say('emptyText')}</p>
    </div>
  );
}

const RADIUS = 42;
const ROUND = 2 * Math.PI * RADIUS;

function Ring({ total, shares }: { total: number; shares: Share[] }) {
  const [hovered, setHovered] = useState<string | null>(null);
  let offset = 0;
  const parts = shares.map((share) => {
    const length = total > 0 ? (share.count / total) * ROUND : 0;
    const part = { ...share, length: Math.max(length - (length > 4 ? 2 : 0), 0), offset: -offset };
    offset += length;
    return part;
  });
  return (
    <div className="cqd-totals" onPointerLeave={() => setHovered(null)}>
      <div className="cqd-ring">
        <svg viewBox="0 0 104 104" aria-hidden="true">
          <circle cx="52" cy="52" r={RADIUS} stroke="var(--cqd-line)" />
          {parts.map(({ name, color, length, offset: start }) => (
            <circle key={name} className="cqd-ring-segment" data-on={hovered === name} cx="52" cy="52" r={RADIUS} stroke={color} strokeDasharray={`${length} ${ROUND}`} strokeDashoffset={start} onPointerEnter={() => setHovered(name)} />
          ))}
        </svg>
        <p><b className="cqd-total">{formatMilestoneCount(total)}</b> <span>{say(total === 1 ? 'file' : 'files')}</span></p>
      </div>
      <ul>
        {shares.map(({ name, color, count }) => (
          <li key={name} data-on={hovered === name} onPointerEnter={() => setHovered(name)}>
            <i style={{ background: color }} />
            {name === OTHER.name ? say('other') : name === IMAGES.name ? say('images') : name} <b>{formatMilestoneCount(count)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FileRow({ row, onDownload }: { row: HistoryRow; onDownload: (url: string) => void }) {
  const kind = kindOf(row.ext || /\.([^.]+)$/.exec(row.filename)?.[1]);
  const isSaved = row.status === 'success';
  const isLocked = row.errorCode === 'DRIVE_LOCKED';
  return (
    <li>
      <span className="cqd-tile" style={{ background: kind.color }} aria-hidden="true">{kind.short}</span>
      <span className="cqd-file-name" dir="auto" title={row.filename}>{row.filename}</span>
      <span className="cqd-file-note" data-state={isSaved ? 'saved' : isLocked ? 'locked' : 'failed'}>
        {isSaved && (sizeOf(row.bytes) || say('saved'))}
        {isLocked && <>{say('locked')} · <a href={row.url} target="_blank" rel="noreferrer">{say('open')}</a></>}
        {!isSaved && !isLocked && <>{say('notDownloaded')} · <button type="button" className="cqd-link" aria-label={sayOf('tryAgain', row.filename)} onClick={() => onDownload(row.url)}>{say('tryAgain')}</button></>}
      </span>
      {/* A damaged record can have no date. */}
      <time title={Number.isFinite(row.ts) ? new Date(row.ts).toLocaleString(intlTag()) : undefined}>{Number.isFinite(row.ts) && ago(row.ts)}</time>
      {isSaved && (
        <button type="button" className="cqd-round cqd-again" aria-label={sayOf('downloadAgain', row.filename)} title={say('downloadAgain')} onClick={() => onDownload(row.url)}><Icon name="again" /></button>
      )}
    </li>
  );
}

export function sizeOf(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  return bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
}

/** Intl knows the plurals. Its words are lower case, and here they stand alone. */
const alone = (text: string): string => text.charAt(0).toLocaleUpperCase() + text.slice(1);
const span = (count: number, unit: 'minute' | 'hour' | 'day', unitDisplay: 'short' | 'narrow' | 'long'): string =>
  new Intl.NumberFormat(intlTag(), { style: 'unit', unit, unitDisplay }).format(count);

export function ago(at: number, now = Date.now()): string {
  const near = new Intl.RelativeTimeFormat(intlTag(), { numeric: 'auto' });
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return alone(near.format(0, 'second'));
  if (minutes < 60) return span(minutes, 'minute', 'short');
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (at >= midnight) return span(Math.floor(minutes / 60), 'hour', 'narrow');
  const days = Math.ceil((midnight - at) / 86_400_000);
  if (days === 1) return alone(near.format(-1, 'day'));
  return days < 7 ? span(days, 'day', 'long') : new Date(at).toLocaleDateString(intlTag());
}
