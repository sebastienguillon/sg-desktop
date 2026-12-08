import { fingerprint, FINGERPRINT_SCHEME } from '@sg/electron-kit/node';

/**
 * Names how a signature is computed. It is SG Tag's fingerprint, to the byte: a file has the same
 * one in both apps.
 */
export const SIGNATURE_SCHEME = FINGERPRINT_SCHEME;

/**
 * Leads every signature stored. A signature computed another way gets another prefix: signatures of
 * different schemes never compare equal, and the old ones are known to need computing again.
 */
const PREFIX = 's1:';

/**
 * The signature of a file's content: what lets the catalog recognize the file after it was
 * renamed or moved, to another drive too. A hash of the size plus the first and last 64 KiB, so
 * 128 KiB are read whatever the size of the film.
 *
 * It tells files apart; it does not prove two files identical, and it does not survive a tool that
 * rewrites the file (a remux, an added subtitle track).
 */
export async function signatureOf(filePath: string, size: number): Promise<string> {
  return PREFIX + (await fingerprint(filePath, size));
}
