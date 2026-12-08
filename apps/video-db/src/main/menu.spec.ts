import type { BrowserWindow, MenuItem, MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { appMenuTemplate } from './menu';

const electron = vi.hoisted(() => {
  class FakeBrowserWindow {
    factor = 1;
    readonly webContents = {
      getZoomFactor: (): number => this.factor,
      setZoomFactor: (next: number): void => {
        this.factor = next;
      },
      executeJavaScript: vi.fn(() => Promise.resolve()),
    };
    readonly setWindowButtonPosition = vi.fn();
  }
  return { FakeBrowserWindow, buildFromTemplate: vi.fn() };
});

vi.mock('electron', () => ({
  BrowserWindow: electron.FakeBrowserWindow,
  Menu: { buildFromTemplate: electron.buildFromTemplate },
}));

function viewItems(platform: NodeJS.Platform, dev = false): MenuItemConstructorOptions[] {
  const view = appMenuTemplate(platform, { dev }).find((menu) => menu.label === 'View');
  return view?.submenu as MenuItemConstructorOptions[];
}

describe('appMenuTemplate', () => {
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

  it('steps the target window zoom from the menu items', () => {
    const win = new electron.FakeBrowserWindow();
    const click = (label: string): void => {
      const item = viewItems('linux').find((candidate) => candidate.label === label);
      item?.click?.({} as MenuItem, win as unknown as BrowserWindow, {});
    };

    click('Zoom In');
    expect(win.factor).toBe(1.1);
    click('Actual Size');
    expect(win.factor).toBe(1);
    click('Zoom Out');
    expect(win.factor).toBe(0.9);
  });
});
