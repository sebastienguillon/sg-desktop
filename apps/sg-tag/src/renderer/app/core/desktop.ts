import { createDesktopToken } from '@sg/ui';
import type { DesktopBridge } from '@shared/desktop-api';

declare global {
  interface Window {
    /** Exposed by the Electron preload script. */
    readonly sgTag?: DesktopBridge;
  }
}

/** Main-process services (folder picker, open/reveal files, worker port) exposed by the preload. */
export const DESKTOP = createDesktopToken('sgTag', 'SG Tag');
