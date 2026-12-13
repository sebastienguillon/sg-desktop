import { DecimalPipe } from '@angular/common';
import type { ElementRef } from '@angular/core';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  input,
  output,
  viewChild,
} from '@angular/core';
import { focusAfterRender, Icon } from '@sg/ui';
import type { DeletePreview, TrashFailure } from '@shared/model';
import { trashLabel } from '@shared/trash';
import { DESKTOP } from '../../core/desktop';

const MAX_LISTED_FAILURES = 5;
let nextDialogId = 0;

/**
 * Modal `<dialog>` confirming arbitrary file deletion (move to Trash / Recycle Bin, or removal of
 * already-missing entries from SG Tag), and reporting partial or full failures cleanly.
 */
@Component({
  selector: 'app-delete-dialog',
  imports: [DecimalPipe, Icon],
  templateUrl: './delete-dialog.html',
  styleUrl: './delete-dialog.css',
})
export class DeleteDialog {
  private readonly platform = inject(DESKTOP).platform;
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  readonly preview = input.required<DeletePreview>();
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly failures = input<readonly TrashFailure[]>([]);
  /** Files already trashed or forgotten in this batch before partial failures occurred. */
  readonly completedCount = input(0);

  readonly confirmed = output();
  readonly canceled = output();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly safeButton = viewChild<ElementRef<HTMLButtonElement>>('safeButton');

  protected readonly id = ++nextDialogId;
  protected readonly titleId = `delete-dialog-title-${this.id}`;
  protected readonly bodyId = `delete-dialog-body-${this.id}`;
  protected readonly trashName = trashLabel(this.platform);

  protected readonly actionableCount = computed(
    () => this.preview().trashable + this.preview().missing,
  );
  protected readonly hasFailures = computed(() => this.failures().length > 0);
  protected readonly canConfirm = computed(
    () => !this.preview().busy && this.actionableCount() > 0 && !this.hasFailures(),
  );
  protected readonly listedFailures = computed(() => this.failures().slice(0, MAX_LISTED_FAILURES));
  protected readonly extraFailures = computed(() =>
    Math.max(0, this.failures().length - MAX_LISTED_FAILURES),
  );

  protected readonly heading = computed(() => {
    const preview = this.preview();
    const trash = this.trashName;
    if (this.hasFailures()) {
      return this.failures().length === 1
        ? `Cannot move file to ${trash}`
        : `Cannot move files to ${trash}`;
    }
    if (preview.busy) {
      return 'Cannot delete files right now';
    }
    if (this.actionableCount() === 0) {
      return preview.offline === 1
        ? `Cannot move file to ${trash}`
        : `Cannot move files to ${trash}`;
    }
    if (this.actionableCount() === 1 && preview.singleName !== null) {
      return preview.singleMissing
        ? `Remove “${preview.singleName}” from SG Tag?`
        : `Move “${preview.singleName}” to ${trash}?`;
    }
    if (preview.trashable > 0 && preview.missing === 0) {
      return `Move ${formatCount(preview.trashable)} files to ${trash}?`;
    }
    if (preview.trashable === 0 && preview.missing > 0) {
      return `Remove ${formatCount(preview.missing)} missing files from SG Tag?`;
    }
    return `Move ${formatCount(preview.trashable)} ${plural(preview.trashable, 'file', 'files')} to ${trash} and remove ${formatCount(preview.missing)} missing ${plural(preview.missing, 'file', 'files')}?`;
  });

