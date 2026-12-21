import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { FileDetails } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { PreferencesStore } from '../../core/preferences-store';
import { WorkerClient } from '../../core/worker-client';
import { FakeWorkerClient } from '../../testing/fake-worker-client';
import { isPlayable } from './playback';
import { VideoPreview } from './video-preview';

const clip: FileDetails = {
  id: 7,
  name: 'clip.mp4',
  kind: 'video',
  format: 'MP4',
  size: 12_300_000,
  mtimeMs: 42,
  width: 1920,
  height: 1080,
  durationMs: 65_000,
  offline: false,
  favorite: false,
  path: '/library/clip.mp4',
  folder: '',
  rootPath: '/library',
  birthtimeMs: null,
  codec: 'h264',
  missing: false,
  tags: [],
  copies: [],
};

describe('isPlayable', () => {
  const hevcDecoder = (type: string): string => (type.includes('hvc1') ? 'probably' : '');
  const none = (): string => '';

  it('plays the containers and codecs Chromium decodes', () => {
    expect(isPlayable(clip, none)).toBe(true);
    expect(isPlayable({ ...clip, format: 'WEBM', codec: 'vp9' }, none)).toBe(true);
    expect(isPlayable({ ...clip, format: 'MKV', codec: 'av1' }, none)).toBe(true);
  });

  it('plays HEVC only where the platform decodes it', () => {
    const hevc = { ...clip, format: 'MOV', codec: 'hevc' };
    expect(isPlayable(hevc, hevcDecoder)).toBe(true);
    expect(isPlayable(hevc, none)).toBe(false);
  });

  it('leaves other containers and codecs to the system player', () => {
    expect(isPlayable({ ...clip, format: 'MTS' }, none)).toBe(false);
    expect(isPlayable({ ...clip, format: 'MOV', codec: 'prores' }, none)).toBe(false);
    expect(isPlayable({ ...clip, kind: 'image', format: 'JPG' }, none)).toBe(false);
  });

  it('tries when the codec is unknown', () => {
    expect(isPlayable({ ...clip, codec: null }, none)).toBe(true);
  });
});

