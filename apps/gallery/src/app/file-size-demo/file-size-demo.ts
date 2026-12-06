import { Component } from '@angular/core';
import { FileSizePipe } from '@sg/ui';

/** File sizes as the apps show them (packages/ui/src/file-size), in the gallery's locale. */
@Component({
  selector: 'app-file-size-demo',
  imports: [FileSizePipe],
  templateUrl: './file-size-demo.html',
  styleUrl: '../demo.css',
})
export class FileSizeDemo {
  protected readonly samples = [0, 999, 1_500, 12_340_000, 512_000_000, 4_700_000_000];
}
