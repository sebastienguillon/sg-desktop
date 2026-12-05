import { createDesktopToken } from '@sg/ui';
import type { DesktopBridge } from '@shared/desktop-api';

declare global {
  interface Window {
    /** Exposed by the Electron preload script. */
    readonly videoTool?: DesktopBridge;
  }
}

/** Main-process services (video list, audio list, settings, dialogs) exposed by the preload. */
export const DESKTOP = createDesktopToken('videoTool', 'Video Tool');
