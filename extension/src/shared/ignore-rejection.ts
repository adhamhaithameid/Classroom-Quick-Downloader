/**
 * MV3 `chrome.*` calls return a Promise when no callback is passed. A
 * try/catch around such a call does not catch the rejection (for example
 * "No tab with id" after the tab closed), so it surfaces as an unhandled
 * rejection in the service worker or the popup. Pass the call's return
 * value here when the caller has nothing to do on failure.
 *
 * Accepts `unknown` because test doubles and older browsers return
 * `undefined` instead of a Promise.
 */
export function ignoreRejection(value: unknown): void {
  if (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<unknown>).then === 'function'
  ) {
    (value as PromiseLike<unknown>).then(undefined, () => undefined);
  }
}
