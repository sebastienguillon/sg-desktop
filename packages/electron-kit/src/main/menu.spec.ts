import type { BrowserWindow, Menu, MenuItem, MenuItemConstructorOptions } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { trafficLightPosition } from './chrome';
import { appMenuTemplate, setAppMenu } from './menu';
import { ZOOM_FACTORS } from './zoom';

const electron = vi.hoisted(() => {
  class FakeBrowserWindow {
    factor = 1;
    readonly executeJavaScript = vi.fn(() => Promise.resolve());
    readonly setWindowButtonPosition = vi.fn();
    readonly webContents = {
      getZoomFactor: (): number => this.factor,
      setZoomFactor: (next: number): void => {
        this.factor = next;
      },
      executeJavaScript: (): Promise<void> => this.executeJavaScript(),
    };
  }
  const builtMenu = {} as Menu;
  return {
    FakeBrowserWindow,
    builtMenu,
    app: {
      name: 'Example App',
      quit: vi.fn(),
    },
    buildFromTemplate: vi.fn(() => builtMenu),
    setApplicationMenu: vi.fn(),
  };
});

vi.mock('electron', () => ({
  app: electron.app,
  BrowserWindow: electron.FakeBrowserWindow,
  Menu: {
    buildFromTemplate: electron.buildFromTemplate,
    setApplicationMenu: electron.setApplicationMenu,
  },
}));

/** The View menu's items. */
function viewItems(platform: NodeJS.Platform, dev = false): MenuItemConstructorOptions[] {
  const view = appMenuTemplate(platform, { dev }).find((menu) => menu.label === 'View');
  return view?.submenu as MenuItemConstructorOptions[];
}

/** Flattens every menu and submenu item in a template for invariant checks. */
function allItems(items: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  const flat: MenuItemConstructorOptions[] = [];
  for (const item of items) {
    flat.push(item);
    if (Array.isArray(item.submenu)) {
      flat.push(...allItems(item.submenu));
    }
  }
  return flat;
}

