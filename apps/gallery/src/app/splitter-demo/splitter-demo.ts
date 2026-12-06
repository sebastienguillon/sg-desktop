import { Component, computed, signal } from '@angular/core';
import { Splitter } from '@sg/ui';

const WIDTHS = { min: 120, default: 180, max: 260 } as const;

/**
 * The kit's splitter (packages/ui/src/splitter) before a panel, as an app places it: the panel
 * follows a drag, and keeps the width once dropped or moved by a key.
 */
@Component({
  selector: 'app-splitter-demo',
  imports: [Splitter],
  templateUrl: './splitter-demo.html',
  styleUrls: ['../demo.css', './splitter-demo.css'],
})
export class SplitterDemo {
  protected readonly widths = WIDTHS;
  private readonly kept = signal<number>(WIDTHS.default);
  /** While the handle is dragged: the width it gives. */
  private readonly dragged = signal<number | null>(null);
  protected readonly width = computed(() => this.dragged() ?? this.kept());

  protected onResized(width: number): void {
    this.dragged.set(width);
  }

  protected onCommitted(width: number): void {
    this.dragged.set(null);
    this.kept.set(width);
  }
}
