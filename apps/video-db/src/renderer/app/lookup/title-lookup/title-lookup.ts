import type { ElementRef } from '@angular/core';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LookupCandidate } from '@shared/model';
import { StatusStore } from '../../core/status-store';
import { WorkerClient } from '../../core/worker-client';

const FIRST_YEAR = 1870;
const LAST_YEAR = 2100;

/** What is looked up: a film, or a show of the series folders. */
export type LookupSubject = 'film' | 'show';

/** A film or a show, as much of it as a lookup starts from. */
export interface TitleToLookUp {
  readonly id: number;
  readonly name: string;
  readonly year: number | null;
}

/**
 * A dialog that looks a film or a show up on TMDb: it shows those TMDb proposes for a title and a
 * year, and the one the user picks gives the film or the show its year, credits and poster, and
 * the episodes of a show their titles. Nothing is looked up before the dialog is opened, and only
 * the title and the year in its fields are sent.
 */
@Component({
  selector: 'app-title-lookup',
  imports: [RouterLink],
  templateUrl: './title-lookup.html',
  styleUrl: './title-lookup.css',
})
export class TitleLookup {
  private readonly worker = inject(WorkerClient);
  private readonly status = inject(StatusStore).status;

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** The film or show that is looked up; `null` while the dialog is closed. */
  protected readonly title = signal<TitleToLookUp | null>(null);
  protected readonly subject = signal<LookupSubject>('film');
  protected readonly name = signal('');
  protected readonly year = signal('');
  /** What TMDb proposed last; `null` before the first answer. */
  protected readonly candidates = signal<readonly LookupCandidate[] | null>(null);
  protected readonly busy = signal<'searching' | 'applying' | null>(null);
  protected readonly error = signal<string | null>(null);
  /** A key for TMDb is known: without one there is nothing to look up with. */
  protected readonly ready = computed(() => this.status()?.lookupReady === true);

  private turn = 0;

  /** Opens the dialog on `title` and, when a key is known, searches for it at once. */
  open(title: TitleToLookUp, subject: LookupSubject = 'film'): void {
    this.turn++;
    this.title.set(title);
    this.subject.set(subject);
    this.name.set(title.name);
    this.year.set(title.year === null ? '' : String(title.year));
    this.candidates.set(null);
    this.error.set(null);
    this.busy.set(null);
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) {
      dialog.showModal();
    }
    if (this.ready()) {
      void this.search();
    }
  }

  protected setName(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value);
  }

  protected setYear(event: Event): void {
    this.year.set((event.target as HTMLInputElement).value);
  }

  /** Asks TMDb for the films, or shows, called as the fields say. */
  protected async search(): Promise<void> {
    const title = this.title();
    const name = this.name().trim();
    if (title === null || name === '') {
      return;
    }
    const typed = Number(this.year().trim());
    const year =
      Number.isInteger(typed) && typed >= FIRST_YEAR && typed <= LAST_YEAR ? typed : null;
    const turn = ++this.turn;
    this.error.set(null);
    this.busy.set('searching');
    try {
      const candidates = await this.worker.call('findMatches', title.id, { name, year });
      // What was searched for since is the question now: this answer is to an older one.
      if (turn === this.turn) {
        this.candidates.set(candidates);
      }
    } catch (error) {
      if (turn === this.turn) {
        this.candidates.set(null);
        this.error.set(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (turn === this.turn) {
        this.busy.set(null);
      }
    }
  }

  /** Says that the title is `candidate`, and closes once it has what TMDb knows of it. */
  protected async use(candidate: LookupCandidate, rename: boolean): Promise<void> {
    const title = this.title();
    if (title === null || this.busy() !== null) {
      return;
    }
    const turn = ++this.turn;
    this.error.set(null);
    this.busy.set('applying');
    try {
      await this.worker.call('applyMatch', title.id, candidate.tmdbId, rename);
      if (turn === this.turn) {
        this.close();
      }
    } catch (error) {
      if (turn === this.turn) {
        this.error.set(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (turn === this.turn) {
        this.busy.set(null);
      }
    }
  }

  protected close(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) {
      dialog.close();
    }
  }

  /** The dialog closed, by a choice, Cancel or Escape: an answer still on its way is not shown. */
  protected onClose(): void {
    this.turn++;
    this.title.set(null);
    this.busy.set(null);
  }
}
