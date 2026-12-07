import {
  Component,
  computed,
  DestroyRef,
  inject,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Icon, revealLabel } from '@sg/ui';
import type { FileSummary, LibraryRoot } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { FilmsStore } from '../core/films-store';
import { LibraryStore } from '../core/library-store';
import { plural } from '../core/scan-words';
import { SeriesStore } from '../core/series-store';
import { WorkerClient } from '../core/worker-client';
import { FilmPicker } from '../films/film-picker/film-picker';
import { isEditable } from '../ui/keys';
import { Nav } from '../ui/nav/nav';
import { FileList } from './file-list/file-list';
import type { SearchHelp } from './search-bar/search-bar';
import { SearchBar } from './search-bar/search-bar';
import { StatusBar } from './status-bar/status-bar';

type EmptyState = 'loading' | 'no-folders' | 'no-files' | 'no-match';

const HELP: readonly SearchHelp[] = [
  {
    example: 'glass city',
    meaning: 'file names or folders that hold both words, in any order; ignores case and accents',
  },
  { example: '"glass city"', meaning: 'the words as typed, in that order' },
  { example: '-sample', meaning: 'a leading minus excludes' },
  {
    example: 'is:missing',
    meaning: 'files no longer found by the last scan of their folder; also is:present',
  },
  { example: 'is:duplicate', meaning: 'files with the same content as another file on disk' },
  { example: 'is:unreadable', meaning: 'files whose content could not be read' },
  { example: 'is:nofilm', meaning: 'files that are not a file of any film' },
];

/** The files as they are on disk: search, the list, and what to do with the one the keyboard is on. */
@Component({
  selector: 'app-browser-page',
  imports: [Icon, Nav, RouterLink, SearchBar, FileList, StatusBar, FilmPicker],
  templateUrl: './browser-page.html',
  styleUrls: ['../ui/page.css', './browser-page.css'],
  host: { '(document:keydown)': 'onGlobalKeydown($event)' },
})
export class BrowserPage {
  private readonly store = inject(LibraryStore);
  private readonly films = inject(FilmsStore);
  private readonly series = inject(SeriesStore);
  private readonly worker = inject(WorkerClient);
  private readonly desktop = inject(DESKTOP);
  private readonly router = inject(Router);

  private readonly searchBar = viewChild.required(SearchBar);
  private readonly list = viewChild(FileList);
  private readonly picker = viewChild.required(FilmPicker);
  private readonly rootsRevision = signal(0);
  private readonly isMac = this.desktop.platform === 'darwin';

  protected readonly revealLabel = revealLabel(this.desktop.platform);
  protected readonly help = HELP;
  protected readonly query = this.store.query;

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
    return this.query().trim() === '' ? 'no-files' : 'no-match';
  });

  /** The file the keyboard is on, once its row is loaded. */
  protected readonly focused = computed<FileSummary | undefined>(() => {
    const id = this.store.focusedId();
    return id === undefined ? undefined : this.store.summary(id);
  });
  protected readonly focusedPath = computed(() => {
    const file = this.focused();
    const root = this.roots.value()?.find((candidate) => candidate.id === file?.rootId);
    return file === undefined || root === undefined ? null : displayPath(root, file);
  });

  protected readonly listed = computed(() => {
    const shown = this.store.ids().length;
    const total = this.store.status()?.fileCount ?? shown;
    return shown === total
      ? plural(total, 'file')
      : `${shown.toLocaleString('en-US')} of ${plural(total, 'file')}`;
  });
  protected readonly note = computed(() => {
    const count = this.store.status()?.missingCount ?? 0;
    return this.films.error() ?? (count === 0 ? null : `${count.toLocaleString('en-US')} missing`);
  });

  constructor() {
    const unsubscribe = this.worker.on('rootsChanged', () => {
      this.rootsRevision.update((value) => value + 1);
    });
    inject(DestroyRef).onDestroy(unsubscribe);
  }

  protected focusList(): void {
    this.list()?.focus();
  }

  protected open(id: number): void {
    this.store.open(id);
  }

  protected reveal(id: number): void {
    this.store.reveal(id);
  }

  /** Shows the film that the file is a file of. */
  protected async showFilm(titleId: number): Promise<void> {
    this.films.show(titleId);
    await this.router.navigate(['/']);
  }

  /** Shows the show that the file is an episode, or an extra, of. */
  protected async showShow(showId: number): Promise<void> {
    this.series.show(showId);
    await this.router.navigate(['/series']);
  }

  /** Makes a film of a file that has none, named after it, and shows it. */
  protected async newFilm(file: FileSummary): Promise<void> {
    await this.films.moveFile(file.id, null, null);
    if (this.films.error() === null) {
      this.films.query.set('');
      await this.router.navigate(['/']);
    }
  }

  /** Gives a file that has no film to one that the user picks. */
  protected async addToFilm(file: FileSummary): Promise<void> {
    const to = await this.picker().pick(`Which film is “${file.name}” a file of?`, null);
    if (to !== null) {
      await this.films.moveFile(file.id, null, to);
    }
  }

  protected onGlobalKeydown(event: KeyboardEvent): void {
    const modifier = this.isMac ? event.metaKey : event.ctrlKey;
    if (modifier && event.key === 'f') {
      event.preventDefault();
      this.searchBar().focus();
    } else if (event.key === '/' && !isEditable(event.target)) {
      event.preventDefault();
      this.searchBar().focus();
    }
  }
}

/** The path of `file` on this computer, written as its folder is. */
function displayPath(root: LibraryRoot, file: FileSummary): string {
  const separator = root.path.includes('\\') ? '\\' : '/';
  const base = root.path.endsWith(separator) ? root.path.slice(0, -1) : root.path;
  return [base, ...file.dir.split('/').filter((part) => part !== ''), file.name].join(separator);
}
