import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { focusAfterRender } from '@sg/ui';
import type { QueueItem } from '@shared/model';
import { ItemsStore } from '../../core/items-store';
import { VideoRow } from '../video-row/video-row';

/** Short lists render every row directly; longer drops window only the visible slice plus overscan. */
export const VIRTUALIZE_THRESHOLD = 80;
const DEFAULT_ROW_HEIGHT = 74;
const DEFAULT_VIEWPORT_HEIGHT = 740;
const OVERSCAN = 10;

interface VisibleRange {
  readonly start: number;
  readonly end: number;
}

/**
 * The videos, one row each. Rows take the focus: the arrow keys move between them, Delete or
 * Backspace removes the focused one (unless it is being processed).
 */
@Component({
  selector: 'app-video-list',
  imports: [VideoRow],
  templateUrl: './video-list.html',
  styleUrl: './video-list.css',
  host: { '(scroll)': 'onScroll()' },
})
export class VideoList {
  private readonly store = inject(ItemsStore);
  private readonly document = inject(DOCUMENT);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly viewportHeight = signal(DEFAULT_VIEWPORT_HEIGHT);
  private readonly rowHeight = signal(DEFAULT_ROW_HEIGHT);
  private readonly scrollTop = signal(0);

  protected readonly items = this.store.items;
  protected readonly windowed = computed(() => this.items().length > VIRTUALIZE_THRESHOLD);
  protected readonly range = computed<VisibleRange>(
    () => {
      const total = this.items().length;
      if (!this.windowed()) {
        return { start: 0, end: total };
      }
      const rowH = this.rowHeight();
      const viewH = this.viewportHeight();
      const visible = Math.max(1, Math.ceil(viewH / rowH));
      const maxStart = Math.max(0, total - visible - OVERSCAN);
      const start = Math.max(0, Math.min(maxStart, Math.floor(this.scrollTop() / rowH) - OVERSCAN));
      const end = Math.min(total, start + visible + 2 * OVERSCAN);
      return { start, end };
    },
    { equal: (a, b) => a.start === b.start && a.end === b.end },
  );
  protected readonly visibleItems = computed(() => {
    const items = this.items();
    const { start, end } = this.range();
    return start === 0 && end === items.length ? items : items.slice(start, end);
  });
  protected readonly topPadding = computed(() =>
    this.windowed() ? this.range().start * this.rowHeight() : null,
  );
  protected readonly bottomPadding = computed(() =>
    this.windowed() ? Math.max(0, this.items().length - this.range().end) * this.rowHeight() : null,
  );

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const host = this.hostRef.nativeElement;
      const measure = (): void => {
        if (host.clientHeight > 0) {
          this.viewportHeight.set(host.clientHeight);
        }
        const firstRow = host.querySelector<HTMLElement>('li');
        if (firstRow !== null && firstRow.offsetHeight > 0) {
          this.rowHeight.set(firstRow.offsetHeight);
        }
      };
      measure();
      if (typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver(measure);
      observer.observe(host);
      destroyRef.onDestroy(() => {
        observer.disconnect();
      });
    });
  }

  protected onScroll(): void {
    if (this.windowed()) {
      this.scrollTop.set(this.hostRef.nativeElement.scrollTop);
    }
  }

  protected onKeydown(event: KeyboardEvent, item: QueueItem, index: number): void {
    const row = event.currentTarget as HTMLElement;
    // Keys pressed on the row's buttons are theirs.
    if (event.target !== row) {
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (item.state.kind !== 'running') {
        event.preventDefault();
        this.remove(item, row);
      }
      return;
    }
    const last = this.items().length - 1;
    let targetIndex: number | null = null;
    switch (event.key) {
      case 'ArrowDown':
        targetIndex = Math.min(last, index + 1);
        break;
      case 'ArrowUp':
        targetIndex = Math.max(0, index - 1);
        break;
      case 'Home':
        targetIndex = 0;
        break;
      case 'End':
        targetIndex = last;
        break;
      default:
        break;
    }
    if (targetIndex !== null) {
      event.preventDefault();
      this.focusRow(targetIndex);
    }
  }

  /**
   * Removes a video; if the focus was on its row, it goes to the row that takes its place. The last
   * one leaves the drop zone in place of the list, which takes the focus then (see `Workspace`).
   */
  protected remove(item: QueueItem, row: HTMLElement): void {
    const neighbor = row.nextElementSibling ?? row.previousElementSibling;
    if (row.contains(this.document.activeElement) && neighbor instanceof HTMLElement) {
      neighbor.focus();
    }
    void this.store.remove([item.id]);
  }

  /** The button of the row that had the focus is about to go: the row takes it. */
  protected keepFocus(row: HTMLElement): void {
    if (row.contains(this.document.activeElement)) {
      row.focus();
    }
  }

  private focusRow(index: number): void {
    const rendered = this.rowAt(index);
    if (rendered !== null) {
      rendered.focus();
      return;
    }
    if (!this.windowed()) {
      return;
    }
    const host = this.hostRef.nativeElement;
    const nextTop = Math.max(0, index * this.rowHeight() - this.viewportHeight() / 2);
    host.scrollTop = nextTop;
    this.scrollTop.set(nextTop);
    focusAfterRender(this.injector, () => this.rowAt(index));
  }

  private rowAt(index: number): HTMLElement | null {
    return this.hostRef.nativeElement.querySelector<HTMLElement>(`li[data-index="${index}"]`);
  }
}
