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
import { focusAfterRender, Icon } from '@sg/ui';
import { createLogger } from '@sg/electron-kit/shared';
import type { LookupReport } from '@shared/model';
import type { SearchHelp } from '../browser/search-bar/search-bar';
import { SearchBar } from '../browser/search-bar/search-bar';
import { StatusBar } from '../browser/status-bar/status-bar';
import { DESKTOP } from '../core/desktop';
import { lookupWords } from '../core/lookup-words';
import { LookupsStore } from '../core/lookups-store';
import type { FolderNews } from '../core/rescan-store';
import { RescanStore } from '../core/rescan-store';
import { checkWords, plural, rescanWords } from '../core/scan-words';
import { SeriesStore } from '../core/series-store';
import { StatusStore } from '../core/status-store';
import { WorkerClient } from '../core/worker-client';
import { ManyLookups } from '../lookup/many-lookups/many-lookups';
import { isEditable } from '../ui/keys';
import { Nav } from '../ui/nav/nav';
import { ShowDetail } from './show-detail/show-detail';
import { ShowList } from './show-list/show-list';

const log = createLogger('series');

type EmptyState = 'loading' | 'no-folders' | 'no-shows' | 'no-match';

const HELP: readonly SearchHelp[] = [
  {
    example: 'pine ridge',
    meaning:
      'shows with both words in their name, the title of an episode or the name of a file; ignores case and accents',
  },
  { example: '"the rainstorms"', meaning: 'the words in that order' },
  { example: 'title:harbor', meaning: 'in the names of shows and the titles of episodes only' },
  { example: 'year:1991', meaning: 'begun that year; year:1990-1999 for a span' },
  { example: 'rating:4', meaning: 'rated 4 or more' },
  { example: 'is:proposed', meaning: 'not looked at yet; also is:confirmed' },
  {
    example: 'is:unseen',
    meaning: 'with an episode not seen yet; is:seen when all of them were; also is:rated',
  },
  {
    example: 'is:missing',
    meaning: 'none of its files is on disk; is:nofile for shows without files',
  },
  { example: 'is:new', meaning: 'what the last scan that found new files added' },
  { example: 'is:lookedup', meaning: 'found on TMDb' },
  {
    example: 'is:unmatched',
    meaning: 'left to look up by hand: TMDb had no sure match when the shows were looked up',
  },
  { example: '-sample', meaning: 'a leading minus excludes' },
];

/** What finds the shows that the last scan to find new files made or gave a file to. */
const NEW_SHOWS = 'is:new';
/** What finds the shows that a lookup of many left to look up by hand. */
const TO_REVIEW = 'is:unmatched';

/**
 * The shows: search, the list of them, and the seasons and episodes of the one the keyboard is on.
 */
@Component({
  selector: 'app-series-page',
  imports: [Icon, Nav, RouterLink, SearchBar, ShowList, ShowDetail, ManyLookups, StatusBar],
  templateUrl: './series-page.html',
  styleUrls: ['../ui/page.css', '../films/films-page.css'],
  host: { '(document:keydown)': 'onGlobalKeydown($event)' },
})
export class SeriesPage {
  private readonly store = inject(SeriesStore);
  private readonly status = inject(StatusStore).status;
  private readonly worker = inject(WorkerClient);
  private readonly desktop = inject(DESKTOP);
  private readonly router = inject(Router);
  private readonly rescans = inject(RescanStore);
  private readonly lookups = inject(LookupsStore);
  private readonly injector = inject(Injector);

  private readonly searchBar = viewChild.required(SearchBar);
  private readonly list = viewChild(ShowList);
  private readonly manyLookups = viewChild.required(ManyLookups);
  private readonly lookUpButton = viewChild<ElementRef<HTMLButtonElement>>('lookUpBtn');
  private readonly stopLookupsButton = viewChild<ElementRef<HTMLButtonElement>>('stopLookupsBtn');
  private readonly rootsRevision = signal(0);
  private readonly isMac = this.desktop.platform === 'darwin';

  protected readonly help = HELP;
  protected readonly query = this.store.query;
  protected readonly focusedId = this.store.focusedId;
  protected readonly addError = signal<string | null>(null);

  private readonly roots = resource({
    params: () => ({ connection: this.worker.generation(), revision: this.rootsRevision() }),
    loader: () => this.worker.call('listRoots'),
  });

  /** How many series folders are listed; `undefined` until known. */
  protected readonly seriesFolders = computed(
    () => this.roots.value()?.filter((root) => root.kind === 'series').length,
  );