  protected readonly body = computed(() => {
    const preview = this.preview();
    const trash = this.trashName;
    if (preview.busy) {
      return 'Tags are being exported or imported. Delete files once that is done.';
    }
    if (this.actionableCount() === 0) {
      return preview.offline === 1
        ? 'This file is on a drive that is not connected.'
        : 'The selected files are on drives that are not connected.';
    }
    if (this.actionableCount() === 1) {
      if (preview.singleMissing) {
        return 'This file is already missing from disk. Its tags and favorite status in SG Tag are permanently removed and cannot be undone.';
      }
      return preview.withMetadata > 0
        ? `The file moves to ${trash}. Its tags and favorite status in SG Tag are permanently removed and cannot be undone.`
        : `The file moves to ${trash} and is removed from SG Tag. This cannot be undone in SG Tag.`;
    }
    if (preview.trashable === 0) {
      return 'These files are already missing from disk. Their tags and favorite status in SG Tag are permanently removed and cannot be undone.';
    }
    if (preview.missing > 0) {
      return `Files on disk move to ${trash}, and missing entries are removed from SG Tag. Their tags and favorite status in SG Tag are permanently removed and cannot be undone.`;
    }
    if (preview.withMetadata > 0) {
      return `The files move to ${trash}. Tags and favorites on ${formatCount(preview.withMetadata)} ${plural(preview.withMetadata, 'file', 'files')} in SG Tag are permanently removed and cannot be undone.`;
    }
    return `The files move to ${trash} and are removed from SG Tag. This cannot be undone in SG Tag.`;
  });

  protected readonly offlineNote = computed(() => {
    const { offline } = this.preview();
    if (offline === 0 || this.actionableCount() === 0 || this.preview().busy) {
      return null;
    }
    return offline === 1
      ? '1 file on a drive that is not connected will be skipped.'
      : `${formatCount(offline)} files on drives that are not connected will be skipped.`;
  });

  protected readonly confirmLabel = computed(() => {
    const preview = this.preview();
    const trash = this.trashName;
    const count = this.actionableCount();
    if (this.busy()) {
      if (preview.trashable === 0) {
        return 'Removing…';
      }
      return preview.missing === 0 ? 'Moving…' : 'Deleting…';
    }
    if (preview.trashable === 0) {
      return count === 1 ? 'Remove from library' : `Remove ${formatCount(count)} files`;
    }
    if (preview.missing === 0) {
      return count === 1
        ? `Move to ${trash}`
        : `Move ${formatCount(preview.trashable)} files to ${trash}`;
    }
    return `Delete ${formatCount(count)} files`;
  });

  protected readonly failureSummary = computed(() => {
    const failed = this.failures().length;
    const completed = this.completedCount();
    const trash = this.trashName;
    if (completed > 0) {
      const total = completed + failed;
      return `Moved ${formatCount(completed)} of ${formatCount(total)} files to ${trash}. Cannot move ${formatCount(failed)} ${plural(failed, 'file', 'files')}:`;
    }
    return failed === 1
      ? `Cannot move this file to ${trash}:`
      : `Cannot move ${formatCount(failed)} files to ${trash}:`;
  });

  constructor() {
    afterNextRender(() => {
      const element = this.dialog().nativeElement;
      if (!element.open) {
        if (typeof element.showModal === 'function') {
          element.showModal();
        } else {
          element.setAttribute('open', '');
        }
      }
      // Cancel / Close is always the safe initial focus target for a destructive confirmation.
      this.safeButton()?.nativeElement.focus();
    });

    // Move focus back to the safe button if the dialog switches to a failure/error view.
    effect(() => {
      const hasError = this.error() !== null || this.hasFailures();
      if (hasError) {
        focusAfterRender(this.injector, () => this.safeButton()?.nativeElement);
      }
    });

    this.destroyRef.onDestroy(() => {
      const element = this.dialog().nativeElement;
      if (element.open) {
        if (typeof element.close === 'function') {
          element.close();
        } else {
          element.removeAttribute('open');
        }
      }
    });
  }

  protected onConfirm(): void {
    if (this.busy() || !this.canConfirm()) {
      return;
    }
    this.confirmed.emit();
  }

  protected onCancelClick(): void {
    if (this.busy()) {
      return;
    }
    this.canceled.emit();
  }

  protected onNativeCancel(event: Event): void {
    event.preventDefault();
    if (!this.busy()) {
      this.canceled.emit();
    }
  }

  protected onEscape(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.busy()) {
      this.canceled.emit();
    }
  }

  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement && !this.busy()) {
      this.canceled.emit();
    }
  }
}

function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}
