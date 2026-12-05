import { TestBed } from '@angular/core/testing';
import { ICON_NAMES, Icon } from './icon';
import { IconSprite } from './icon-sprite';

describe('Icon', () => {
  it('shows the named symbol, hidden from assistive technology', async () => {
    const fixture = TestBed.createComponent(Icon);
    fixture.componentRef.setInput('name', 'star');
    await fixture.whenStable();
    const svg = (fixture.nativeElement as HTMLElement).querySelector('svg');

    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('focusable')).toBe('false');
    expect(svg?.querySelector('use')?.getAttribute('href')).toBe('#icon-star');

    fixture.componentRef.setInput('name', 'star-filled');
    await fixture.whenStable();

    expect(svg?.querySelector('use')?.getAttribute('href')).toBe('#icon-star-filled');
  });
});

describe('IconSprite', () => {
  const symbols = async (): Promise<SVGSymbolElement[]> => {
    const fixture = TestBed.createComponent(IconSprite);
    await fixture.whenStable();
    return [...(fixture.nativeElement as HTMLElement).querySelectorAll('symbol')];
  };

  it('holds one symbol for each icon name, in alphabetical order', async () => {
    expect((await symbols()).map((symbol) => symbol.id)).toEqual(
      ICON_NAMES.map((name) => `icon-${name}`),
    );
    expect(ICON_NAMES).toEqual(ICON_NAMES.toSorted());
  });

  it('draws every symbol on a 24-unit grid in the text color', async () => {
    for (const symbol of await symbols()) {
      expect(symbol.getAttribute('viewBox'), symbol.id).toBe('0 0 24 24');
      expect(symbol.getAttribute('stroke'), symbol.id).toBe('currentColor');
    }
  });

  it('is hidden and takes no room', async () => {
    const fixture = TestBed.createComponent(IconSprite);
    await fixture.whenStable();
    const svg = (fixture.nativeElement as HTMLElement).querySelector('svg');

    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('width')).toBe('0');
    expect(svg?.getAttribute('height')).toBe('0');
  });
});
