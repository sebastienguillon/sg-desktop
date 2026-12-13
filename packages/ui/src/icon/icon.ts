import { Component, computed, input } from '@angular/core';

/** Every symbol of the sprite, in its order: a new icon is added to both, in alphabetical order. */
export const ICON_NAMES = [
  'alert',
  'arrow-left',
  'ban',
  'calendar',
  'check',
  'chevron-down',
  'chevron-up',
  'circle-check',
  'circle-x',
  'clock',
  'copy',
  'download',
  'external-link',
  'film',
  'folder-open',
  'folder-plus',
  'grid',
  'hard-drive',
  'image',
  'link',
  'list',
  'loader',
  'map-pin',
  'music',
  'panel',
  'pause',
  'pencil',
  'play',
  'plus',
  'refresh-cw',
  'rotate-ccw',
  'scissors',
  'search',
  'settings',
  'sort-asc',
  'sort-desc',
  'square',
  'star',
  'star-filled',
  'tag',
  'tag-off',
  'tag-off-filled',
  'tags',
  'trash',
  'tv',
  'user',
  'users',
  'x',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

/**
 * A symbol of the sprite that `IconSprite` renders once per window. It is as wide and as high as
 * the text (`font-size`), takes its color (`color`), and is hidden from assistive technology: the
 * control it is in carries the label.
 */
@Component({
  selector: 'kit-icon',
  template: `<svg aria-hidden="true" focusable="false"><use [attr.href]="href()" /></svg>`,
  styleUrl: './icon.css',
})
export class Icon {
  readonly name = input.required<IconName>();
  protected readonly href = computed(() => `#icon-${this.name()}`);
}
