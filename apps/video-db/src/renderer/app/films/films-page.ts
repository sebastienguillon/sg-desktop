import type { ElementRef } from '@angular/core';
import {
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { IconName } from '@sg/ui';
import { focusAfterRender, Icon, ipcErrorMessage } from '@sg/ui';
import { createLogger } from '@sg/electron-kit/shared';
import type { LookupReport, TitleView } from '@shared/model';
import type { SearchHelp } from '../browser/search-bar/search-bar';
import { SearchBar } from '../browser/search-bar/search-bar';
import { StatusBar } from '../browser/status-bar/status-bar';
import { DESKTOP } from '../core/desktop';
import { FilmsStore } from '../core/films-store';
import { lookupWords } from '../core/lookup-words';
import { LookupsStore } from '../core/lookups-store';
import { PreferencesStore } from '../core/preferences-store';
import type { FolderNews } from '../core/rescan-store';
import { RescanStore } from '../core/rescan-store';
import { checkWords, plural, rescanWords } from '../core/scan-words';
import { StatusStore } from '../core/status-store';
import { WorkerClient } from '../core/worker-client';
import { isEditable } from '../ui/keys';
import { Nav } from '../ui/nav/nav';
import { ManyLookups } from '../lookup/many-lookups/many-lookups';
import { FilmDetail } from './film-detail/film-detail';
import { FilmGrid } from './film-grid/film-grid';
import { FilmList } from './film-list/film-list';

const log = createLogger('films');

type EmptyState = 'loading' | 'no-folders' | 'no-films' | 'no-match';

const HELP: readonly SearchHelp[] = [
  {
    example: 'morning fog',
    meaning:
      'films with both words in a title, a director, an actor, a character or the name of a file; ignores case and accents',
  },
  { example: '"morning fog"', meaning: 'the words in that order' },
  { example: 'director:vance', meaning: 'by who directed; also by:' },
  { example: 'actor:bennett', meaning: 'by who plays in it; also cast: and with:' },
  { example: 'character:arthur', meaning: 'by who is played; also role: and as:' },
  { example: 'title:harbor', meaning: 'in titles only' },
  { example: 'year:1988', meaning: 'of that year; year:1980-1989 for a span' },
  { example: 'rating:4', meaning: 'rated 4 or more' },
  { example: 'is:proposed', meaning: 'not looked at yet; also is:confirmed' },
  { example: 'is:seen', meaning: 'also is:unseen and is:rated' },
  {
    example: 'is:missing',
    meaning: 'none of its files is on disk; is:nofile for films without files',
  },
  { example: 'is:new', meaning: 'what the last scan that found new files added' },
  {
    example: 'is:unmatched',
    meaning: 'left to look up by hand: TMDb had no sure match when the films were looked up',
  },
  { example: '-sample', meaning: 'a leading minus excludes' },
];

/** What finds the films that the last scan to find new files made or gave a file to. */
const NEW_FILMS = 'is:new';
/** What finds the films that a lookup of many left to look up by hand. */
const TO_REVIEW = 'is:unmatched';

const VIEWS: readonly {
  readonly view: TitleView;
  readonly label: string;
  readonly hint: string;
  readonly icon: IconName;
}[] = [
  { view: 'details', label: 'Details', hint: 'Details: a film per row', icon: 'list' },
  { view: 'grid', label: 'Grid', hint: 'Grid: the posters', icon: 'grid' },
];

/**
 * The main view: search, the films as a list or a grid, and all that is known of the one the
 * keyboard is on.
 */
@Component({
  selector: 'app-films-page',
  imports: [
    Icon,
    Nav,
    RouterLink,
    SearchBar,
    FilmList,
    FilmGrid,
    FilmDetail,
    ManyLookups,
    StatusBar,
  ],
  templateUrl: './films-page.html',
  styleUrls: ['../ui/page.css', './films-page.css'],
  host: { '(document:keydown)': 'onGlobalKeydown($event)' },
})
export class FilmsPage {
  private readonly store = inject(FilmsStore);
  private readonly status = inject(StatusStore).status;
  private readonly worker = inject(WorkerClient);
  private readonly desktop = inject(DESKTOP);
  private readonly router = inject(Router);
  private readonly preferences = inject(PreferencesStore);
  private readonly rescans = inject(RescanStore);
  private readonly lookups = inject(LookupsStore);
  private readonly injector = inject(Injector);

  private readonly searchBar = viewChild.required(SearchBar);
  private readonly list = viewChild(FilmList);
  private readonly grid = viewChild(FilmGrid);
  private readonly manyLookups = viewChild.required(ManyLookups);
  private readonly lookUpButton = viewChild<ElementRef<HTMLButtonElement>>('lookUpBtn');
  private readonly stopLookupsButton = viewChild<ElementRef<HTMLButtonElement>>('stopLookupsBtn');
  private readonly rootsRevision = signal(0);
  private readonly isMac = this.desktop.platform === 'darwin';

  protected readonly help = HELP;
  protected readonly views = VIEWS;
  protected readonly view = this.preferences.titleView;
  protected readonly query = this.store.query;
  protected readonly focusedId = this.store.focusedId;
  protected readonly addError = signal<string | null>(null);
  /** What the last export wrote, or why it could not. */
  protected readonly exported = signal<string | null>(null);

  private readonly roots = resource({
    params: () => ({ connection: this.worker.generation(), revision: this.rootsRevision() }),
    loader: () => this.worker.call('listRoots'),
  });

  /** How many film folders are listed; `undefined` until known. */
  protected readonly filmFolders = computed(
    () => this.roots.value()?.filter((root) => root.kind === 'films').length,
  );

  protected readonly emptyState = computed<EmptyState | null>(() => {
    if (this.store.ids().length > 0) {
      return null;
    }
    const folders = this.filmFolders();
    if (folders === undefined || !this.store.searched()) {
      return 'loading';
    }
    if (folders === 0 && (this.status()?.titleCount ?? 0) === 0) {
      return 'no-folders';
    }
    return this.query().trim() === '' ? 'no-films' : 'no-match';
  });

  /** The film folders are being scanned again. */
  protected readonly rescanning = computed(() => this.rescans.rescanning() === 'films');
  /** A scan runs, here or on the Folders page: one runs at a time. */
  protected readonly scanBusy = this.rescans.busy;
  protected readonly rescanError = this.rescans.error;
  /** What to say of the film folders: what the last rescan did, or what changed in them. */
  protected readonly news = computed(() => this.rescans.news('films'));
  protected readonly newsWords = computed(() => {
    const news = this.news();
    if (news === null) {
      return [];
    }
    return news.type === 'rescanned' ? rescanWords(news.report) : checkWords(news.changes);
  });
  /** `Show 3 new films`, after a rescan that made some, unless they are shown. */
  protected readonly showNew = computed(() => {
    const news = this.news();
    if (news?.type !== 'rescanned' || news.report.newTitles === 0) {
      return null;
    }
    return this.query().trim() === NEW_FILMS
      ? null
      : `Show ${plural(news.report.newTitles, 'new film')}`;
  });
  /** Some folders were left as they were: the Folders page says why. */
  protected readonly heldFolders = computed(() => {
    const news = this.news();
    return news?.type === 'rescanned' && news.report.held.length > 0;
  });

  /** Films shown: what a lookup of many is given. */
  protected readonly shown = computed(() => this.store.ids().length);
  /** Films are being looked up. */
  protected readonly lookingUp = computed(() => this.lookups.running()?.subject === 'film');
  /** Shows are being looked up: films wait for them to end. */
  protected readonly showsLookedUp = computed(() => this.lookups.running()?.subject === 'show');
  protected readonly lookupError = computed(() => {
    const error = this.lookups.error();
    return error?.subject === 'film' ? error.message : null;
  });
  /** What the last lookups of films did, unless put away. */
  protected readonly lookupReport = computed(() => {
    const report = this.lookups.report();
    return report?.subject === 'film' ? report : null;
  });
  protected readonly lookupSentences = computed(() => {
    const report = this.lookupReport();
    return report === null ? [] : lookupWords(report);
  });
  /** `Show the 40 to review`, after lookups that left some, unless they are shown. */
  protected readonly showToReview = computed(() => {
    const report = this.lookupReport();
    if (report === null || report.missed === 0 || this.query().trim() === TO_REVIEW) {
      return null;
    }
    return `Show the ${report.missed.toLocaleString('en-US')} to review`;
  });

  protected readonly listed = computed(() => {
    const shown = this.store.ids().length;
    const total = this.status()?.titleCount ?? shown;
    return shown === total
      ? plural(total, 'film')
      : `${shown.toLocaleString('en-US')} of ${plural(total, 'film')}`;
  });
  protected readonly note = computed(() => this.store.error() ?? this.exported());

  constructor() {
    const unsubscribe = this.worker.on('rootsChanged', () => {
      this.rootsRevision.update((value) => value + 1);
    });
    inject(DestroyRef).onDestroy(unsubscribe);
  }

  protected focusList(): void {
    (this.grid() ?? this.list())?.focus();
  }

  /** Lists a folder, then shows the page where it is scanned: nothing is read before that. */
  protected async addFolder(): Promise<void> {
    this.addError.set(null);
    const path = await this.desktop.pickFolder();
    if (path === null) {
      return;
    }
    try {
      await this.worker.call('addRoot', path, 'films');
      await this.router.navigate(['/folders']);
    } catch (error) {
      log.warn('Cannot add folder:', error);
      this.addError.set(error instanceof Error ? error.message : String(error));
    }
  }

  /** Scans all the film folders again; what it did shows above the films once it ends. */
  protected rescan(): void {
    if (this.scanBusy()) {
      return;
    }
    void this.rescans.rescan('films');
  }

  protected stopRescan(): void {
    this.rescans.stop();
  }

  protected showNewFilms(): void {
    this.query.set(NEW_FILMS);
  }

  protected dismiss(news: FolderNews): void {
    this.rescans.dismiss(news);
  }

  protected dismissError(): void {
    this.rescanError.set(null);
  }

  /** Says what looking up the films shown would do, and does it once the user agrees. */
  protected lookUpShown(): void {
    if (this.shown() === 0 || this.showsLookedUp()) {
      return;
    }
    void this.manyLookups().open(Array.from(this.store.ids()), 'film');
  }

  protected returnFocusToLookUp(): void {
    focusAfterRender(
      this.injector,
      () => this.lookUpButton()?.nativeElement ?? this.stopLookupsButton()?.nativeElement,
    );
  }

  protected stopLookups(): void {
    this.lookups.stop();
  }

  protected showToReviewFilms(): void {
    this.query.set(TO_REVIEW);
  }

  protected dismissLookups(report: LookupReport): void {
    this.lookups.dismiss(report);
  }

  protected dismissLookupError(): void {
    this.lookups.error.set(null);
  }

  /** Writes all of the catalog to a file that the user chooses. */
  protected async export(): Promise<void> {
    this.exported.set(null);
    try {
      const summary = await this.desktop.exportCatalog();
      if (summary !== null) {
        this.exported.set(
          `Exported ${plural(summary.titles, 'film')}, ${plural(summary.shows, 'show')} and ${plural(summary.files, 'file')} to ${summary.path}`,
        );
      }
    } catch (error) {
      log.warn('Cannot export:', error);
      this.exported.set(`Cannot export the catalog: ${ipcErrorMessage(error)}`);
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
