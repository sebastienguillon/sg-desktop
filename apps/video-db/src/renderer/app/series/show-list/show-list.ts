import {
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
  CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { DatePipe } from '@angular/common';
import { Component, inject, viewChild } from '@angular/core';
import type { ShowSummary } from '@shared/model';
import { plural } from '../../core/scan-words';
import { SeriesStore } from '../../core/series-store';
import { Icon } from '../../ui/icon/icon';
import { rowNavigation } from '../../ui/rows/row-navigation';

/** Must equal `--row-height` in the stylesheet: the virtual scroll counts on it. */
const ROW_HEIGHT = 30;

const COLUMNS: readonly { readonly label: string; readonly numeric?: boolean }[] = [
  { label: 'Show' },
  { label: 'Year', numeric: true },
  { label: 'Episodes', numeric: true },
  { label: 'Seen', numeric: true },
  { label: 'Added' },
];

/**
 * The list of shows, one per row (see `rowNavigation`), by name. Enter plays the first episode not
 * seen yet.
 */
@Component({
  selector: 'app-show-list',
  imports: [CdkVirtualScrollViewport, CdkFixedSizeVirtualScroll, CdkVirtualForOf, DatePipe, Icon],
  templateUrl: './show-list.html',
  styleUrls: ['../../ui/rows/rows.css', '../../films/film-list/film-list.css', './show-list.css'],
})
export class ShowList {
  private readonly store = inject(SeriesStore);
  private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly columns = COLUMNS;
  protected readonly focusedId = this.store.focusedId;
  protected readonly nav = rowNavigation({
    list: this.store.list,
    viewport: this.viewport,
    rowHeight: ROW_HEIGHT,
    idPrefix: 'show',
    activate: (id, alternate) => {
      void (alternate ? this.store.reveal(id) : this.store.play(id));
    },
  });

  /** Puts the keyboard in the list, on its first row when on none. */
  focus(): void {
    this.nav.focus();
  }

  protected summary(id: number): ShowSummary | undefined {
    return this.store.summary(id);
  }

  /** `3 seasons`; nothing for a show of one season, or none. */
  protected seasons(show: ShowSummary): string {
    return show.seasons > 1 ? plural(show.seasons, 'season') : '';
  }
}