  protected readonly emptyState = computed<EmptyState | null>(() => {
    if (this.store.ids().length > 0) {
      return null;
    }
    const folders = this.seriesFolders();
    if (folders === undefined || !this.store.searched()) {
      return 'loading';
    }
    if (folders === 0 && (this.status()?.showCount ?? 0) === 0) {
      return 'no-folders';
    }
    return this.query().trim() === '' ? 'no-shows' : 'no-match';
  });

  /** The series folders are being scanned again. */
  protected readonly rescanning = computed(() => this.rescans.rescanning() === 'series');
  /** A scan runs, here or on the Folders page: one runs at a time. */
  protected readonly scanBusy = this.rescans.busy;
  protected readonly rescanError = this.rescans.error;
  /** What to say of the series folders: what the last rescan did, or what changed in them. */
  protected readonly news = computed(() => this.rescans.news('series'));
  protected readonly newsWords = computed(() => {
    const news = this.news();
    if (news === null) {
      return [];
    }
    return news.type === 'rescanned' ? rescanWords(news.report) : checkWords(news.changes);
  });
  /** `Show 3 new shows`, after a rescan that made some, unless they are shown. */
  protected readonly showNew = computed(() => {
    const news = this.news();
    if (news?.type !== 'rescanned' || news.report.newTitles === 0) {
      return null;
    }
    return this.query().trim() === NEW_SHOWS
      ? null
      : `Show ${plural(news.report.newTitles, 'new show')}`;
  });
  /** Some folders were left as they were: the Folders page says why. */
  protected readonly heldFolders = computed(() => {
    const news = this.news();
    return news?.type === 'rescanned' && news.report.held.length > 0;
  });

  /** Shows listed: what a lookup of many is given. */
  protected readonly listedCount = computed(() => this.store.ids().length);
  /** The catalog has shows: they can be looked up. */
  protected readonly hasShows = computed(() => (this.status()?.showCount ?? 0) > 0);
  /** Shows are being looked up. */
  protected readonly lookingUp = computed(() => this.lookups.running()?.subject === 'show');
  /** Films are being looked up: shows wait for them to end. */
  protected readonly filmsLookedUp = computed(() => this.lookups.running()?.subject === 'film');
  protected readonly lookupError = computed(() => {
    const error = this.lookups.error();
    return error?.subject === 'show' ? error.message : null;
  });
  /** What the last lookups of shows did, unless put away. */
  protected readonly lookupReport = computed(() => {
    const report = this.lookups.report();
    return report?.subject === 'show' ? report : null;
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
    const total = this.status()?.showCount ?? shown;
    return shown === total
      ? plural(total, 'show')
      : `${shown.toLocaleString('en-US')} of ${plural(total, 'show')}`;
  });
  protected readonly note = this.store.error;

  constructor() {
    const unsubscribe = this.worker.on('rootsChanged', () => {
      this.rootsRevision.update((value) => value + 1);
    });
    inject(DestroyRef).onDestroy(unsubscribe);
  }

  protected focusList(): void {
    this.list()?.focus();
  }

  /** Lists a folder, then shows the page where it is scanned: nothing is read before that. */
  protected async addFolder(): Promise<void> {
    this.addError.set(null);
    const path = await this.desktop.pickFolder();
    if (path === null) {
      return;
    }
    try {
      await this.worker.call('addRoot', path, 'series');
      await this.router.navigate(['/folders']);
    } catch (error) {
      log.warn('Cannot add folder:', error);
      this.addError.set(error instanceof Error ? error.message : String(error));
    }
  }

  /** Scans all the series folders again; what it did shows above the shows once it ends. */
  protected rescan(): void {
    if (this.scanBusy()) {
      return;
    }
    void this.rescans.rescan('series');
  }

  protected stopRescan(): void {
    this.rescans.stop();
  }

  protected showNewShows(): void {
    this.query.set(NEW_SHOWS);
  }

  protected dismiss(news: FolderNews): void {
    this.rescans.dismiss(news);
  }

  protected dismissError(): void {
    this.rescanError.set(null);
  }

  /** Says what looking up the shows listed would do, and does it once the user agrees. */
  protected lookUpListed(): void {
    if (this.listedCount() === 0 || this.filmsLookedUp()) {
      return;
    }
    void this.manyLookups().open(Array.from(this.store.ids()), 'show');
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

  protected showToReviewShows(): void {
    this.query.set(TO_REVIEW);
  }

  protected dismissLookups(report: LookupReport): void {
    this.lookups.dismiss(report);
  }

  protected dismissLookupError(): void {
    this.lookups.error.set(null);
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
