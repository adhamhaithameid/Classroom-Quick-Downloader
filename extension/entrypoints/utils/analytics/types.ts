/**
 * Analytics type definitions.
 */

/** What the local counts read of one ended download. */
export interface AnalyticsEvent {
  status: 'success' | 'fail' | 'cancelled';
  file_type: string;
  duration_ms: number;
  bypass_used: boolean;
  error_type?: string;
  language: string;
}

export interface LocalStats {
  total: number;
  byType: Record<string, number>;
  success?: number;
  fail?: number;
  cancelled?: number;
  attempts?: number;
  bySpeed?: {
    fast: number;
    medium: number;
    slow: number;
  };
  bypassCount?: number;
  failByErrorType?: Record<string, number>;
  byLanguage?: Record<string, number>;
  lastUpdated?: number;
}

export type DownloadSource = 'single' | 'download_all' | 'keyboard';

export interface RecordDownloadEventInput {
  type: string;
  status: 'success' | 'fail' | 'cancelled';
  source?: DownloadSource;
  duration_ms?: number;
  bypass_used?: boolean;
  error_type?: string;
  /** Use-case context (1ef6.1): view kind at request time. */
  pageType?: string;
  /** Use-case context (1ef6.1): engine mode backing the download. */
  engineMode?: string;
  /** Use-case context (1ef6.1): acquisition strategy used. */
  strategy?: string;
  /** Download-level retry count at settle (0 = first attempt). */
  retries?: number;
}
