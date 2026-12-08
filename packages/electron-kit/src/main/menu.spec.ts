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
    buildFromTemplate: vi.fn(() => builtMenu),
    setApplicationMenu: vi.fn(),
  };
});

vi.mock('electron', () => ({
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

describe('appMenuTemplate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('omits reload and developer tools in production and includes appMenu on macOS only', () => {
    const roles = (platform: NodeJS.Platform): (string | undefined)[] =>
      appMenuTemplate(platform).map((menu) => menu.role ?? menu.label);
    expect(roles('darwin')).toEqual(['appMenu', 'fileMenu', 'editMenu', 'View', 'windowMenu']);
    expect(roles('win32')).toEqual(['fileMenu', 'editMenu', 'View', 'windowMenu']);

    expect(viewItems('linux').map((item) => item.role ?? item.label ?? item.type)).toEqual([
      'Actual Size',
      'Zoom In',
      'Zoom Out',
      'separator',
      'togglefullscreen',
    ]);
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
