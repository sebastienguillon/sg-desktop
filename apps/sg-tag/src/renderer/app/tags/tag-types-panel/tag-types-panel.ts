import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  LOCALE_ID,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import {
  Confirm,
  ConfirmCancel,
  ConfirmQuestion,
  focusAfterRender,
  Icon,
  ipcErrorMessage,
  keepFocusIn,
} from '@sg/ui';
import type { TagType } from '@shared/model';
import type { TagTypeIcon } from '@shared/tag-types';
import {
  describeTagTypeNameProblem,
  normalizeTagTypeName,
  TAG_TYPE_ICONS,
  tagTypeKey,
} from '@shared/tag-types';
import { counted } from '../../browser/tag-editor/tag-edit-words';
import { TagTypesStore } from '../../core/tag-types-store';
import {
  deleteTagTypeQuestion,
  describeTagTypeEditError,
  TAG_TYPE_ICON_LABELS,
} from './tag-type-words';

const log = createLogger('tag-types-panel');

let nextId = 0;

/**
 * Manages the library's tag types on `/tags`: create custom types, rename non-built-in types,
 * pick icons (including for built-in `Date`), and delete non-built-in types with inline
 * confirmation.
 */
@Component({
  selector: 'app-tag-types-panel',
  imports: [Confirm, ConfirmCancel, ConfirmQuestion, Icon],
  templateUrl: './tag-types-panel.html',
  styleUrl: './tag-types-panel.css',
  host: { '(keydown.escape)': 'onEscape($event)' },
})
export class TagTypesPanel {
  private readonly tagTypesStore = inject(TagTypesStore);
  private readonly locale = inject(LOCALE_ID);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Escape or Close: returns the right pane to the tag editor. */
  readonly closed = output();

  private readonly newNameField = viewChild<ElementRef<HTMLInputElement>>('newNameField');
  private readonly editNameField = viewChild<ElementRef<HTMLInputElement>>('editNameField');
  private readonly confirmDialog = viewChild(Confirm);

  private readonly id = nextId++;
  protected readonly titleId = `tag-types-panel-title-${this.id}`;
  protected readonly newErrorId = `tag-types-new-error-${this.id}`;
  protected readonly editErrorId = `tag-types-edit-error-${this.id}`;

  protected readonly icons = TAG_TYPE_ICONS;
  protected readonly iconLabels = TAG_TYPE_ICON_LABELS;
  protected readonly tagTypes = this.tagTypesStore.tagTypes;

  /** The tag type currently expanded for editing; resets if that type disappears. */
  protected readonly editingId = linkedSignal<ReadonlyMap<number, TagType>, number | null>({
    source: this.tagTypesStore.byId,
    computation: (byId, previous) => {
      const current = previous?.value ?? null;
      return current !== null && byId.has(current) ? current : null;
    },
  });
  protected readonly editingType = computed(() => this.tagTypesStore.typeOf(this.editingId()));
  protected readonly editName = linkedSignal(() => this.editingType()?.name ?? '');
  protected readonly editError = linkedSignal<number | null, string | null>({
    source: this.editingId,
    computation: () => null,
  });
  protected readonly savingEdit = signal(false);
  private editOpener: HTMLElement | null = null;

  /** Tag type waiting for delete confirmation; clears if it disappears. */
  protected readonly deletingId = linkedSignal<ReadonlyMap<number, TagType>, number | null>({
    source: this.tagTypesStore.byId,
    computation: (byId, previous) => {
      const current = previous?.value ?? null;
      return current !== null && byId.has(current) ? current : null;
    },
  });
  protected readonly deletingType = computed(() => this.tagTypesStore.typeOf(this.deletingId()));
  protected readonly deleteQuestion = computed(() => {
    const target = this.deletingType();
    return target ? deleteTagTypeQuestion(target, this.locale) : '';
  });
  protected readonly deleteOpener = signal<HTMLElement | null>(null);
  protected readonly deleteError = linkedSignal<number | null, string | null>({
    source: this.deletingId,
    computation: () => null,
  });
  protected readonly deleting = signal(false);

  /** Create form state. */
  protected readonly newName = signal('');
  protected readonly newIcon = signal<TagTypeIcon | null>(null);
  protected readonly newError = signal<string | null>(null);
  protected readonly creating = signal(false);
  protected readonly newPrefix = computed(() => {
    const check = normalizeTagTypeName(this.newName());
    return check.ok ? `${tagTypeKey(check.name)}:` : null;
  });

  /** Puts focus in the new tag type field once rendered. */
  focus(): void {
    focusAfterRender(this.injector, () => this.newNameField()?.nativeElement);
  }

  protected tagCountLabel(count: number): string {
    return counted(count, 'tag', 'tags', this.locale);
  }

  protected close(): void {
    this.closed.emit();
  }

