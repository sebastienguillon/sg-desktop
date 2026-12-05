import { NgComponentOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { GALLERY_PIECES } from './pieces';

/** Every piece of the kit, each shown side by side in the light and the dark scheme. */
@Component({
  selector: 'app-root',
  imports: [NgComponentOutlet],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly pieces = inject(GALLERY_PIECES);
}
