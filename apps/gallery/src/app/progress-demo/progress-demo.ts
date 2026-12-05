import { Component } from '@angular/core';
import { Icon } from '@sg/ui';

/** Progress bars and the spinning icon (packages/ui/src/base.css). Reduced motion stops both. */
@Component({
  selector: 'app-progress-demo',
  imports: [Icon],
  templateUrl: './progress-demo.html',
  styleUrl: '../demo.css',
})
export class ProgressDemo {}
