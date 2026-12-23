// filepath: extension/src/engines/v4/engine-v4.ts
/**
 * ENGINE V4: the one engine, for Chrome, Edge, Brave, Firefox, Zen and every
 * other Chromium or Gecko browser (not Safari).
 *
 * It joins the parts that already worked, and adds what each one lacked:
 *
 *   page       EngineV2 with resilient discovery (src/detect/structure): files
 *              are read from their Drive and Docs links, and posts are found by
 *              their shape when Google's own marker is gone.
 *   API        EngineV3's Classroom API assist, only where the browser can sign
 *              in and the user agreed. It can add to the page result, never
 *              take away, and without it nothing changes.
 *   download   the new download engine (engine-profile: save 'new').
 */

import { EngineV2 } from '../v2/engine-v2';
import { EngineV3 } from '../v3/engine-v3';
import { isApiConfigured } from '../v3/api/config';

/** The API assist needs a browser that can sign in, and the user's consent. */
async function apiAllowed(): Promise<boolean> {
  if (!isApiConfigured()) return false;
  try {
    const stored = await chrome.storage.local.get('apiBetaConfirmed');
    return stored?.apiBetaConfirmed === true;
  } catch {
    return false;
  }
}

export class EngineV4 extends EngineV3 {
  override readonly name: string = 'engine-v4';
  override readonly version: string = '4.0.0';

  constructor(allowApi: () => Promise<boolean> = apiAllowed) {
    super(new EngineV2({ resilient: true }), allowApi);
  }
}
