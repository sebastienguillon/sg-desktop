import type { ElementRef } from '@angular/core';
import { Component, inject, signal, viewChild } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { PersonSummary } from '@shared/model';
import { WorkerClient } from '../../core/worker-client';
import { personFacts } from '../person-words';

const log = createLogger('person-picker');

/** The people it lists at most: one is picked by typing a few letters of their name. */
const LIMIT = 40;

/** A dialog that asks for a person: the one another person is the same as. */
@Component({
  selector: 'app-person-picker',
  templateUrl: './person-picker.html',
  styleUrls: ['../../films/film-picker/film-picker.css', './person-picker.css'],
})
export class PersonPicker {
  private readonly worker = inject(WorkerClient);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly heading = signal('');
  protected readonly explanation = signal('');
  protected readonly query = signal('');
  protected readonly people = signal<readonly PersonSummary[]>([]);

  private exclude: number | null = null;
  private chosen: number | null = null;
  private settle: ((to: number | null) => void) | null = null;
  private turn = 0;

  /**
   * Asks the user for a person other than `exclude`. Resolves with their id, or `null` when the
   * user gives up (Escape, Cancel).
   */
  pick(heading: string, explanation: string, exclude: number | null): Promise<number | null> {
    this.settle?.(null);
    this.heading.set(heading);
    this.explanation.set(explanation);
    this.exclude = exclude;
    this.chosen = null;
    this.query.set('');
    void this.search('');
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) {
      dialog.showModal();
    }
    return new Promise((resolve) => {
      this.settle = resolve;
    });
  }

  protected facts(person: PersonSummary): string {
    return [person.otherNames.join(', '), personFacts(person)]
      .filter((fact) => fact !== '')
      .join(' · ');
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
      // Words alone: what is typed is a name, not the syntax of the search field.
      const words = query.replaceAll(/["-]/g, ' ').replaceAll(/\bis:/gi, ' ');
      const { ids } = await this.worker.call('searchPeople', words);
      if (turn !== this.turn) {
        return;
      }
      const shown = Array.from(ids.subarray(0, LIMIT + 1))
        .filter((id) => id !== this.exclude)
        .slice(0, LIMIT);
      const rows = await this.worker.call('getPeople', shown);
      // What was typed since is being searched for: these people are no longer the answer.
      if (turn === this.turn) {
        this.people.set(
          shown.flatMap((id) => {
            const row = rows.find((each) => each.id === id);
            return row === undefined ? [] : [row];
          }),
        );
      }
    } catch (error) {
      log.warn('Cannot search people:', error);
    }
  }
}
