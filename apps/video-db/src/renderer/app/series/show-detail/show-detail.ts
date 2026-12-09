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
import type { Episode, EpisodePatch, ShowDetail as Show, TitleFile } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { FileActions } from '../../core/file-actions';
import { missWords } from '../../core/lookup-words';
import { plural } from '../../core/scan-words';
import { SeriesStore } from '../../core/series-store';
import { WorkerClient } from '../../core/worker-client';
import { TitleLookup } from '../../lookup/title-lookup/title-lookup';
import { MinutesPipe } from '../../ui/format/minutes-pipe';
import { SavedValue } from '../../ui/saved-value';
import { ShowPicker } from '../show-picker/show-picker';

const log = createLogger('show');
const FIRST_YEAR = 1870;
const LAST_YEAR = 2100;
/** The parts the kind of a file can be chosen from. */
const PARTS = [1, 2, 3, 4, 5, 6] as const;

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Precomputed row data of one episode so the template skips per-row formatting and file scans. */
interface EpisodeRow {
  readonly episode: Episode;
  readonly code: string;
  readonly playableFileId: number | null;
  readonly hasPresentCopy: boolean;
}

/** The episodes of one season, or the specials, or those without a season. */
interface Season {
  /** Tells one season from another in the template. */
  readonly key: string;
  readonly label: string;
  readonly count: string;
  readonly episodes: readonly EpisodeRow[];
  readonly seen: number;
}

/**
 * All the catalog knows of one show: its name, its seasons and their episodes, which the user
 * marks seen, corrects, and gives to another show. As for films, a field is saved when it is left
 * or Enter is pressed, and nothing is shown as saved before the worker has it.
 */
@Component({
  selector: 'app-show-detail',
  imports: [
    Confirm,
    ConfirmCancel,
    ConfirmQuestion,
    DatePipe,
    Icon,
    MinutesPipe,
    SavedValue,
    ShowPicker,
    TitleLookup,
  ],
  templateUrl: './show-detail.html',
  styleUrls: ['../../films/film-detail/film-detail.css', './show-detail.css'],
  host: { tabindex: '-1' },
})
export class ShowDetail {
  private readonly store = inject(SeriesStore);
  private readonly worker = inject(WorkerClient);
  private readonly actions = inject(FileActions);
  private readonly platform = inject(DESKTOP).platform;
  private readonly locale = inject(LOCALE_ID);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly picker = viewChild.required(ShowPicker);
  private readonly lookup = viewChild.required(TitleLookup);
  private readonly removeButton = viewChild<ElementRef<HTMLButtonElement>>('removeBtn');
  private readonly removeEpisodeButton =
    viewChild<ElementRef<HTMLButtonElement>>('removeEpisodeBtn');
  protected readonly returnToRemove = (): HTMLButtonElement | undefined =>
    this.removeButton()?.nativeElement;
  protected readonly returnToRemoveEpisode = (): HTMLButtonElement | undefined =>
    this.removeEpisodeButton()?.nativeElement;

  /** The show to show. */
  readonly showId = input.required<number>();

  protected readonly revealLabel = revealLabel(this.platform);

  protected readonly show = signal<Show | null>(null);
  /** The episodes checked, to mark seen or give to another show at once. */
  protected readonly selected = signal<ReadonlySet<number>>(new Set());
  /** The episode whose place, title, note and files are shown. */
  protected readonly opened = signal<number | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deletingEpisode = signal<number | null>(null);
  protected readonly ratings = [1, 2, 3, 4, 5] as const;
  protected readonly parts = PARTS;
  protected readonly missWords = missWords;
  /** The files a frame is being taken from. */
  protected readonly taking = this.actions.taking;

