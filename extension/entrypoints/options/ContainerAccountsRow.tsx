// filepath: extension/entrypoints/options/ContainerAccountsRow.tsx
/**
 * "Use Firefox container accounts" (issue #1005). The new download engine
 * sends a container tab's cookieStoreId with each download, so the right
 * Google account answers. That needs the optional `cookies` permission, and
 * Firefox only grants an optional permission from a user gesture: the switch
 * click calls permissions.request directly, before any await.
 *
 * The background re-reads the permission on permissions.onAdded/onRemoved
 * (download-engine/wire.ts), so no worker restart is needed after a grant.
 */
import { useEffect, useState } from 'react';
import { popupMessage } from '../popup/i18n';

const COOKIES = { permissions: ['cookies'] };

type PermissionsApi = {
  contains(p: typeof COOKIES, cb: (granted: boolean) => void): void;
  request(p: typeof COOKIES, cb: (granted: boolean) => void): void;
  remove(p: typeof COOKIES, cb: (removed: boolean) => void): void;
  onAdded?: { addListener(l: () => void): void; removeListener(l: () => void): void };
  onRemoved?: { addListener(l: () => void): void; removeListener(l: () => void): void };
};

function permissionsApi(): PermissionsApi | undefined {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (globalThis as any).chrome?.permissions as PermissionsApi | undefined;
}

function call(method: 'contains' | 'request' | 'remove'): Promise<boolean> {
  return new Promise((resolve) => {
    const api = permissionsApi();
    if (!api?.[method]) {
      resolve(false);
      return;
    }
    try {
      api[method](COOKIES, (result) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        void (globalThis as any).chrome?.runtime?.lastError;
        resolve(!!result);
      });
    } catch {
      resolve(false);
    }
  });
}

export function ContainerAccountsRow() {
  const [granted, setGranted] = useState(false);

  useEffect(() => {
    let alive = true;
    const refresh = (): void => {
      void call('contains').then((value) => {
        if (alive) setGranted(value);
      });
    };
    refresh();
    const api = permissionsApi();
    api?.onAdded?.addListener(refresh);
    api?.onRemoved?.addListener(refresh);
    return () => {
      alive = false;
      api?.onAdded?.removeListener(refresh);
      api?.onRemoved?.removeListener(refresh);
    };
  }, []);

  const label = popupMessage('popupUseContainers');
  const flip = (): void => {
    // The request must start inside the click: no await before it.
    void (granted ? call('remove') : call('request')).then(() => call('contains')).then(setGranted);
  };

  return (
    <div className="cqd-options-row">
      <div className="cqd-options-row-text">
        <span className="cqd-options-label">{label}</span>
        <span className="cqd-options-description">{popupMessage('popupUseContainersDescription')}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={granted}
        aria-label={label}
        className={`cqd-options-toggle ${granted ? 'on' : 'off'}`}
        onClick={flip}
      >
        <span className="cqd-options-knob" />
      </button>
    </div>
  );
}
