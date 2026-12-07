import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../core/desktop';
import { FakeDesktop, queueItem, settle, text } from '../testing/fake-desktop';
import { Toolbar } from './toolbar';

describe('Toolbar', () => {
  let desktop: FakeDesktop;
  let fixture: ComponentFixture<Toolbar>;
  let host: HTMLElement;

  const render = async (): Promise<void> => {
    await settle();
    await fixture.whenStable();
  };

  const button = (label: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll('button')].find(
      (candidate) => text(candidate) === label,
    );
    if (found === undefined) {
      throw new Error(`No button "${label}"`);
    }
    return found;
  };

  beforeEach(async () => {
    desktop = new FakeDesktop();
    desktop.items = [queueItem('a', { state: { kind: 'running', progress: 0.4, speed: null } })];
    TestBed.configureTestingModule({ providers: [{ provide: DESKTOP, useValue: desktop }] });
    fixture = TestBed.createComponent(Toolbar);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    await render();
  });

  afterEach(() => {
    host.remove();
  });

  it('asks before clearing while processing, focuses Cancel, and cancels on Escape', async () => {
    button('Clear all').click();
    await render();

    const dialog = host.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    const labelId = dialog?.getAttribute('aria-labelledby');
    expect(text(document.getElementById(labelId ?? ''))).toBe(
      'Stop processing and clear the whole list?',
    );
    expect(document.activeElement).toBe(button('Cancel'));

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    button('Cancel').dispatchEvent(escape);
    await render();

    expect(escape.defaultPrevented).toBe(true);
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(button('Clear all'));
    expect(desktop.callsTo('clearItems')).toEqual([]);
  });

  it('clears the list once confirmed and moves focus to Add videos', async () => {
    button('Clear all').click();
    await render();

    button('Clear all').click();
    await render();

    expect(desktop.callsTo('clearItems')).toEqual([['all']]);
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(button('Add videos…'));
  });
});