  protected readonly seasons = computed<Season[]>(() => {
    const episodes = this.show()?.episodes ?? [];
    const groups = Map.groupBy(episodes, (episode) => episode.season);
    return Array.from(groups, ([season, inSeason]) => {
      let seen = 0;
      const rows: EpisodeRow[] = [];
      for (const episode of inSeason) {
        if (episode.seen) {
          seen++;
        }
        const copy = firstCopy(episode);
        rows.push({
          episode,
          code: episodeCode(episode),
          playableFileId: copy?.file.id ?? null,
          hasPresentCopy: copy?.file.state === 'present',
        });
      }
      return {
        key: String(season),
        label: seasonLabel(season),
        count: seenWords(seen, rows.length),
        episodes: rows,
        seen,
      };
    });
  });
  /** `12 of 30 episodes seen`. */
  protected readonly progress = computed(() => {
    const episodes = this.show()?.episodes ?? [];
    return seenWords(episodes.filter((episode) => episode.seen).length, episodes.length);
  });
  /** Where the poster of the show is shown from; `null` when it has none. */
  protected readonly poster = computed(() => {
    const show = this.show();
    const file = show?.poster ?? null;
    return file === null ? null : posterUrl(file, show?.lookedUpAt ?? null);
  });
  protected readonly creators = computed(() =>
    (this.show()?.credits ?? []).filter((credit) => credit.role === 'director'),
  );
  protected readonly cast = computed(() =>
    (this.show()?.credits ?? []).filter((credit) => credit.role === 'actor'),
  );
  /** `28 of 30 episodes found`: how many of its episodes the last lookup found on TMDb. */
  protected readonly found = computed(() => {
    const episodes = this.show()?.episodes ?? [];
    const found = episodes.filter((episode) => episode.lookedUp).length;
    return `${found.toLocaleString('en-US')} of ${plural(episodes.length, 'episode')} found`;
  });

  constructor() {
    // The show is read again whenever titles change, or a frame of a file is taken; what is shown
    // stays until then.
    effect(() => {
      const id = this.showId();
      this.store.revision();
      this.actions.frameRevision();
      this.worker.generation();
      untracked(() => {
        void this.worker
          .call('getShow', id)
          .then((show) => {
            if (!this.destroyRef.destroyed && this.showId() === id) {
              const host = this.host.nativeElement;
              const hadFocus = host.contains(host.ownerDocument.activeElement);
              this.show.set(show);
              this.forgetGone(show);
              if (hadFocus) {
                focusAfterRender(this.injector, () =>
                  focusLost(host.ownerDocument) ? host : null,
                );
              }
            }
          })
          .catch((error: unknown) => {
            log.warn('Cannot read show:', error);
          });
      });
    });
    effect(() => {
      this.showId();
      untracked(() => {
        this.selected.set(new Set());
        this.opened.set(null);
        this.deleting.set(false);
        this.deletingEpisode.set(null);
      });
    });
  }

  /** Opens the dialog that looks the show up on TMDb. */
  protected lookUp(show: Show): void {
    this.lookup().open(show, 'show');
  }

  /** Enter in a field of one line leaves it, which saves it. */
  protected leave(event: Event): void {
    (event.target as Field).blur();
  }

  /** A new name; an empty one is put back as it was. */
  protected rename(event: Event, show: Show): void {
    const field = event.target as Field;
    const name = field.value.trim();
    if (name === '' || name === show.name) {
      field.value = show.name;
      return;
    }
    void this.store.update(show.id, { name });
  }

  /** A new year, or none; what is not a year is put back as it was. */
  protected setYear(event: Event, show: Show): void {
    const field = event.target as Field;
    const text = field.value.trim();
    const year = text === '' ? null : Number(text);
    const valid =
      year === null || (Number.isInteger(year) && year >= FIRST_YEAR && year <= LAST_YEAR);
    if (!valid || year === show.year) {
      field.value = show.year === null ? '' : String(show.year);
      return;
    }
    void this.store.update(show.id, { year });
  }

  protected confirm(show: Show): void {
    void this.store.update(show.id, { status: 'confirmed' });
  }

  /** Rates the show; the rating it has takes it away. */
  protected rate(show: Show, rating: number): void {
    void this.store.update(show.id, { rating: show.rating === rating ? null : rating });
  }

  protected setNote(event: Event, show: Show): void {
    void this.store.update(show.id, { note: (event.target as Field).value });
  }

