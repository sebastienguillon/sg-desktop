import {
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
  CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { DatePipe } from '@angular/common';
import { Component, inject, viewChild } from '@angular/core';
import type { FileSummary, SortField } from '@shared/model';
import { LibraryStore } from '../../core/library-store';
import { PreferencesStore } from '../../core/preferences-store';
import { FileSizePipe } from '../../ui/format/file-size-pipe';
import { Icon } from '../../ui/icon/icon';
import { rowNavigation } from '../../ui/rows/row-navigation';

/** Must equal `--row-height` in the stylesheet: the virtual scroll counts on it. */
const ROW_HEIGHT = 30;

interface Column {
  /** What the column sorts by; `null` for a column that does not sort. */
  readonly field: SortField | null;
  readonly label: string;
}

const COLUMNS: readonly Column[] = [
  { field: 'name', label: 'Name' },
  { field: 'folder', label: 'Folder' },
  { field: null, label: 'Film' },
  { field: 'size', label: 'Size' },
  { field: 'modified', label: 'Modified' },
];

/** The list of files, one per row (see `rowNavigation`). */
@Component({
  selector: 'app-file-list',
  imports: [
    CdkVirtualScrollViewport,
    CdkFixedSizeVirtualScroll,
    CdkVirtualForOf,
    DatePipe,
    FileSizePipe,
    Icon,
  ],
  templateUrl: './file-list.html',
  styleUrls: ['../../ui/rows/rows.css', './file-list.css'],
})
export class FileList {
  private readonly store = inject(LibraryStore);
  private readonly preferences = inject(PreferencesStore);
  private readonly viewport = viewChild.required(CdkVirtualScrollViewport);

  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly columns = COLUMNS;
  protected readonly sort = this.preferences.sort;
  protected readonly focusedId = this.store.focusedId;
  protected readonly nav = rowNavigation({
    list: this.store.list,
    viewport: this.viewport,
    rowHeight: ROW_HEIGHT,
    idPrefix: 'file',
    activate: (id, alternate) => {
      if (alternate) {
        this.store.reveal(id);
      } else {
        this.store.open(id);
      }
    },
  });

  /** Puts the keyboard in the list, on its first row when on none. */
  focus(): void {
    this.nav.focus();
  }

  protected summary(id: number): FileSummary | undefined {
    return this.store.summary(id);
  }

  /** Sorts by `field`; a second click on the same column turns the order around. */
  protected sortBy(field: SortField): void {
    this.sort.update((sort) =>
      sort.field === field
        ? { field, direction: sort.direction === 'asc' ? 'desc' : 'asc' }
        : { field, direction: 'asc' },
    );
  }
}
