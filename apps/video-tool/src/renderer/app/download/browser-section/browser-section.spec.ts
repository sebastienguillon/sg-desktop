import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../../core/desktop';
import { SettingsStore } from '../../core/settings-store';
import { FakeDesktop, jsRuntime, settle, text, ytDlpInfo } from '../../testing/fake-desktop';
import { BrowserSection } from './browser-section';

describe('BrowserSection', () => {
  let desktop: FakeDesktop;
  let settings: SettingsStore;
  let fixture: ComponentFixture<BrowserSection>;
  let host: HTMLElement;

  beforeEach(() => {
    desktop = new FakeDesktop();
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
  });

  async function render(): Promise<void> {
    await settle();
    await fixture.whenStable();
  }

  const mount = async (): Promise<void> => {
    settings = TestBed.inject(SettingsStore);
    fixture = TestBed.createComponent(BrowserSection);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  const impersonate = (): HTMLInputElement =>
    host.querySelector('#download-impersonate') as HTMLInputElement;
  const target = (): HTMLSelectElement =>
    host.querySelector('select[aria-label="Browser to impersonate"]') as HTMLSelectElement;
  const cookies = (): HTMLSelectElement =>
    host.querySelector('#download-cookies') as HTMLSelectElement;
  const issue = (): string => text(host.querySelector('#download-impersonate-issue'));
  const choose = async (select: HTMLSelectElement, value: string): Promise<void> => {
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await render();
  };

  it('impersonates Chrome by default', async () => {
    await mount();
    expect(impersonate().checked).toBe(true);
    expect(text(host.querySelector('label[for="download-impersonate"]'))).toBe(
      'Impersonate a browser',
    );
    expect(text(host.querySelector('#download-impersonate-description'))).toBe(
      'Some sites refuse requests that do not look like a browser’s.',
    );
    expect([...target().options].map(text)).toEqual(['Chrome', 'Edge', 'Firefox', 'Safari']);
    expect(target().value).toBe('chrome');
    expect(target().disabled).toBe(false);
    expect(issue()).toBe('');
  });

  it('turns impersonation off, which leaves the browser to impersonate aside', async () => {
    await mount();
    impersonate().click();
    await render();
    expect(settings.download().impersonate).toBe(false);
    expect(target().disabled).toBe(true);

    impersonate().click();
    await render();
    expect(settings.download().impersonate).toBe(true);
    await choose(target(), 'edge');
    expect(settings.download().impersonateTarget).toBe('edge');
  });

  it('warns when the yt-dlp found cannot pass for the browser chosen', async () => {
    desktop.ytDlp = {
      found: { ...ytDlpInfo, impersonateTargets: ['chrome', 'edge'] },
      installable: true,
      jsRuntime,
    };
    await mount();
    expect(issue()).toBe('');
    await choose(target(), 'safari');
    expect(issue()).toBe(
      'This yt-dlp cannot impersonate Safari: turn this off, or download Video Tool’s own copy in Settings.',
    );
    expect(target().getAttribute('aria-describedby')).toBe('download-impersonate-issue');

    impersonate().click();
    await render();
    expect(issue()).toBe('');
  });

  it('reads the cookies of a browser, or none', async () => {
    await mount();
    expect(text(host.querySelector('label[for="download-cookies"]'))).toBe('Cookies');
    expect([...cookies().options].map(text)).toEqual([
      'None',
      'Chrome',
      'Edge',
      'Firefox',
      'Safari',
      'Brave',
      'Opera',
      'Vivaldi',
      'Chromium',
    ]);
    expect(cookies().value).toBe('');
    await choose(cookies(), 'vivaldi');
    expect(settings.download().cookiesFrom).toBe('vivaldi');
    await choose(cookies(), '');
    expect(settings.download().cookiesFrom).toBeNull();
  });

  it('warns when yt-dlp cannot read the cookies of the browser chosen on this system', async () => {
    await mount();
    const cookiesIssue = (): string => text(host.querySelector('#download-cookies-issue'));
    expect(text(host.querySelector('#download-cookies-description'))).toBe(
      'For videos you must be signed in to see. The browser may need to be closed first.',
    );
    expect(cookiesIssue()).toBe('');
    expect(cookies().getAttribute('aria-describedby')).toBe('download-cookies-description');

    await choose(cookies(), 'chrome');
    expect(cookiesIssue()).toBe('On Windows, yt-dlp cannot read Chrome’s cookies: choose Firefox.');
    expect(host.querySelector('#download-cookies-issue')?.classList).toContain('warning-text');
    expect(cookies().getAttribute('aria-describedby')).toBe(
      'download-cookies-description download-cookies-issue',
    );

    await choose(cookies(), 'firefox');
    expect(cookiesIssue()).toBe('');
    // Closed first, as the description says.
    await choose(cookies(), 'vivaldi');
    expect(cookiesIssue()).toBe('');
  });

  it('reads Chrome’s cookies elsewhere than on Windows', async () => {
    desktop.platform = 'darwin';
    await mount();
    await choose(cookies(), 'chrome');
    expect(host.querySelector('#download-cookies-issue')).toBeNull();
    await choose(cookies(), 'safari');
    expect(host.querySelector('#download-cookies-issue')).toBeNull();
  });
});
