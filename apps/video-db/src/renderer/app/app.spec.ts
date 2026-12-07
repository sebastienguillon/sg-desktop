import { Component } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { App } from './app';
import { DESKTOP } from './core/desktop';
import { fakeDesktop, settle } from './testing/fake-worker-client';

/** Stands in for each page: the shortcut is the app's, whatever the page shows. */
@Component({ template: '' })
class Page {}

describe('App', () => {
  let fixture: ComponentFixture<App>;
  let router: Router;

  const start = async (platform: string): Promise<void> => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: '', component: Page },
          { path: 'series', component: Page },
          { path: 'settings', component: Page },
        ]),
        { provide: DESKTOP, useValue: { ...fakeDesktop, platform } },
      ],
    });
    fixture = TestBed.createComponent(App);
    router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    await fixture.whenStable();
  };

  /** Types a character with modifiers, as the keyboard reports it, wherever the focus is. */
  const press = async (init: KeyboardEventInit): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    (document.activeElement ?? document.body).dispatchEvent(event);
    await settle();
    await fixture.whenStable();
    return event;
  };

  it('opens Settings on ⌘-comma on macOS, from every page', async () => {
    await start('darwin');
    const event = await press({ key: ',', code: 'Comma', metaKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(router.url).toBe('/settings');

    await router.navigateByUrl('/series');
    await press({ key: ',', code: 'Comma', metaKey: true });
    expect(router.url).toBe('/settings');
  });

  it('matches the character typed, not the key that types it', async () => {
    await start('darwin');
    // On a French AZERTY keyboard, the comma is where M is on QWERTY, and that key types a semicolon.
    await press({ key: ';', code: 'Comma', metaKey: true });
    expect(router.url).toBe('/');
    await press({ key: ',', code: 'KeyM', metaKey: true });
    expect(router.url).toBe('/settings');
  });

  it('wants Ctrl rather than ⌘ outside macOS, never both, and ignores AltGr and Shift', async () => {
    await start('win32');
    await press({ key: ',', metaKey: true });
    expect(router.url).toBe('/');
    await press({ key: ',', ctrlKey: true, metaKey: true });
    expect(router.url).toBe('/');
    await press({ key: ',', ctrlKey: true, altKey: true });
    expect(router.url).toBe('/');
    await press({ key: ',', ctrlKey: true, shiftKey: true });
    expect(router.url).toBe('/');

    const event = await press({ key: ',', ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(router.url).toBe('/settings');
  });
});
