import type { ElementRef } from '@angular/core';
import { Component, computed, inject, output, viewChild } from '@angular/core';
import { Icon } from '@sg/ui';
import { DEFAULT_TAG_TYPES } from '@shared/tag-types';
import { LibraryStore } from '../../core/library-store';
import { TagTypesStore } from '../../core/tag-types-store';

/** Maximum number of tag-type prefixes spelled out in the search syntax help popover. */
const MAX_LISTED_TYPES = 6;

/** Filters the grid on every keystroke; the syntax help lives in a native popover. */
@Component({
  selector: 'app-search-bar',
  imports: [Icon],
  templateUrl: './search-bar.html',
  styleUrl: './search-bar.css',
})
export class SearchBar {
  private readonly store = inject(LibraryStore);
  private readonly tagTypesStore = inject(TagTypesStore);

  /** ↓ or Enter: continue in the results. */
  readonly leave = output();

  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('input');
  protected readonly query = this.store.query;
  protected readonly typePrefixes = computed(() => {
    const keys = this.tagTypesStore.loaded()
      ? this.tagTypesStore.tagTypes().map((type) => `${type.key}:`)
      : DEFAULT_TAG_TYPES.map((type) => `${type.key}:`);
    return keys.length > MAX_LISTED_TYPES
      ? `${keys.slice(0, MAX_LISTED_TYPES).join(', ')}, …`
      : keys.join(', ');
  });

  focus(): void {
    const input = this.input().nativeElement;
    input.focus();
    input.select();
  }

  protected onInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  protected clear(): void {
    this.query.set('');
    this.input().nativeElement.focus();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.query() !== '') {
      event.preventDefault();
      this.clear();
    } else if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault();
      this.leave.emit();
    }
  }
}
