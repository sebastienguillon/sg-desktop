import {
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
  CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { Component, computed, inject, viewChild } from '@angular/core';
import { Icon } from '@sg/ui';
import { posterUrl } from '@shared/desktop-api';
import type { TitleSortField, TitleSummary } from '@shared/model';
import { FilmsStore } from '../../core/films-store';
import { PreferencesStore } from '../../core/preferences-store';
import { gridLayout } from '../../ui/rows/grid-layout';
import { rowNavigation } from '../../ui/rows/row-navigation';
import { sortedBy, TITLE_SORTS } from '../title-sort';

/**
 * The films as a grid of posters, with the same results, keyboard and film shown beside it as the
 * list (see `rowNavigation`): the arrows move in the grid, Enter plays the film.
 */
@Component({
  selector: 'app-film-grid',
  imports: [CdkVirtualScrollViewport, CdkFixedSizeVirtualScroll, CdkVirtualForOf, Icon],
  templateUrl: './film-grid.html',
  styleUrls: ['../../ui/rows/rows.css', './film-grid.css'],
})
export class FilmGrid {
  private readonly store = inject(FilmsStore);
  private readonly preferences = inject(PreferencesStore);
  private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

  protected readonly sorts = TITLE_SORTS;
  protected readonly sort = this.preferences.titleSort;
  protected readonly focusedId = this.store.focusedId;
  /** Keeps grid row elements mounted across list refreshes so tiles and posters stay in place. */
  protected readonly trackRow = (index: number): number => index;
  protected readonly layout = computed(() => gridLayout(this.nav.width()));
  protected readonly columnsTemplate = computed(
    () => `repeat(${this.layout().columns.toString()}, minmax(0, 1fr))`,
  );
  protected readonly nav = rowNavigation({
    list: this.store.list,
    viewport: this.viewport,
    rowHeight: computed(() => this.layout().rowHeight),
    columns: computed(() => this.layout().columns),
    idPrefix: 'film',
    activate: (id, alternate) => {
      void (alternate ? this.store.reveal(id) : this.store.play(id));
    },
  });

  /** Puts the keyboard in the grid, on its first film when on none. */
  focus(): void {
    this.nav.focus();
  }

  protected summary(id: number): TitleSummary | undefined {
    return this.store.summary(id);
  }

  /** Where the poster of `film` is shown from; `null` when it has none. */
  protected posterOf(film: TitleSummary): string | null {
    return film.poster === null ? null : posterUrl(film.poster, film.lookedUpAt);
  }

  /** `1988 · Martin Vance`; who it was found by instead of who directed it, when searched so. */
  protected facts(film: TitleSummary): string {
    return [film.year?.toString() ?? '', film.match ?? film.directors]
      .filter((part) => part !== '')
      .join(' · ');
  }

  /** Sorts by `field`; a second click on the same one turns the order around. */
  protected sortBy(field: TitleSortField): void {
    this.sort.update((sort) => sortedBy(sort, field));
  }
}
