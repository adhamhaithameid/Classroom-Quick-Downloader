import { useEffect, useState } from 'react';
import { accessApi, missingAccess } from '../../src/permissions/missing';

/** What is not allowed now, and the question that gets it back. */
export function useAccess(): [missing: string[], allow: () => Promise<string[]>] {
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    const read = (): void => void missingAccess().then(setMissing);
    read();
    const events = accessApi()?.permissions;
    events?.onAdded?.addListener(read);
    events?.onRemoved?.addListener(read);
    return () => {
      events?.onAdded?.removeListener?.(read);
      events?.onRemoved?.removeListener?.(read);
    };
  }, []);
  // The browser asks only inside the click: no wait before request().
  const allow = (): Promise<string[]> =>
    Promise.resolve(accessApi()?.permissions?.request?.({ origins: missing }))
      .catch(() => false)
      .then(() => missingAccess())
      .then((left) => {
        setMissing(left);
        return left;
      });
  return [missing, allow];
}
