import type { ElementRef } from '@angular/core';
import {
  afterNextRender,
  Component,
  DestroyRef,
  inject,
  Injector,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { focusAfterRender, Icon, keepFocusIn } from '@sg/ui';

/** Where the kit's focus helpers (packages/ui/src/focus) put the focus after a change. */
@Component({
  selector: 'app-focus-demo',
  imports: [Icon],
  templateUrl: './focus-demo.html',
  styleUrls: ['../demo.css', './focus-demo.css'],
})
export class FocusDemo {
  private readonly injector = inject(Injector);
  private readonly section = viewChild.required<ElementRef<HTMLElement>>('section');
  private readonly removeButtons = viewChildren<ElementRef<HTMLButtonElement>>('removeButton');
  private readonly addButton = viewChild.required<ElementRef<HTMLButtonElement>>('addButton');
  private added = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  protected readonly items = signal<readonly string[]>(['Beach', 'Forest', 'City']);
  protected readonly clearing = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
    });
  }

  /** The next item's Remove takes the focus, or the last one's, or Add once none is left. */
  protected remove(index: number): void {
    this.items.update((items) => items.toSpliced(index, 1));
    focusAfterRender(this.injector, () => {
      const buttons = this.removeButtons();
      return (buttons[index] ?? buttons.at(-1) ?? this.addButton()).nativeElement;
    });
  }

  /** The new item's Remove takes the focus. */
  protected add(): void {
    this.added++;
    this.items.update((items) => [...items, `Item ${this.added}`]);
    focusAfterRender(this.injector, () => this.removeButtons().at(-1)?.nativeElement);
  }

  /** In two seconds the list is cleared, and Add takes the focus unless it was moved out. */
  protected clearLater(): void {
    if (this.clearing()) {
      return;
    }
    this.clearing.set(true);
    this.timer = setTimeout(() => {
      this.items.set([]);
      this.clearing.set(false);
      afterNextRender(
        () => {
          keepFocusIn(this.section().nativeElement, this.addButton().nativeElement);
        },
        { injector: this.injector },
      );
    }, 2000);
  }
}
