import type { ElementRef } from '@angular/core';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  inject,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, Splitter } from '@sg/ui';
import { createLogger } from '@sg/electron-kit/shared';
import type { SortField } from '@shared/model';
import { DEFAULT_SETTINGS, SIDEBAR_WIDTH, TILE_SIZE } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { LibraryStore } from '../core/library-store';
import { PreferencesStore } from '../core/preferences-store';
import { WorkerClient } from '../core/worker-client';
import { DetailsPanel } from './details-panel/details-panel';
import { FileGrid } from './file-grid/file-grid';
import { hasTerm, toggleTerm } from './query-terms';
import { SearchBar } from './search-bar/search-bar';
import { StatusBar } from './status-bar/status-bar';

const log = createLogger('browser');

type EmptyState = 'loading' | 'no-folders' | 'indexing' | 'no-files' | 'no-match';

const DUPLICATES_QUERY = 'is:duplicate';
const UNTAGGED_TERM = 'is:untagged';
const FAVORITE_TERM = 'is:favorite';
/** The grid keeps room for a few tiles, however wide the details panel is made. */
const GRID_MIN_WIDTH = 320;

/** The main view: search, thumbnail grid, details sidebar. */
@Component({
  selector: 'app-browser-page',
  imports: [Icon, RouterLink, SearchBar, FileGrid, DetailsPanel, StatusBar, Splitter],
  templateUrl: './browser-page.html',
  styleUrl: './browser-page.css',
  host: { '(document:keydown)': 'onGlobalKeydown($event)' },
})
export class BrowserPage {
  private readonly store = inject(LibraryStore);
  private readonly preferences = inject(PreferencesStore);
  private readonly worker = inject(WorkerClient);
  private readonly desktop = inject(DESKTOP);

  private readonly searchBar = viewChild.required(SearchBar);
  private readonly grid = viewChild(FileGrid);
  private readonly details = viewChild(DetailsPanel);
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');
  private readonly rootsRevision = signal(0);
  private readonly isMac = this.desktop.platform === 'darwin';

