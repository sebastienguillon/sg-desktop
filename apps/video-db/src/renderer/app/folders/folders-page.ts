import { DatePipe, DOCUMENT } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  resource,
  signal,
} from '@angular/core';
import { Confirm, ConfirmCancel, ConfirmQuestion, focusAfterRender, focusLost, Icon } from '@sg/ui';
import { createLogger } from '@sg/electron-kit/shared';
import type { FolderKind, LibraryRoot, ScanCounts, ScanProgress } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { LibraryStore } from '../core/library-store';
import { countsWords, plural, progressWords } from '../core/scan-words';
import { WorkerClient } from '../core/worker-client';
import { Nav } from '../ui/nav/nav';

const log = createLogger('folders');

/** The folders of each kind, listed apart: what is found below them is sorted by it. */
const SECTIONS: readonly {
  readonly kind: FolderKind;
  readonly title: string;
  readonly hint: string;
  readonly none: string;
  readonly add: string;
}[] = [
  {
    kind: 'films',
    title: 'Films',
    hint: 'A film is proposed for each new video file below these folders. Rescan, on the Films page, scans them all.',
    none: 'No film folder listed yet.',
    add: 'Add a film folder…',
  },
  {
    kind: 'series',
    title: 'Series',
    hint: 'The video files below these folders are listed apart from the films: no film is proposed for them. The app does not sort them into series and episodes yet.',
    none: 'No series folder listed yet.',
    add: 'Add a series folder…',
  },
];

/**
 * The folders the catalog lists, by kind, and their scans. A folder is read when it is scanned,
 * here or by a rescan of its kind, and listed when the check at launch looks for changes in it.
 */
@Component({
  selector: 'app-folders-page',
  imports: [Confirm, ConfirmCancel, ConfirmQuestion, DatePipe, Icon, Nav],
  templateUrl: './folders-page.html',
  styleUrls: ['../ui/page.css', './folders-page.css'],
  host: { tabindex: '-1' },
})
export class FoldersPage {
  private readonly worker = inject(WorkerClient);
  private readonly desktop = inject(DESKTOP);
  private readonly store = inject(LibraryStore);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private lastRemovedId: number | null = null;
  protected readonly returnToRemove = (): HTMLElement | null =>
    this.lastRemovedId === null
      ? null
      : this.document.getElementById(`remove-root-${this.lastRemovedId}`);

  private readonly revision = signal(0);
  protected readonly roots = resource({
    params: () => ({ connection: this.worker.generation(), revision: this.revision() }),
    loader: () => this.worker.call('listRoots'),
  });
  /** The listed folders, by kind; `undefined` until known. */
  protected readonly sections = computed(() => {
    const list = this.roots.value();
    return list === undefined
      ? undefined
      : SECTIONS.map((section) => ({
          ...section,
          roots: list.filter((root) => root.kind === section.kind),
        }));
  });

  /** The scan under way, in any folder: one runs at a time. */
  protected readonly scanning = computed<ScanProgress | null>(
    () => this.store.status()?.scan ?? null,
  );
  protected readonly scanWords = computed(() => {
    const scan = this.scanning();
    return scan === null ? '' : progressWords(scan);
  });
  protected readonly probeUnavailable = computed(
    () => this.store.status()?.probeUnavailable === true,
  );
  /** What adding, scanning or removing a folder last failed with. */
  protected readonly error = signal<string | null>(null);
  /** The folder whose removal waits for a confirmation. */
  protected readonly removing = signal<number | null>(null);

  constructor() {
    const unsubscribe = this.worker.on('rootsChanged', () => {
      this.revision.update((value) => value + 1);
    });
    this.destroyRef.onDestroy(unsubscribe);
  }

  /** What is known of a folder: "500 files, 3 missing". */
  protected facts(root: LibraryRoot): string {
    const files = plural(root.fileCount, 'file');
    return root.missingCount === 0
      ? files
      : `${files}, ${root.missingCount.toLocaleString('en-US')} missing`;
  }

  protected files(count: number): string {
    return plural(count, 'file');
  }

  /** What a finished scan found: "500 video files found: 12 new, 488 unchanged." */
  protected found(counts: ScanCounts): string {
    const found = `${plural(counts.found, 'video file')} found`;
    const words = countsWords(counts);
    return words.length === 0 ? `${found}.` : `${found}: ${words.join(', ')}.`;
  }

  /** What a stopped scan did before it stopped: "4 new.", or nothing. */
  protected changes(counts: ScanCounts): string {
    const words = countsWords(counts);
    return words.length === 0 ? '' : `${words.join(', ')}.`;
  }

  /** Lists a folder of `kind`; nothing below it is read before it is scanned. */
  protected async addFolder(kind: FolderKind): Promise<void> {
    this.error.set(null);
    const path = await this.desktop.pickFolder();
    if (path === null) {
      return;
    }
    await this.attempt('add the folder', () => this.worker.call('addRoot', path, kind));
  }

  /** Scans the folder now. `force` applies a scan that was held for a confirmation. */
  protected async scan(id: number, force = false): Promise<void> {
    if (this.scanning() !== null) {
      return;
    }
    this.error.set(null);
    this.removing.set(null);
    await this.attempt('scan the folder', () => this.worker.call('scanRoot', id, { force }));
  }

  protected stop(): void {
    void this.worker.call('cancelScan');
  }

  protected askToRemove(id: number): void {
    if (this.scanning() !== null) {
      return;
    }
    this.lastRemovedId = id;
    this.removing.set(id);
  }

  protected cancelRemove(): void {
    this.removing.set(null);
  }

  protected async remove(id: number): Promise<void> {
    this.error.set(null);
    this.removing.set(null);
    focusAfterRender(this.injector, () =>
      focusLost(this.document) ? this.host.nativeElement : null,
    );
    await this.attempt('remove the folder', () => this.worker.call('removeRoot', id));
    if (!this.destroyRef.destroyed) {
      focusAfterRender(this.injector, () =>
        focusLost(this.document) ? this.host.nativeElement : null,
      );
    }
  }

  /** Shows why `action` failed, when it does. */
  private async attempt(what: string, action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (error) {
      log.warn(`Cannot ${what}:`, error);
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }
}
