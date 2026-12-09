import { DatePipe } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  LOCALE_ID,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  Confirm,
  ConfirmCancel,
  ConfirmQuestion,
  focusAfterRender,
  focusLost,
  formatDuration,
  formatFileSize,
  Icon,
  revealLabel,
} from '@sg/ui';
import { createLogger } from '@sg/electron-kit/shared';
import { frameUrl, posterUrl } from '@shared/desktop-api';
import type { Credit, TitleDetail, TitleFile } from '@shared/model';
import { MAX_CAST } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { FileActions } from '../../core/file-actions';
import { FilmsStore } from '../../core/films-store';
import { missWords } from '../../core/lookup-words';
import { WorkerClient } from '../../core/worker-client';
import { SavedValue } from '../../ui/saved-value';
import { TitleLookup } from '../../lookup/title-lookup/title-lookup';
import { FilmPicker } from '../film-picker/film-picker';

const log = createLogger('film');
const FIRST_YEAR = 1870;
const LAST_YEAR = 2100;
/** The parts the kind of a file can be chosen from; a film is seldom split further. */
const PARTS = [1, 2, 3, 4, 5, 6] as const;

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * All the catalog knows of one film, where the user corrects and completes it. A field is saved
 * when it is left or Enter is pressed; nothing is shown as saved before the worker has it.
 */
@Component({
  selector: 'app-film-detail',
  imports: [
    Confirm,
    ConfirmCancel,
    ConfirmQuestion,
    DatePipe,
    Icon,
    TitleLookup,
    FilmPicker,
    SavedValue,
  ],
  templateUrl: './film-detail.html',
  styleUrl: './film-detail.css',
  host: { tabindex: '-1' },
})
export class FilmDetail {
  private readonly store = inject(FilmsStore);
  private readonly worker = inject(WorkerClient);
  private readonly actions = inject(FileActions);
  private readonly platform = inject(DESKTOP).platform;
  private readonly locale = inject(LOCALE_ID);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  /** The film to show. */
  readonly titleId = input.required<number>();

  private readonly picker = viewChild.required(FilmPicker);
  private readonly lookup = viewChild.required(TitleLookup);
  private readonly directorField = viewChild<ElementRef<HTMLInputElement>>('director');
  private readonly actorField = viewChild<ElementRef<HTMLInputElement>>('actor');
  private readonly removeButton = viewChild<ElementRef<HTMLButtonElement>>('removeBtn');
  protected readonly returnToRemove = (): HTMLButtonElement | undefined =>
    this.removeButton()?.nativeElement;

  protected readonly revealLabel = revealLabel(this.platform);

  protected readonly film = signal<TitleDetail | null>(null);
  protected readonly directors = computed(() => this.creditsOf('director'));
  protected readonly cast = computed(() => this.creditsOf('actor'));
  /** Where the poster of the film is shown from; `null` when it has none. */
  protected readonly poster = computed(() => {
    const film = this.film();
    const file = film?.poster ?? null;
    return file === null ? null : posterUrl(file, film?.lookedUpAt ?? null);
  });
  /** Names the catalog knows that hold what is being typed in a name field. */
  protected readonly suggestions = signal<readonly string[]>([]);
  protected readonly deleting = signal(false);
  protected readonly ratings = [1, 2, 3, 4, 5] as const;
  protected readonly parts = PARTS;
  protected readonly maxCast = MAX_CAST;
  protected readonly missWords = missWords;
  /** The files a frame is being taken from. */
  protected readonly taking = this.actions.taking;
  private suggestTurn = 0;

  constructor() {
    // The film is read again whenever films change, or a frame of a file is taken; what is shown
    // stays until then.
    effect(() => {
      const id = this.titleId();
      this.store.revision();
      this.actions.frameRevision();
      this.worker.generation();
      untracked(() => {
        void this.worker
          .call('getTitle', id)
          .then((film) => {
            if (!this.destroyRef.destroyed && this.titleId() === id) {
              const host = this.host.nativeElement;
              const hadFocus = host.contains(host.ownerDocument.activeElement);
              this.film.set(film);
              if (hadFocus) {
                focusAfterRender(this.injector, () =>
                  focusLost(host.ownerDocument) ? host : null,
                );
              }
            }
          })
          .catch((error: unknown) => {
            log.warn('Cannot read film:', error);
          });
      });
    });
    effect(() => {
      this.titleId();
      untracked(() => {
        this.deleting.set(false);
        this.suggestTurn++;
        this.suggestions.set([]);
      });
    });
  }