  protected isSelected(episode: Episode): boolean {
    return this.selected().has(episode.id);
  }

  protected select(event: Event, episode: Episode): void {
    const on = (event.target as HTMLInputElement).checked;
    this.selected.update((ids) => {
      const next = new Set(ids);
      if (on) {
        next.add(episode.id);
      } else {
        next.delete(episode.id);
      }
      return next;
    });
  }

  /** Checks every episode of a season, or none when all of them are. */
  protected selectSeason(season: Season): void {
    const all = season.episodes.every(({ episode }) => this.selected().has(episode.id));
    this.selected.update((ids) => {
      const next = new Set(ids);
      for (const { episode } of season.episodes) {
        if (all) {
          next.delete(episode.id);
        } else {
          next.add(episode.id);
        }
      }
      return next;
    });
  }

  protected seasonSelected(season: Season): boolean {
    return season.episodes.every(({ episode }) => this.selected().has(episode.id));
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
    focusAfterRender(this.injector, () => this.host.nativeElement);
  }

  protected setSeen(event: Event, episode: Episode): void {
    void this.store.setSeen([episode.id], (event.target as HTMLInputElement).checked);
  }

  /** Marks the whole season seen, or not seen when all of it was. */
  protected seeSeason(season: Season): void {
    const seen = season.seen < season.episodes.length;
    void this.store.setSeen(
      season.episodes.map(({ episode }) => episode.id),
      seen,
    );
  }

  protected seeSelected(seen: boolean): void {
    void this.store.setSeen(Array.from(this.selected()), seen);
  }

  /** Gives the episodes checked to a show that the user picks, or names. */
  protected async moveSelected(show: Show): Promise<void> {
    const ids = Array.from(this.selected());
    const to = await this.picker().pick(
      `Which show ${ids.length === 1 ? 'is this episode' : `are these ${ids.length.toLocaleString('en-US')} episodes`} of?`,
      show.id,
    );
    if (to !== null) {
      this.selected.set(new Set());
      await this.store.moveEpisodes(ids, to);
    }
  }

  protected toggle(episode: Episode): void {
    this.opened.update((id) => (id === episode.id ? null : episode.id));
    this.deletingEpisode.set(null);
  }

  /** A season, a number: a whole number, or none; what is not one is put back as it was. */
  protected setPlace(event: Event, episode: Episode, key: 'season' | 'number'): void {
    const field = event.target as Field;
    const text = field.value.trim();
    const value = text === '' ? null : Number(text);
    const valid = value === null || (Number.isInteger(value) && value >= 0 && value <= 9999);
    if (!valid || value === episode[key]) {
      field.value = episode[key] === null ? '' : String(episode[key]);
      return;
    }
    this.updateEpisode(episode, { [key]: value });
  }

  /** The day it was on, `YYYY-MM-DD`, or none. */
  protected setAired(event: Event, episode: Episode): void {
    const field = event.target as Field;
    const text = field.value.trim();
    const valid = text === '' || /^\d{4}-\d{2}-\d{2}$/.test(text);
    if (!valid || text === (episode.aired ?? '')) {
      field.value = episode.aired ?? '';
      return;
    }
    this.updateEpisode(episode, { aired: text === '' ? null : text });
  }

  /** A new title; an episode may have none. */
  protected renameEpisode(event: Event, episode: Episode): void {
    const name = (event.target as Field).value.trim();
    if (name !== episode.name) {
      this.updateEpisode(episode, { name });
    }
  }

  protected setEpisodeNote(event: Event, episode: Episode): void {
    this.updateEpisode(episode, { note: (event.target as Field).value });
  }

  /** `copy`, `extra`, or `part-2`: what a file is to the episode, as its select says it. */
  protected kindOf(file: TitleFile): string {
    if (file.extra) {
      return 'extra';
    }
    return file.part === null ? 'copy' : `part-${file.part}`;
  }

  protected setKind(event: Event, titleId: number, file: TitleFile): void {
    const kind = (event.target as HTMLSelectElement).value;
    const part = /^part-(\d+)$/.exec(kind)?.[1];
    void this.store.updateFile(titleId, file.file.id, {
      extra: kind === 'extra',
      part: part === undefined ? null : Number(part),
    });
  }

