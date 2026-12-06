import { Component, inject, signal } from '@angular/core';
import { createLogger } from '@shared/log';
import type { LookupKeyStatus } from '@shared/model';
import { LOOKUP_LANGUAGES } from '@shared/model';
import { DESKTOP, ipcErrorMessage } from '../core/desktop';
import { PreferencesStore } from '../core/preferences-store';
import { Icon } from '../ui/icon/icon';
import { Nav } from '../ui/nav/nav';
import { TmdbLogo } from '../ui/tmdb-logo/tmdb-logo';

const log = createLogger('settings');

/**
 * What the app is told once: whether to look for changes in the film folders when it opens, the
 * key for TMDb and the language of lookups. The key is given to the main process, which checks it
 * with TMDb and keeps it; it never comes back to this page.
 */
@Component({
  selector: 'app-settings-page',
  imports: [Icon, Nav, TmdbLogo],
  templateUrl: './settings-page.html',
  styleUrls: ['../ui/page.css', './settings-page.css'],
})
export class SettingsPage {
  private readonly desktop = inject(DESKTOP);
  private readonly preferences = inject(PreferencesStore);

  protected readonly languages = LOOKUP_LANGUAGES;
  protected readonly language = this.preferences.lookupLanguage;
  protected readonly checkAtLaunch = this.preferences.checkAtLaunch;
  /** Where the key is kept; `null` until the main process has said. */
  protected readonly status = signal<LookupKeyStatus | null>(null);
  /** The key is being checked with TMDb. */
  protected readonly checking = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    this.desktop
      .lookupKeyStatus()
      .then((status) => {
        this.status.set(status);
      })
      .catch((error: unknown) => {
        log.warn('Cannot tell whether a key is known:', error);
        this.status.set({ kept: 'none' });
      });
  }

  /** Gives the key in `field` to the app, which takes it once TMDb has; then empties the field. */
  protected async save(field: HTMLInputElement): Promise<void> {
    const key = field.value.trim();
    if (key === '' || this.checking()) {
      return;
    }
    this.error.set(null);
    this.checking.set(true);
    try {
      this.status.set(await this.desktop.setLookupKey(key));
      field.value = '';
    } catch (error) {
      this.error.set(ipcErrorMessage(error));
    } finally {
      this.checking.set(false);
    }
  }

  protected async forget(): Promise<void> {
    this.error.set(null);
    try {
      this.status.set(await this.desktop.setLookupKey(null));
    } catch (error) {
      this.error.set(ipcErrorMessage(error));
    }
  }

  protected setCheckAtLaunch(event: Event): void {
    this.checkAtLaunch.set((event.target as HTMLInputElement).checked);
  }

  protected setLanguage(event: Event): void {
    const chosen = (event.target as HTMLSelectElement).value;
    const language = LOOKUP_LANGUAGES.find((each) => each.code === chosen);
    if (language !== undefined) {
      this.language.set(language.code);
    }
  }
}
