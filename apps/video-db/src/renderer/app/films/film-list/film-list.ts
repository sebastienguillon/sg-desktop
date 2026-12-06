import {
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
  CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { DatePipe } from '@angular/common';
import { Component, inject, viewChild } from '@angular/core';
import type { TitleSortField, TitleSummary } from '@shared/model';
import { FilmsStore } from '../../core/films-store';
import { PreferencesStore } from '../../core/preferences-store';
import { plural } from '../../core/scan-words';
import { MinutesPipe } from '../../ui/format/minutes-pipe';
import { Icon } from '../../ui/icon/icon';
import { rowNavigation } from '../../ui/rows/row-navigation';
import { sortedBy } from '../title-sort';

/** Must equal `--row-height` in the stylesheet: the virtual scroll counts on it. */
const ROW_HEIGHT = 30;

interface Column {
  /** What the column sorts by; `null` for a column that does not sort. */
  readonly field: TitleSortField | null;
  readonly label: string;
  readonly numeric?: boolean;
}

const COLUMNS: readonly Column[] = [
  { field: 'name', label: 'Title' },
  { field: 'year', label: 'Year', numeric: true },
  { field: null, label: 'Director' },
  { field: null, label: 'Length', numeric: true },
  { field: 'added', label: 'Added' },
];

/** The list of films, one per row (see `rowNavigation`). Enter plays the film. */
@Component({
  selector: 'app-film-list',
  imports: [
    CdkVirtualScrollViewport,
    CdkFixedSizeVirtualScroll,
    CdkVirtualForOf,
    DatePipe,
    MinutesPipe,
    Icon,
  ],
  templateUrl: './film-list.html',
  styleUrls: ['../../ui/rows/rows.css', './film-list.css'],
})
export class FilmList {
  private readonly store = inject(FilmsStore);
  private readonly preferences = inject(PreferencesStore);
  private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly columns = COLUMNS;
  protected readonly sort = this.preferences.titleSort;
  protected readonly focusedId = this.store.focusedId;
  protected readonly nav = rowNavigation({
    list: this.store.list,
    viewport: this.viewport,
    rowHeight: ROW_HEIGHT,
    idPrefix: 'film',
    activate: (id, alternate) => {
      void (alternate ? this.store.reveal(id) : this.store.play(id));
    },
  });

  /** Puts the keyboard in the list, on its first row when on none. */
  focus(): void {
    this.nav.focus();
  }

  protected summary(id: number): TitleSummary | undefined {
    return this.store.summary(id);
  }

  /** `2 copies, 3 extras`; nothing for a film that is one file. */
  protected files(film: TitleSummary): string {
    return [
      film.copies > 1 ? plural(film.copies, 'copy', 'copies') : '',
      film.extras > 0 ? plural(film.extras, 'extra') : '',
    ]
      .filter((part) => part !== '')
      .join(', ');
  }

  /** Sorts by `field`; a second click on the same column turns the order around. */
  protected sortBy(field: TitleSortField): void {
    this.sort.update((sort) => sortedBy(sort, field));
  }
}
