import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { createLogger } from '@sg/electron-kit/shared';
import type { PersonCredit, PersonDetail as Person, PersonSummary } from '@shared/model';
import { FilmsStore } from '../../core/films-store';
import { PeopleStore } from '../../core/people-store';
import { SeriesStore } from '../../core/series-store';
import { WorkerClient } from '../../core/worker-client';
import { SavedValue } from '../../ui/saved-value';
import { PersonPicker } from '../person-picker/person-picker';
import { personFacts } from '../person-words';

const log = createLogger('person');

type Field = HTMLInputElement | HTMLTextAreaElement;

/** The credits of a person of one kind: the films they directed, the shows they are in… */
interface CreditGroup {
  readonly label: string;
  readonly credits: readonly PersonCredit[];
}

const GROUPS: readonly {
  readonly label: string;
  readonly kind: PersonCredit['kind'];
  readonly role: PersonCredit['role'];
}[] = [
  { label: 'Films directed', kind: 'film', role: 'director' },
  { label: 'Films played in', kind: 'film', role: 'actor' },
  { label: 'Shows created', kind: 'show', role: 'director' },
  { label: 'Shows played in', kind: 'show', role: 'actor' },
];

/**
 * One person: their name, which credits show, the other spellings that find them too, and what
 * they are credited in, each a way to that film or show. As elsewhere, a field is saved when it is
 * left, and nothing is shown as saved before the worker has it.
 */
@Component({
  selector: 'app-person-detail',
  imports: [PersonPicker, SavedValue],
  templateUrl: './person-detail.html',
  styleUrls: ['../../films/film-detail/film-detail.css', './person-detail.css'],
})
export class PersonDetail {
  private readonly store = inject(PeopleStore);
  private readonly films = inject(FilmsStore);
  private readonly series = inject(SeriesStore);
  private readonly worker = inject(WorkerClient);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly picker = viewChild.required(PersonPicker);

  /** The person to show. */
  readonly personId = input.required<number>();

  protected readonly person = signal<Person | null>(null);
  protected readonly groups = computed<CreditGroup[]>(() => {
    const credits = this.person()?.credits ?? [];
    return GROUPS.map(({ label, kind, role }) => ({
      label,
      credits: credits.filter((credit) => credit.kind === kind && credit.role === role),
    })).filter((group) => group.credits.length > 0);
  });

  constructor() {
    // The person is read again whenever titles change; what is shown stays until then.
    effect(() => {
      const id = this.personId();
      this.store.revision();
      this.worker.generation();
      untracked(() => {
        void this.worker
          .call('getPerson', id)
          .then((person) => {
            if (!this.destroyRef.destroyed && this.personId() === id) {
              this.person.set(person);
            }
          })
          .catch((error: unknown) => {
            log.warn('Cannot read person:', error);
          });
      });
    });
  }

  protected facts(person: PersonSummary): string {
    return personFacts(person);
  }

  /** Enter in a field of one line leaves it, which saves it. */
  protected leave(event: Event): void {
    (event.target as Field).blur();
  }

  /** A new name; an empty one is put back as it was. */
  protected rename(event: Event, person: Person): void {
    const field = event.target as Field;
    const name = field.value.trim();
    if (name === '' || name === person.name) {
      field.value = person.name;
      return;
    }
    void this.store.update(person.id, { name });
  }

  /** The other spellings, one per line. */
  protected setOtherNames(event: Event, person: Person): void {
    void this.store.update(person.id, {
      otherNames: (event.target as Field).value.split('\n'),
    });
  }

  /** Shows the film or the show of a credit, on its page. */
  protected async open(credit: PersonCredit): Promise<void> {
    if (credit.kind === 'film') {
      this.films.show(credit.titleId);
      await this.router.navigate(['/']);
    } else {
      this.series.show(credit.titleId);
      await this.router.navigate(['/series']);
    }
  }

  /** Makes this person and one that the user picks one person: that one keeps its name. */
  protected async merge(person: Person): Promise<void> {
    const into = await this.picker().pick(
      `Which person is “${person.name}” the same as?`,
      `That person keeps their name, and is given the films and shows of “${person.name}”, which becomes another spelling of it.`,
      person.id,
    );
    if (into !== null) {
      await this.store.merge(person.id, into);
    }
  }
}
