import { Component } from '@angular/core';

/** The kit's color tokens, then each text color on the backgrounds its contrast rule names. */
@Component({
  selector: 'app-colors-demo',
  templateUrl: './colors-demo.html',
  styleUrl: './colors-demo.css',
})
export class ColorsDemo {
  /** Every color token of packages/ui/src/tokens.css, in its order: tests/tokens.spec.js checks. */
  protected readonly colors = [
    '--bg',
    '--surface',
    '--chrome-bg',
    '--field-bg',
    '--tile-bg',
    '--hover',
    '--border',
    '--border-strong',
    '--text',
    '--text-muted',
    '--text-faint',
    '--accent',
    '--accent-fill',
    '--accent-fill-hover',
    '--accent-text',
    '--accent-soft',
    '--selection-bg',
    '--selection-text',
    '--focus-ring',
    '--focus-halo',
    '--danger',
    '--warning',
    '--warning-bg',
    '--success',
  ];
  protected readonly texts = [
    '--text',
    '--text-muted',
    '--text-faint',
    '--accent',
    '--danger',
    '--warning',
    '--success',
  ];
  protected readonly backgrounds = ['--bg', '--surface', '--chrome-bg'];
}
