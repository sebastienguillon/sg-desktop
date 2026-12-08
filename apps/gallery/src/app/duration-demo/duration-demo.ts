import { Component } from '@angular/core';
import { DurationPipe } from '@sg/ui';

/** Durations in milliseconds as the apps show them (packages/ui/src/duration). */
@Component({
  selector: 'app-duration-demo',
  imports: [DurationPipe],
  templateUrl: './duration-demo.html',
  styleUrl: '../demo.css',
})
export class DurationDemo {
  protected readonly samples = [0, 5_400, 65_400, 599_000, 3_725_000];
}
