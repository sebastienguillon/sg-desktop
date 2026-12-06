import { Directive, effect, ElementRef, inject, input } from '@angular/core';

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * Makes a field show what is saved: it takes the saved value whenever the record it comes from is
 * read again, unless the user is typing in it. What was typed and saved otherwise (trimmed, a
 * repeated line dropped) does not stay on screen as if it had been saved as typed.
 *
 * A plain `[value]` binding does not do that: it writes to the field only when the saved value
 * changes, not when the field has drifted from it.
 */
@Directive({ selector: '[appSavedValue]' })
export class SavedValue {
  private readonly field = inject<ElementRef<Field>>(ElementRef).nativeElement;

  /** The value as saved. */
  readonly appSavedValue = input.required<string>();
  /** The record the value was read from: a new one each time it is read again. */
  readonly savedIn = input.required<unknown>();

  constructor() {
    effect(() => {
      const saved = this.appSavedValue();
      this.savedIn();
      if (this.field.ownerDocument.activeElement !== this.field) {
        this.field.value = saved;
      }
    });
  }
}
