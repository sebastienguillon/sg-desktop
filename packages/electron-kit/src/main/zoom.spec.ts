import type { BrowserWindow, Input } from 'electron';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { trafficLightPosition } from './chrome';
import type { ZoomCommand } from './zoom';
import { handleZoom, nextZoomFactor, zoom, ZOOM_FACTORS, zoomCommand } from './zoom';

type KeyInput = Pick<Input, 'type' | 'key' | 'code' | 'control' | 'meta' | 'alt'>;

function key(character: string, modifiers: Partial<KeyInput> = {}): KeyInput {
  return {
    type: 'keyDown',
    key: character,
    code: '',
    control: false,
    meta: false,
    alt: false,
    ...modifiers,
  };
}

class FakeWindow {
  factor = 1;
  readonly executeJavaScript = vi.fn((_code: string) => Promise.resolve());
  readonly setWindowButtonPosition = vi.fn();
  readonly webContents = Object.assign(new EventEmitter(), {
    getZoomFactor: (): number => this.factor,
    setZoomFactor: (next: number): void => {
      this.factor = next;
    },
    executeJavaScript: (code: string): Promise<void> => this.executeJavaScript(code),
  });
}

describe('zoomCommand', () => {
  const ctrl = { control: true };

  it('reads the character typed, so that every keyboard layout works', () => {
    const expected: Record<string, ZoomCommand> = {
      '+': 'in',
      '=': 'in',
      '-': 'out',
      '0': 'reset',
    };
    for (const [character, command] of Object.entries(expected)) {
      expect(zoomCommand(key(character, ctrl), 'win32'), character).toBe(command);
      expect(zoomCommand(key(character, ctrl), 'linux'), character).toBe(command);
      expect(zoomCommand(key(character, { meta: true }), 'darwin'), character).toBe(command);
    }
    expect(zoomCommand(key('+', { code: 'NumpadAdd', ...ctrl }), 'win32')).toBe('in');
    expect(zoomCommand(key('-', { code: 'NumpadSubtract', ...ctrl }), 'win32')).toBe('out');
    // AZERTY: - is on the 6 key, and the 0 key types à without Shift.
    expect(zoomCommand(key('-', { code: 'Digit6', ...ctrl }), 'win32')).toBe('out');
    expect(zoomCommand(key('à', { code: 'Digit0', ...ctrl }), 'win32')).toBe('reset');
    expect(zoomCommand(key('à', { code: 'Digit0', meta: true }), 'darwin')).toBe('reset');
    expect(zoomCommand(key('0', { code: 'Numpad0', ...ctrl }), 'win32')).toBe('reset');
    expect(zoomCommand(key('à', { code: 'Digit9', ...ctrl }), 'win32')).toBeNull();
  });

  it('wants ⌘ on macOS and Ctrl elsewhere, never both', () => {
    expect(zoomCommand(key('=', { meta: true }), 'darwin')).toBe('in');
    expect(zoomCommand(key('=', ctrl), 'darwin')).toBeNull();
    expect(zoomCommand(key('=', { meta: true }), 'win32')).toBeNull();
    expect(zoomCommand(key('=', ctrl), 'linux')).toBe('in');
    expect(zoomCommand(key('+', { control: true, meta: true }), 'win32')).toBeNull();
    expect(zoomCommand(key('+', { control: true, meta: true }), 'darwin')).toBeNull();
    expect(
      zoomCommand(key('à', { code: 'Digit0', control: true, meta: true }), 'linux'),
    ).toBeNull();
  });

  it('ignores other keys, key releases, and AltGr, which Windows reports as Ctrl+Alt', () => {
    expect(zoomCommand(key('=', { code: 'Equal' }), 'win32')).toBeNull();
    expect(zoomCommand(key('o', ctrl), 'win32')).toBeNull();
    expect(zoomCommand(key('_', ctrl), 'win32')).toBeNull();
    expect(zoomCommand(key('6', { code: 'Digit6', ...ctrl }), 'win32')).toBeNull();
    expect(zoomCommand(key('-', { ...ctrl, type: 'keyUp' }), 'win32')).toBeNull();
    expect(zoomCommand(key('=', { control: true, alt: true }), 'win32')).toBeNull();
    expect(zoomCommand(key('=', { meta: true, alt: true }), 'darwin')).toBeNull();
  });
});

