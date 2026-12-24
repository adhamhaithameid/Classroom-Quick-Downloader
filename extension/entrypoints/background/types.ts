// filepath: extension/entrypoints/background/types.ts
/**
 * Type definitions for the background script download management.
 * Separated for cleaner imports and maintenance.
 */

/**
 * File metadata received from content script.
 */
export type FileMetaMsg = {
  name?: string;
  ext?: string;
  kind?: string;
  /** 0h4d.3.1: Classroom course title for naming templates ('' when unknown). */
  courseTitle?: string;
};

/**
 * Download status codes sent to content script.
 */
export type DownloadStatus =
  | 'complete'
  | 'interrupted'
  | 'blocked_html'
  | 'error'
  | 'success'
  | 'trying'
  | 'progress'
  | 'cancelled';

/**
 * Represents a download in progress with all tracking state.
 */
export type PendingDownload = {
  /** Unique ID for this download request */
  requestId: string;
  /** Timestamp when download was initiated (request arrival, queue wait included) */
  startTime: number;
  /**
   * Last sign of transfer activity: bind, a browser delta, or growing bytes
   * seen by the progress poll (plan R2/R3). The orphan sweep measures
   * silence from here, never total lifetime.
   */
  lastActivityAt?: number;

  /** Original URL from content script */
  originalUrl: string;
  /** Normalized base URL (authuser stripped) */
  baseUrl: string;
  /** Whether this is a Google Drive file */
  isDrive: boolean;

  /** File metadata from content script */
  fileMeta?: FileMetaMsg;
  /** Use-case context (1ef6.1): Classroom view kind at request time. */
  pageType?: string;
  /** Use-case context (1ef6.1): engine mode the requester ran. */
  engineMode?: string;
  /** Final extension detected from actual download */
  finalExtension?: string;

  /** Tab ID that initiated the download */
  tabId?: number;

  /** Declared total size (browser item) — 1.5 verification + 1.2 progress */
  totalBytes?: number;

  /** List of authuser values already attempted */
  attemptedAuthUsers: number[];
  /** Current authuser being tried */
  currentAuthUser?: number;
  /** Initial authuser from original URL */
  initialAuthUser?: number;
  /** Browser download ID once started */
  currentDownloadId?: number;

  /** Whether an HTML (interstitial/error) response was intercepted */
  htmlSeen?: boolean;
  /** Transient interrupts already retried (policy-bounded, 0h4d.1.3) */
  retryCount?: number;
  /** Times a worker restart put this request back in the queue. */
  requeues?: number;
  /** Browser start failures already retried (bounded to one) */
  startRetried?: boolean;
  /** S2: the start callback never fired within DOWNLOAD_START_TIMEOUT_MS; the
   * flow settled without a download id and any late callback kills the stray */
  startTimedOut?: boolean;
  /** Whether success status was already sent */
  finalized?: boolean;
  /** Whether user cancelled this download */
  isCancelled?: boolean;
  /**
   * R8: other buttons that asked for the same Drive file while this one was in
   * flight. They get this request's statuses under their own request id, so
   * the same file linked in two posts settles both buttons with one transfer.
   */
  followers?: Array<{ requestId: string; tabId?: number }>;
};
