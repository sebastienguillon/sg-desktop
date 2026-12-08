import type { Point } from 'electron';

/** `--bg` colors for the window's native surface before the first paint. */
export interface WindowBackground {
  readonly light: string;
  readonly dark: string;
}

/**
 * The renderer's `--bg` token in each scheme, so the window never flashes white on open.
 * `chrome.spec.ts` fails when this drifts from `packages/ui/src/tokens.css`.
 */
export const WINDOW_BACKGROUND: WindowBackground = { light: '#f6f6f7', dark: '#141518' };

/**
 * `--toolbar-height` in the renderer, in CSS pixels.
 * `chrome.spec.ts` fails when this drifts from `packages/ui/src/tokens.css`.
 */
export const TOOLBAR_HEIGHT = 52;

/** The macOS traffic lights: inset from the left edge, and height. They never zoom. */
export const TRAFFIC_LIGHTS = { x: 16, height: 16 } as const;

/** Where the macOS traffic lights sit to stay centered in the toolbar, which zooms. */
export function trafficLightPosition(factor = 1): Point {
  return {
    x: TRAFFIC_LIGHTS.x,
    y: Math.round((TOOLBAR_HEIGHT * factor - TRAFFIC_LIGHTS.height) / 2),
  };
}
