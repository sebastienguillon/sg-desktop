import { Pipe } from '@angular/core';
import type { PipeTransform } from '@angular/core';

/** How long a film runs, as it is said: `96 min`. */
export function formatMinutes(milliseconds: number): string {
  return `${Math.max(1, Math.round(milliseconds / 60_000))} min`;
}

@Pipe({ name: 'minutes' })
export class MinutesPipe implements PipeTransform {
  transform(milliseconds: number): string {
    return formatMinutes(milliseconds);
  }
}
