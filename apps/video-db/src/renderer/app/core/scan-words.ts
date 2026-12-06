import type {
  FolderChanges,
  FolderKind,
  RescanReport,
  ScanCounts,
  ScanProgress,
} from '@shared/model';

/** `film folders`, `series folders`. */
export function foldersOf(kind: FolderKind): string {
  return kind === 'films' ? 'film folders' : 'series folders';
}

/**
 * What the check of folders found, one part for each kind of change: `3 new`, `1 gone`… Empty when
 * nothing changed.
 */
export function changesWords(changes: FolderChanges): string[] {
  const parts: (readonly [number, string])[] = [
    [changes.added, 'new'],
    [changes.moved, 'renamed or moved'],
    [changes.changed, 'changed'],
    [changes.returned, 'back'],
    [changes.gone, 'gone'],
  ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count.toLocaleString('en-US')} ${label}`);
}

/** What the check of the folders of a kind found, in sentences; empty when it found nothing. */
export function checkWords(changes: FolderChanges): string[] {
  const sentences: string[] = [];
  const words = changesWords(changes);
  if (words.length > 0) {
    sentences.push(
      `Files in the ${foldersOf(changes.kind)} changed since their last scan: ${words.join(', ')}.`,
    );
  }
  if (changes.unscanned > 0) {
    sentences.push(
      `${plural(changes.unscanned, 'folder')} ${changes.unscanned === 1 ? 'was' : 'were'} never scanned.`,
    );
  }
  if (changes.unreachable > 0) {
    sentences.push(`${plural(changes.unreachable, 'folder')} could not be reached.`);
  }
  return sentences;
}

/** What a rescan did, in sentences. */
export function rescanWords(report: RescanReport): string[] {
  const sentences: string[] = [];
  const counts = countsWords(report.counts);
  const folders = foldersOf(report.kind);
  if (report.outcome === 'cancelled') {
    const done = counts.length === 0 ? '' : `: ${counts.join(', ')}`;
    sentences.push(
      `The rescan of the ${folders} stopped before its end${done}. Files it did not reach are as they were.`,
    );
  } else if (counts.length > 0) {
    sentences.push(`The ${folders} were scanned again: ${counts.join(', ')}.`);
  } else if (report.held.length + report.unreachable.length === 0) {
    sentences.push(`The ${folders} were scanned again: no video file was found.`);
  }
  if (report.unreachable.length > 0) {
    sentences.push(`Not reachable, so not scanned: ${report.unreachable.join(', ')}.`);
  }
  if (report.held.length > 0) {
    sentences.push(
      `Nothing was changed in ${report.held.join(', ')}: the Folders page says why, and what to do.`,
    );
  }
  return sentences;
}

/** `1 file`, `2 files`. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/** What a scan is doing, in a few words. */
export function progressWords(progress: ScanProgress): string {
  switch (progress.phase) {
    case 'listing':
      return 'Listing files…';
    case 'reading':
      return `Reading file ${Math.min(progress.done + 1, progress.total).toLocaleString('en-US')} of ${progress.total.toLocaleString('en-US')}…`;
    case 'saving':
      return 'Finishing…';
    case 'probing':
      return `Reading the length of file ${Math.min(progress.done + 1, progress.total).toLocaleString('en-US')} of ${progress.total.toLocaleString('en-US')}…`;
  }
}

/**
 * What a scan found, one part for each kind of change that occurred, the changes first: `12 new`,
 * `3 renamed or moved`… Empty when the folder holds no video file.
 */
export function countsWords(counts: ScanCounts): string[] {
  const parts: (readonly [number, string])[] = [
    [
      counts.added,
      counts.duplicates > 0 ? `new (${plural(counts.duplicates, 'copy', 'copies')})` : 'new',
    ],
    [counts.moved, 'renamed or moved'],
    [counts.changed, 'changed'],
    [counts.returned, 'back'],
    [counts.missing, 'missing'],
    [counts.unreadable, 'unreadable'],
    [counts.unchanged, 'unchanged'],
  ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count.toLocaleString('en-US')} ${label}`);
}