  /** Enter in a field of one line leaves it, which saves it. */
  protected leave(event: Event): void {
    (event.target as Field).blur();
  }

  /** A new name; an empty one is put back as it was. */
  protected rename(event: Event, film: TitleDetail): void {
    const field = event.target as Field;
    const name = field.value.trim();
    if (name === '' || name === film.name) {
      field.value = film.name;
      return;
    }
    void this.store.update(film.id, { name });
  }

  /** A new year, or none; what is not a year is put back as it was. */
  protected setYear(event: Event, film: TitleDetail): void {
    const field = event.target as Field;
    const text = field.value.trim();
    const year = text === '' ? null : Number(text);
    const valid =
      year === null || (Number.isInteger(year) && year >= FIRST_YEAR && year <= LAST_YEAR);
    if (!valid || year === film.year) {
      field.value = film.year === null ? '' : String(film.year);
      return;
    }
    void this.store.update(film.id, { year });
  }

  protected confirm(film: TitleDetail): void {
    void this.store.update(film.id, { status: 'confirmed' });
  }

  protected setSeen(event: Event, film: TitleDetail): void {
    void this.store.update(film.id, { seen: (event.target as HTMLInputElement).checked });
  }

  /** Rates the film; the rating it has takes it away. */
  protected rate(film: TitleDetail, rating: number): void {
    void this.store.update(film.id, { rating: film.rating === rating ? null : rating });
  }

  protected setOriginalName(event: Event, film: TitleDetail): void {
    void this.store.update(film.id, { originalName: (event.target as Field).value });
  }

  /** The other titles of the film, one per line. */
  protected setOtherNames(event: Event, film: TitleDetail): void {
    void this.store.update(film.id, { otherNames: (event.target as Field).value.split('\n') });
  }

  protected setNote(event: Event, film: TitleDetail): void {
    void this.store.update(film.id, { note: (event.target as Field).value });
  }

  /** Looks up the people whose name holds what is typed, for the field to complete it. */
  protected suggest(event: Event): void {
    const text = (event.target as Field).value;
    const turn = ++this.suggestTurn;
    if (text.trim() === '') {
      this.suggestions.set([]);
      return;
    }
    void this.worker
      .call('suggestPeople', text)
      .then((names) => {
        if (!this.destroyRef.destroyed && turn === this.suggestTurn) {
          this.suggestions.set(names);
        }
      })
      .catch((error: unknown) => {
        log.warn('Cannot suggest people:', error);
      });
  }

  /** Adds a director or an actor from the fields of the line that adds one, and empties them. */
  protected addCredit(
    film: TitleDetail,
    role: Credit['role'],
    name: Field,
    character?: Field,
  ): void {
    const credit: Credit = { role, name: name.value.trim(), character: character?.value ?? '' };
    if (credit.name === '') {
      return;
    }
    name.value = '';
    if (character !== undefined) {
      character.value = '';
    }
    this.suggestTurn++;
    this.suggestions.set([]);
    name.focus();
    this.saveCredits(film, [...film.credits, credit]);
  }

  protected removeCredit(film: TitleDetail, credit: Credit): void {
    this.saveCredits(
      film,
      film.credits.filter((each) => each !== credit),
    );
    focusAfterRender(
      this.injector,
      () =>
        (credit.role === 'director' ? this.directorField() : this.actorField())?.nativeElement ??
        this.host.nativeElement,
    );
  }

  /** Another name for a credit; an empty one takes the credit away. */
  protected renameCredit(event: Event, film: TitleDetail, credit: Credit): void {
    const name = (event.target as Field).value.trim();
    this.saveCredits(
      film,
      film.credits.flatMap((each) => {
        if (each !== credit) {
          return [each];
        }
        return name === '' ? [] : [{ ...each, name }];
      }),
    );
  }

