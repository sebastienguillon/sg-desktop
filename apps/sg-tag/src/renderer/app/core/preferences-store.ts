import { effect, inject, Injectable, signal } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { Settings, SortOrder } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { WorkerClient } from './worker-client';

const log = createLogger('preferences');

/** Startup never waits longer than this for stored preferences. */
const LOAD_TIMEOUT_MS = 2_000;
const SAVE_DELAY_MS = 400;

interface StoredPreferences {
  readonly tileSize: number;
  readonly sort: SortOrder;
  readonly sidebarWidth: number;
}

type PreferenceKey = keyof StoredPreferences;

function sameSort(a: SortOrder, b: SortOrder): boolean {
  return a.field === b.field && a.direction === b.direction;
}

/** User preferences, stored by the indexer so they live next to the library they describe. */
@Injectable({ providedIn: 'root' })
export class PreferencesStore {
  private readonly worker = inject(WorkerClient);
  /** Values last loaded from or persisted to the worker, starting at the defaults. */
  private persisted: StoredPreferences = {
    tileSize: DEFAULT_SETTINGS.tileSize,
    sort: DEFAULT_SETTINGS.sort,
    sidebarWidth: DEFAULT_SETTINGS.sidebarWidth,
  };
  /** Fields edited by the user before a slow startup `getSettings` resolves. */
  private readonly dirty = new Set<PreferenceKey>();
  private loaded = false;

  readonly tileSize = signal(DEFAULT_SETTINGS.tileSize);
  readonly sort = signal<SortOrder>(DEFAULT_SETTINGS.sort);
  readonly sidebarWidth = signal(DEFAULT_SETTINGS.sidebarWidth);

  constructor() {
    // Persist only fields that actually changed from the stored values, debounced (the thumbnail
    // size slider fires continuously). Never writes defaults back on a slow or failed load.
    effect((onCleanup) => {
      const tileSize = this.tileSize();
      const sort = this.sort();
      const sidebarWidth = this.sidebarWidth();

      const tileChanged = tileSize !== this.persisted.tileSize;
      const sortChanged = !sameSort(sort, this.persisted.sort);
      const sidebarChanged = sidebarWidth !== this.persisted.sidebarWidth;
      if (!this.loaded) {
        if (tileChanged) {
          this.dirty.add('tileSize');
        }
        if (sortChanged) {
          this.dirty.add('sort');
        }
        if (sidebarChanged) {
          this.dirty.add('sidebarWidth');
        }
      }
      const patch: Partial<StoredPreferences> = {
        ...(tileChanged ? { tileSize } : {}),
        ...(sortChanged ? { sort } : {}),
        ...(sidebarChanged ? { sidebarWidth } : {}),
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
    const tileEdited = this.dirty.has('tileSize') || this.tileSize() !== this.persisted.tileSize;
    const sortEdited = this.dirty.has('sort') || !sameSort(this.sort(), this.persisted.sort);
    const sidebarEdited =
      this.dirty.has('sidebarWidth') || this.sidebarWidth() !== this.persisted.sidebarWidth;
    const tileSize = tileEdited ? this.persisted.tileSize : settings.tileSize;
    const sort = sortEdited ? this.persisted.sort : settings.sort;
    const sidebarWidth = sidebarEdited ? this.persisted.sidebarWidth : settings.sidebarWidth;
    // Update `persisted` before setting signals so the effect sees zero diff for loaded fields.
    this.persisted = { tileSize, sort, sidebarWidth };
    if (!tileEdited) {
      this.tileSize.set(settings.tileSize);
    }
    if (!sortEdited) {
      this.sort.set(settings.sort);
    }
    if (!sidebarEdited) {
      this.sidebarWidth.set(settings.sidebarWidth);
    }
    this.dirty.clear();
  }

  private async persist(patch: Partial<StoredPreferences>): Promise<void> {
    try {
      await this.worker.call('updateSettings', patch);
      this.persisted = { ...this.persisted, ...patch };
    } catch (error) {
      log.warn('Cannot save preferences:', error);
    }
  }
}