describe('VideoPreview', () => {
  let fixture: ComponentFixture<VideoPreview>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;

  async function show(file: FileDetails): Promise<void> {
    fixture.componentRef.setInput('file', file);
    fixture.componentRef.setInput('poster', `thumb://file/${file.id}?v=${file.mtimeMs}`);
    await fixture.whenStable();
  }

  async function clickPlay(): Promise<HTMLVideoElement> {
    host.querySelector<HTMLButtonElement>('button.play')?.click();
    await fixture.whenStable();
    return host.querySelector('video')!;
  }

  beforeEach(() => {
    worker = new FakeWorkerClient();
    TestBed.configureTestingModule({ providers: [{ provide: WorkerClient, useValue: worker }] });
    fixture = TestBed.createComponent(VideoPreview);
    host = fixture.nativeElement as HTMLElement;
  });

  it('shows the thumbnail, and plays the video only when asked to', async () => {
    await show(clip);
    expect(host.querySelector('img')?.getAttribute('src')).toBe('thumb://file/7?v=42');
    expect(host.querySelector('video')).toBeNull();

    host.querySelector<HTMLButtonElement>('button.play')?.click();
    await fixture.whenStable();
    const video = host.querySelector('video');
    expect(video?.getAttribute('src')).toBe('media://file/7?v=42');
    expect(video?.hasAttribute('controls')).toBe(true);
    expect(document.activeElement).toBe(video);
  });

  it('starts every video at the volume last set on any video', async () => {
    worker.respond('getSettings', () => ({
      ...DEFAULT_SETTINGS,
      videoVolume: 0.4,
      videoMuted: true,
    }));
    await TestBed.inject(PreferencesStore).load();
    await show(clip);

    const first = await clickPlay();
    expect(first.volume).toBe(0.4);
    expect(first.muted).toBe(true);

    // As the player's controls do: the volume changes, then the player says so.
    first.muted = false;
    first.volume = 0.25;
    first.dispatchEvent(new Event('volumechange'));
    await show({ ...clip, id: 9 });
    expect(host.querySelector('video')).toBeNull();

    const next = await clickPlay();
    expect(next.volume).toBe(0.25);
    expect(next.muted).toBe(false);
  });

  it('starts the next video muted when the last one was muted, at the same volume', async () => {
    worker.respond('getSettings', () => ({ ...DEFAULT_SETTINGS, videoVolume: 0.5 }));
    await TestBed.inject(PreferencesStore).load();
    await show(clip);

    const first = await clickPlay();
    expect(first.muted).toBe(false);
    first.muted = true;
    first.dispatchEvent(new Event('volumechange'));
    await show({ ...clip, id: 9 });

    const next = await clickPlay();
    expect(next.volume).toBe(0.5);
    expect(next.muted).toBe(true);
  });

  it('leaves the volume to the player while it plays', async () => {
    worker.respond('getSettings', () => ({ ...DEFAULT_SETTINGS, videoVolume: 0.4 }));
    await TestBed.inject(PreferencesStore).load();
    await show(clip);
    const video = await clickPlay();

    video.volume = 0.5;
    video.dispatchEvent(new Event('volumechange'));
    // The slider moves on before the player says so: a render in between must not undo it.
    video.volume = 0.6;
    fixture.detectChanges();
    expect(video.volume).toBe(0.6);
  });

  it('falls back to the thumbnail when the video cannot be decoded', async () => {
    await show(clip);
    host.querySelector<HTMLButtonElement>('button.play')?.click();
    await fixture.whenStable();
    host.querySelector('video')?.dispatchEvent(new Event('error'));
    await fixture.whenStable();

    expect(host.querySelector('video')).toBeNull();
    expect(host.querySelector('button.play')).toBeNull();
    expect(host.querySelector('.note')?.textContent).toContain('Can’t play this video here');
  });

  it('cues the first match on Play and can jump to another passage in the same player', async () => {
    fixture.componentRef.setInput('startSeconds', 5.84);
    await show(clip);
    expect(host.querySelector('video')).toBeNull();
    host.querySelector<HTMLButtonElement>('button.play')?.click();
    await fixture.whenStable();
    const video = host.querySelector('video')!;
    Object.defineProperties(video, {
      videoWidth: { value: 1920 },
      readyState: { value: video.HAVE_METADATA },
    });
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(5.84);

    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    fixture.componentInstance.playAt(11.52);
    expect(video.currentTime).toBe(11.52);
    expect(play).toHaveBeenCalledOnce();
  });

  it('says upfront when a format cannot play, and offers nothing for files out of reach', async () => {
    await show({ ...clip, format: 'MTS' });
    expect(host.querySelector('button.play')).toBeNull();
    expect(host.querySelector('.note')).not.toBeNull();

    await show({ ...clip, id: 8, offline: true });
    expect(host.querySelector('button.play')).toBeNull();
    expect(host.querySelector('.note')).toBeNull();
  });

  it('goes back to the thumbnail when another file is shown', async () => {
    await show(clip);
    host.querySelector<HTMLButtonElement>('button.play')?.click();
    await fixture.whenStable();

    await show({ ...clip, tags: [{ id: 1, name: 'trips' }] });
    expect(host.querySelector('video')).not.toBeNull();

    await show({ ...clip, id: 9 });
    expect(host.querySelector('video')).toBeNull();
    expect(host.querySelector('button.play')).not.toBeNull();
  });

  it('bounds the preview grid cell so tall videos and posters fit inside without cropping', async () => {
    await show(clip);
    const hostStyle = getComputedStyle(host);
    expect(hostStyle.gridTemplateColumns).toBe('minmax(0px, 1fr)');
    expect(hostStyle.gridTemplateRows).toBe('minmax(0px, 1fr)');
    const posterStyle = getComputedStyle(host.querySelector('img')!);
    expect(posterStyle.minWidth).toBe('0px');
    expect(posterStyle.minHeight).toBe('0px');
    expect(posterStyle.objectFit).toBe('contain');

    host.querySelector<HTMLButtonElement>('button.play')?.click();
    await fixture.whenStable();
    const videoStyle = getComputedStyle(host.querySelector('video')!);
    expect(videoStyle.width).toBe('100%');
    expect(videoStyle.height).toBe('100%');
    expect(videoStyle.minWidth).toBe('0px');
    expect(videoStyle.minHeight).toBe('0px');
    expect(videoStyle.objectFit).toBe('contain');
  });
});
