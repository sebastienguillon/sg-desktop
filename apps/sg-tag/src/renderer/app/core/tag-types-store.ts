import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { IconName } from '@sg/ui';
import type {
  TagEditResult,
  TagRef,
  TagType,
  TagTypeDeleteResult,
  TagTypeEditResult,
} from '@shared/model';
import { tagTerm } from '@shared/tag-names';
import type { TagTypeIcon } from '@shared/tag-types';
import { DEFAULT_TAG_TYPE_KEYS, tagTypeFold, typedTagTerm } from '@shared/tag-types';
import { WorkerClient } from './worker-client';

const log = createLogger('tag-types');

/** Every tag type in the library, reloaded when tag definitions change or the worker reconnects. */
@Injectable({ providedIn: 'root' })
export class TagTypesStore {
  private readonly worker = inject(WorkerClient);
  private readonly items = signal<readonly TagType[]>([]);
  private readonly hasLoaded = signal(false);
  private requestId = 0;
  private lastGeneration = this.worker.generation();

  /** Every tag type in the library, sorted by name. */
  readonly tagTypes = this.items.asReadonly();
  readonly loaded = this.hasLoaded.asReadonly();
  readonly byId = computed(() => new Map(this.items().map((type) => [type.id, type])));
  /** Folded search keys of the library's tag types (defaults until the first load settles). */
  readonly keys = computed<ReadonlySet<string>>(() =>
    this.hasLoaded()
      ? new Set(this.items().map((type) => tagTypeFold(type.name)))
      : DEFAULT_TAG_TYPE_KEYS,
  );

  constructor() {
    this.reload();
    effect(() => {
      const generation = this.worker.generation();
      if (generation !== this.lastGeneration) {
        this.lastGeneration = generation;
        untracked(() => {
          this.reload();
        });
      }
    });
    const unsubscribe = this.worker.on('tagsChanged', () => {
      this.reload();
    });
    inject(DestroyRef).onDestroy(() => {
      unsubscribe();
    });
  }

  /** The tag type for `typeId`, or `null` when untyped or unknown. */
  typeOf(typeId: number | null | undefined): TagType | null {
    return typeId === null || typeId === undefined ? null : (this.byId().get(typeId) ?? null);
  }

  /** The icon name for `typeId`, or `null` when untyped or carrying no icon. */
  iconOf(typeId: number | null | undefined): IconName | null {
    return this.typeOf(typeId)?.icon ?? null;
  }

  /** The search term for `tag`: `<type>:<name>` when typed, `tag:<name>` when untyped. */
  searchTerm(tag: TagRef, typeId: number | null | undefined, exact = false): string {
    const tagType = this.typeOf(typeId);
    return tagType === null ? tagTerm(tag.name, exact) : typedTagTerm(tagType.key, tag.name, exact);
  }

  createTagType(name: string, icon: TagTypeIcon | null = null): Promise<TagTypeEditResult> {
    return this.worker.call('createTagType', name, icon);
  }

  renameTagType(id: number, name: string): Promise<TagTypeEditResult> {
    return this.worker.call('renameTagType', id, name);
  }

  setTagTypeIcon(id: number, icon: TagTypeIcon | null): Promise<TagTypeEditResult> {
    return this.worker.call('setTagTypeIcon', id, icon);
  }

  deleteTagType(id: number): Promise<TagTypeDeleteResult> {
    return this.worker.call('deleteTagType', id);
  }

  setTagType(tagId: number, typeId: number | null): Promise<TagEditResult> {
    return this.worker.call('setTagType', tagId, typeId);
  }

  private reload(): void {
    const id = ++this.requestId;
    this.worker
      .call('listTagTypes')
      .then((types) => {
        if (id === this.requestId) {
          this.items.set(types);
          this.hasLoaded.set(true);
        }
      })
      .catch((error: unknown) => {
        if (id === this.requestId) {
          log.error('Cannot load tag types:', error);
        }
      });
  }
}