  protected readonly tileRange = TILE_SIZE;
  protected readonly tileSize = this.preferences.tileSize;
  protected readonly sort = this.preferences.sort;
  protected readonly query = this.store.query;
  protected readonly sidebarOpen = signal(true);
  protected readonly minSidebarWidth = SIDEBAR_WIDTH.min;
  protected readonly defaultSidebarWidth = DEFAULT_SETTINGS.sidebarWidth;
  /** The width the body has room for, the grid keeping its share. */
  private readonly sidebarRoom = signal<number>(SIDEBAR_WIDTH.max);
  protected readonly maxSidebarWidth = computed(() =>
    Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, this.sidebarRoom())),
  );
  /** While the handle is dragged: the width it gives. */
  private readonly draggedSidebarWidth = signal<number | null>(null);
  /** The width shown: the one kept, within what the window has room for. */
  protected readonly sidebarWidth = computed(() =>
    Math.min(this.maxSidebarWidth(), this.draggedSidebarWidth() ?? this.preferences.sidebarWidth()),
  );
  protected readonly addError = signal<string | null>(null);
  protected readonly duplicatesQuery = DUPLICATES_QUERY;
  protected readonly untaggedTerm = UNTAGGED_TERM;
  /** The search keeps only files without tags: the Untagged button shows as pressed. */
  protected readonly untaggedOnly = computed(() => hasTerm(this.query(), UNTAGGED_TERM));
  protected readonly favoriteTerm = FAVORITE_TERM;
  /** The search keeps only favorites: the Favorites button shows as pressed. */
  protected readonly favoritesOnly = computed(() => hasTerm(this.query(), FAVORITE_TERM));
  private readonly checkingDuplicates = signal(false);
  /** A duplicate check runs, started here or from another window. */
  protected readonly findingDuplicates = computed(
    () => this.checkingDuplicates() || (this.store.status()?.duplicateCheck ?? null) !== null,
  );

  private readonly roots = resource({
    params: () => ({ connection: this.worker.generation(), revision: this.rootsRevision() }),
    loader: () => this.worker.call('listRoots'),
  });

  protected readonly emptyState = computed<EmptyState | null>(() => {
    if (this.store.ids().length > 0) {
      return null;
    }
    const roots = this.roots.value();
    if (roots === undefined || !this.store.searched()) {
      return 'loading';
    }
    if (roots.length === 0) {
      return 'no-folders';
    }
    if (this.query().trim() !== '') {
      return 'no-match';
    }
    return this.store.status()?.scanning === null ? 'no-files' : 'indexing';
  });

  constructor() {
    const unsubscribe = this.worker.on('rootsChanged', () => {
      this.rootsRevision.update((value) => value + 1);
    });
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(unsubscribe);
    afterNextRender(() => {
      const observer = new ResizeObserver(([entry]) => {
        if (entry !== undefined) {
          this.sidebarRoom.set(Math.floor(entry.contentRect.width) - GRID_MIN_WIDTH);
        }
      });
      observer.observe(this.body().nativeElement);
      destroyRef.onDestroy(() => {
        observer.disconnect();
      });
    });
  }

  protected setTileSize(event: Event): void {
    this.tileSize.set(Number((event.target as HTMLInputElement).value));
  }

  protected setSortField(event: Event): void {
    const field = (event.target as HTMLSelectElement).value as SortField;
    this.sort.update((sort) => ({ ...sort, field }));
  }

  protected toggleSortDirection(): void {
    this.sort.update((sort) => ({ ...sort, direction: sort.direction === 'asc' ? 'desc' : 'asc' }));
  }

  protected toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  protected onSidebarResized(width: number): void {
    this.draggedSidebarWidth.set(width);
  }

  protected onSidebarCommitted(width: number): void {
    this.draggedSidebarWidth.set(null);
    this.preferences.sidebarWidth.set(width);
  }

  protected focusGrid(): void {
    this.grid()?.focus();
  }

  protected focusTagInput(): void {
    this.sidebarOpen.set(true);
    // The panel may only now be created.
    queueMicrotask(() => this.details()?.focusTagInput());
  }

  /** Adds `is:untagged` to the search, or takes it out; the rest of the query is kept. */
  protected toggleUntagged(): void {
    this.query.update((query) => toggleTerm(query, UNTAGGED_TERM));
  }

  /** Adds `is:favorite` to the search, or takes it out; the rest of the query is kept. */
  protected toggleFavorites(): void {
    this.query.update((query) => toggleTerm(query, FAVORITE_TERM));
  }

  /** Checks the whole library, then lists the files that have an identical copy. */
  protected async findDuplicates(): Promise<void> {
    this.checkingDuplicates.set(true);
    try {
      await this.worker.call('findDuplicates');
      this.query.set(DUPLICATES_QUERY);
    } catch (error) {
      log.error('Cannot look for duplicates:', error);
    } finally {
      this.checkingDuplicates.set(false);
    }
  }

  protected async addFolder(): Promise<void> {
    this.addError.set(null);
    const path = await this.desktop.pickFolder();
    if (path === null) {
      return;
    }
    try {
      await this.worker.call('addRoot', path);
    } catch (error) {
      log.warn('Cannot add folder:', error);
      this.addError.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected onGlobalKeydown(event: KeyboardEvent): void {
    const modifier = this.isMac ? event.metaKey : event.ctrlKey;
    // ⌘/Ctrl-comma and ⌘/Ctrl-Shift-T are the app's (`App`): they work from every page.
    if (modifier && event.key === 'f') {
      event.preventDefault();
      this.searchBar().focus();
    } else if (event.key === '/' && !isEditable(event.target)) {
      event.preventDefault();
      this.searchBar().focus();
    }
  }
}

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}
