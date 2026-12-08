import { createDesktopToken } from '@sg/ui';
import type { DesktopBridge } from '@shared/desktop-api';
import { BRIDGE_NAME, PRODUCT_NAME } from '@shared/product';

declare global {
  interface Window {
    /** Exposed by the Electron preload script. */
    readonly [BRIDGE_NAME]?: DesktopBridge;
  }
}

/** Main-process services (folder picker, open/reveal files, worker port) exposed by the preload. */
export const DESKTOP = createDesktopToken(BRIDGE_NAME, PRODUCT_NAME);
