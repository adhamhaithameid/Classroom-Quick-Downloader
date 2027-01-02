// filepath: extension/src/contracts/download.ts
/**
 * ============================================================================
 * DOWNLOAD ENGINE CONTRACT — the shared vocabulary of the new download engine
 * ============================================================================
 *
 * The new engine ("new" in settings, always on in Engine V4) owns every
 * step from "a button asked for a file" to "the file is on disk". Detection
 * engines (v1/v2/v3) stay as they are; they only produce asks.
 *
 * Layering (ADR-0007):
 *   - core/acquire/{resolve-target,page-sort,job,schedule}.ts and
 *     core/name/final-name.ts are pure and work on these types only;
 *   - adapters/download/** talk to chrome.downloads / storage and implement
 *     the ports below;
 *   - entrypoints/background/download-engine/** is the shell that joins them.
 *
 * Everything here is plain data so a job survives a service-worker restart
 * as-is in storage.
 */

/** Where the bytes come from. */
export type DownloadSource = 'drive' | 'docs' | 'direct';

/** One button press (or one entry of a Download All batch). */
export interface DownloadAsk {
  requestId: string;
  url: string;
  /** Classroom title of the attachment, when the page supplied one. */
  name?: string;
  /** Extension the page knows, without the dot. */
  ext?: string;
  /** File kind token used by templates and by the HTML guard. */
  kind?: string;
  /** Classroom course title, '' when unknown. */
  course?: string;
  /** The post of the file and its topic, when the page shows them. */
  post?: string;
  topic?: string;
  /** The tab that asked, so status reaches the right button. */
  tabId?: number;
  /** Firefox/Zen container of the asking tab (cookies differ per container). */
  cookieStoreId?: string;
  /** How the asker hears back (see JobAsker.via). */
  via?: 'message' | 'bridge';
  /** Use-case context carried into analytics. */
  pageType?: string;
  engineMode?: string;
}

/** Everything the resolver knows about the target before any network. */
export interface ResolvedTarget {
  source: DownloadSource;
  /** Drive file id (drive and docs sources). */
  fileId?: string;
  /** URL with no authuser; the attempt URL adds one per account tried. */
  baseUrl: string;
  /** Extension the endpoint will serve (export format or page-known ext). */
  expectedExt?: string;
  /** Signed-in account index the page was using, if any. */
  startAccount: number | null;
}

/** What a failure page or a failed transfer turned out to be. */
export type FailureKind =
  | 'quota'
  | 'virus-scan'
  | 'sign-in'
  | 'no-access'
  | 'locked'
  | 'not-found'
  | 'network'
  | 'blocked-url'
  | 'browser-refused'
  | 'truncated'
  | 'start-timeout'
  | 'stalled'
  | 'cancelled'
  | 'unknown';

export type JobPhase =
  | 'queued'
  | 'starting'
  | 'running'
  | 'waiting-retry'
  | 'done'
  | 'failed'
  | 'cancelled';

/** One requester waiting on a job (same file asked twice = two askers). */
export interface JobAsker {
  requestId: string;
  tabId?: number;
  /** How the asker hears back: a status message to its tab, or the bridge. */
  via?: 'message' | 'bridge';
}

/** The persisted unit of work. The job store holds these, keyed by id. */
export interface DownloadJob {
  id: string;
  /** Same-file key: Drive file id, or the base URL for direct links. */
  fileKey: string;
  ask: DownloadAsk;
  askers: JobAsker[];
  target: ResolvedTarget;
  /** Final relative path given to the browser before the start. */
  filename: string;
  phase: JobPhase;
  /** Account index used by the current attempt (null = none). */
  account: number | null;
  /** Account indexes already tried for this file. */
  triedAccounts: number[];
  /** Transient retries already done. */
  retries: number;
  downloadId?: number;
  createdAt: number;
  updatedAt: number;
  /** When a waiting retry may start again. */
  retryAt?: number;
  /** When a starting/running job counts as stalled. */
  deadlineAt?: number;
  totalBytes?: number;
  receivedBytes?: number;
  failure?: FailureKind;
  /** Raw code for user-facing copy (core/acquire/failure-copy.ts). */
  errorCode?: string;
  /** One-off URL for the next attempt (Drive's virus-scan confirm link). */
  overrideUrl?: string;
  /** The single browser-refused restart has been used. */
  startRetried?: boolean;
  /** The browser refused the start, maybe because of the name: start again without it. */
  nameRefused?: boolean;
  /**
   * Looking for an account that can open the file, by fetch only. The browser
   * shows no download while this is set.
   */
  probing?: boolean;
  /** Why the first account failed: the one the page was using. */
  firstReason?: FailureKind;
  /** Full path the browser reported on completion. */
  savedAs?: string;
}

/** What a browser adapter needs to start one transfer. */
export interface SaveRequest {
  url: string;
  /** Relative path, already final. Without it the browser picks the name. */
  filename?: string;
  cookieStoreId?: string;
}

/**
 * Why the browser refused a start, in one word of ours. The words of the
 * browser can hold a file name, so they never leave the adapter.
 */
export type RefusalReason = 'NAME' | 'URL' | 'CANCELED' | 'NETWORK' | 'SERVER' | 'FILE' | 'OTHER';

export type SaveStartResult =
  | { ok: true; downloadId: number }
  /** No `why`: the browser gave no id and no error. */
  | { ok: false; reason: 'refused'; why?: RefusalReason }
  | { ok: false; reason: 'timeout' };

/** The item facts the engine reads back after a transfer. */
export interface SavedItemFacts {
  downloadId: number;
  state: 'in_progress' | 'interrupted' | 'complete';
  mime?: string;
  filename?: string;
  totalBytes?: number;
  bytesReceived?: number;
  /** Size on disk (Chromium only). */
  fileSize?: number;
  error?: string;
  canResume?: boolean;
}

/** Feature facts of the running browser, probed once (never from the UA). */
export interface SaveCapabilities {
  /** The browser fires onDeterminingFilename (Chromium family). */
  determiningFilename: boolean;
  /** downloads.download accepts cookieStoreId (Firefox 92+, Zen). */
  containers: boolean;
  /** The browser can continue an interrupted transfer. */
  resume: boolean;
}

/** The port each browser adapter implements. */
export interface SavePort {
  readonly capabilities: SaveCapabilities;
  start(request: SaveRequest): Promise<SaveStartResult>;
  read(downloadId: number): Promise<SavedItemFacts | null>;
  /** Cancel and remove the item and any file it left. */
  discard(downloadId: number): Promise<void>;
  resume(downloadId: number): Promise<boolean>;
  /** Our own download of this URL that began at or after `since`, if any. */
  findStarted?(url: string, since: number): Promise<number | undefined>;
}

/** Status the engine reports to every asker of a job. */
export type EngineStatus =
  | { kind: 'queued' }
  | { kind: 'trying'; note: 'account' | 'retry' }
  | { kind: 'progress'; received: number; total: number }
  | { kind: 'done'; savedAs?: string }
  | { kind: 'failed'; failure: FailureKind }
  | { kind: 'cancelled' };
