import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import * as kit from '@sg/ui';
import { App } from './app';
import type { Piece } from './pieces';
import { GALLERY_PIECES, PIECES } from './pieces';

@Component({ selector: 'app-sample-demo', template: '<p>Sample demo</p>' })
class SampleDemo {}

describe('App', () => {
  const render = async (pieces: readonly Piece[]): Promise<HTMLElement> => {
    TestBed.configureTestingModule({ providers: [{ provide: GALLERY_PIECES, useValue: pieces }] });
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  };

  it('lists every export of the kit, each once', () => {
    const listed = PIECES.flatMap((piece) => piece.exports);
    expect(listed.toSorted()).toEqual(Object.keys(kit).toSorted());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('shows each piece in the light and the dark scheme', async () => {
    const host = await render([{ name: 'Sample', exports: [], demo: SampleDemo }]);

    expect([...host.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual([
      'Sample',
    ]);
    const panes = [...host.querySelectorAll('.scheme')];
    expect(panes.map((pane) => pane.className)).toEqual(['scheme light', 'scheme dark']);
    const paragraphs = panes.map((pane) =>
      [...pane.querySelectorAll('p')].map((paragraph) => paragraph.textContent),
    );
    expect(paragraphs).toEqual([
      ['Light', 'Sample demo'],
      ['Dark', 'Sample demo'],
    ]);
  });

  it('renders every real piece in both schemes', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;

    expect([...host.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual(
      PIECES.map((piece) => piece.name),
    );
    const sections = [...host.querySelectorAll('section')];
    expect(sections).toHaveLength(PIECES.length);
    for (const section of sections) {
      const panes = [...section.querySelectorAll('.scheme')];
      expect(panes.map((pane) => pane.className)).toEqual(['scheme light', 'scheme dark']);
      for (const pane of panes) {
        // Each pane holds its scheme label plus the instantiated demo component.
        expect(pane.children.length).toBeGreaterThan(1);
      }
    }
  });

  it('says when the kit has no pieces', async () => {
    const host = await render([]);

    expect(host.querySelector('main')?.textContent.trim()).toBe('The kit has no pieces yet.');
  });
});
