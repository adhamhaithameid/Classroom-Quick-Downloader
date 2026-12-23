// filepath: extension/src/engines/auto/page-fallback.ts
/**
 * PAGE FALLBACK: tells every content script of this tab that Auto left V4 for
 * Legacy on this page. The scripts share one isolated-world window, so the
 * state lives there. It is never stored: a reload starts with V4 again.
 */

interface FallbackHost {
  __cqdPageFallback?: { active: boolean; listeners: Set<() => void> };
}

function state() {
  return ((window as unknown as FallbackHost).__cqdPageFallback ??= { active: false, listeners: new Set() });
}

export function isPageOnFallback(): boolean {
  return state().active;
}

export function setPageFallback(active: boolean): void {
  const current = state();
  if (current.active === active) return;
  current.active = active;
  for (const listener of [...current.listeners]) listener();
}

export function onPageFallbackChange(listener: () => void): () => void {
  state().listeners.add(listener);
  return () => state().listeners.delete(listener);
}
