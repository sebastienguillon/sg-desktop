import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { FileSummary } from '@shared/model';
import { LibraryStore } from '../../core/library-store';
import { FileTile } from './file-tile';

const video: FileSummary = {
  id: 7,
  name: 'clip.mov',
  kind: 'video',
  format: 'MOV',
  size: 12_300_000,
  mtimeMs: 42,
  width: 1920,
  height: 1080,
  durationMs: 65_000,
  offline: true,
  favorite: false,
};

describe('FileTile', () => {
  it('shows the type badge, versioned thumbnail and hover details', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: LibraryStore, useValue: { summary: () => video, thumbnailRetry: () => 0 } },
      ],
    });
    const fixture = TestBed.createComponent(FileTile);
    fixture.componentRef.setInput('fileId', 7);
    fixture.componentRef.setInput('index', 3);
    fixture.componentRef.setInput('selected', true);
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('role')).toBe('option');
    expect(host.getAttribute('aria-selected')).toBe('true');
    expect(host.dataset['index']).toBe('3');
    expect(host.querySelector('.badge')?.textContent.trim()).toBe('MOV');
    expect(host.querySelector('.badge')?.classList).toContain('video');
    expect(host.querySelector('img')?.getAttribute('src')).toBe('thumb://file/7?v=42');
    expect(host.querySelector('.offline')).not.toBeNull();
    expect(host.querySelector('.meta')?.textContent.replace(/\s+/g, ' ').trim()).toBe(
      '12.3 MB · 1920×1080 · 1:05',
    );
    // A star to add it to the favorites, shown on hover.
    const star = host.querySelector<HTMLElement>('[data-favorite]');
    expect(star?.classList).not.toContain('on');
    expect(star?.title).toBe('Add to favorites (F)');
    expect(host.getAttribute('aria-label')).toBe('clip.mov');
  });

  it('shows the star of a favorite, and says it is one', async () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: LibraryStore,
          useValue: { summary: () => ({ ...video, favorite: true }), thumbnailRetry: () => 0 },
        },
      ],
    });
    const fixture = TestBed.createComponent(FileTile);
    fixture.componentRef.setInput('fileId', 7);
    fixture.componentRef.setInput('index', 0);
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    const star = host.querySelector<HTMLElement>('[data-favorite]');
    expect(star?.classList).toContain('on');
    expect(star?.title).toBe('Remove from favorites (F)');
    expect(star?.querySelector('use')?.getAttribute('href')).toBe('#icon-star-filled');
    expect(host.getAttribute('aria-label')).toBe('clip.mov, favorite');
  });

  it('retries a failed thumbnail when the drive reconnects or retry bumps without clearing loaded tiles', async () => {
    const file = signal<FileSummary>(video);
    const retry = signal(1);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: LibraryStore,
          useValue: { summary: () => file(), thumbnailRetry: () => retry() },
        },
      ],
    });
    const fixture = TestBed.createComponent(FileTile);
    fixture.componentRef.setInput('fileId', 7);
    fixture.componentRef.setInput('index', 0);
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    host.querySelector('img')?.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('.placeholder')).not.toBeNull();

    // Drive reconnects: offline flips to false and the tile mounts the image again.
    file.set({ ...video, offline: false });
    await fixture.whenStable();
    expect(host.querySelector('img')?.getAttribute('src')).toBe('thumb://file/7?v=42');

    // Another failure clears when the retry counter increments (worker restart or mediaChanged).
    host.querySelector('img')?.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(host.querySelector('img')).toBeNull();

    retry.set(2);
    await fixture.whenStable();
    const img = host.querySelector('img');
    expect(img?.getAttribute('src')).toBe('thumb://file/7?v=42');

    // Once loaded, a later retry bump does not flash the loaded class back off.
    img?.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    expect(img?.classList).toContain('loaded');
    retry.set(3);
    await fixture.whenStable();
    expect(host.querySelector('img')?.classList).toContain('loaded');
  });

  it('marks online tiles draggable and keeps offline or unloaded tiles non-draggable', async () => {
    const file = signal<FileSummary | undefined>(undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: LibraryStore, useValue: { summary: () => file(), thumbnailRetry: () => 0 } },
      ],
    });
    const fixture = TestBed.createComponent(FileTile);
    fixture.componentRef.setInput('fileId', 7);
    fixture.componentRef.setInput('index', 0);
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('draggable')).toBe('false');

    file.set(video);
    await fixture.whenStable();
    expect(host.getAttribute('draggable')).toBe('false');

    file.set({ ...video, offline: false });
    await fixture.whenStable();
    expect(host.getAttribute('draggable')).toBe('true');
  });
});
