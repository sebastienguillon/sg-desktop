import {
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
  CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { Component, inject, viewChild } from '@angular/core';
import type { PersonSummary } from '@shared/model';
import { PeopleStore } from '../../core/people-store';
import { rowNavigation } from '../../ui/rows/row-navigation';

/** Must equal `--row-height` in the stylesheet: the virtual scroll counts on it. */
const ROW_HEIGHT = 30;

const COLUMNS: readonly { readonly label: string; readonly title: string; numeric?: boolean }[] = [
  { label: 'Name', title: 'The name credits show; the other spellings that find them too' },
  { label: 'Directed', title: 'Films they directed', numeric: true },
  { label: 'Played in', title: 'Films they are in the cast of', numeric: true },
  { label: 'Shows', title: 'Shows they created or are in', numeric: true },
];

/** The list of people, one per row (see `rowNavigation`), by name. */
@Component({
  selector: 'app-person-list',
  imports: [CdkVirtualScrollViewport, CdkFixedSizeVirtualScroll, CdkVirtualForOf],
  templateUrl: './person-list.html',
  styleUrls: ['../../ui/rows/rows.css', '../../films/film-list/film-list.css', './person-list.css'],
})
export class PersonList {
  private readonly store = inject(PeopleStore);
  private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly columns = COLUMNS;
  protected readonly focusedId = this.store.focusedId;
  protected readonly nav = rowNavigation({
    list: this.store.list,
    viewport: this.viewport,
    rowHeight: ROW_HEIGHT,
    idPrefix: 'person',
    // A person is not played: Enter does nothing more than the keyboard being on them.
    activate: () => undefined,
  });

  /** Puts the keyboard in the list, on its first row when on none. */
  focus(): void {
    this.nav.focus();
  }

  protected summary(id: number): PersonSummary | undefined {
    return this.store.summary(id);
  }

  /** A count, or nothing for none. */
  protected count(value: number): string {
    return value === 0 ? '' : value.toLocaleString('en-US');
  }
}
