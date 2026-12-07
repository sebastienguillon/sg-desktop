import type { ElementRef } from '@angular/core';
import { Component, signal, viewChild } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { Confirm, ConfirmCancel, ConfirmQuestion } from './confirm';

@Component({
  imports: [Confirm, ConfirmCancel, ConfirmQuestion],
  host: { '(keydown.escape)': 'outerEscapeCount = outerEscapeCount + 1' },
  template:
    '@if (open()) { <div class="confirm" [kitConfirm]="subject()" [busy]="busy()" [returnFocusTo]="openerTarget" (canceled)="cancel()"><span kitConfirmQuestion>Remove “{{ subject() }}”?</span><button type="button" class="button" kitConfirmCancel [disabled]="busy()">Cancel</button><button type="button" class="button danger" [disabled]="busy()" (click)="confirm()">Remove</button></div> } @else { <button #opener type="button" class="button" (click)="ask(\'first\')">Remove…</button> }<button #other type="button" class="button">Other</button>',
})
class SampleHost {
  private readonly opener = viewChild<ElementRef<HTMLButtonElement>>('opener');
  readonly confirmDirective = viewChild(Confirm);
  readonly open = signal(false);
  readonly subject = signal('first');
  readonly busy = signal(false);
  canceledCount = 0;
  confirmedCount = 0;
  outerEscapeCount = 0;

  readonly openerTarget = (): HTMLButtonElement | undefined => this.opener()?.nativeElement;

  ask(subject: string): void {
    this.subject.set(subject);
    this.open.set(true);
  }

  cancel(): void {
    this.canceledCount++;
    this.open.set(false);
  }

  confirm(): void {
    this.confirmedCount++;
    this.open.set(false);
  }
}

@Component({
  imports: [Confirm, ConfirmCancel, ConfirmQuestion],
  template:
    '<div kitConfirm (canceled)="onCancel()"><span id="custom-question" kitConfirmQuestion>Delete?</span><button type="button" kitConfirmCancel>Cancel</button></div>',
})
class CustomIdHost {
  canceled = 0;

  onCancel(): void {
    this.canceled++;
  }
}

describe('Confirm', () => {
  let fixture: ComponentFixture<SampleHost>;
  let host: HTMLElement;
  let component: SampleHost;

  const button = (label: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll('button')].find(
      (candidate) => candidate.textContent.trim() === label,
    );
    if (found === undefined) {
      throw new Error(`No button "${label}"`);
    }
    return found;
  };

  const render = async (): Promise<void> => {
    await fixture.whenStable();
  };

  beforeEach(async () => {
    fixture = TestBed.createComponent(SampleHost);
    component = fixture.componentInstance;
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    await render();
  });

  afterEach(() => {
    host.remove();
  });

  it('sets role alertdialog, labels it by the question, and focuses Cancel on open', async () => {
    button('Remove…').click();
    await render();

    const dialog = host.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    const labelId = dialog?.getAttribute('aria-labelledby');
    expect(labelId).toMatch(/^kit-confirm-\d+$/);
    expect(document.getElementById(labelId ?? '')?.textContent).toBe('Remove “first”?');
    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('keeps an explicit id on the question element', async () => {
    const customFixture = TestBed.createComponent(CustomIdHost);
    const customHost = customFixture.nativeElement as HTMLElement;
    document.body.append(customHost);
    try {
      await customFixture.whenStable();
      const dialog = customHost.querySelector('[role="alertdialog"]');

      expect(dialog?.getAttribute('aria-labelledby')).toBe('custom-question');
      expect(document.getElementById('custom-question')?.textContent).toBe('Delete?');
    } finally {
      customHost.remove();
    }
  });

  it('cancels on Cancel click and returns focus to the trigger', async () => {
    button('Remove…').click();
    await render();

    button('Cancel').click();
    await render();

    expect(component.canceledCount).toBe(1);
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(button('Remove…'));
  });

  it('cancels on Escape, stops propagation to outer handlers, and returns focus', async () => {
    button('Remove…').click();
    await render();

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    button('Cancel').dispatchEvent(escape);
    await render();

    expect(escape.defaultPrevented).toBe(true);
    expect(component.outerEscapeCount).toBe(0);
    expect(component.canceledCount).toBe(1);
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(button('Remove…'));
  });

  it('absorbs Escape without canceling while busy', async () => {
    button('Remove…').click();
    await render();
    component.busy.set(true);
    await render();

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    host.querySelector('[role="alertdialog"]')?.dispatchEvent(escape);
    await render();

    expect(escape.defaultPrevented).toBe(true);
    expect(component.outerEscapeCount).toBe(0);
    expect(component.canceledCount).toBe(0);
    expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();
  });

  it('focuses Cancel again when the confirmation subject changes while open', async () => {
    button('Remove…').click();
    await render();
    button('Other').focus();
    expect(document.activeElement).toBe(button('Other'));

    component.ask('second');
    await render();

    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('moves focus to Cancel through its Focusable method', async () => {
    button('Remove…').click();
    await render();
    button('Other').focus();

    component.confirmDirective()?.focus();

    expect(document.activeElement).toBe(button('Cancel'));
  });
});
