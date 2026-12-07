import { Component, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { DESKTOP } from './core/desktop';
import { IconSprite } from './ui/icon/icon-sprite';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, IconSprite],
  template: `<app-icon-sprite /><router-outlet />`,
  styleUrl: './app.css',
  host: { '(document:keydown)': 'onKeydown($event)' },
})
export class App {
  private readonly router = inject(Router);
  private readonly isMac = inject(DESKTOP).platform === 'darwin';

  /**
   * ⌘/Ctrl+comma opens Settings from every page. Matched on the character typed, not on the key
   * that types it, so that it follows the keyboard layout (on a French AZERTY keyboard, the comma
   * is a key of its own, where M is on QWERTY).
   */
  protected onKeydown(event: KeyboardEvent): void {
    const command = this.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    // Windows reports AltGr as Ctrl+Alt: AltGr combinations type characters, not shortcuts.
    if (!command || event.altKey || event.shiftKey) {
      return;
    }
    if (event.key === ',') {
      event.preventDefault();
      void this.router.navigate(['/settings']);
    }
  }
}
