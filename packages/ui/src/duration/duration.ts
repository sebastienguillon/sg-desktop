import { Pipe } from '@angular/core';
import type { PipeTransform } from '@angular/core';

/**
 * Formats a duration in milliseconds as `m:ss` or `h:mm:ss`. Negative and non-finite values
 * format as `0:00`.
 */
export function formatDuration(milliseconds: number): string {
  const total = Number.isFinite(milliseconds) ? Math.max(0, Math.round(milliseconds / 1000)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** `formatDuration` in a template: `{{ file.durationMs | kitDuration }}`. */
@Pipe({ name: 'kitDuration' })
export class DurationPipe implements PipeTransform {
  transform(milliseconds: number): string {
    return formatDuration(milliseconds);
  }
}
