import { Component } from '@angular/core';

/** The kit's fields and choices (packages/ui/src/base.css), with the hints under them. */
@Component({
  selector: 'app-fields-demo',
  templateUrl: './fields-demo.html',
  styleUrl: '../demo.css',
})
export class FieldsDemo {
  /** Unique ids for each copy: the gallery shows every demo twice, once per scheme. */
  private static count = 0;
  protected readonly id = `fields-${++FieldsDemo.count}`;
}
