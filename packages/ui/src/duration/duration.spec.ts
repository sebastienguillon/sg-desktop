import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DurationPipe, formatDuration } from './duration';

describe('formatDuration', () => {
  it('formats seconds, minutes and hours', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(5_400)).toBe('0:05');
    expect(formatDuration(59_600)).toBe('1:00');
    expect(formatDuration(65_400)).toBe('1:05');
    expect(formatDuration(3_599_600)).toBe('1:00:00');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
  });

  it('clamps negative and non-finite values to 0:00', () => {
    expect(formatDuration(-5_000)).toBe('0:00');
    expect(formatDuration(Number.NaN)).toBe('0:00');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});

@Component({
  imports: [DurationPipe],
  template: `<p>{{ 3_725_000 | kitDuration }}</p>`,
})
class Sample {}

describe('DurationPipe', () => {
  it('formats milliseconds in a template', async () => {
    const fixture = TestBed.createComponent(Sample);
    await fixture.whenStable();

    expect((fixture.nativeElement as HTMLElement).textContent).toBe('1:02:05');
  });
});
