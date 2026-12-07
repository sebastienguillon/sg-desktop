import type { ElementRef } from '@angular/core';
import { Component, DestroyRef, inject, signal, viewChild } from '@angular/core';
import { Confirm, ConfirmCancel, ConfirmQuestion, Icon } from '@sg/ui';

/** Inline confirmation strip (`packages/ui/src/confirm`): Cancel focused, Escape cancels. */
@Component({
  selector: 'app-confirm-demo',
  imports: [Confirm, ConfirmCancel, ConfirmQuestion, Icon],
  templateUrl: './confirm-demo.html',
  styleUrls: ['../demo.css', './confirm-demo.css'],
})
export class ConfirmDemo {
  private readonly removeTrigger = viewChild<ElementRef<HTMLButtonElement>>('removeTrigger');
  private readonly busyTrigger = viewChild<ElementRef<HTMLButtonElement>>('busyTrigger');
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly confirming = signal(false);
  protected readonly confirmingBusy = signal(false);
  protected readonly busy = signal(false);
  protected readonly outcome = signal('');

  protected readonly returnToRemove = (): HTMLButtonElement | undefined =>
    this.removeTrigger()?.nativeElement;
  protected readonly returnToBusy = (): HTMLButtonElement | undefined =>
    this.busyTrigger()?.nativeElement;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
    });
  }

  protected ask(): void {
    this.outcome.set('');
    this.confirming.set(true);
  }

  protected cancel(): void {
    this.confirming.set(false);
    this.outcome.set('Canceled. Focus returned to the trigger.');
  }

  protected confirm(): void {
    this.confirming.set(false);
    this.outcome.set('Removed.');
  }

  protected askBusy(): void {
    this.outcome.set('');
    this.confirmingBusy.set(true);
  }

  protected cancelBusy(): void {
    this.confirmingBusy.set(false);
    this.outcome.set('Canceled.');
  }

  protected startBusy(): void {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.timer = setTimeout(() => {
      this.busy.set(false);
      this.confirmingBusy.set(false);
      this.outcome.set('Moved to Trash.');
    }, 1200);
  }
}
