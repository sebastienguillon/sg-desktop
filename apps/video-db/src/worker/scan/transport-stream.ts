import { open } from 'node:fs/promises';

/** Every packet of an MPEG transport stream starts with this byte. */
const SYNC = 0x47;
const PACKETS_CHECKED = 3;

/**
 * The packet layouts: plain 188-byte packets (`.ts`), and 192-byte ones that lead with a 4-byte
 * timecode (`.mts` from cameras, `.m2ts` on Blu-ray discs).
 */
const LAYOUTS = [
  { offset: 0, length: 188 },
  { offset: 4, length: 192 },
] as const;

/** `true` when `head`, the start of a file, is the start of an MPEG transport stream. */
export function startsLikeTransportStream(head: Uint8Array): boolean {
  return LAYOUTS.some(({ offset, length }) =>
    Array.from({ length: PACKETS_CHECKED }, (_, packet) => offset + packet * length).every(
      (position) => head[position] === SYNC,
    ),
  );
}

/**
 * Whether the file is an MPEG transport stream rather than something else that shares its
 * extension: `.ts` and `.mts` are TypeScript source far more often than video. Reads the first
 * 580 bytes; a file that cannot be read is not one.
 */
export async function isTransportStream(filePath: string): Promise<boolean> {
  const needed = LAYOUTS[1].offset + (PACKETS_CHECKED - 1) * LAYOUTS[1].length + 1;
  try {
    const handle = await open(filePath, 'r');
    try {
      const head = Buffer.alloc(needed);
      const { bytesRead } = await handle.read(head, 0, needed, 0);
      return startsLikeTransportStream(head.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}
