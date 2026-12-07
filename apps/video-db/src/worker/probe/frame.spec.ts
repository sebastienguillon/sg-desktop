import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDir } from '../testing/temp-dir';
import { FfmpegUnavailableError, renderFrame } from './frame';
import { locateMediaTools } from './media-tools';

/** Located through absolute PATH entries only; tests that run it are skipped where absent. */
const FFMPEG = locateMediaTools(null).ffmpeg;

/** A JPEG starts with its marker, and says its size in its frame header (SOF0). */
function jpegSize(jpeg: Uint8Array): { width: number; height: number } | null {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    return null;
  }
  for (let at = 2; at + 9 < jpeg.length;) {
    const marker = jpeg[at + 1] ?? 0;
    const length = ((jpeg[at + 2] ?? 0) << 8) + (jpeg[at + 3] ?? 0);
    if (marker === 0xc0) {
      return {
        height: ((jpeg[at + 5] ?? 0) << 8) + (jpeg[at + 6] ?? 0),
        width: ((jpeg[at + 7] ?? 0) << 8) + (jpeg[at + 8] ?? 0),
      };
    }
    at += 2 + length;
  }
  return null;
}

describe('renderFrame', () => {
  it('says so when ffmpeg is not on the computer', async () => {
    await expect(renderFrame('film.mkv', 5_000, null)).rejects.toThrow(FfmpegUnavailableError);
    await expect(renderFrame('film.mkv', 5_000, 'no-such-ffmpeg-anywhere')).rejects.toThrow(
      FfmpegUnavailableError,
    );
  });

  it('does not open a disc image', async () => {
    await expect(renderFrame('Film.ISO', 5_000, null)).rejects.toThrow('disc image');
    await expect(renderFrame('Film.ISO', 5_000, 'no-such-ffmpeg-anywhere')).rejects.toThrow(
      'disc image',
    );
  });

  it('stops at once when aborted before running ffmpeg', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      renderFrame('film.mkv', 5_000, 'no-such-ffmpeg-anywhere', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  describe.skipIf(FFMPEG === null)('with ffmpeg', () => {
    let dir: string;
    /** Four seconds of a test pattern, 720 × 576 with wide pixels: a PAL DVD of a 4:3 film. */
    let video: string;

    beforeAll(() => {
      dir = makeTempDir('frame');
      video = path.join(dir, 'Pattern (2020).mkv');
      execFileSync(
        FFMPEG!,
        [
          ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi'],
          ...['-i', 'testsrc=duration=4:size=720x576:rate=25', '-vf', 'setsar=16/15'],
          ...['-c:v', 'mpeg4', video],
        ],
        { stdio: 'ignore', windowsHide: true },
      );
    }, 30_000);

    afterAll(() => {
      removeTempDir(dir);
    });

    it('takes a frame as a JPEG that fits 640 × 360, in the shape the video is seen in', async () => {
      const jpeg = await renderFrame(video, 4_000, FFMPEG);

      // 720 × 576 of pixels 16/15 wide is seen as 768 × 576: 4:3, which fits 480 × 360.
      expect(jpegSize(jpeg)).toEqual({ width: 480, height: 360 });
    });

    it('takes the first frame when the running time is not known, or is wrong', async () => {
      expect(jpegSize(await renderFrame(video, null, FFMPEG))).not.toBeNull();
      expect(jpegSize(await renderFrame(video, 3_600_000, FFMPEG))).not.toBeNull();
    });

    it('says why when the file is no video', async () => {
      await expect(renderFrame(path.join(dir, 'nothing.mkv'), 4_000, FFMPEG)).rejects.toThrow(
        'No frame of this file could be read.',
      );
    });

    it('stops ffmpeg when aborted', async () => {
      const controller = new AbortController();
      const pending = renderFrame(video, 4_000, FFMPEG, controller.signal);
      controller.abort();

      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    });
  });
});
