import { Component, LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FileSizePipe, formatFileSize } from './file-size';

describe('formatFileSize', () => {
  it('uses decimal units with sensible precision', () => {
    expect(formatFileSize(0, 'en-US')).toBe('0 B');
    expect(formatFileSize(999, 'en-US')).toBe('999 B');
    expect(formatFileSize(1_500, 'en-US')).toBe('1.5 kB');
    expect(formatFileSize(12_340_000, 'en-US')).toBe('12.3 MB');
    expect(formatFileSize(512_000_000, 'en-US')).toBe('512 MB');
    expect(formatFileSize(4_700_000_000, 'en-US')).toBe('4.7 GB');
    expect(formatFileSize(3_000_000_000_000_000, 'en-US')).toBe('3,000 TB');
  });

  it('follows the locale', () => {
    expect(formatFileSize(1_500, 'fr-FR')).toBe('1,5 kB');
  });
});

@Component({
  imports: [FileSizePipe],
  template: `<p>{{ 12_340_000 | kitFileSize }}</p>`,
})
class Sample {}

describe('FileSizePipe', () => {
  it('formats in the app locale', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: LOCALE_ID, useValue: 'fr-FR' }] });
    const fixture = TestBed.createComponent(Sample);
    await fixture.whenStable();

    expect((fixture.nativeElement as HTMLElement).textContent).toBe('12,3 MB');
  });
});
