import { effect, inject, Injectable, signal } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { LookupLanguage, Settings, SortOrder, TitleSortOrder, TitleView } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { WorkerClient } from './worker-client';

const log = createLogger('preferences');

/** Startup never waits longer than this for stored preferences. */
const LOAD_TIMEOUT_MS = 2_000;
const SAVE_DELAY_MS = 400;

type PreferenceKey = keyof Settings;

function sameSort(a: SortOrder, b: SortOrder): boolean {
  return a.field === b.field && a.direction === b.direction;
}

function sameTitleSort(a: TitleSortOrder, b: TitleSortOrder): boolean {
  return a.field === b.field && a.direction === b.direction;
}

/** User preferences, stored by the worker so they live next to the catalog they describe. */
@Injectable({ providedIn: 'root' })
export class PreferencesStore {
  private readonly worker = inject(WorkerClient);
  /** Values last loaded from or persisted to the worker, starting at the defaults. */
  private persisted: Settings = { ...DEFAULT_SETTINGS };
  /** Fields edited by the user before a slow startup `getSettings` resolves. */
  private readonly dirty = new Set<PreferenceKey>();
  private loaded = false;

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
    // Persist only fields that actually changed from the stored values, debounced. Never writes
    // defaults back on a slow or failed startup load.
    effect((onCleanup) => {
      const sort = this.sort();
      const titleSort = this.titleSort();
      const titleView = this.titleView();
      const lookupLanguage = this.lookupLanguage();
      const checkAtLaunch = this.checkAtLaunch();

      const sortChanged = !sameSort(sort, this.persisted.sort);
      const titleSortChanged = !sameTitleSort(titleSort, this.persisted.titleSort);
      const titleViewChanged = titleView !== this.persisted.titleView;
      const languageChanged = lookupLanguage !== this.persisted.lookupLanguage;
      const checkChanged = checkAtLaunch !== this.persisted.checkAtLaunch;

      if (!this.loaded) {
        if (sortChanged) {
          this.dirty.add('sort');
        }
        if (titleSortChanged) {
          this.dirty.add('titleSort');
        }
        if (titleViewChanged) {
          this.dirty.add('titleView');
        }
        if (languageChanged) {
          this.dirty.add('lookupLanguage');
        }
        if (checkChanged) {
          this.dirty.add('checkAtLaunch');
        }
      }

      const patch: Partial<Settings> = {
        ...(sortChanged ? { sort } : {}),
        ...(titleSortChanged ? { titleSort } : {}),
        ...(titleViewChanged ? { titleView } : {}),
        ...(languageChanged ? { lookupLanguage } : {}),
        ...(checkChanged ? { checkAtLaunch } : {}),
      };
      if (Object.keys(patch).length === 0) {
        return;
      }

      const timer = setTimeout(() => {
        void this.persist(patch);
      }, SAVE_DELAY_MS);
      onCleanup(() => {
        clearTimeout(timer);
      });
    });
  }

  /**
   * Loads stored preferences; used as an app initializer so the first render is final. A response
   * slower than the startup timeout still applies to any field the user has not edited yet.
   */
  async load(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loading = this.worker.call('getSettings').then(
      (settings) => {
        this.applyLoaded(settings);
      },
      (error: unknown) => {
        log.warn('Cannot load preferences:', error);
      },
    );
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, LOAD_TIMEOUT_MS);
    });
    await Promise.race([loading, timeout]);
    clearTimeout(timer);
  }

  private applyLoaded(settings: Settings): void {
    this.loaded = true;
    const sortEdited = this.dirty.has('sort') || !sameSort(this.sort(), this.persisted.sort);
    const titleSortEdited =
      this.dirty.has('titleSort') || !sameTitleSort(this.titleSort(), this.persisted.titleSort);
    const titleViewEdited =
      this.dirty.has('titleView') || this.titleView() !== this.persisted.titleView;
    const languageEdited =
      this.dirty.has('lookupLanguage') || this.lookupLanguage() !== this.persisted.lookupLanguage;
    const checkEdited =
      this.dirty.has('checkAtLaunch') || this.checkAtLaunch() !== this.persisted.checkAtLaunch;

    // Update `persisted` before setting signals so the effect sees zero diff for loaded fields.
    this.persisted = {
      sort: sortEdited ? this.persisted.sort : settings.sort,
      titleSort: titleSortEdited ? this.persisted.titleSort : settings.titleSort,
      titleView: titleViewEdited ? this.persisted.titleView : settings.titleView,
      lookupLanguage: languageEdited ? this.persisted.lookupLanguage : settings.lookupLanguage,
      checkAtLaunch: checkEdited ? this.persisted.checkAtLaunch : settings.checkAtLaunch,
    };
    if (!sortEdited) {
      this.sort.set(settings.sort);
    }
    if (!titleSortEdited) {
      this.titleSort.set(settings.titleSort);
    }
    if (!titleViewEdited) {
      this.titleView.set(settings.titleView);
    }
    if (!languageEdited) {
      this.lookupLanguage.set(settings.lookupLanguage);
    }
    if (!checkEdited) {
      this.checkAtLaunch.set(settings.checkAtLaunch);
    }
    this.dirty.clear();
  }

  private async persist(patch: Partial<Settings>): Promise<void> {
    try {
      await this.worker.call('updateSettings', patch);
      this.persisted = { ...this.persisted, ...patch };
    } catch (error) {
      log.warn('Cannot save preferences:', error);
    }
  }
}
