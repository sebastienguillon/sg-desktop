import type { BrowserWindow, Rectangle } from 'electron';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WindowSize, WindowState } from './window-bounds';
import {
  readWindowState,
  resolveWindowState,
  trackWindowState,
  WINDOW_STATE_FILE,
  writeWindowStateSync,
} from './window-bounds';

const PRIMARY: Rectangle = { x: 0, y: 0, width: 1920, height: 1040 };
const LEFT_MONITOR: Rectangle = { x: -1920, y: 0, width: 1920, height: 1080 };
const SMALL_SCREEN: Rectangle = { x: 0, y: 25, width: 1280, height: 695 };
const DEFAULTS: WindowSize = { width: 1440, height: 900, minWidth: 720, minHeight: 480 };

describe('resolveWindowState', () => {
  it('centers the default size on first launch and caps it to the primary work area', () => {
    expect(resolveWindowState(null, DEFAULTS, [PRIMARY], PRIMARY)).toEqual({
      width: 1440,
      height: 900,
      maximized: false,
    });
    expect(resolveWindowState(null, DEFAULTS, [SMALL_SCREEN], SMALL_SCREEN)).toEqual({
      width: 1280,
      height: 695,
      maximized: false,
    });
  });

  it('preserves saved bounds verbatim when they fit inside their display work area', () => {
    const saved: WindowState = {
      bounds: { x: 120, y: 80, width: 1200, height: 760 },
      maximized: false,
    };
    expect(resolveWindowState(saved, DEFAULTS, [PRIMARY], PRIMARY)).toEqual({
      x: 120,
      y: 80,
      width: 1200,
      height: 760,
      maximized: false,
    });
  });

  it('keeps a window on a secondary monitor with negative coordinates', () => {
    const saved: WindowState = {
      bounds: { x: -1600, y: 100, width: 1100, height: 700 },
      maximized: true,
    };
    expect(resolveWindowState(saved, DEFAULTS, [PRIMARY, LEFT_MONITOR], PRIMARY)).toEqual({
      x: -1600,
      y: 100,
      width: 1100,
      height: 700,
      maximized: true,
    });
  });

  it('moves a window from a disconnected monitor onto the primary work area', () => {
    const saved: WindowState = {
      bounds: { x: 2400, y: 150, width: 1200, height: 800 },
      maximized: false,
    };
    expect(resolveWindowState(saved, DEFAULTS, [PRIMARY], PRIMARY)).toEqual({
      x: 720,
      y: 150,
      width: 1200,
      height: 800,
      maximized: false,
    });
  });

  it('clamps oversized, undersized and partially off-screen bounds into the display work area', () => {
    const tooSmall: WindowState = {
      bounds: { x: -40, y: 0, width: 300, height: 200 },
      maximized: false,
    };
    expect(resolveWindowState(tooSmall, DEFAULTS, [SMALL_SCREEN], SMALL_SCREEN)).toEqual({
      x: 0,
      y: 25,
      width: 720,
      height: 480,
      maximized: false,
    });

    const tooBig: WindowState = {
      bounds: { x: 100, y: 50, width: 2400, height: 1400 },
      maximized: true,
    };
    expect(resolveWindowState(tooBig, DEFAULTS, [SMALL_SCREEN], SMALL_SCREEN)).toEqual({
      x: 0,
      y: 25,
      width: 1280,
      height: 695,
      maximized: true,
    });
  });
});

describe('readWindowState and writeWindowStateSync', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'electron-kit-bounds-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('round-trips valid window state and creates missing parent folders', () => {
    const file = path.join(dir, 'nested', WINDOW_STATE_FILE);
    const state: WindowState = {
      bounds: { x: 50, y: 60, width: 1000, height: 700 },
      maximized: true,
    };
    writeWindowStateSync(file, state);
    expect(readWindowState(file)).toEqual(state);
  });

  it('returns null for missing, corrupt or malformed state files', () => {
    expect(readWindowState(path.join(dir, 'missing.json'))).toBeNull();
    for (const [index, content] of [
      '{not json',
      'null',
      '[]',
      '{"bounds":{"x":0,"y":0,"width":0,"height":500},"maximized":false}',
      '{"bounds":{"x":0.5,"y":0,"width":800,"height":500},"maximized":false}',
      '{"bounds":{"x":0,"y":0,"width":800,"height":500},"maximized":"yes"}',
    ].entries()) {
      const file = path.join(dir, `bad-${index}.json`);
      writeFileSync(file, content, 'utf8');
      expect(readWindowState(file), content).toBeNull();
    }
  });
});

