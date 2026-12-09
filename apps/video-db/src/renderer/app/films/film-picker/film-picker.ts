import type { ElementRef } from '@angular/core';
import { Component, inject, signal, viewChild } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { TitleSummary } from '@shared/model';
import { WorkerClient } from '../../core/worker-client';

const log = createLogger('film-picker');

/** The films it lists at most: one is picked by typing a few letters of its name, not by scrolling. */
const LIMIT = 40;

/** A dialog that asks for a film: the one to give a file to, or to merge another into. */
@Component({
  selector: 'app-film-picker',
  templateUrl: './film-picker.html',
  styleUrl: './film-picker.css',
})
export class FilmPicker {
  private readonly worker = inject(WorkerClient);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly heading = signal('');
  protected readonly query = signal('');
  protected readonly films = signal<readonly TitleSummary[]>([]);

  private exclude: number | null = null;
  private chosen: number | null = null;
  private settle: ((id: number | null) => void) | null = null;
  private turn = 0;

  /**
   * Asks the user for a film other than `exclude`, starting from the films that `query` finds.
   * Resolves with its id, or with `null` when the user gives up (Escape, Cancel).
   */
  pick(heading: string, exclude: number | null, query = ''): Promise<number | null> {
    this.settle?.(null);
    this.heading.set(heading);
    this.exclude = exclude;
    this.chosen = null;
    this.query.set(query);
    void this.search(query);
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) {
      dialog.showModal();
    }
    return new Promise((resolve) => {
      this.settle = resolve;
    });
  }

  protected onInput(event: Event): void {
    const query = (event.target as HTMLInputElement).value;
    this.query.set(query);
    void this.search(query);
  }

  protected choose(id: number): void {
    this.chosen = id;
    const dialog = this.dialog().nativeElement;
    if (dialog.open) {
      dialog.close();
    }
  }

  protected cancel(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) {
      dialog.close();
    }
  }

  /** The dialog closed, by a choice, Cancel or Escape. */
  protected onClose(): void {
    this.turn++;
    this.settle?.(this.chosen);
    this.settle = null;
  }

  private async search(query: string): Promise<void> {
    const turn = ++this.turn;
    try {
      const { ids } = await this.worker.call('searchTitles', {
        query,
        sort: { field: 'name', direction: 'asc' },
      });
      if (turn !== this.turn) {
        return;
      }
      const shown = Array.from(ids.subarray(0, LIMIT + 1))
        .filter((id) => id !== this.exclude)
        .slice(0, LIMIT);
      const rows = await this.worker.call('getTitles', shown, '');
      // What was typed since is being searched for: these films are no longer the answer.
      if (turn === this.turn) {
        this.films.set(
          shown.flatMap((id) => {
            const row = rows.find((each) => each.id === id);
            return row === undefined ? [] : [row];
          }),
        );
      }
    } catch (error) {
      log.warn('Cannot search films:', error);
    }
  }
}
