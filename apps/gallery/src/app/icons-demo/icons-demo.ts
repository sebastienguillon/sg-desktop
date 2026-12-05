import { Component } from '@angular/core';
import { ICON_NAMES, Icon } from '@sg/ui';

/** Every icon of the kit's sprite (packages/ui/src/icon), by name, and how text sizes and colors it. */
@Component({
  selector: 'app-icons-demo',
  imports: [Icon],
  templateUrl: './icons-demo.html',
  styleUrls: ['../demo.css', './icons-demo.css'],
})
export class IconsDemo {
  protected readonly names = ICON_NAMES;
}
