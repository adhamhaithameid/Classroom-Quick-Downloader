/**
 * What older versions stored for sending: the event queue, its settings and the
 * install id. An update removes all of it. The local counts stay.
 */
import { DOWNLOAD_STATS_KEY, loadDownloadStats, saveDownloadStats } from '../../src/history/download-stats';
import { LICENSE_KEY_STORAGE_KEY } from '../../src/entitlement/config';
import { INSTALL_ID_STORAGE_KEY } from './entitlement';

const OLD_KEYS = ['pending_events', 'cqd_analytics_config_v1', 'cqd_analytics_meta_v1', 'cqd_rate_limit_v1', 'cqd_integrity_v1', 'cqd_queue_migrated_v1'];

export async function removeOldTelemetry(): Promise<void> {
  const raw = await chrome.storage.local.get([DOWNLOAD_STATS_KEY, LICENSE_KEY_STORAGE_KEY, INSTALL_ID_STORAGE_KEY]);
  const oldId = (raw?.[DOWNLOAD_STATS_KEY] as { installId?: unknown } | undefined)?.installId;
  // A license counts its installs by this id: a user with a key keeps it.
  const hasKey = !!raw?.[LICENSE_KEY_STORAGE_KEY];
  if (hasKey && typeof oldId === 'string' && !raw[INSTALL_ID_STORAGE_KEY]) await chrome.storage.local.set({ [INSTALL_ID_STORAGE_KEY]: oldId });
  await chrome.storage.local.remove(hasKey ? OLD_KEYS : [...OLD_KEYS, INSTALL_ID_STORAGE_KEY]);
  // A record is read without its id, so saving it drops the id.
  const { stats, valid } = await loadDownloadStats();
  if (valid && oldId !== undefined) await saveDownloadStats(stats);
  globalThis.indexedDB?.deleteDatabase('cqd_analytics_db_v1');
}
