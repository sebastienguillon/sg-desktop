import { Component, computed, inject, input } from '@angular/core';
import { FileActions } from '../../core/file-actions';
import { lookupProgressWords } from '../../core/lookup-words';
import { foldersOf, progressWords } from '../../core/scan-words';
import { StatusStore } from '../../core/status-store';
import { Icon } from '../../ui/icon/icon';

/** Counts of the list above it, the scan under way, and what last went wrong with a file. */
@Component({
  selector: 'app-status-bar',
  imports: [Icon],
  templateUrl: './status-bar.html',
  styleUrl: './status-bar.css',
  host: { role: 'status' },
})
export class StatusBar {
  private readonly status = inject(StatusStore).status;
  protected readonly error = inject(FileActions).error;

  /** How many rows the list shows: `12 of 420 films`. */
  readonly listed = input.required<string>();
  /** What else is worth a few words: `3 missing`, or what an action just did. */
  readonly note = input<string | null>(null);

  /** `Scanning: Reading file 12 of 340…`, `Rescanning the film folders, 1 of 2: Listing files…` */
  protected readonly scan = computed(() => {
    const status = this.status();
    const scan = status?.scan ?? null;
    if (scan === null) {
      return null;
    }
    const rescan = status?.rescan ?? null;
    const what =
      rescan === null
        ? 'Scanning'
        : `Rescanning the ${foldersOf(rescan.kind)}, ${rescan.folder.toLocaleString('en-US')} of ${rescan.folders.toLocaleString('en-US')}`;
    return `${what}: ${progressWords(scan)}`;
  });
  /** `Looking up films on TMDb: 12 of 320…` */
  protected readonly lookups = computed(() => {
    const lookups = this.status()?.lookups ?? null;
    return lookups === null
      ? null
      : lookupProgressWords(lookups.done, lookups.total, lookups.subject);
  });
}
