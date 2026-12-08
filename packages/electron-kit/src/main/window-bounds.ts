import type { BrowserWindow, Rectangle } from 'electron';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createLogger } from '../shared/log';

const log = createLogger('window-bounds');

/** Default file name inside an app's `userData` folder for persisted window bounds. */
export const WINDOW_STATE_FILE = 'window-state.json';

const DEFAULT_SAVE_DEBOUNCE_MS = 500;
let tmpCounter = 0;

/** Default and minimum dimensions for a main window. */
export interface WindowSize {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
}

/** Normal (un-maximized) window position and size in DIP coordinates. */
export interface WindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Window bounds and maximized flag persisted across launches. */
export interface WindowState {
  readonly bounds: WindowBounds;
  readonly maximized: boolean;
}

/** Resolved geometry ready to pass to `new BrowserWindow(...)`. */
export interface ResolvedWindowBounds {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly maximized: boolean;
}

/** Reads and validates persisted window state from `file`; `null` when missing or corrupt. */
export function readWindowState(file: string): WindowState | null {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return parseWindowState(parsed);
}

/** Writes window state atomically (temp file + rename), with a direct-write fallback for Windows AV locks. */
export function writeWindowStateSync(file: string, state: WindowState): void {
  const dir = path.dirname(file);
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
  const payload = `${JSON.stringify(state, null, 2)}\n`;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, payload, 'utf8');
    try {
      renameSync(tmp, file);
    } catch {
      // On Windows, antivirus scanners can briefly lock the target file during rapid writes.
      writeFileSync(file, payload, 'utf8');
      rmSync(tmp, { force: true });
    }
  } catch (error) {
    log.warn(`Cannot save window state to ${file}:`, error);
    try {
      rmSync(tmp, { force: true });
    } catch {
      // Nothing left to remove.
    }
  }
}

/**
 * Clamps saved or default window bounds to the display `workArea` they belong on (or the primary
 * display when the saved monitor is gone). On first launch (`saved === null`), omits `x` and `y`
 * so Electron centers the window while still capping size to the primary work area.
 */
export function resolveWindowState(
  saved: WindowState | null,
  defaults: WindowSize,
  displays: readonly Rectangle[],
  primary: Rectangle,
): ResolvedWindowBounds {
  if (saved === null) {
    const width =
      primary.width > 0 ? Math.min(Math.round(defaults.width), primary.width) : defaults.width;
    const height =
      primary.height > 0 ? Math.min(Math.round(defaults.height), primary.height) : defaults.height;
    return { width, height, maximized: false };
  }

  const area = targetWorkArea(saved.bounds, displays, primary);
  if (area.width <= 0 || area.height <= 0) {
    return {
      width: Math.max(Math.round(defaults.minWidth), Math.round(saved.bounds.width)),
      height: Math.max(Math.round(defaults.minHeight), Math.round(saved.bounds.height)),
      maximized: saved.maximized,
    };
  }

  const minWidth = Math.min(Math.round(defaults.minWidth), area.width);
  const minHeight = Math.min(Math.round(defaults.minHeight), area.height);
  const width = clamp(Math.round(saved.bounds.width), minWidth, area.width);
  const height = clamp(Math.round(saved.bounds.height), minHeight, area.height);
  const x = clamp(Math.round(saved.bounds.x), area.x, area.x + area.width - width);
  const y = clamp(Math.round(saved.bounds.y), area.y, area.y + area.height - height);
  return { x, y, width, height, maximized: saved.maximized };
}

export interface TrackWindowStateOptions {
  /** Debounce delay in milliseconds for `move` and `resize` writes; defaults to 500 ms. */
  readonly debounceMs?: number;
  /** Previously saved state, preserved if the window closes before it finishes showing. */
  readonly initial?: WindowState | null;
}

/**
 * Persists `window`'s normal bounds and maximized state to `file`: debounced on move/resize and
 * flushed synchronously on `close` and Windows `session-end`. Maximized, minimized and fullscreen
 * geometries never overwrite the last normal bounds.
 */
export function trackWindowState(
  window: BrowserWindow,
  file: string,
  { debounceMs = DEFAULT_SAVE_DEBOUNCE_MS, initial = null }: TrackWindowStateOptions = {},
): void {
  let lastNormalBounds: WindowBounds | null =
    (isNormal(window) ? readBounds(window) : null) ?? initial?.bounds ?? null;
  let maximized = initial?.maximized ?? window.isMaximized();
  let timer: NodeJS.Timeout | null = null;

  const captureBounds = (): void => {
    if (window.isDestroyed()) {
      return;
    }
    if (isNormal(window)) {
      const bounds = readBounds(window);
      if (bounds !== null) {
        lastNormalBounds = bounds;
      }
    }
  };

  const cancelTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = (): void => {
    cancelTimer();
    captureBounds();
    if (lastNormalBounds !== null) {
      writeWindowStateSync(file, { bounds: lastNormalBounds, maximized });
    }
  };

  const schedule = (): void => {
    captureBounds();
    cancelTimer();
    timer = setTimeout(() => {
      timer = null;
      if (lastNormalBounds !== null) {
        writeWindowStateSync(file, { bounds: lastNormalBounds, maximized });
      }
    }, debounceMs);
  };

  window.on('resize', schedule);
  window.on('move', schedule);
  window.on('maximize', () => {
    maximized = true;
    schedule();
  });
  window.on('unmaximize', () => {
    maximized = false;
    schedule();
  });
  window.on('close', flush);
  window.on('session-end', flush);
  window.on('closed', cancelTimer);
}

function isNormal(window: BrowserWindow): boolean {
  return !window.isMaximized() && !window.isMinimized() && !window.isFullScreen();
}

function readBounds(window: BrowserWindow): WindowBounds | null {
  const rect =
    typeof window.getNormalBounds === 'function' ? window.getNormalBounds() : window.getBounds();
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

function targetWorkArea(
  bounds: WindowBounds,
  displays: readonly Rectangle[],
  primary: Rectangle,
): Rectangle {
  let best: Rectangle | null = null;
  let bestArea = 0;
  for (const area of displays) {
    const overlap = intersectionArea(bounds, area);
    if (overlap > bestArea) {
      bestArea = overlap;
      best = area;
    }
  }
  return best ?? primary;
}

function intersectionArea(a: Rectangle, b: Rectangle): number {
  const x = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return x > 0 && y > 0 ? x * y : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseWindowState(value: unknown): WindowState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const bounds = parseWindowBounds(record['bounds']);
  if (bounds === null || typeof record['maximized'] !== 'boolean') {
    return null;
  }
  return { bounds, maximized: record['maximized'] };
}

function parseWindowBounds(value: unknown): WindowBounds | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const { x, y, width, height } = record;
  if (
    !isSafeInt(x) ||
    !isSafeInt(y) ||
    !isSafeInt(width) ||
    !isSafeInt(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return { x, y, width, height };
}

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}
