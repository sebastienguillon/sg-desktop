import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { FileSummary } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { LibraryStore } from '../../core/library-store';
import { WorkerClient } from '../../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../../testing/fake-worker-client';
import { FileGrid } from './file-grid';

function summary(id: number): FileSummary {
  return {
    id,
    name: `file-${id}.jpg`,
    kind: 'image',
    format: 'JPG',
    size: 1_000,
    mtimeMs: 1,
    width: null,
    height: null,
    durationMs: null,
    offline: false,
    favorite: false,
  };
}

describe('FileGrid', () => {
  let fixture: ComponentFixture<FileGrid>;
  let host: HTMLElement;
  let store: LibraryStore;

  const render = async (): Promise<void> => {
    await settle();
    await fixture.whenStable();
  };

  const setup = async (platform: string, ids = [10, 11, 12, 13, 14, 15, 16, 17]): Promise<void> => {
    Object.defineProperty(Element.prototype, 'scrollTo', {
      configurable: true,
      value(this: Element, to: ScrollToOptions) {
        this.scrollTop = to.top ?? this.scrollTop;
      },
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
        }
        observe(target: Element): void {
          Object.defineProperty(target, 'clientWidth', { configurable: true, value: 800 });
          Object.defineProperty(target, 'clientHeight', { configurable: true, value: 600 });
          this.callback([], this as unknown as ResizeObserver);
        }
        disconnect(): void {
          // Nothing to stop.
        }
      },
    );
    const worker = new FakeWorkerClient();
    worker.respond('search', () => ({ ids: Int32Array.from(ids), elapsedMs: 1 }));
    worker.respond('getFiles', (requested) => requested.map((id) => summary(id)));
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: { ...fakeDesktop, platform } },
      ],
    });
    store = TestBed.inject(LibraryStore);
    fixture = TestBed.createComponent(FileGrid);
    host = fixture.nativeElement as HTMLElement;
    await render();
    // CDK virtual scroll measures after the ResizeObserver callback updates viewport height.
    await render();
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  const viewport = (): HTMLElement => host.querySelector<HTMLElement>('[role="listbox"]')!;
  const tile = (index: number): HTMLElement =>
    host.querySelector<HTMLElement>(`app-file-tile[data-index="${index}"]`)!;
  const selected = (): number[] => [...store.selection()].sort((a, b) => a - b);

  const clickTile = async (index: number, init: MouseEventInit = {}): Promise<void> => {
    tile(index).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, ...init }),
    );
    await render();
  };

  const pressKey = async (key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    viewport().dispatchEvent(event);
    await render();
    return event;
  };

  it('combines Ctrl-click and Shift-click the Windows way on Windows and Linux', async () => {
    for (const platform of ['win32', 'linux']) {
      await setup(platform);
      await clickTile(0);
      await clickTile(2, { shiftKey: true });
      expect(selected(), platform).toEqual([10, 11, 12]);

      await clickTile(5, { ctrlKey: true });
      expect(selected(), platform).toEqual([10, 11, 12, 15]);

      // Ctrl+Shift+click adds a second range without losing the first.
      await clickTile(7, { ctrlKey: true, shiftKey: true });
      expect(selected(), platform).toEqual([10, 11, 12, 15, 16, 17]);

      // Tightening the second range keeps the first range intact.
      await clickTile(6, { ctrlKey: true, shiftKey: true });
      expect(selected(), platform).toEqual([10, 11, 12, 15, 16]);

      // Ctrl+click toggles one tile off without clearing the rest.
      await clickTile(1, { ctrlKey: true });
      expect(selected(), platform).toEqual([10, 12, 15, 16]);

      // Clicking empty grid space while holding Ctrl keeps the selection.
      viewport().dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }),
      );
      await render();
      expect(selected(), platform).toEqual([10, 12, 15, 16]);

      // Plain click on empty space clears it.
      viewport().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await render();
      expect(selected(), platform).toEqual([]);

      TestBed.resetTestingModule();
    }
  });

  it('uses Command for toggle and additive ranges on macOS', async () => {
    await setup('darwin');
    await clickTile(0);
    await clickTile(1, { shiftKey: true });
    await clickTile(4, { metaKey: true });
    await clickTile(6, { metaKey: true, shiftKey: true });
    expect(selected()).toEqual([10, 11, 14, 15, 16]);

    // Shrinking the second range with Command+Shift drops only the removed tail.
    await clickTile(5, { metaKey: true, shiftKey: true });
    expect(selected()).toEqual([10, 11, 14, 15]);

    // Command+Arrow is left to the system on macOS.
    const cmdArrow = await pressKey('ArrowRight', { metaKey: true });
    expect(cmdArrow.defaultPrevented).toBe(false);
    expect(selected()).toEqual([10, 11, 14, 15]);
  });

  it('supports Ctrl+Arrow focus movement, Ctrl+Space toggle and Ctrl+Shift+Arrow ranges on Windows', async () => {
    await setup('win32');
    await clickTile(0);
    expect(selected()).toEqual([10]);

    // Move focus to index 3 without changing the selection.
    await pressKey('ArrowRight', { ctrlKey: true });
    await pressKey('ArrowRight', { ctrlKey: true });
    await pressKey('ArrowRight', { ctrlKey: true });
    expect(store.focusedIndex()).toBe(3);
    expect(selected()).toEqual([10]);

    // Ctrl+Space selects tile 3 and anchors there.
    await pressKey(' ', { ctrlKey: true });
    expect(selected()).toEqual([10, 13]);

    // Ctrl+Shift+Arrow extends additively from tile 3 while keeping tile 0.
    await pressKey('ArrowRight', { ctrlKey: true, shiftKey: true });
    await pressKey('ArrowRight', { ctrlKey: true, shiftKey: true });
    expect(selected()).toEqual([10, 13, 14, 15]);

    // Alt+Arrow is not swallowed.
    const altArrow = await pressKey('ArrowLeft', { altKey: true });
    expect(altArrow.defaultPrevented).toBe(false);
  });

  it('requests deletion on Delete and on Command+Backspace on macOS only, never on plain Backspace', async () => {
    for (const platform of ['win32', 'linux', 'darwin']) {
      await setup(platform);
      let deletes = 0;
      fixture.componentInstance.deleteRequested.subscribe(() => {
        deletes++;
      });

      // Nothing selected: Delete does nothing.
      const emptyDelete = await pressKey('Delete');
      expect(emptyDelete.defaultPrevented).toBe(false);
      expect(deletes, platform).toBe(0);

      await clickTile(0);

      // Plain Backspace never triggers deletion on any platform.
      const plainBackspace = await pressKey('Backspace');
      expect(plainBackspace.defaultPrevented).toBe(false);
      expect(deletes, platform).toBe(0);

      // Shift+Delete and Ctrl+Backspace never trigger deletion.
      await pressKey('Delete', { shiftKey: true });
      await pressKey('Backspace', { ctrlKey: true });
      expect(deletes, platform).toBe(0);

      // Delete triggers deletion on every platform.
      const del = await pressKey('Delete');
      expect(del.defaultPrevented).toBe(true);
      expect(deletes, platform).toBe(1);

      // Command+Backspace triggers deletion on macOS only.
      const cmdBackspace = await pressKey('Backspace', { metaKey: true });
      if (platform === 'darwin') {
        expect(cmdBackspace.defaultPrevented).toBe(true);
        expect(deletes, platform).toBe(2);
      } else {
        expect(cmdBackspace.defaultPrevented).toBe(false);
        expect(deletes, platform).toBe(1);
      }

      TestBed.resetTestingModule();
    }
  });

  it('updates or preserves selection on right-click and requests the tile context menu', async () => {
    await setup('win32');
    let menus = 0;
    fixture.componentInstance.contextMenuRequested.subscribe(() => {
      menus++;
    });

    // Right-clicking an unselected tile selects only that tile.
    await clickTile(0);
    await clickTile(1, { ctrlKey: true });
    expect(selected()).toEqual([10, 11]);

    const unselectedMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    tile(4).dispatchEvent(unselectedMenu);
    await render();
    expect(unselectedMenu.defaultPrevented).toBe(true);
    expect(selected()).toEqual([14]);
    expect(menus).toBe(1);

    // Right-clicking an already-selected tile preserves the multi-selection.
    await clickTile(5, { ctrlKey: true });
    expect(selected()).toEqual([14, 15]);
    const selectedMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    tile(4).dispatchEvent(selectedMenu);
    await render();
    expect(selectedMenu.defaultPrevented).toBe(true);
    expect(selected()).toEqual([14, 15]);
    expect(menus).toBe(2);

    // Right-clicking empty grid space opens no file menu.
    const emptyMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    viewport().dispatchEvent(emptyMenu);
    await render();
    expect(emptyMenu.defaultPrevented).toBe(false);
    expect(menus).toBe(2);
  });
});
