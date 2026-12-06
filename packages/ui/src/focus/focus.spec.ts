import { Component, Injector, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { focusAfterRender, focusLost, keepFocusIn } from './focus';

@Component({
  template: `@if (shown()) {
    <button type="button" class="shown">Shown</button>
  }`,
})
class Sample {
  readonly injector = inject(Injector);
  readonly shown = signal(false);
}

function button(label: string): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  return element;
}

describe('focus', () => {
  // A section holding a button, then a button after it, in the page.
  let host: HTMLElement;
  let inside: HTMLButtonElement;
  let outside: HTMLButtonElement;

  beforeEach(() => {
    host = document.createElement('section');
    inside = button('Inside');
    outside = button('Outside');
    host.append(inside);
    document.body.append(host, outside);
  });

  afterEach(() => {
    host.remove();
    outside.remove();
  });

  describe('focusLost', () => {
    it('is lost when the element that had it is removed', () => {
      inside.focus();
      expect(focusLost(document)).toBe(false);

      inside.remove();

      expect(focusLost(document)).toBe(true);
    });

    it('is lost when focus sits on the document root', () => {
      const rootDocument = {
        activeElement: document.documentElement,
        body: document.body,
        documentElement: document.documentElement,
      } as unknown as Document;

      expect(focusLost(rootDocument)).toBe(true);
    });
  });

  describe('keepFocusIn', () => {
    it('gives the focus to the target when it is lost', () => {
      inside.focus();
      inside.blur();

      keepFocusIn(host, inside);

      expect(document.activeElement).toBe(inside);
    });

    it('gives the focus to the target when it is inside the host', () => {
      inside.focus();

      keepFocusIn(host, outside);

      expect(document.activeElement).toBe(outside);
    });

    it('leaves the focus where the user put it, outside the host', () => {
      outside.focus();

      keepFocusIn(host, inside);

      expect(document.activeElement).toBe(outside);
    });
  });

  describe('focusAfterRender', () => {
    it('focuses a control once the change that shows it is rendered', async () => {
      const fixture = TestBed.createComponent(Sample);
      await fixture.whenStable();
      const element = fixture.nativeElement as HTMLElement;
      const sample = fixture.componentInstance;

      sample.shown.set(true);
      focusAfterRender(sample.injector, () => element.querySelector<HTMLElement>('.shown'));
      expect(element.querySelector('.shown')).toBeNull();
      await fixture.whenStable();

      expect(document.activeElement).toBe(element.querySelector('.shown'));
    });
  });
});
