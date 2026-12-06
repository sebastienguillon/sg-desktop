/**
 * The file extensions the catalogue lists: video containers, and disc images. Lower-case, without
 * the dot.
 */
const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  'mp4',
  'm4v',
  'mov',
  'qt',
  'mkv',
  'mk3d',
  'webm',
  'avi',
  'divx',
  'wmv',
  'asf',
  'flv',
  'f4v',
  'mpg',
  'mpeg',
  'm2v',
  'ts',
  'mts',
  'm2ts',
  '3gp',
  '3g2',
  'ogv',
  'ogm',
  'rm',
  'rmvb',
  'vob',
  'iso',
  'mxf',
  'dv',
  'wtv',
]);

/**
 * Extensions that other kinds of file share: `.ts` is far more often TypeScript source than an
 * MPEG transport stream. A file with one of them is listed only if its content says it is video
 * (`isTransportStream`).
 */
const AMBIGUOUS_EXTENSIONS: ReadonlySet<string> = new Set(['ts', 'mts']);

/** `ext` is lower-case, without the dot. */
export function isVideoExtension(ext: string): boolean {
  return VIDEO_EXTENSIONS.has(ext);
}

export function isAmbiguousExtension(ext: string): boolean {
  return AMBIGUOUS_EXTENSIONS.has(ext);
}
