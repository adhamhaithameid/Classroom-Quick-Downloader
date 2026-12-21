// filepath: extension/entrypoints/background/download-engine/route.ts
/**
 * ============================================================================
 * DOWNLOAD ENGINE ROUTE — which engine takes a download ask
 * ============================================================================
 *
 * The background entry asks these helpers whether a click or a bridge
 * request goes to the new engine, and what to answer when it does. Classic
 * stays the default: any doubt (switch on classic, no ask, no engine) means
 * the caller hands the request to the classic path.
 */

import type { DownloadAsk } from '../../../src/contracts/download';
import type { DownloadEngineChoice } from '../../../src/ui/settings/store';
import { composeFailureMessage } from '../../../src/core/acquire/failure-copy';
import type { AskResult } from './engine';

const BLOCKED_FALLBACK = 'Download blocked.';

export interface EngineRoute {
  choice(): Promise<DownloadEngineChoice>;
  /** The started engine, or null where it could not start. */
  ready: Promise<{ engine: { ask(ask: DownloadAsk): Promise<AskResult> } } | null>;
}

/**
 * Classic answers synchronously when the switch is known to be classic, or
 * not read yet and the click did not say new (the content script sends its
 * own read so a click that wakes the worker can still reach the new engine).
 */
export function staysClassic(known: DownloadEngineChoice | null, fromClick: unknown): boolean {
  if (known === 'classic') return true;
  return known === null && fromClick !== 'new';
}

/** Hand the ask to the new engine; null means use the classic path. */
export async function routeToEngine(
  route: EngineRoute,
  makeAsk: () => DownloadAsk | null,
): Promise<{ ask: DownloadAsk; result: AskResult } | null> {
  if ((await route.choice()) !== 'new') return null;
  const ask = makeAsk();
  if (!ask) return null;
  const wiring = await route.ready;
  if (!wiring) return null;
  return { ask, result: await wiring.engine.ask(ask) };
}

/** The content script's reply for an ask the new engine took. */
export function clickReply(ask: DownloadAsk, result: AskResult): Record<string, unknown> {
  if (!result.accepted) {
    return { started: false, userMessage: composeFailureMessage(result.errorCode) || BLOCKED_FALLBACK };
  }
  return { started: true, requestId: ask.requestId, ...(result.joined ? { joined: true } : {}) };
}

/** The bridge outcome for a refused ask, or null when the engine took it. */
export function bridgeRefusal(result: AskResult): { status: 'blocked'; detail: string } | null {
  if (result.accepted) return null;
  return { status: 'blocked', detail: composeFailureMessage(result.errorCode) || BLOCKED_FALLBACK };
}
