import type { ElementRef } from '@angular/core';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LookupPlan, LookupSubject } from '@shared/model';
import { planWords, seenAs, startWords } from '../../core/lookup-words';
import { LookupsStore } from '../../core/lookups-store';

/**
 * A dialog that says what looking up the films shown, or the shows listed, would do, and starts it
 * once the user agrees. Opening it sends nothing: it only counts them.
 */
@Component({
  selector: 'app-many-lookups',
  imports: [RouterLink],
  templateUrl: './many-lookups.html',
  styleUrl: './many-lookups.css',
})
export class ManyLookups {
  private readonly lookups = inject(LookupsStore);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** The films, or shows, shown when the dialog opened; `null` while it is closed. */
  protected readonly ids = signal<readonly number[] | null>(null);
  protected readonly subject = signal<LookupSubject>('film');
  /** What looking them up would do; `null` until counted. */
  protected readonly plan = signal<LookupPlan | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ready = this.lookups.ready;
  /** `shown` films, `listed` shows. */
  protected readonly seen = computed(() => seenAs(this.subject()));
  protected readonly sentences = computed(() => {
    const plan = this.plan();
    return plan === null ? [] : planWords(plan, this.ids()?.length ?? 0, this.subject());
  });
  protected readonly startLabel = computed(() => {
    const plan = this.plan();
    return plan === null ? '' : startWords(plan, this.subject());
  });

  private turn = 0;

  /** Opens the dialog on films, or shows, `ids`, and counts those that would be looked up. */
  async open(ids: readonly number[], subject: LookupSubject = 'film'): Promise<void> {
    const turn = ++this.turn;
    this.ids.set(ids);
    this.subject.set(subject);
    this.plan.set(null);
    this.error.set(null);
    this.dialog().nativeElement.showModal();
    try {
      const plan = await this.lookups.plan(ids, subject);
      if (turn === this.turn) {
        this.plan.set(plan);
      }
    } catch (error) {
      if (turn === this.turn) {
        this.error.set(error instanceof Error ? error.message : String(error));
      }
    }
  }

  protected start(): void {
    const ids = this.ids();
    if (ids === null) {
      return;
    }
    this.close();
    void this.lookups.start(ids, this.subject());
  }

  protected close(): void {
    this.dialog().nativeElement.close();
  }

  /** The dialog closed: a count still on its way is not shown. */
  protected onClose(): void {
    this.turn++;
    this.ids.set(null);
  }
}
