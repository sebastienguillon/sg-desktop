import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { DesktopBridge } from '@shared/desktop-api';
import type { LookupKeyStatus } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { PreferencesStore } from '../core/preferences-store';
import { WorkerClient } from '../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../testing/fake-worker-client';
import { textOf } from '../testing/fixtures';
import { SettingsPage } from './settings-page';

describe('SettingsPage', () => {
  let fixture: ComponentFixture<SettingsPage>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let desktop: { -readonly [K in keyof DesktopBridge]: DesktopBridge[K] };
  let kept: LookupKeyStatus['kept'];
  /** The keys the page gave the main process, in order. */
  let given: (string | null)[];

  const render = async (): Promise<void> => {
    await settle();
    await fixture.whenStable();
  };
  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(SettingsPage);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  const text = (selector: string): string => textOf(host.querySelector(selector));
  const click = async (label: string): Promise<void> => {
    const found = [...host.querySelectorAll('button')].find(
      (candidate) => candidate.textContent.trim() === label,
    );
    if (found === undefined) {
      throw new Error(`No button "${label}"`);
    }
    found.click();
    await render();
  };
  const keyField = (): HTMLInputElement | null =>
    host.querySelector<HTMLInputElement>('input[type=password]');

  beforeEach(() => {
    kept = 'none';
    given = [];
    worker = new FakeWorkerClient();
    worker.respond('getSettings', () => DEFAULT_SETTINGS);
    worker.respond('updateSettings', () => DEFAULT_SETTINGS);
    desktop = {
      ...fakeDesktop,
      lookupKeyStatus: () => Promise.resolve({ kept }),
      setLookupKey: (key) => {
        given.push(key);
        kept = key === null ? 'none' : 'saved';
        return Promise.resolve({ kept });
      },
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: desktop },
      ],
    });
  });

  it('says what a lookup sends, and that it happens only when asked', async () => {
    await mount();

    expect(text('.lead')).toContain(
      'only when you ask for it: for one film or show, or for those listed',
    );
    expect(text('.lead')).toContain(
      'sends TMDb the title and the year of each, and nothing else of your catalog',
    );
  });

  it('shows the logo of TMDb with the notice its terms ask for', async () => {
    await mount();

    expect(host.querySelector('.credit [role="img"]')?.getAttribute('aria-label')).toBe('TMDB');
    expect(text('.credit .notice')).toBe(
      'This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.',
    );
  });

  it('takes a key, hides what is typed, and never shows it again', async () => {
    await mount();
    const field = keyField();
    expect(field?.type).toBe('password');

    if (field !== null) {
      field.value = '  my-key  ';
    }
    await click('Save the key');

    expect(given).toEqual(['my-key']);
    expect(text('.state')).toContain('A key is saved on this computer, encrypted by the system.');
    expect(keyField()).toBeNull();
    expect(host.textContent).not.toContain('my-key');
    expect(document.activeElement?.textContent.trim()).toBe('Forget the key');
  });

  it('saves no empty key', async () => {
    await mount();

    await click('Save the key');

    expect(given).toEqual([]);
  });

  it('says why a key is refused, and keeps asking for one', async () => {
    desktop.setLookupKey = () =>
      Promise.reject(
        new Error(
          "Error invoking remote method 'lookup:set-key': Error: TMDb refused the key. Check it in Settings.",
        ),
      );
    await mount();
    const field = keyField();
    if (field !== null) {
      field.value = 'mistyped';
    }

    await click('Save the key');

    expect(text('.error-text')).toBe('TMDb refused the key. Check it in Settings.');
    expect(keyField()?.value).toBe('mistyped');
  });

  it('says so when the key cannot be saved on this system', async () => {
    kept = 'session';
    await mount();

    expect(text('.state')).toContain('A key is known until the app closes.');
    expect(text('.state')).toContain('it is not saved');
  });

  it('forgets the key only once confirmed', async () => {
    kept = 'saved';
    await mount();

    await click('Forget the key');
    const dialog = host.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(textOf(document.getElementById(dialog?.getAttribute('aria-labelledby') ?? ''))).toBe(
      'Forget the key? You will need to enter one again to look films and shows up.',
    );
    expect(document.activeElement?.textContent.trim()).toBe('Cancel');
    expect(given).toEqual([]);

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(escape);
    await render();
    expect(escape.defaultPrevented).toBe(true);
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement?.textContent.trim()).toBe('Forget the key');
    expect(given).toEqual([]);

    await click('Forget the key');
    await click('Cancel');
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement?.textContent.trim()).toBe('Forget the key');
    expect(given).toEqual([]);

    await click('Forget the key');
    await click('Forget the key');

    expect(given).toEqual([null]);
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(keyField()).not.toBeNull();
    expect(document.activeElement).toBe(keyField());
  });

  it('chooses the language that TMDb is asked in', async () => {
    await mount();
    const select = host.querySelector('select');
    expect(select?.value).toBe('en-US');

    if (select !== null) {
      select.value = 'fr-FR';
      select.dispatchEvent(new Event('change'));
    }
    await render();

    expect(TestBed.inject(PreferencesStore).lookupLanguage()).toBe('fr-FR');
  });

  it('turns off the check of the film folders at launch, and says what it reads', async () => {
    await mount();
    const box = host.querySelector<HTMLInputElement>('input[type=checkbox]');
    expect(box?.checked).toBe(true);
    expect(textOf(host.querySelector('label[for="check-at-launch"]'))).toBe(
      'When the app opens, look for changes in the film folders',
    );
    expect(text('.launch-hint')).toContain('by name, size and date, and opens none of them');

    if (box !== null) {
      box.checked = false;
      box.dispatchEvent(new Event('change'));
    }
    await render();

    expect(TestBed.inject(PreferencesStore).checkAtLaunch()).toBe(false);
  });

  it('links to where a key is made, for the browser to open', async () => {
    await mount();
    const link = host.querySelector<HTMLAnchorElement>('a[target=_blank]');

    expect(link?.href).toBe('https://www.themoviedb.org/settings/api');
    expect(link?.rel).toBe('noopener');
  });
});
