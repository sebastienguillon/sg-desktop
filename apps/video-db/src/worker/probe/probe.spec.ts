import { describe, expect, it } from 'vitest';
import { NO_MEDIA_INFO, probe, ProbeUnavailableError, readProbe } from './probe';

describe('readProbe', () => {
  it('reads the running time, the picture size and the codec that ffprobe prints', () => {
    const output = JSON.stringify({
      streams: [
        { codec_type: 'audio', codec_name: 'aac', duration: '5400.1' },
        { codec_type: 'video', codec_name: 'h264', width: 1920, height: 800 },
        { codec_type: 'video', codec_name: 'mjpeg', width: 600, height: 900 },
      ],
      format: { duration: '5412.345000' },
    });

    expect(readProbe(output)).toEqual({
      durationMs: 5_412_345,
      width: 1920,
      height: 800,
      videoCodec: 'h264',
    });
  });

  it('takes the running time of the picture when the file gives none', () => {
    const output = JSON.stringify({
      streams: [{ codec_type: 'video', codec_name: 'mpeg2video', duration: '12.5' }],
      format: {},
    });

    expect(readProbe(output)).toMatchObject({ durationMs: 12_500, width: null, height: null });
  });

  it('knows nothing of a file without picture or running time', () => {
    expect(readProbe('{}')).toEqual(NO_MEDIA_INFO);
    expect(readProbe('{"format":{"duration":"N/A"},"streams":[{"codec_type":"audio"}]}')).toEqual(
      NO_MEDIA_INFO,
    );
  });

  it('refuses what is not JSON', () => {
    expect(() => readProbe('moov atom not found')).toThrow();
  });
});

describe('probe', () => {
  const signal = new AbortController().signal;

  it('says so when ffprobe is not on the computer', async () => {
    await expect(probe('film.mkv', signal, null)).rejects.toThrow(ProbeUnavailableError);
    await expect(probe('film.mkv', signal, 'no-such-ffprobe-anywhere')).rejects.toThrow(
      ProbeUnavailableError,
    );
  });

  it('does not open a disc image', async () => {
    expect(await probe('Film.ISO', signal, null)).toEqual(NO_MEDIA_INFO);
    expect(await probe('Film.ISO', signal, 'no-such-ffprobe-anywhere')).toEqual(NO_MEDIA_INFO);
  });
});
