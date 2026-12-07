import {
  computed,
  contentChild,
  Directive,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  output,
} from '@angular/core';
import type { Focusable } from '../focus/focus';
import { focusAfterRender } from '../focus/focus';

let nextQuestionId = 0;

/** What a confirmation can return focus to once canceled. */
export type FocusTarget = Focusable | (() => Focusable | null | undefined) | null | undefined;

/**
 * Marks the question text inside a `[kitConfirm]` block so the alertdialog is labeled by it via
 * `aria-labelledby`. Assigns a unique `id` unless the element already carries one.
 */
@Directive({
  selector: '[kitConfirmQuestion]',
  host: {
    '[attr.id]': 'resolvedId()',
  },
})
export class ConfirmQuestion {
  private readonly generatedId = `kit-confirm-${++nextQuestionId}`;

  /** Optional explicit `id`; when omitted, a unique id is generated. */
  readonly id = input<string>();

  readonly resolvedId = computed(() => {
    const custom = this.id();
    return custom !== undefined && custom !== '' ? custom : this.generatedId;
  });
}

/**
 * Marks the safe Cancel button inside a `[kitConfirm]` block. `[kitConfirm]` focuses it on open
 * and cancels when it is clicked.
 */
@Directive({
  selector: '[kitConfirmCancel]',
})
export class ConfirmCancel implements Focusable {
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  focus(): void {
    this.element.focus();
  }
}

/**
 * Inline confirmation behavior for a destructive action: sets `role="alertdialog"`, labels it by
 * its `[kitConfirmQuestion]`, focuses `[kitConfirmCancel]` on open (and whenever `[kitConfirm]`
 * changes), cancels on Cancel click or Escape (stopping propagation so outer Escape handlers stay
 * put), and returns focus to `returnFocusTo`.
 */
@Directive({
  selector: '[kitConfirm]',
  host: {
    role: 'alertdialog',
    '[attr.aria-labelledby]': 'questionId()',
    '(click)': 'onClick($event)',
    '(keydown.escape)': 'onEscape($event)',
  },
})
export class Confirm implements Focusable {
  private readonly injector = inject(Injector);
  private readonly parentInjector = inject(Injector, { skipSelf: true });
  private readonly question = contentChild(ConfirmQuestion);
  private readonly cancelButton = contentChild(ConfirmCancel);

  /**
   * Optional subject of the confirmation: when it changes while the confirmation stays on screen,
   * Cancel takes focus again.
   */
  readonly kitConfirm = input<unknown>();
  /**
   * While true, the confirmed action is running: Escape is still absorbed, and neither Cancel nor
   * Escape dismisses the confirmation.
   */
  readonly busy = input(false);
  /** Where focus goes once canceled: an element, a `Focusable`, or a getter run after render. */
  readonly returnFocusTo = input<FocusTarget>(null);
  /** Emits when the user cancels via the Cancel button or Escape. */
  readonly canceled = output();

  protected readonly questionId = computed(() => this.question()?.resolvedId() ?? null);

  constructor() {
    effect(() => {
      this.kitConfirm();
      // Cancel is the safe default for a destructive action.
      focusAfterRender(this.injector, () => this.cancelButton());
    });
  }

  /** Moves focus to the Cancel button. */
  focus(): void {
    this.cancelButton()?.focus();
  }

  /** Emits `canceled` and returns focus to `returnFocusTo`, unless `busy` is true. */
  cancel(): void {
    if (this.busy()) {
      return;
    }
    this.canceled.emit();
    const target = this.returnFocusTo();
    if (target !== null && target !== undefined) {
      // Uses the parent injector because canceling typically destroys this directive's host
      // during the same render that mounts the trigger button back in an `@else` branch.
      focusAfterRender(this.parentInjector, () => {
        const resolved = typeof target === 'function' ? target() : target;
        if (resolved instanceof Element && !resolved.isConnected) {
          return null;
        }
        return resolved;
      });
    }
  }

  protected onClick(event: Event): void {
    const cancel = this.cancelButton()?.element;
    if (cancel !== undefined && event.target instanceof Node && cancel.contains(event.target)) {
      this.cancel();
    }
  }

  protected onEscape(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.cancel();
  }
}
