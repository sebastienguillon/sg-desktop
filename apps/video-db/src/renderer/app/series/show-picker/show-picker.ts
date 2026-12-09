import type { ElementRef } from '@angular/core';
import { Component, inject, signal, viewChild } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { ShowSummary } from '@shared/model';
import { plural } from '../../core/scan-words';
import { WorkerClient } from '../../core/worker-client';

const log = createLogger('show-picker');

/** The shows it lists at most: one is picked by typing a few letters of its name. */
const LIMIT = 40;

/**
 * A dialog that asks for a show: the one to give episodes to. What is typed may also name a new
 * show.
 */
@Component({
  selector: 'app-show-picker',
  templateUrl: './show-picker.html',
  styleUrl: '../../films/film-picker/film-picker.css',
})
export class ShowPicker {
  private readonly worker = inject(WorkerClient);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly heading = signal('');
  protected readonly query = signal('');
  protected readonly shows = signal<readonly ShowSummary[]>([]);

  private exclude: number | null = null;
  private chosen: number | string | null = null;
  private settle: ((to: number | string | null) => void) | null = null;
  private turn = 0;

  /**
   * Asks the user for a show other than `exclude`, or the name of a new one. Resolves with the id
   * of the show, the name of the new one, or `null` when the user gives up (Escape, Cancel).
   */
  pick(heading: string, exclude: number | null, query = ''): Promise<number | string | null> {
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

  /** `1991 · 120 episodes`. */
  protected facts(show: ShowSummary): string {
    return [show.year === null ? '' : String(show.year), plural(show.episodes, 'episode')]
      .filter((fact) => fact !== '')
      .join(' · ');
  }

  protected onInput(event: Event): void {
    const query = (event.target as HTMLInputElement).value;
    this.query.set(query);
    void this.search(query);
  }

  protected choose(to: number | string): void {
    this.chosen = to;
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
      const { ids } = await this.worker.call('searchShows', {
        query: query.trim() === '' ? '' : `title:"${query.replaceAll('"', '')}"`,
        sort: { field: 'name', direction: 'asc' },
      });
      if (turn !== this.turn) {
        return;
      }
      const shown = Array.from(ids.subarray(0, LIMIT + 1))
        .filter((id) => id !== this.exclude)
        .slice(0, LIMIT);
      const rows = await this.worker.call('getShows', shown, '');
      // What was typed since is being searched for: these shows are no longer the answer.
      if (turn === this.turn) {
        this.shows.set(
          shown.flatMap((id) => {
            const row = rows.find((each) => each.id === id);
            return row === undefined ? [] : [row];
          }),
        );
      }
    } catch (error) {
      log.warn('Cannot search shows:', error);
    }
  }
}