describe('nextZoomFactor', () => {
  it('moves one step at a time, and stops at either end', () => {
    expect(nextZoomFactor(1, 'in')).toBe(1.1);
    expect(nextZoomFactor(1, 'out')).toBe(0.9);
    expect(nextZoomFactor(1.1, 'reset')).toBe(1);
    expect(nextZoomFactor(ZOOM_FACTORS[0], 'out')).toBe(ZOOM_FACTORS[0]);
    expect(nextZoomFactor(3, 'in')).toBe(3);
  });

  it('takes inexact factors read back, and factors between steps, to the next step', () => {
    expect(nextZoomFactor(0.6700001, 'in')).toBe(0.75);
    expect(nextZoomFactor(0.6699999, 'out')).toBe(0.5);
    expect(nextZoomFactor(1.2, 'in')).toBe(1.25);
    expect(nextZoomFactor(1.2, 'out')).toBe(1.1);
  });
});

describe('zoom', () => {
  it('steps in and out within the limits and resets to 100%', () => {
    const win = new FakeWindow();
    win.factor = 3;
    zoom(win as unknown as BrowserWindow, 'in', 'win32');
    expect(win.factor).toBe(3);
    zoom(win as unknown as BrowserWindow, 'out', 'win32');
    expect(win.factor).toBe(2.5);
    zoom(win as unknown as BrowserWindow, 'reset', 'win32');
    expect(win.factor).toBe(1);
    expect(win.setWindowButtonPosition).not.toHaveBeenCalled();
    expect(win.executeJavaScript).not.toHaveBeenCalled();
  });

  it('fits the traffic lights and --zoom CSS property on macOS only', async () => {
    const win = new FakeWindow();
    win.executeJavaScript.mockRejectedValueOnce(new Error('Frame gone'));

    zoom(win as unknown as BrowserWindow, 'in', 'darwin');
    expect(win.factor).toBe(1.1);
    expect(win.setWindowButtonPosition).toHaveBeenCalledExactlyOnceWith(trafficLightPosition(1.1));
    expect(win.executeJavaScript).toHaveBeenCalledExactlyOnceWith(
      "document.documentElement.style.setProperty('--zoom', '1.1')",
    );
    // Swallows rejected executeJavaScript promises without throwing.
    await Promise.resolve();
  });
});

describe('handleZoom', () => {
  it('zooms on keyboard shortcuts and keeps the menu and page from seeing them', () => {
    const win = new FakeWindow();
    handleZoom(win as unknown as BrowserWindow, 'win32');

    const press = (input: KeyInput): boolean => {
      const preventDefault = vi.fn();
      win.webContents.emit('before-input-event', { preventDefault }, input);
      return preventDefault.mock.calls.length > 0;
    };

    expect(press(key('+', { control: true }))).toBe(true);
    expect(win.factor).toBe(1.1);
    expect(press(key('-', { control: true }))).toBe(true);
    expect(press(key('-', { control: true }))).toBe(true);
    expect(win.factor).toBe(0.9);
    expect(press(key('0', { control: true }))).toBe(true);
    expect(win.factor).toBe(1);

    expect(press(key('o', { control: true }))).toBe(false);
    expect(press(key('-'))).toBe(false);
    expect(win.factor).toBe(1);
  });

  it('zooms on Ctrl + wheel', () => {
    const win = new FakeWindow();
    handleZoom(win as unknown as BrowserWindow, 'linux');

    win.webContents.emit('zoom-changed', {}, 'in');
    win.webContents.emit('zoom-changed', {}, 'in');
    win.webContents.emit('zoom-changed', {}, 'out');
    expect(win.factor).toBe(1.1);
  });

  it('fits the macOS title bar on dom-ready with the remembered zoom factor', () => {
    const mac = new FakeWindow();
    mac.factor = 1.5;
    handleZoom(mac as unknown as BrowserWindow, 'darwin');
    mac.webContents.emit('dom-ready');
    expect(mac.setWindowButtonPosition).toHaveBeenCalledExactlyOnceWith(trafficLightPosition(1.5));
    expect(mac.executeJavaScript).toHaveBeenCalledExactlyOnceWith(
      "document.documentElement.style.setProperty('--zoom', '1.5')",
    );

    const win = new FakeWindow();
    win.factor = 1.5;
    handleZoom(win as unknown as BrowserWindow, 'win32');
    win.webContents.emit('dom-ready');
    expect(win.setWindowButtonPosition).not.toHaveBeenCalled();
    expect(win.executeJavaScript).not.toHaveBeenCalled();
  });
});
