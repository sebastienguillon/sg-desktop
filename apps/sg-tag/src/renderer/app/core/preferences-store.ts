import type { WritableSignal } from '@angular/core';
import { effect, inject, Injectable, signal } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { Settings, SortOrder } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { WorkerClient } from './worker-client';

const log = createLogger('preferences');

/** Startup never waits longer than this for stored preferences. */
const LOAD_TIMEOUT_MS = 2_000;
const SAVE_DELAY_MS = 400;

type PreferenceKey = keyof Settings;

/** Every key of `Settings`: an object typed `Settings` has all of them and no other. */
const KEYS = Object.keys(DEFAULT_SETTINGS) as readonly PreferenceKey[];

function sameSort(a: SortOrder, b: SortOrder): boolean {
  return a.field === b.field && a.direction === b.direction;
}

/** The fields whose values differ between `a` and `b`. */
function changedKeys(a: Settings, b: Settings): PreferenceKey[] {
  return KEYS.filter((key) => (key === 'sort' ? !sameSort(a.sort, b.sort) : a[key] !== b[key]));
}

function pick(source: Settings, keys: readonly PreferenceKey[]): Partial<Settings> {
  return Object.fromEntries(keys.map((key) => [key, source[key]]));
}

/** User preferences, stored by the indexer so they live next to the library they describe. */
@Injectable({ providedIn: 'root' })
export class PreferencesStore {
  private readonly worker = inject(WorkerClient);
  /**
   * Values last loaded from or persisted to the worker, starting at the defaults. A signal, so that
   * a save finishing compares again: a change made while it was on its way, even back to the value
   * stored before, is saved in turn.
   */
  private readonly persisted = signal<Settings>(DEFAULT_SETTINGS);
  /** Fields edited by the user before a slow startup `getSettings` resolves. */
  private readonly dirty = new Set<PreferenceKey>();
  private loaded = false;

  readonly tileSize = signal(DEFAULT_SETTINGS.tileSize);
  readonly sort = signal<SortOrder>(DEFAULT_SETTINGS.sort);
  readonly sidebarWidth = signal(DEFAULT_SETTINGS.sidebarWidth);
  private readonly videoVolumeValue = signal(DEFAULT_SETTINGS.videoVolume);
  private readonly videoMutedValue = signal(DEFAULT_SETTINGS.videoMuted);
  /** The volume every video starts at, from 0 to 1: the last one set on any video. */
  readonly videoVolume = this.videoVolumeValue.asReadonly();
  /** Whether every video starts muted: as the last video was left. */
  readonly videoMuted = this.videoMutedValue.asReadonly();

  private readonly fields: { readonly [K in PreferenceKey]: WritableSignal<Settings[K]> } = {
    tileSize: this.tileSize,
    sort: this.sort,
    sidebarWidth: this.sidebarWidth,
    videoVolume: this.videoVolumeValue,
    videoMuted: this.videoMutedValue,
  };

  constructor() {
    // Persist only fields that actually changed from the stored values, debounced (the thumbnail
    // size slider and the volume slider fire continuously). Never writes defaults back on a slow or
    // failed load.
    effect((onCleanup) => {
      const current = this.current();
      const changed = changedKeys(current, this.persisted());
      if (!this.loaded) {
        for (const key of changed) {
          this.dirty.add(key);
        }
      }
      if (changed.length === 0) {
        return;
      }
      const patch = pick(current, changed);

      const timer = setTimeout(() => {
        void this.persist(patch);
      }, SAVE_DELAY_MS);
      onCleanup(() => {
        clearTimeout(timer);
      });
    });
  }

  /**
   * Makes `volume` and `muted` those every video starts at, as a player was just set. A volume
   * outside 0 to 1, which no player reports, is ignored.
   */
  setVideoVolume(volume: number, muted: boolean): void {
    if (!(volume >= 0 && volume <= 1)) {
      return;
    }
    this.videoVolumeValue.set(volume);
    this.videoMutedValue.set(muted);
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

  private current(): Settings {
    return {
      tileSize: this.tileSize(),
      sort: this.sort(),
      sidebarWidth: this.sidebarWidth(),
      videoVolume: this.videoVolumeValue(),
      videoMuted: this.videoMutedValue(),
    };
  }

  private applyLoaded(settings: Settings): void {
    this.loaded = true;
    const edited = new Set([...this.dirty, ...changedKeys(this.current(), this.persisted())]);
    const loaded = KEYS.filter((key) => !edited.has(key));
    // Update `persisted` before setting signals so the effect sees zero diff for loaded fields.
    this.persisted.update((persisted) => ({ ...persisted, ...pick(settings, loaded) }));
    for (const key of loaded) {
      this.restore(key, settings[key]);
    }
    this.dirty.clear();
  }

  private restore<K extends PreferenceKey>(key: K, value: Settings[K]): void {
    this.fields[key].set(value);
  }

  private async persist(patch: Partial<Settings>): Promise<void> {
    try {
      await this.worker.call('updateSettings', patch);
      this.persisted.update((persisted) => ({ ...persisted, ...patch }));
    } catch (error) {
      log.warn('Cannot save preferences:', error);
    }
  }
}
