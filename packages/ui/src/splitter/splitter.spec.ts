import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { Splitter } from './splitter';

describe('Splitter', () => {
  let fixture: ComponentFixture<Splitter>;
  let host: HTMLElement;
  let resized: number[];
  let committed: number[];

  beforeEach(async () => {
    fixture = TestBed.createComponent(Splitter);
    fixture.componentRef.setInput('value', 340);
    fixture.componentRef.setInput('min', 280);
    fixture.componentRef.setInput('max', 640);
    fixture.componentRef.setInput('defaultValue', 340);
    fixture.componentRef.setInput('label', 'Resize the panel');
    host = fixture.nativeElement as HTMLElement;
    // Pointer capture needs a real pointer, which the test cannot give.
    host.setPointerCapture = () => undefined;
    resized = [];
    committed = [];
    fixture.componentInstance.resized.subscribe((width) => resized.push(width));
    fixture.componentInstance.committed.subscribe((width) => committed.push(width));
    document.body.append(host);
    await fixture.whenStable();
  });

  afterEach(() => {
    host.remove();
  });

  const pointer = (type: string, clientX: number, button = 0): MouseEvent => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button });
    host.dispatchEvent(event);
    return event;
  };
  const press = (name: string, shiftKey = false): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', {
      key: name,
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    host.dispatchEvent(event);
    return event;
  };

  it('is a vertical separator with its label, width and bounds, reached with Tab', () => {
    expect(host.getAttribute('role')).toBe('separator');
    expect(host.getAttribute('aria-orientation')).toBe('vertical');
    expect(host.getAttribute('aria-label')).toBe('Resize the panel');
    expect(host.title).toBe('Resize the panel');
    expect(host.getAttribute('aria-valuenow')).toBe('340');
    expect(host.getAttribute('aria-valuemin')).toBe('280');
    expect(host.getAttribute('aria-valuemax')).toBe('640');
    expect(host.tabIndex).toBe(0);
  });

  it('shows the width it is given', async () => {
    fixture.componentRef.setInput('value', 500);
    await fixture.whenStable();
    expect(host.getAttribute('aria-valuenow')).toBe('500');
  });

  it('widens the panel on its right when dragged left, within bounds, and keeps the width dropped', () => {
    expect(pointer('pointerdown', 800).defaultPrevented).toBe(true);
    pointer('pointermove', 760);
    pointer('pointermove', 100);
    pointer('pointermove', 790);
    expect(resized).toEqual([380, 640, 350]);
    expect(committed).toEqual([]);
    expect(document.documentElement.style.cursor).toBe('col-resize');
    pointer('pointerup', 790);
    expect(committed).toEqual([350]);
    expect(document.documentElement.style.cursor).toBe('');
    // Moving without a drag does nothing.
    pointer('pointermove', 700);
    expect(resized).toHaveLength(3);
  });

  it('keeps the last width when the drag is taken away', () => {
    pointer('pointerdown', 800);
    pointer('pointermove', 900);
    pointer('pointercancel', 0);
    expect(committed).toEqual([280]);
  });

  it('ignores other buttons', () => {
    pointer('pointerdown', 800, 2);
    pointer('pointermove', 700);
    expect(resized).toEqual([]);
  });

  it('moves with the arrow keys, further with Shift, and goes to the narrowest with Home and the widest with End', () => {
    expect(press('ArrowLeft').defaultPrevented).toBe(true);
    press('ArrowRight');
    press('ArrowLeft', true);
    press('Home');
    press('End');
    expect(press('a').defaultPrevented).toBe(false);
    expect(committed).toEqual([356, 324, 404, 280, 640]);
  });

  it('stops at its bounds when moved by a key', async () => {
    fixture.componentRef.setInput('value', 632);
    await fixture.whenStable();
    press('ArrowLeft');
    fixture.componentRef.setInput('value', 290);
    await fixture.whenStable();
    press('ArrowRight');
    expect(committed).toEqual([640, 280]);
  });

  it('goes back to its default width on a double click', () => {
    fixture.componentRef.setInput('value', 500);
    host.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(committed).toEqual([340]);
  });

  it('does not emit duplicate widths while clamped at a bound', () => {
    pointer('pointerdown', 800);
    pointer('pointermove', 100);
    pointer('pointermove', 50);
    pointer('pointermove', 0);
    expect(resized).toEqual([640]);
    pointer('pointerup', 0);
  });

  it('ends the drag and restores the cursor on lostpointercapture', () => {
    pointer('pointerdown', 800);
    pointer('pointermove', 740);
    expect(document.documentElement.style.cursor).toBe('col-resize');
    host.dispatchEvent(new Event('lostpointercapture'));
    expect(committed).toEqual([400]);
    expect(document.documentElement.style.cursor).toBe('');
  });

  it('restores the cursor if destroyed during a drag', () => {
    pointer('pointerdown', 800);
    expect(document.documentElement.style.cursor).toBe('col-resize');
    fixture.destroy();
    expect(document.documentElement.style.cursor).toBe('');
  });
});