describe('trackWindowState', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'electron-kit-track-'));
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  function fakeWindow(bounds: Rectangle) {
    const emitter = new EventEmitter();
    let current = bounds;
    let maximized = false;
    let minimized = false;
    let fullScreen = false;
    let destroyed = false;
    const win = Object.assign(emitter, {
      getBounds: () => current,
      getNormalBounds: () => current,
      isMaximized: () => maximized,
      isMinimized: () => minimized,
      isFullScreen: () => fullScreen,
      isDestroyed: () => destroyed,
    });
    return {
      win: win as unknown as BrowserWindow,
      emitter,
      setBounds: (next: Rectangle) => {
        current = next;
      },
      setMaximized: (next: boolean) => {
        maximized = next;
      },
      setMinimized: (next: boolean) => {
        minimized = next;
      },
      setFullScreen: (next: boolean) => {
        fullScreen = next;
      },
      destroy: () => {
        destroyed = true;
      },
    };
  }

  it('debounces move and resize writes, keeps normal bounds across maximize/minimize, and flushes on close', () => {
    const file = path.join(dir, WINDOW_STATE_FILE);
    const fake = fakeWindow({ x: 100, y: 100, width: 1000, height: 700 });
    trackWindowState(fake.win, file, { debounceMs: 300 });

    fake.setBounds({ x: 150, y: 120, width: 1100, height: 750 });
    fake.emitter.emit('move');
    expect(readWindowState(file)).toBeNull();

    vi.advanceTimersByTime(300);
    expect(readWindowState(file)).toEqual({
      bounds: { x: 150, y: 120, width: 1100, height: 750 },
      maximized: false,
    });

    // Maximizing records `maximized: true` without overwriting the last normal bounds.
    fake.setMaximized(true);
    fake.setBounds({ x: 0, y: 0, width: 1920, height: 1040 });
    fake.emitter.emit('maximize');
    fake.emitter.emit('resize');

    // Minimizing on Windows reports off-screen bounds: must never replace the normal bounds.
    fake.setMinimized(true);
    fake.setBounds({ x: -32000, y: -32000, width: 160, height: 28 });
    fake.emitter.emit('move');

    fake.emitter.emit('close');
    expect(readWindowState(file)).toEqual({
      bounds: { x: 150, y: 120, width: 1100, height: 750 },
      maximized: true,
    });
  });

  it('flushes synchronously on Windows session-end and cancels pending writes on closed', () => {
    const file = path.join(dir, WINDOW_STATE_FILE);
    const fake = fakeWindow({ x: 40, y: 50, width: 900, height: 600 });
    trackWindowState(fake.win, file, { debounceMs: 500 });

    fake.setBounds({ x: 80, y: 90, width: 960, height: 640 });
    fake.emitter.emit('resize');
    fake.emitter.emit('session-end');
    expect(readWindowState(file)).toEqual({
      bounds: { x: 80, y: 90, width: 960, height: 640 },
      maximized: false,
    });

    // Pending debounce timer after a resize is canceled when the window is closed/destroyed.
    fake.setBounds({ x: 200, y: 200, width: 800, height: 500 });
    fake.emitter.emit('resize');
    fake.destroy();
    fake.emitter.emit('closed');
    vi.advanceTimersByTime(1000);
    expect(readWindowState(file)?.bounds).toEqual({ x: 80, y: 90, width: 960, height: 640 });
  });

  it('preserves initial maximized state if closed before the window finishes showing', () => {
    const file = path.join(dir, WINDOW_STATE_FILE);
    const initial: WindowState = {
      bounds: { x: 100, y: 80, width: 1200, height: 800 },
      maximized: true,
    };
    const fake = fakeWindow(initial.bounds);
    trackWindowState(fake.win, file, { initial });

    fake.emitter.emit('close');
    expect(readWindowState(file)).toEqual(initial);
  });
});