  protected setCharacter(event: Event, film: TitleDetail, credit: Credit): void {
    const character = (event.target as Field).value;
    this.saveCredits(
      film,
      film.credits.map((each) => (each === credit ? { ...each, character } : each)),
    );
  }

  /** Moves an actor one place up (`-1`) or down (`1`) the bill. */
  protected moveActor(film: TitleDetail, credit: Credit, by: -1 | 1): void {
    const cast = this.cast();
    const from = cast.indexOf(credit);
    const other = cast[from + by];
    if (from < 0 || other === undefined) {
      return;
    }
    const moved = cast.map((each) => {
      if (each === credit) {
        return other;
      }
      return each === other ? credit : each;
    });
    this.saveCredits(film, [...this.directors(), ...moved]);
  }

  /** `copy`, `extra`, or `part-2`: what a file is to the film, as its select says it. */
  protected kindOf(file: TitleFile): string {
    if (file.extra) {
      return 'extra';
    }
    return file.part === null ? 'copy' : `part-${file.part}`;
  }

  protected setKind(event: Event, film: TitleDetail, file: TitleFile): void {
    const kind = (event.target as HTMLSelectElement).value;
    const part = /^part-(\d+)$/.exec(kind)?.[1];
    void this.store.updateFile(film.id, file.file.id, {
      extra: kind === 'extra',
      part: part === undefined ? null : Number(part),
    });
  }

  protected setVersion(event: Event, film: TitleDetail, file: TitleFile): void {
    void this.store.updateFile(film.id, file.file.id, { version: (event.target as Field).value });
  }

  /** `1.4 GB · 1:36:05 · 1920 × 800`: what is known of the file itself. */
  protected facts({ file }: TitleFile): string {
    return [
      formatFileSize(file.size, this.locale),
      file.durationMs === null ? '' : formatDuration(file.durationMs),
      file.width === null || file.height === null ? '' : `${file.width} × ${file.height}`,
    ]
      .filter((fact) => fact !== '')
      .join(' · ');
  }

  protected open(file: TitleFile): void {
    this.actions.open(file.file.id);
  }

  protected reveal(file: TitleFile): void {
    this.actions.reveal(file.file.id);
  }

  /** Where the frame taken of the file is shown from; `null` until one is taken. */
  protected frameOf(file: TitleFile): string | null {
    const frame = this.actions.frameOf(file.file);
    return frame === null ? null : frameUrl(frame);
  }

  protected takeFrame(file: TitleFile): void {
    if (file.file.state !== 'present' || this.taking().has(file.file.id)) {
      return;
    }
    void this.actions.takeFrame(file.file.id);
  }

  /** Gives the file to a film that the user picks. */
  protected async moveFile(film: TitleDetail, file: TitleFile): Promise<void> {
    const to = await this.picker().pick(`Which film is “${file.file.name}” a file of?`, film.id);
    if (to !== null) {
      await this.store.moveFile(file.file.id, film.id, to);
    }
  }

  /** Makes a film of the file alone: it was put here by mistake. */
  protected ownFilm(film: TitleDetail, file: TitleFile): void {
    void this.store.moveFile(file.file.id, film.id, null);
  }

  /** Makes this film and one that the user picks one film: that one stays. */
  protected async merge(film: TitleDetail): Promise<void> {
    // Two films that are one are most often called the same.
    const into = await this.picker().pick(
      `Which film is “${film.name}” the same as?`,
      film.id,
      film.name,
    );
    if (into !== null) {
      await this.store.merge(film.id, into);
    }
  }

  protected askToRemove(): void {
    this.deleting.set(true);
  }

  protected cancelRemove(): void {
    this.deleting.set(false);
  }

  protected remove(film: TitleDetail): void {
    void this.store.delete(film.id);
  }

  /** Opens the dialog that looks the film up on TMDb. */
  protected lookUp(film: TitleDetail): void {
    this.lookup().open(film);
  }

  private creditsOf(role: Credit['role']): Credit[] {
    return this.film()?.credits.filter((credit) => credit.role === role) ?? [];
  }

  private saveCredits(film: TitleDetail, credits: readonly Credit[]): void {
    void this.store.setCredits(film.id, credits);
  }
}
