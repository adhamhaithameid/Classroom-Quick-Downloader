// filepath: extension/entrypoints/popup/support-report.ts
/** The report that a user copies into a support request. No file names, no classes, and nothing is sent. */
import { buildDiagnostics, type DiagnosticsReport } from '../../src/diagnostics/build';
import { PROBLEM_LOG_KEY, type LoggedProblem } from '../../src/problems/problem';
import { BOOLEAN_SETTINGS_KEYS, loadSettings } from '../../src/ui/settings/store';
import { readMode } from '../../src/v2/orchestrator/mode-controller';
import type { QueueView } from '../../src/ui/popup/queue-port';
import type { HistoryRow } from './History';
import { ask } from './hooks';

const answerOf = <T>(message: object): Promise<T | undefined> => new Promise((resolve) => ask<T>(message, resolve));

export async function supportReport(): Promise<DiagnosticsReport> {
  const [settings, queue, history, log, engineMode] = await Promise.all([
    loadSettings(),
    answerOf<QueueView>({ type: 'CQD_QUEUE_SNAPSHOT' }),
    answerOf<{ rows?: HistoryRow[] }>({ type: 'CQD_HISTORY_GET', query: '' }),
    chrome.storage.local.get(PROBLEM_LOG_KEY),
    readMode(),
  ]);
  const queued = queue?.rows ?? [];
  const rows = history?.rows ?? [];
  const failures = new Map<string, number>();
  for (const { status, errorCode = 'UNKNOWN' } of rows) if (status === 'failed') failures.set(errorCode, (failures.get(errorCode) ?? 0) + 1);
  return buildDiagnostics({
    extensionVersion: chrome.runtime.getManifest().version,
    userAgent: navigator.userAgent,
    locale: chrome.i18n?.getUILanguage?.() ?? navigator.language,
    engineMode,
    flags: Object.fromEntries(BOOLEAN_SETTINGS_KEYS.map((key) => [key, settings[key]])),
    queue: { active: queued.filter((row) => !row.queued).length, queued: queued.filter((row) => row.queued).length, paused: !!queue?.paused },
    historyTotal: rows.length,
    failureDigest: [...failures].map(([code, count]) => ({ code, count })),
    problems: (log?.[PROBLEM_LOG_KEY] as { recent?: LoggedProblem[] } | undefined)?.recent ?? [],
  });
}
