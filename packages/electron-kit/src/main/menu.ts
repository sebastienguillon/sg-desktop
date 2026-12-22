import type { MenuItemConstructorOptions } from 'electron';
import { app, BrowserWindow, Menu } from 'electron';
import type { ZoomCommand } from './zoom';
import { zoom } from './zoom';

export interface AppMenuOptions {
  /** Include reload and developer tools items; omitted in packaged production builds. */
  readonly dev?: boolean;
  /** Application name for the macOS app menu and its Quit item; defaults to `app.name`. */
  readonly appName?: string;
}

/**
 * Electron's default menu, with zoom items that step like the zoom shortcuts and without a
 * keyboard shortcut on Quit/Exit (neither Ctrl+Q nor ⌘Q quits the app). The zoom shortcuts are
 * handled by `handleZoom`, on any keyboard layout; the accelerators here are for display only.
 * Development items (reload, force reload, DevTools) are included only when `dev` is true.
 */
export function appMenuTemplate(
  platform: NodeJS.Platform,
  { dev = false, appName }: AppMenuOptions = {},
): MenuItemConstructorOptions[] {
  const quitItem = (label: string): MenuItemConstructorOptions => ({
    label,
    click: () => {
      app.quit();
    },
  });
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
  const macAppMenu = (): MenuItemConstructorOptions => {
    const name = appName ?? app.name;
    return {
      label: name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        quitItem(name === '' ? 'Quit' : `Quit ${name}`),
      ],
    };
  };
  const fileMenu: MenuItemConstructorOptions =
    platform === 'darwin'
      ? { role: 'fileMenu' }
      : {
          label: 'File',
          submenu: [quitItem(platform === 'win32' ? 'Exit' : 'Quit')],
        };
  return [
    ...(platform === 'darwin' ? [macAppMenu()] : []),
    fileMenu,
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
