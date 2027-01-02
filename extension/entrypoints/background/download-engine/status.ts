// filepath: extension/entrypoints/background/download-engine/status.ts
/**
 * ============================================================================
 * DOWNLOAD ENGINE STATUS — what the worker tells askers and records on settle
 * ============================================================================
 *
 * Pure helpers for wire.ts: they map an engine status to the message each
 * asker hears, and a settled job to the bookkeeping the classic settle does
 * (analytics, history, toolbar flash, recent names, the download counter).
 * wire.ts only carries out what these return, so this file holds the logic
 * and the tests.
 */

import type { DownloadJob, EngineStatus, JobAsker } from '../../../src/contracts/download';
import type { DownloadStatus } from '../types';
import type { HistoryAsk } from '../../../src/history/history-store';
import type { RecordDownloadEventInput } from '../../utils/analytics/types';
import { composeFailureMessage } from '../../../src/core/acquire/failure-copy';

const FAILED_FALLBACK = 'The download failed. Try again.';

export interface TabStatus {
  status: DownloadStatus;
  userMessage?: string;
  errorCode?: string;
  progress?: { received: number; total: number };
}

/** The classic status words for an engine status. */
export function tabStatus(job: DownloadJob, status: EngineStatus): TabStatus {
  switch (status.kind) {
    case 'queued':
      return { status: 'trying', userMessage: 'Waiting in queue…', errorCode: 'QUEUED' };
    case 'trying':
      return status.note === 'account'
        ? { status: 'trying', userMessage: 'Trying your other Google account…', errorCode: 'ACCOUNT_RETRY' }
        : { status: 'trying', userMessage: 'Retrying…', errorCode: 'TRANSIENT_RETRY' };
    case 'progress':
      return { status: 'progress', progress: { received: status.received, total: status.total } };
    case 'done':
      return { status: 'success' };
    case 'cancelled':
      return { status: 'cancelled' };
    case 'failed':
      return {
        status: 'error',
        userMessage: composeFailureMessage(job.errorCode) || FAILED_FALLBACK,
        errorCode: job.errorCode,
      };
  }
}

export type StatusDelivery =
  | { via: 'bridge'; requestId: string; status: TabStatus }
  | {
      via: 'tab';
      tabId: number;
      message: {
        type: 'CQD_DOWNLOAD_STATUS';
        requestId: string;
        status: DownloadStatus;
        errorCode?: string;
        userMessage?: string;
        progress?: { received: number; total: number };
      };
    };

/** Where and what to send for one asker, or null when it hears nothing. */
export function statusDelivery(job: DownloadJob, asker: JobAsker, status: EngineStatus): StatusDelivery | null {
  const mapped = tabStatus(job, status);
  if (asker.via === 'bridge') {
    // The V2 page bus hears only the end of a job.
    if (mapped.status === 'trying' || mapped.status === 'progress') return null;
    return { via: 'bridge', requestId: asker.requestId, status: mapped };
  }
  if (asker.tabId == null) return null;
  return {
    via: 'tab',
    tabId: asker.tabId,
    message: {
      type: 'CQD_DOWNLOAD_STATUS',
      requestId: asker.requestId,
      status: mapped.status,
      errorCode: mapped.errorCode,
      userMessage: mapped.userMessage,
      ...(mapped.progress ? { progress: mapped.progress } : {}),
    },
  };
}

export type SettleOutcome = 'done' | 'failed' | 'cancelled';

export interface SettlePlan {
  event: RecordDownloadEventInput;
  history?: {
    row: {
      requestId: string;
      baseUrl: string;
      originalUrl: string;
      fileMeta: { name?: string; ext: string };
      totalBytes?: number;
      ask?: HistoryAsk;
    };
    status: 'success' | 'failed';
    errorCode?: string;
  };
  notify?: 'success' | 'fail';
  /** Count this completed download. */
  count: boolean;
}

/** The saved file's extension, else the expected one, else unknown. */
export function savedExt(job: DownloadJob): string {
  return job.savedAs?.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase() || job.target.expectedExt || 'unknown';
}

const EVENT_STATUS: Readonly<Record<SettleOutcome, RecordDownloadEventInput['status']>> = {
  done: 'success',
  failed: 'fail',
  cancelled: 'cancelled',
};

/** Everything to record when a job ends, the same as the classic settle. */
export function settlePlan(job: DownloadJob, outcome: SettleOutcome, now: number): SettlePlan {
  const ext = savedExt(job);
  const event: RecordDownloadEventInput = {
    pageType: job.ask.pageType,
    engineMode: job.ask.engineMode,
    strategy: `new-${job.target.source}`,
    type: ext,
    status: EVENT_STATUS[outcome],
    duration_ms: now - job.createdAt,
    bypass_used: false,
    retries: job.retries,
    ...(outcome === 'failed' && job.errorCode ? { error_type: job.errorCode } : {}),
  };
  if (outcome === 'cancelled') return { event, count: false };
  const { name, kind, course, topic, post } = job.ask;
  const said = { name, kind, course, topic, post };
  const done = outcome === 'done';
  return {
    event,
    history: {
      row: {
        requestId: job.ask.requestId,
        baseUrl: job.target.baseUrl,
        originalUrl: job.ask.url,
        fileMeta: { name: job.filename.split('/').pop(), ext },
        totalBytes: job.totalBytes,
        ask: Object.values(said).some(Boolean) ? said : undefined,
      },
      status: done ? 'success' : 'failed',
      errorCode: job.errorCode,
    },
    notify: done ? 'success' : 'fail',
    count: done,
  };
}