  protected onEscape(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.editingId() !== null) {
      const opener = this.editOpener;
      this.editOpener = null;
      this.editingId.set(null);
      focusAfterRender(this.injector, () =>
        opener?.isConnected === true ? opener : this.newNameField()?.nativeElement,
      );
      return;
    }
    this.closed.emit();
  }

  protected toggleEdit(tagType: TagType, opener: HTMLElement): void {
    this.deletingId.set(null);
    if (this.editingId() === tagType.id) {
      this.editOpener = null;
      this.editingId.set(null);
      return;
    }
    this.editOpener = opener;
    this.editingId.set(tagType.id);
    if (tagType.kind !== 'date') {
      focusAfterRender(this.injector, () => this.editNameField()?.nativeElement);
    }
  }

  protected onEditNameInput(event: Event): void {
    this.editName.set((event.target as HTMLInputElement).value);
    this.editError.set(null);
  }

  protected onEditNameKeydown(event: KeyboardEvent): void {
    const current = this.editingType();
    if (!current) {
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void this.saveRename();
    } else if (event.key === 'Escape' && this.editName() !== current.name) {
      event.preventDefault();
      event.stopPropagation();
      this.editName.set(current.name);
      this.editError.set(null);
    }
  }

  protected async saveRename(): Promise<void> {
    if (this.savingEdit()) {
      return;
    }
    const current = this.editingType();
    if (!current || current.kind === 'date') {
      return;
    }
    const check = normalizeTagTypeName(this.editName());
    if (!check.ok) {
      this.editError.set(describeTagTypeNameProblem(check.problem));
      return;
    }
    if (check.name === current.name) {
      this.editError.set(null);
      return;
    }
    this.savingEdit.set(true);
    this.editError.set(null);
    const id = current.id;
    try {
      const result = await this.tagTypesStore.renameTagType(id, check.name);
      if (this.editingId() !== id) {
        return;
      }
      if (!result.ok) {
        this.editError.set(describeTagTypeEditError(result.error, check.name, this.locale));
      }
    } catch (error) {
      log.error('Cannot rename tag type:', error);
      if (this.editingId() === id) {
        this.editError.set(`Cannot rename tag type: ${ipcErrorMessage(error)}`);
      }
    } finally {
      this.savingEdit.set(false);
    }
  }

  protected async chooseEditIcon(tagType: TagType, icon: TagTypeIcon | null): Promise<void> {
    if (this.savingEdit() || tagType.icon === icon) {
      return;
    }
    this.savingEdit.set(true);
    this.editError.set(null);
    const id = tagType.id;
    try {
      const result = await this.tagTypesStore.setTagTypeIcon(id, icon);
      if (this.editingId() !== id) {
        return;
      }
      if (!result.ok) {
        this.editError.set(describeTagTypeEditError(result.error, null, this.locale));
      }
    } catch (error) {
      log.error('Cannot change tag type icon:', error);
      if (this.editingId() === id) {
        this.editError.set(`Cannot change icon: ${ipcErrorMessage(error)}`);
      }
    } finally {
      this.savingEdit.set(false);
    }
  }

  protected askDelete(tagType: TagType, opener: HTMLElement): void {
    if (tagType.kind === 'date') {
      return;
    }
    this.editingId.set(null);
    this.deleteOpener.set(opener);
    this.deletingId.set(tagType.id);
  }

  protected cancelDelete(): void {
    this.deletingId.set(null);
  }

  protected async confirmDelete(): Promise<void> {
    if (this.deleting()) {
      return;
    }
    const target = this.deletingType();
    if (!target) {
      return;
    }
    const id = target.id;
    this.deleting.set(true);
    this.deleteError.set(null);
    try {
      const result = await this.tagTypesStore.deleteTagType(id);
      if (result.ok) {
        if (this.deletingId() === id) {
          this.deletingId.set(null);
          focusAfterRender(this.injector, () => this.newNameField()?.nativeElement);
        }
        return;
      }
      if (this.deletingId() === id) {
        this.deleteError.set(describeTagTypeEditError(result.error, null, this.locale));
      }
    } catch (error) {
      log.error('Cannot delete tag type:', error);
      if (this.deletingId() === id) {
        this.deleteError.set(`Cannot delete tag type: ${ipcErrorMessage(error)}`);
      }
    } finally {
      this.deleting.set(false);
    }
    afterNextRender(
      () => {
        const host = this.host.nativeElement;
        keepFocusIn(host, this.confirmDialog() ?? host);
      },
      { injector: this.injector },
    );
  }

  protected onNewNameInput(event: Event): void {
    this.newName.set((event.target as HTMLInputElement).value);
    this.newError.set(null);
  }

  protected onNewNameKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void this.createType();
    } else if (event.key === 'Escape' && this.newName() !== '') {
      event.preventDefault();
      event.stopPropagation();
      this.newName.set('');
      this.newError.set(null);
    }
  }

  protected selectNewIcon(icon: TagTypeIcon | null): void {
    this.newIcon.set(icon);
  }

  protected async createType(): Promise<void> {
    if (this.creating()) {
      return;
    }
    const typed = this.newName();
    if (typed.trim() === '') {
      this.newName.set('');
      this.newError.set(describeTagTypeNameProblem('empty'));
      return;
    }
    const check = normalizeTagTypeName(typed);
    if (!check.ok) {
      this.newError.set(describeTagTypeNameProblem(check.problem));
      return;
    }
    this.creating.set(true);
    this.newError.set(null);
    try {
      const result = await this.tagTypesStore.createTagType(check.name, this.newIcon());
      if (result.ok) {
        this.newName.set('');
        this.newIcon.set(null);
        return;
      }
      this.newError.set(describeTagTypeEditError(result.error, check.name, this.locale));
    } catch (error) {
      log.error('Cannot create tag type:', error);
      this.newError.set(`Cannot create tag type: ${ipcErrorMessage(error)}`);
    } finally {
      this.creating.set(false);
    }
  }
}
