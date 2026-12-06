import { DOCUMENT, inject, InjectionToken } from '@angular/core';
import type { DesktopBridge } from '@shared/desktop-api';
import { BRIDGE_NAME, PRODUCT_NAME } from '@shared/product';

declare global {
  interface Window {
    /** Exposed by the Electron preload script. */
    readonly [BRIDGE_NAME]?: DesktopBridge;
  }
}

/** Main-process services (folder picker, open/reveal files, worker port) exposed by the preload. */
export const DESKTOP = new InjectionToken<DesktopBridge>('DesktopBridge', {
  providedIn: 'root',
  factory: () => {
    const bridge = inject(DOCUMENT).defaultView?.[BRIDGE_NAME];
    if (!bridge) {
      throw new Error(
        `${PRODUCT_NAME} must run inside its Electron shell (the bridge is missing).`,
      );
    }
    return bridge;
  },
});

/**
 * The message of an error from a `DesktopBridge` call, without the channel name Electron prefixes
 * to errors thrown in the main process.
 */
export function ipcErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
}
