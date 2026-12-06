import { inject, LOCALE_ID, Pipe } from '@angular/core';
import type { PipeTransform } from '@angular/core';

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB'] as const;
const formatters = new Map<string, Intl.NumberFormat>();

/** Decimal units (1 MB = 1,000,000 bytes), as Finder, Files and GNOME show sizes. */
export function formatFileSize(bytes: number, locale: string): string {
  const sign = bytes < 0 ? -1 : 1;
  let value = Math.abs(bytes);
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  let digits = unit === 0 || value >= 100 ? 0 : 1;
  const factor = 10 ** digits;
  if (Math.round(value * factor) >= 1000 * factor && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
    digits = value >= 100 ? 0 : 1;
  }
  const key = `${locale}/${digits}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { maximumFractionDigits: digits });
    formatters.set(key, formatter);
  }
  return `${formatter.format(sign * value)} ${UNITS[unit] ?? 'B'}`;
}

/** `formatFileSize` in a template, in the app's locale: `{{ file.size | kitFileSize }}`. */
@Pipe({ name: 'kitFileSize' })
export class FileSizePipe implements PipeTransform {
  private readonly locale = inject(LOCALE_ID);

  transform(bytes: number): string {
    return formatFileSize(bytes, this.locale);
  }
}
