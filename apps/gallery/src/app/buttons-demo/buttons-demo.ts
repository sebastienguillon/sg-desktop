import { Component } from '@angular/core';
import { Icon } from '@sg/ui';

/** The kit's buttons (packages/ui/src/base.css): each variant at rest and unavailable. */
@Component({
  selector: 'app-buttons-demo',
  imports: [Icon],
  templateUrl: './buttons-demo.html',
  styleUrl: '../demo.css',
})
export class ButtonsDemo {}
