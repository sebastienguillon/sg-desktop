import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOOLBAR_HEIGHT, TRAFFIC_LIGHTS, trafficLightPosition, WINDOW_BACKGROUND } from './chrome';

function readTokensSheet(): string {
  return readFileSync(new URL('../../../ui/src/tokens.css', import.meta.url), 'utf8');
}

describe('window chrome constants', () => {
  it("matches packages/ui/src/tokens.css's --bg in light and dark schemes", () => {
    const sheet = readTokensSheet();
    const [, light, dark] =
      /--bg:\s*light-dark\(\s*([^,\s]+)\s*,\s*([^)\s]+)\s*\)/.exec(sheet) ?? [];
    expect(light).toMatch(/^#[0-9a-f]{6}$/i);
    expect(dark).toMatch(/^#[0-9a-f]{6}$/i);
    expect(WINDOW_BACKGROUND.light.toLowerCase()).toBe(light?.toLowerCase());
    expect(WINDOW_BACKGROUND.dark.toLowerCase()).toBe(dark?.toLowerCase());
  });

  it("matches packages/ui/src/tokens.css's --toolbar-height", () => {
    const sheet = readTokensSheet();
    const [, height] = /--toolbar-height:\s*(\d+)px/.exec(sheet) ?? [];
    expect(Number(height)).toBe(TOOLBAR_HEIGHT);
  });

  it('keeps macOS traffic lights centered in the toolbar as it zooms', () => {
    expect(TRAFFIC_LIGHTS).toEqual({ x: 16, height: 16 });
    expect(trafficLightPosition()).toEqual({ x: 16, y: 18 });
    expect(trafficLightPosition(1)).toEqual({ x: 16, y: 18 });
    expect(trafficLightPosition(2)).toEqual({ x: 16, y: 44 });
    expect(trafficLightPosition(0.5)).toEqual({ x: 16, y: 5 });
  });
});
