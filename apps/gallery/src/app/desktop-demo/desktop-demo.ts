import { Component, inject, Injector } from '@angular/core';
import { createDesktopToken, ipcErrorMessage, revealLabel } from '@sg/ui';

declare global {
  interface Window {
    /** Never set: the gallery runs in a browser, without a preload script. */
    readonly galleryDesktop?: object;
  }
}

const IPC_ERROR = "Error invoking remote method 'copy': Error: The disk is full.";

/** The kit's desktop bridge helpers (packages/ui/src/desktop), as an app's renderer uses them. */
@Component({
  selector: 'app-desktop-demo',
  templateUrl: './desktop-demo.html',
  styleUrl: '../demo.css',
})
export class DesktopDemo {
  private readonly injector = inject(Injector);
  protected readonly labels = ['darwin', 'win32', 'linux'].map((platform) => ({
    platform,
    label: revealLabel(platform),
  }));
  protected readonly ipcError = IPC_ERROR;
  protected readonly ipcMessage = ipcErrorMessage(new Error(IPC_ERROR));
  protected readonly missing = missingBridge(this.injector);
}

/**
 * What injecting a desktop token says outside the app's Electron shell. A new token for each demo:
 * once a root token's factory has thrown, Angular answers the next injection with NG0200.
 */
function missingBridge(injector: Injector): string {
  try {
    injector.get(createDesktopToken('galleryDesktop', 'The gallery'));
    return 'The bridge is there.';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
