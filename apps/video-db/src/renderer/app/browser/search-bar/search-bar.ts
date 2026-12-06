import type { ElementRef } from '@angular/core';
import { Component, input, model, output, viewChild } from '@angular/core';
import { Icon } from '../../ui/icon/icon';

/** One line of the syntax help: what to type, and what it finds. */
export interface SearchHelp {
  readonly example: string;
  readonly meaning: string;
}

/** Filters a list on every keystroke; the syntax help lives in a native popover. */
@Component({
  selector: 'app-search-bar',
  imports: [Icon],
  templateUrl: './search-bar.html',
  styleUrl: './search-bar.css',
})
export class SearchBar {
  readonly query = model.required<string>();
  /** What the field searches, for assistive technology: `Search films`. */
  readonly label = input.required<string>();
  readonly placeholder = input.required<string>();
  readonly help = input.required<readonly SearchHelp[]>();
  /** ↓ or Enter: continue in the results. */
  readonly leave = output();

  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('input');

  focus(): void {
    const field = this.input().nativeElement;
    field.focus();
    field.select();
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
