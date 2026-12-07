import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import type { Signal } from '@angular/core';
import {
  afterNextRender,
  computed,
  DestroyRef,
  effect,
  inject,
  isSignal,
  signal,
  untracked,
} from '@angular/core';

/** The part of a `ResultList` that a list of rows shows and moves in. */
export interface RowSource {
  readonly ids: Signal<Int32Array>;
  readonly focusedIndex: Signal<number>;
  readonly focusedId: Signal<number | undefined>;
  readonly invalidated: Signal<number>;
  readonly resultsVersion: Signal<number>;
  readonly ensureLoaded: (ids: Iterable<number>) => void;
  readonly focus: (index: number) => void;
}

export interface RowNavigationOptions {
  readonly list: RowSource;
  readonly viewport: Signal<CdkVirtualScrollViewport>;
  /** Must equal the height of a row in the stylesheet: the virtual scroll counts on it. */
  readonly rowHeight: number | Signal<number>;
  /** How many items a row holds: one in a list (the default), more in a grid. */
  readonly columns?: Signal<number>;
  /** An item has the DOM id `<idPrefix>-<id>`. */
  readonly idPrefix: string;
  /** Enter or a double click on an item; `alternate` with Shift. */
  readonly activate: (id: number, alternate: boolean) => void;
}

export interface RowNavigation {
  /** The ids of the items, for a list: one per row. */
  readonly rows: Signal<number[]>;
  /** The ids of the items, for a grid: one array per row. */
  readonly gridRows: Signal<number[][]>;
  /** The width of the viewport, without its scrollbar: what a grid lays its columns out in. */
  readonly width: Signal<number>;
  readonly activeDescendant: Signal<string | null>;
  /** Puts the keyboard in the list, on its first item when on none. */
  readonly focus: () => void;
  readonly onScrolled: (index: number) => void;
  readonly onClick: (event: MouseEvent) => void;
  readonly onDoubleClick: (event: MouseEvent) => void;
  readonly onKeydown: (event: KeyboardEvent) => void;
}

/** Frames waited at most for the virtual scroll to take in a new number of rows. */
const LAYOUT_FRAMES = 10;

/**
 * What every virtualized list does, of rows or of a grid: fetch the items that are visible (plus a
 * buffer), go back to the top for new results, and move with the keyboard and the mouse. Only the
 * visible rows exist in the DOM, so 100k results cost the same as 100.
 *
 * Interaction is delegated to the scroll viewport (one listener instead of one per item), which is
 * also the ARIA listbox that keeps keyboard focus; items carry `data-index`.
 *
 * Call it where `inject` works: in a field initializer or the constructor of the component.
 */