  /** `1.4 GB · 42:05 · 1920 × 1080`: what is known of the file itself. */
  protected facts({ file }: TitleFile): string {
    return [
      formatFileSize(file.size, this.locale),
      file.durationMs === null ? '' : formatDuration(file.durationMs),
      file.width === null || file.height === null ? '' : `${file.width} × ${file.height}`,
    ]
      .filter((fact) => fact !== '')
      .join(' · ');
  }

  /** Plays the episode: its first copy that is on disk. */
  protected play(episode: Episode): void {
    const copy = firstCopy(episode);
    if (copy !== undefined) {
      this.actions.open(copy.file.id);
    }
  }

  /** Opens the episode, where a frame of the copy Play plays is shown; takes it when there is none. */
  protected showFrame(episode: Episode): void {
    const copy = firstCopy(episode);
    if (copy?.file.state !== 'present' || this.taking().has(copy.file.id)) {
      return;
    }
    this.opened.set(episode.id);
    this.deletingEpisode.set(null);
    if (this.actions.frameOf(copy.file) === null) {
      void this.actions.takeFrame(copy.file.id);
    }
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

  /** Makes an episode of the file alone: it was put with this one by mistake. */
  protected ownEpisode(episode: Episode, file: TitleFile): void {
    void this.store.ownEpisode(file.file.id, episode.id);
  }

  protected askToRemoveEpisode(id: number): void {
    this.deletingEpisode.set(id);
  }

  protected cancelRemoveEpisode(): void {
    this.deletingEpisode.set(null);
  }

  protected removeEpisode(episode: Episode): void {
    this.deletingEpisode.set(null);
    this.opened.set(null);
    void this.store.delete(episode.id);
    focusAfterRender(this.injector, () => this.host.nativeElement);
  }

  protected askToRemove(): void {
    this.deleting.set(true);
  }

  protected cancelRemove(): void {
    this.deleting.set(false);
  }

  protected remove(show: Show): void {
    void this.store.delete(show.id);
  }

  private updateEpisode(episode: Episode, patch: EpisodePatch): void {
    void this.store.updateEpisode(episode.id, patch);
  }

  /** Episodes that are no longer of the show are no longer checked, nor open. */
  private forgetGone(show: Show | null): void {
    const ids = new Set(show?.episodes.map((episode) => episode.id) ?? []);
    if (Array.from(this.selected()).some((id) => !ids.has(id))) {
      this.selected.update((selected) => new Set(Array.from(selected).filter((id) => ids.has(id))));
    }
    const opened = this.opened();
    if (opened !== null && !ids.has(opened)) {
      this.opened.set(null);
    }
  }
}

/**
 * `S01E02`, `E84`, `2014-05-08`, `S03`; a dash for an episode placed nowhere. A numbered episode
 * is told by its number, one numbered by day by its day.
 */
function episodeCode(episode: Episode): string {
  const season = episode.season === null ? '' : `S${String(episode.season).padStart(2, '0')}`;
  if (episode.number !== null) {
    return `${season}E${String(episode.number).padStart(2, '0')}`;
  }
  return episode.aired ?? (season === '' ? '—' : season);
}

/** `2 of 13 episodes seen`, or `13 episodes` when none was. */
function seenWords(seen: number, episodes: number): string {
  return seen === 0
    ? plural(episodes, 'episode')
    : `${seen.toLocaleString('en-US')} of ${plural(episodes, 'episode')} seen`;
}

/** The copy of an episode that Play plays: its first one that is not missing. */
function firstCopy(episode: Episode): TitleFile | undefined {
  return episode.files.find(({ file, extra }) => !extra && file.state !== 'missing');
}

/** `Season 2`, `Specials`, `Other episodes`: the heading of the episodes of a season. */
function seasonLabel(season: number | null): string {
  if (season === null) {
    return 'Other episodes';
  }
  return season === 0 ? 'Specials' : `Season ${season}`;
}
