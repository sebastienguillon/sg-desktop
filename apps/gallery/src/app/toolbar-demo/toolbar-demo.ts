import { Component } from '@angular/core';
import { Icon } from '@sg/ui';

/** A view's toolbar and the banner under it (packages/ui/src/base.css). */
@Component({
  selector: 'app-toolbar-demo',
  imports: [Icon],
  templateUrl: './toolbar-demo.html',
  styleUrl: '../demo.css',
})
export class ToolbarDemo {}
