import type { MenuItemConstructorOptions } from 'electron';
import { BrowserWindow, Menu } from 'electron';
import type { ZoomCommand } from './zoom';
import { zoom } from './zoom';

export interface AppMenuOptions {
  /** Include reload and developer tools items; omitted in packaged production builds. */
  readonly dev?: boolean;
}

/**
 * Electron's default menu, with zoom items that step like the zoom shortcuts. The shortcuts are
 * handled by `handleZoom`, on any keyboard layout; the accelerators here are for display only.
 * Development items (reload, force reload, DevTools) are included only when `dev` is true.
 */
export function appMenuTemplate(
  platform: NodeJS.Platform,
  { dev = false }: AppMenuOptions = {},
): MenuItemConstructorOptions[] {
  const zoomItem = (
    label: string,
    accelerator: string,
    command: ZoomCommand,
  ): MenuItemConstructorOptions => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: (_item, window) => {
      if (window instanceof BrowserWindow) {
        zoom(window, command, platform);
      }
    },
  });
  return [
    ...(platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...(dev
          ? [
              { role: 'reload' } as const,
              { role: 'forceReload' } as const,
              { role: 'toggleDevTools' } as const,
              { type: 'separator' } as const,
            ]
          : []),
        zoomItem('Actual Size', 'CommandOrControl+0', 'reset'),
        zoomItem('Zoom In', 'CommandOrControl+Plus', 'in'),
        zoomItem('Zoom Out', 'CommandOrControl+-', 'out'),
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
}

/** Builds and installs the application menu. Must run once the app is ready, before windows open. */
export function setAppMenu(options: AppMenuOptions = {}): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(process.platform, options)));
}
