import { effect, inject, Injectable, signal } from '@angular/core';
import type { LookupLanguage, SortOrder, TitleSortOrder, TitleView } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { WorkerClient } from './worker-client';

/** Startup never waits longer than this for stored preferences. */
const LOAD_TIMEOUT_MS = 2_000;
const SAVE_DELAY_MS = 400;

/** User preferences, stored by the worker so they live next to the catalogue they describe. */
@Injectable({ providedIn: 'root' })
export class PreferencesStore {
  private readonly worker = inject(WorkerClient);
  private readonly loaded = signal(false);

  /** Of the list of files. */
  readonly sort = signal<SortOrder>(DEFAULT_SETTINGS.sort);
  /** Of the list of films. */
  readonly titleSort = signal<TitleSortOrder>(DEFAULT_SETTINGS.titleSort);
  /** Of the films: rows with their details, or a grid of posters. */
  readonly titleView = signal<TitleView>(DEFAULT_SETTINGS.titleView);
  /** The language TMDb is asked for titles in. */
  readonly lookupLanguage = signal<LookupLanguage>(DEFAULT_SETTINGS.lookupLanguage);
  /** When the app opens, list the film folders to tell what changed since their last scan. */
  readonly checkAtLaunch = signal(DEFAULT_SETTINGS.checkAtLaunch);

  constructor() {
    // Persist changes, debounced.
    effect((onCleanup) => {
      const patch = {
        sort: this.sort(),
        titleSort: this.titleSort(),
        titleView: this.titleView(),
        lookupLanguage: this.lookupLanguage(),
        checkAtLaunch: this.checkAtLaunch(),
      };
      if (!this.loaded()) {
        return;
      }
      const timer = setTimeout(() => {
        void this.worker.call('updateSettings', patch);
      }, SAVE_DELAY_MS);
      onCleanup(() => {
        clearTimeout(timer);
      });
    });
  }

  /** Loads stored preferences; used as an app initializer so the first render is final. */
  async load(): Promise<void> {
    const timeout = new Promise<null>((resolve) => setTimeout(resolve, LOAD_TIMEOUT_MS, null));
    const settings = await Promise.race([this.worker.call('getSettings'), timeout]).catch(
      () => null,
    );
    if (settings) {
      this.sort.set(settings.sort);
      this.titleSort.set(settings.titleSort);
      this.titleView.set(settings.titleView);
      this.lookupLanguage.set(settings.lookupLanguage);
      this.checkAtLaunch.set(settings.checkAtLaunch);
    }
    this.loaded.set(true);
  }
}
