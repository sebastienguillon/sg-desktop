import { DOCUMENT, inject, InjectionToken } from '@angular/core';

/**
 * The token of the services the app's preload script exposes on `window[global]`, typed by the
 * app's own declaration of that property:
 *
 * ```ts
 * declare global {
 *   interface Window {
 *     readonly sgTag?: DesktopBridge;
 *   }
 * }
 * export const DESKTOP = createDesktopToken('sgTag', 'SG Tag');
 * ```
 *
 * Injected outside the app's Electron shell, where the property is missing, it throws, but only the
 * first time: once a root factory has failed, Angular reports each later injection of its token as
 * a circular dependency, NG0200.
 */
export function createDesktopToken<K extends keyof Window>(
  global: K,
  appName: string,
): InjectionToken<NonNullable<Window[K]>> {
  return new InjectionToken<NonNullable<Window[K]>>('DesktopBridge', {
    providedIn: 'root',
    factory: () => {
      const bridge = inject(DOCUMENT).defaultView?.[global];
      if (bridge === undefined || bridge === null) {
        throw new Error(
          `${appName} must run inside its Electron shell (window.${String(global)} is missing).`,
        );
      }
      return bridge;
    },
  });
}

/**
 * The message of an error from a desktop bridge call, without the channel name Electron prefixes
 * to errors thrown in the main process.
 */
export function ipcErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
}

/** Label of the action that shows a file in the system's file manager. */
export function revealLabel(platform: string): string {
  switch (platform) {
    case 'darwin':
      return 'Show in Finder';
    case 'win32':
      return 'Show in Explorer';
    default:
      return 'Show in folder';
  }
}
