import type { DeletePreview, FileContextMenuRequest } from '@shared/model';
import type { PreparedDelete, PreparedDeleteFile } from '@shared/worker-api';
import type { DeleteTarget, FilesRepository } from './files-repository';

const DELETE_WHILE_TRANSFERRING =
  'Tags are being exported or imported: delete files once that is done.';

export interface FileDeleterOptions {
  readonly files: FilesRepository;
  readonly isOnline: (rootId: number) => boolean;
  readonly isTransferringTags: () => boolean;
  /** Marks a present file as expected to vanish so the watcher drops it rather than tracking a move. */
  readonly expectDeletion: (id: number) => void;
}

/**
 * Coordinates arbitrary single- and multi-file deletion: previews what will be trashed, forgotten,
 * or skipped; prepares batches while guarding against concurrent duplicate deletions of the same
 * id; and computes context-menu state for arbitrary selections.
 */
export class FileDeleter {
  private readonly options: FileDeleterOptions;
  private readonly pending = new Set<number>();

  constructor(options: FileDeleterOptions) {
    this.options = options;
  }

  /** Summarizes what deleting `ids` would do without mutating the library or disk. */
  preview(ids: readonly number[]): DeletePreview {
    const targets = this.orderedTargets(ids);
    let trashable = 0;
    let missing = 0;
    let offline = 0;
    let withMetadata = 0;
    let single: DeleteTarget | null = null;

    for (const target of targets) {
      if (!this.options.isOnline(target.rootId)) {
        offline++;
        continue;
      }
      if (target.missing) {
        missing++;
      } else {
        trashable++;
      }
      if (target.tagged || target.favorite) {
        withMetadata++;
      }
      if (trashable + missing === 1) {
        single = target;
      } else {
        single = null;
      }
    }

    return {
      total: targets.length,
      trashable,
      missing,
      offline,
      withMetadata,
      singleName: single?.name ?? null,
      singleMissing: single?.missing ?? false,
      busy: this.options.isTransferringTags(),
    };
  }

  /** Computes native context menu state for `ids`; `null` when none of `ids` is indexed. */
  contextMenu(ids: readonly number[]): FileContextMenuRequest | null {
    const targets = this.orderedTargets(ids);
    if (targets.length === 0) {
      return null;
    }
    const single = targets.length === 1 ? targets[0] : undefined;
    const singleAvailable =
      single !== undefined && !single.missing && this.options.isOnline(single.rootId);
    let trashable = 0;
    let missing = 0;
    let allFavorites = true;
    for (const target of targets) {
      if (this.options.isOnline(target.rootId)) {
        if (target.missing) {
          missing++;
        } else {
          trashable++;
        }
      }
      if (!target.favorite) {
        allFavorites = false;
      }
    }
    return {
      count: targets.length,
      canOpen: singleAvailable,
      canReveal: singleAvailable,
      allFavorites,
      canDelete: trashable + missing > 0,
      missingOnly: trashable === 0 && missing > 0,
    };
  }

  /**
   * Validates and locks a batch for deletion. Throws while a tags export or import is active.
   * Call `release` once the main process finishes attempting to trash the batch.
   */
  prepare(ids: readonly number[]): PreparedDelete {
    if (this.options.isTransferringTags()) {
      throw new Error(DELETE_WHILE_TRANSFERRING);
    }
    const toTrash: PreparedDeleteFile[] = [];
    const toForget: number[] = [];
    let skippedOffline = 0;

    for (const target of this.orderedTargets(ids)) {
      if (this.pending.has(target.id)) {
        continue;
      }
      if (!this.options.isOnline(target.rootId)) {
        skippedOffline++;
        continue;
      }
      this.pending.add(target.id);
      if (target.missing) {
        toForget.push(target.id);
      } else {
        this.options.expectDeletion(target.id);
        toTrash.push({ id: target.id, name: target.name, path: target.path });
      }
    }

    return { toTrash, toForget, skippedOffline };
  }

  /** Releases pending locks after trashing settled (whether items succeeded or failed). */
  release(ids: readonly number[]): void {
    for (const id of ids) {
      this.pending.delete(id);
    }
  }

  /** Deduplicates `ids` in caller order and returns the matching targets still indexed. */
  private orderedTargets(ids: readonly number[]): DeleteTarget[] {
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      return [];
    }
    const byId = new Map(this.options.files.deleteTargets(unique).map((row) => [row.id, row]));
    const ordered: DeleteTarget[] = [];
    for (const id of unique) {
      const target = byId.get(id);
      if (target !== undefined) {
        ordered.push(target);
      }
    }
    return ordered;
  }
}