export function rowNavigation(options: RowNavigationOptions): RowNavigation {
  const { list, viewport, activate } = options;
  const rowHeight = isSignal(options.rowHeight) ? options.rowHeight : signal(options.rowHeight);
  const columns = computed(() => options.columns?.() ?? 1);
  const destroyRef = inject(DestroyRef);
  const height = signal(0);
  const width = signal(0);
  const firstRow = signal(0);
  const visibleRows = computed(() => Math.max(1, Math.ceil(height() / rowHeight())));
  let laidOutColumns = 0;
  let destroyed = false;

  /** Scrolls just enough to show item `index`. */
  const reveal = (index: number): void => {
    const view = viewport();
    const top = Math.floor(index / columns()) * rowHeight();
    const offset = view.measureScrollOffset('top');
    const size = view.getViewportSize();
    if (top < offset) {
      view.scrollToOffset(top);
    } else if (top + rowHeight() > offset + size) {
      view.scrollToOffset(top + rowHeight() - size);
    }
  };

  /**
   * Shows the item the keyboard is on once the virtual scroll has the height of all the rows: when
   * the list is first shown, and when a grid has a new number of columns, which moves every item.
   */
  const revealFocused = (frames = LAYOUT_FRAMES): void => {
    requestAnimationFrame(() => {
      const index = list.focusedIndex();
      if (destroyed || index < 0) {
        return;
      }
      const element = viewport().elementRef.nativeElement;
      const needed = Math.ceil(list.ids().length / columns()) * rowHeight();
      const laidOut =
        needed <= element.clientHeight || Math.abs(element.scrollHeight - needed) <= 1;
      if (!laidOut && frames > 0) {
        revealFocused(frames - 1);
        return;
      }
      reveal(index);
    });
  };

  afterNextRender(() => {
    const element = viewport().elementRef.nativeElement;
    const observer = new ResizeObserver(() => {
      height.set(element.clientHeight);
      width.set(element.clientWidth);
      viewport().checkViewportSize();
      if (columns() !== laidOutColumns) {
        laidOutColumns = columns();
        revealFocused();
      }
    });
    observer.observe(element);
    destroyRef.onDestroy(() => {
      destroyed = true;
      observer.disconnect();
    });
  });

  // Fetch the data of the visible items, one screen behind and two ahead.
  effect(() => {
    const screen = visibleRows();
    const perRow = columns();
    const start = Math.max(0, firstRow() - screen) * perRow;
    const end = (firstRow() + 3 * screen) * perRow;
    const ids = list.ids();
    list.invalidated();
    untracked(() => {
      list.ensureLoaded(ids.subarray(start, end));
    });
  });

  // New query or sort: start from the top.
  let version = list.resultsVersion();
  effect(() => {
    const next = list.resultsVersion();
    if (next !== version) {
      version = next;
      untracked(() => {
        viewport().scrollToIndex(0);
      });
    }
  });

  /** Moves the keyboard to item `index` and scrolls just enough to show it. */
  const moveTo = (index: number): void => {
    if (index < 0 || index >= list.ids().length) {
      return;
    }
    list.focus(index);
    reveal(index);
  };

  return {
    rows: computed(() => Array.from(list.ids())),
    gridRows: computed(() => {
      const ids = list.ids();
      const perRow = columns();
      const rows: number[][] = [];
      for (let start = 0; start < ids.length; start += perRow) {
        rows.push(Array.from(ids.subarray(start, start + perRow)));
      }
      return rows;
    }),
    width: width.asReadonly(),
    activeDescendant: computed(() => {
      const id = list.focusedId();
      return id === undefined ? null : `${options.idPrefix}-${id}`;
    }),
    focus: () => {
      viewport().elementRef.nativeElement.focus();
      if (list.focusedIndex() < 0) {
        moveTo(0);
      }
    },
    onScrolled: (index) => {
      firstRow.set(index);
    },
    onClick: (event) => {
      const index = itemIndexOf(event.target);
      if (index !== null) {
        list.focus(index);
      }
    },
    onDoubleClick: (event) => {
      const index = itemIndexOf(event.target);
      const id = index === null ? undefined : list.ids()[index];
      if (id !== undefined) {
        activate(id, false);
      }
    },
    onKeydown: (event) => {
      const target = moveTarget(event.key, {
        current: list.focusedIndex(),
        count: list.ids().length,
        columns: columns(),
        page: Math.max(1, visibleRows() - 1),
      });
      if (target !== null) {
        event.preventDefault();
        moveTo(target);
        return;
      }
      const id = list.focusedId();
      if (event.key === 'Enter' && id !== undefined) {
        event.preventDefault();
        activate(id, event.shiftKey);
      }
    },
  };
}

export interface Position {
  /** The item the keyboard is on; -1 when on none. */
  readonly current: number;
  readonly count: number;
  /** Items in a row. */
  readonly columns: number;
  /** Rows in a screen. */
  readonly page: number;
}

/**
 * The item that `key` moves the keyboard to, items being laid out left to right and `columns` to a
 * row; `null` for a key that does not move it. Up and Down keep the column, and do not leave the
 * list: Down from a row that has no item below goes to the last item, if it is lower. Left and
 * Right go along the rows, and only in a grid.
 */
export function moveTarget(key: string, position: Position): number | null {
  const { current, count, columns, page } = position;
  const last = count - 1;
  const grid = columns > 1;
  if (last < 0 || (!grid && (key === 'ArrowLeft' || key === 'ArrowRight'))) {
    return null;
  }
  const column = Math.max(0, current) % columns;
  const row = (index: number): number => Math.floor(index / columns);
  switch (key) {
    case 'Home':
      return 0;
    case 'End':
      return last;
    case 'ArrowDown':
    case 'ArrowUp':
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'PageDown':
    case 'PageUp':
      break;
    default:
      return null;
  }
  if (current < 0) {
    return 0;
  }
  switch (key) {
    case 'ArrowRight':
      return Math.min(last, current + 1);
    case 'ArrowLeft':
      return Math.max(0, current - 1);
    case 'ArrowUp':
      return current - columns >= 0 ? current - columns : current;
    case 'ArrowDown':
      if (current + columns <= last) {
        return current + columns;
      }
      return row(last) > row(current) ? last : current;
    case 'PageUp': {
      const target = current - page * columns;
      return target >= 0 ? target : column;
    }
    default: {
      // PageDown
      const target = current + page * columns;
      return target <= last ? target : Math.min(last, row(last) * columns + column);
    }
  }
}

/** The index of the item that `target` is in, if any. */
function itemIndexOf(target: EventTarget | null): number | null {
  const item = target instanceof Element ? target.closest<HTMLElement>('[data-index]') : null;
  const index = Number(item?.dataset['index'] ?? Number.NaN);
  return Number.isInteger(index) ? index : null;
}