describe('appMenuTemplate', () => {
  beforeEach(() => {
    electron.app.name = 'Example App';
    vi.clearAllMocks();
  });

  it('omits reload and developer tools in production and includes the app menu on macOS only', () => {
    const names = (platform: NodeJS.Platform): (string | undefined)[] =>
      appMenuTemplate(platform).map((menu) => menu.role ?? menu.label);
    expect(names('darwin')).toEqual(['Example App', 'fileMenu', 'editMenu', 'View', 'windowMenu']);
    expect(names('win32')).toEqual(['File', 'editMenu', 'View', 'windowMenu']);
    expect(names('linux')).toEqual(['File', 'editMenu', 'View', 'windowMenu']);

    expect(viewItems('linux').map((item) => item.role ?? item.label ?? item.type)).toEqual([
      'Actual Size',
      'Zoom In',
      'Zoom Out',
      'separator',
      'togglefullscreen',
    ]);
  });

  it('never registers a quit role or Ctrl+Q/⌘Q accelerator on any platform', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      for (const dev of [false, true]) {
        const items = allItems(appMenuTemplate(platform, { dev }));
        expect(
          items.some(
            (item) =>
              item.role === 'appMenu' ||
              item.role === 'quit' ||
              (platform !== 'darwin' && item.role === 'fileMenu'),
          ),
        ).toBe(false);
        expect(
          items.some((item) => item.accelerator !== undefined && /\+q$/i.test(item.accelerator)),
        ).toBe(false);
      }
    }
  });

  it('keeps Quit/Exit clickable without a keyboard shortcut on every platform', () => {
    const macApp = appMenuTemplate('darwin')[0];
    const macItems = macApp?.submenu as MenuItemConstructorOptions[];
    expect(macItems.map((item) => item.role ?? item.label ?? item.type)).toEqual([
      'about',
      'separator',
      'services',
      'separator',
      'hide',
      'hideOthers',
      'unhide',
      'separator',
      'Quit Example App',
    ]);
    const macQuit = macItems.at(-1);
    expect(macQuit?.role).toBeUndefined();
    expect(macQuit?.accelerator).toBeUndefined();
    macQuit?.click?.({} as MenuItem, undefined, {});
    expect(electron.app.quit).toHaveBeenCalledTimes(1);

    const customMac = appMenuTemplate('darwin', { appName: 'SG Tag' })[0];
    expect(customMac?.label).toBe('SG Tag');
    expect((customMac?.submenu as MenuItemConstructorOptions[]).at(-1)?.label).toBe('Quit SG Tag');

    const unnamedMac = appMenuTemplate('darwin', { appName: '' })[0];
    expect((unnamedMac?.submenu as MenuItemConstructorOptions[]).at(-1)?.label).toBe('Quit');

    const winFile = appMenuTemplate('win32').find((menu) => menu.label === 'File');
    const winExit = (winFile?.submenu as MenuItemConstructorOptions[])[0];
    expect(winExit?.label).toBe('Exit');
    expect(winExit?.role).toBeUndefined();
    expect(winExit?.accelerator).toBeUndefined();
    winExit?.click?.({} as MenuItem, undefined, {});
    expect(electron.app.quit).toHaveBeenCalledTimes(2);

    const linuxFile = appMenuTemplate('linux').find((menu) => menu.label === 'File');
    const linuxQuit = (linuxFile?.submenu as MenuItemConstructorOptions[])[0];
    expect(linuxQuit?.label).toBe('Quit');
    expect(linuxQuit?.role).toBeUndefined();
    expect(linuxQuit?.accelerator).toBeUndefined();
    linuxQuit?.click?.({} as MenuItem, undefined, {});
    expect(electron.app.quit).toHaveBeenCalledTimes(3);
  });

  it('includes reload and developer tools when dev is true', () => {
    expect(viewItems('linux', true).map((item) => item.role ?? item.label ?? item.type)).toEqual([
      'reload',
      'forceReload',
      'toggleDevTools',
      'separator',
      'Actual Size',
      'Zoom In',
      'Zoom Out',
      'separator',
      'togglefullscreen',
    ]);
  });

  it('shows display accelerators on zoom items without registering them', () => {
    const zoomItems = viewItems('linux').filter(
      (item) =>
        item.label === 'Actual Size' || item.label === 'Zoom In' || item.label === 'Zoom Out',
    );
    expect(
      zoomItems.map((item) => ({
        label: item.label,
        accelerator: item.accelerator,
        registerAccelerator: item.registerAccelerator,
      })),
    ).toEqual([
      { label: 'Actual Size', accelerator: 'CommandOrControl+0', registerAccelerator: false },
      { label: 'Zoom In', accelerator: 'CommandOrControl+Plus', registerAccelerator: false },
      { label: 'Zoom Out', accelerator: 'CommandOrControl+-', registerAccelerator: false },
    ]);
  });

  it('steps the target window zoom within limits and ignores clicks with no BrowserWindow', () => {
    const win = new electron.FakeBrowserWindow();
    const click = (label: string, target: unknown): void => {
      const item = viewItems('linux').find((candidate) => candidate.label === label);
      item?.click?.({} as MenuItem, target as BrowserWindow | undefined, {});
    };

    click('Zoom In', win);
    expect(win.factor).toBe(1.1);
    for (let step = 0; step < 30; step++) {
      click('Zoom In', win);
    }
    expect(win.factor).toBe(ZOOM_FACTORS.at(-1));

    click('Actual Size', win);
    expect(win.factor).toBe(1);

    for (let step = 0; step < 30; step++) {
      click('Zoom Out', win);
    }
    expect(win.factor).toBe(ZOOM_FACTORS[0]);

    click('Zoom In', undefined);
    click('Zoom In', {});
    expect(win.factor).toBe(ZOOM_FACTORS[0]);
  });

  it('fits the macOS title bar when zooming from the menu', () => {
    const win = new electron.FakeBrowserWindow();
    const item = viewItems('darwin').find((candidate) => candidate.label === 'Zoom In');
    item?.click?.({} as MenuItem, win as unknown as BrowserWindow, {});

    expect(win.factor).toBe(1.1);
    expect(win.setWindowButtonPosition).toHaveBeenCalledExactlyOnceWith(trafficLightPosition(1.1));
    expect(win.executeJavaScript).toHaveBeenCalledOnce();
  });
});

describe('setAppMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('builds the menu template and sets it as the application menu', () => {
    setAppMenu({ dev: true });

    expect(electron.buildFromTemplate).toHaveBeenCalledOnce();
    const calls = electron.buildFromTemplate.mock.calls as unknown as [
      MenuItemConstructorOptions[],
    ][];
    const template = calls[0]?.[0];
    const view = template?.find((menu) => menu.label === 'View');
    const items = view?.submenu as MenuItemConstructorOptions[];
    expect(items.some((item) => item.role === 'toggleDevTools')).toBe(true);
    expect(electron.setApplicationMenu).toHaveBeenCalledExactlyOnceWith(electron.builtMenu);
  });
});
