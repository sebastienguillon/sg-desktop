import { info } from '../../testing/fake-desktop';
import { describeVideo, formatCodec } from './media';

describe('formatCodec', () => {
  it('uses the names people know, and ffprobe’s otherwise', () => {
    expect(formatCodec('h264')).toBe('H.264');
    expect(formatCodec('pcm_s16le')).toBe('PCM');
    expect(formatCodec('dnxhd')).toBe('dnxhd');
  });
});

describe('describeVideo', () => {
  it('sums up a video in one line', () => {
    expect(describeVideo(info, 'en-US')).toBe(
      '1:05 · 1920×1080 · 29.97 fps · H.264 · AAC · 12.3 MB',
    );
    expect(
      describeVideo(
        { ...info, durationSec: 3725, frameRate: null, videoCodec: 'hevc', audioCodec: null },
        'en-US',
      ),
    ).toBe('1:02:05 · 1920×1080 · HEVC · no audio · 12.3 MB');
  });
});
