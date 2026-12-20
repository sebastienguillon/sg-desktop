import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { DurationPipe, FileSizePipe, Icon } from '@sg/ui';
import { LibraryStore } from '../../core/library-store';

/** One grid cell: the thumbnail, a type badge, and details revealed on hover. */
@Component({
  selector: 'app-file-tile',
  imports: [Icon, FileSizePipe, DurationPipe],
  templateUrl: './file-tile.html',
  styleUrl: './file-tile.css',
  host: {
    role: 'option',
    '[id]': 'domId()',
    '[attr.data-index]': 'index()',
    '[attr.draggable]': "draggable() ? 'true' : 'false'",
    '[attr.aria-selected]': 'selected()',
    '[attr.aria-label]': 'label()',
    '[class.selected]': 'selected()',
    '[class.focused]': 'focused()',
  },
})
export class FileTile {
  private readonly store = inject(LibraryStore);

  readonly fileId = input.required<number>();
  /** Position in the result list, read by the grid's delegated event handlers. */
  readonly index = input.required<number>();
  readonly selected = input(false);
  readonly focused = input(false);

  protected readonly file = computed(() => this.store.summary(this.fileId()));
  protected readonly draggable = computed(() => {
    const file = this.file();
    return file !== undefined && !file.offline;
  });
  protected readonly domId = computed(() => `file-${this.fileId()}`);
  protected readonly label = computed(() => {
    const file = this.file();
    if (!file) {
      return null;
    }
    return file.favorite ? `${file.name}, favorite` : file.name;
  });
  protected readonly kindIcon = computed(() => (this.file()?.kind === 'video' ? 'film' : 'image'));
  /** The version parameter makes edited files load their new thumbnail. */
  protected readonly thumbnailUrl = computed(() => {
    const file = this.file();
    return file ? `thumb://file/${file.id}?v=${file.mtimeMs}` : null;
  });
  protected readonly loaded = linkedSignal({ source: this.thumbnailUrl, computation: () => false });
  /**
   * Resets a failed thumbnail when the file changes, its drive reconnects, background rendering
   * finishes (`mediaChanged`), or the worker restarts; already-loaded tiles are not cleared.
   */
  protected readonly failed = linkedSignal({
    source: () => {
      const url = this.thumbnailUrl();
      const offline = this.file()?.offline === true ? 1 : 0;
      const retry = this.store.thumbnailRetry(this.fileId());
      return `${url ?? ''}|${offline}|${retry}`;
    },
    computation: () => false,
  });
}
