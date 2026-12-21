import type { ElementRef } from '@angular/core';
import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { Icon } from '@sg/ui';
import type { FileDetails } from '@shared/model';
import { PreferencesStore } from '../../core/preferences-store';
import { isPlayable } from './playback';

type State = 'poster' | 'playing' | 'failed';

/**
 * The selected video's thumbnail, played in place on request. Nothing loads until then, so browsing
 * stays instant; formats Chromium cannot decode are left to Open and the system player. Every video
 * starts at the volume last set on any video, and muted if it was left muted.
 */
@Component({
  selector: 'app-video-preview',
  imports: [Icon],
  templateUrl: './video-preview.html',
  styleUrl: './video-preview.css',
})
export class VideoPreview {
  private readonly probe = inject(DOCUMENT).createElement('video');
  private readonly preferences = inject(PreferencesStore);

  readonly file = input.required<FileDetails>();
  readonly poster = input.required<string>();
  readonly startSeconds = input(0);

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  /** Changes with the file shown, not with its details (tags, metadata) reloading. */
  private readonly fileId = computed(() => this.file().id);
  /** A requested seek waits here until the new player has read the file's metadata. */
  private pendingStart = 0;

  /** Back to the thumbnail whenever another file is shown. */
  protected readonly state = linkedSignal<number, State>({
    source: this.fileId,
    computation: () => 'poster',
  });
  protected readonly available = computed(() => !this.file().missing && !this.file().offline);
  protected readonly playable = computed(() =>
    isPlayable(this.file(), (type) => this.probe.canPlayType(type)),
  );
  readonly canPlay = computed(
    () => this.available() && this.playable() && this.state() !== 'failed',
  );
  protected readonly source = computed(
    () => `media://file/${this.file().id}?v=${this.file().mtimeMs}`,
  );
  /**
   * Read from the preferences as the player is made, and set on it before it loads anything. Never
   * written again while it plays, so it cannot undo a change being made with its controls.
   */
  protected readonly startVolume = signal(this.preferences.videoVolume());
  protected readonly startMuted = signal(this.preferences.videoMuted());

  constructor() {
    // The player takes over the focus of the play button it replaces.
    afterRenderEffect(() => {
      this.video()?.nativeElement.focus();
    });
  }

  playAt(seconds: number): void {
    if (!this.canPlay()) {
      return;
    }
    const video = this.video()?.nativeElement;
    if (video && video.readyState >= video.HAVE_METADATA) {
      video.currentTime = seconds;
      if (video.paused) {
        void video.play().catch(() => {
          // The user can resume with the native controls if Chromium interrupted playback.
        });
      }
    } else {
      this.pendingStart = seconds;
    }
    if (this.state() !== 'playing') {
      this.startVolume.set(this.preferences.videoVolume());
      this.startMuted.set(this.preferences.videoMuted());
    }
    this.state.set('playing');
  }

  /** Stops playback and releases the underlying media stream so Windows does not lock the file. */
  stop(): void {
    const video = this.video()?.nativeElement;
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    if (this.state() === 'playing') {
      this.state.set('poster');
    }
  }

  /** The player's controls changed the volume or muted it: the next video starts the same way. */
  protected onVolumeChange(video: HTMLVideoElement): void {
    this.preferences.setVideoVolume(video.volume, video.muted);
  }

  protected onMetadata(video: HTMLVideoElement): void {
    // Some files load but only their sound decodes (ProRes, Theora).
    if (video.videoWidth === 0) {
      this.state.set('failed');
    } else if (this.pendingStart > 0) {
      video.currentTime = this.pendingStart;
      this.pendingStart = 0;
    }
  }
}
