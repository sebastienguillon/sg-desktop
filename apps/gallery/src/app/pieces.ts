import type { Type } from '@angular/core';
import { InjectionToken } from '@angular/core';
import { ButtonsDemo } from './buttons-demo/buttons-demo';
import { ColorsDemo } from './colors-demo/colors-demo';
import { ConfirmDemo } from './confirm-demo/confirm-demo';
import { DesktopDemo } from './desktop-demo/desktop-demo';
import { DurationDemo } from './duration-demo/duration-demo';
import { FieldsDemo } from './fields-demo/fields-demo';
import { FileSizeDemo } from './file-size-demo/file-size-demo';
import { FocusDemo } from './focus-demo/focus-demo';
import { IconsDemo } from './icons-demo/icons-demo';
import { ProgressDemo } from './progress-demo/progress-demo';
import { SplitterDemo } from './splitter-demo/splitter-demo';
import { TextDemo } from './text-demo/text-demo';
import { ToolbarDemo } from './toolbar-demo/toolbar-demo';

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
  // packages/ui/src/base.css
  { name: 'Text', exports: [], demo: TextDemo },
  { name: 'Buttons', exports: [], demo: ButtonsDemo },
  { name: 'Fields', exports: [], demo: FieldsDemo },
  { name: 'Toolbar and banner', exports: [], demo: ToolbarDemo },
  { name: 'Progress', exports: [], demo: ProgressDemo },
  // packages/ui/src/icon
  { name: 'Icons', exports: ['Icon', 'IconSprite', 'ICON_NAMES'], demo: IconsDemo },
  // packages/ui/src/splitter
  { name: 'Splitter', exports: ['Splitter'], demo: SplitterDemo },
  // packages/ui/src/confirm
  {
    name: 'Confirmation',
    exports: ['Confirm', 'ConfirmCancel', 'ConfirmQuestion'],
    demo: ConfirmDemo,
  },
  // packages/ui/src/focus
  { name: 'Focus', exports: ['focusAfterRender', 'focusLost', 'keepFocusIn'], demo: FocusDemo },
  // packages/ui/src/duration
  { name: 'Durations', exports: ['formatDuration', 'DurationPipe'], demo: DurationDemo },
  // packages/ui/src/file-size
  { name: 'File sizes', exports: ['formatFileSize', 'FileSizePipe'], demo: FileSizeDemo },
  // packages/ui/src/desktop
  {
    name: 'Desktop bridge',
    exports: ['createDesktopToken', 'ipcErrorMessage', 'revealLabel'],
    demo: DesktopDemo,
  },
];

/** The pieces the gallery shows: all of them, except in specs that show their own. */
export const GALLERY_PIECES = new InjectionToken<readonly Piece[]>('GALLERY_PIECES', {
  factory: () => PIECES,
});
