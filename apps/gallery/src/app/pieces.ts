import type { Type } from '@angular/core';
import { InjectionToken } from '@angular/core';
import { ColorsDemo } from './colors-demo/colors-demo';

/** A piece of the kit, as the gallery shows it. */
export interface Piece {
  /** The heading of its section. */
  readonly name: string;
  /**
   * The names `@sg/ui` exports for it, none for a sheet. The gallery's spec checks that each
   * export is listed once.
   */
  readonly exports: readonly string[];
  /** Shows each of its variants and states. The gallery shows it once in each scheme. */
  readonly demo: Type<unknown>;
}

/** Every piece of the kit, in the order the gallery shows them. */
export const PIECES: readonly Piece[] = [
  // packages/ui/src/tokens.css
  { name: 'Colors', exports: [], demo: ColorsDemo },
];

/** The pieces the gallery shows: all of them, except in specs that show their own. */
export const GALLERY_PIECES = new InjectionToken<readonly Piece[]>('GALLERY_PIECES', {
  factory: () => PIECES,
});
