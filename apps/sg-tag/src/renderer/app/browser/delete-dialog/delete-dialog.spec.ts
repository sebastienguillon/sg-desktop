import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { DeletePreview, TrashFailure } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { fakeDesktop } from '../../testing/fake-worker-client';
import { DeleteDialog } from './delete-dialog';

const basePreview: DeletePreview = {
  total: 1,
  trashable: 1,
  missing: 0,
  offline: 0,
  withMetadata: 1,
  singleName: 'sunset.jpg',
  singleMissing: false,
  busy: false,
};

describe('DeleteDialog', () => {
  let fixture: ComponentFixture<DeleteDialog>;
  let host: HTMLElement;
  let confirmed: number;
  let canceled: number;

  const setup = async (
    options: {
      readonly platform?: string;
      readonly preview?: Partial<DeletePreview>;
      readonly busy?: boolean;
      readonly error?: string | null;
      readonly failures?: readonly TrashFailure[];
      readonly completedCount?: number;
    } = {},
  ): Promise<void> => {
    confirmed = 0;
    canceled = 0;
    TestBed.configureTestingModule({
      providers: [
        { provide: DESKTOP, useValue: { ...fakeDesktop, platform: options.platform ?? 'darwin' } },
      ],
    });
    fixture = TestBed.createComponent(DeleteDialog);
    fixture.componentRef.setInput('preview', { ...basePreview, ...options.preview });
    if (options.busy !== undefined) {
      fixture.componentRef.setInput('busy', options.busy);
    }
    if (options.error !== undefined) {
      fixture.componentRef.setInput('error', options.error);
    }
    if (options.failures !== undefined) {
      fixture.componentRef.setInput('failures', options.failures);
    }
    if (options.completedCount !== undefined) {
      fixture.componentRef.setInput('completedCount', options.completedCount);
    }
    fixture.componentInstance.confirmed.subscribe(() => {
      confirmed++;
    });
    fixture.componentInstance.canceled.subscribe(() => {
      canceled++;
    });
    host = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  };

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  const dialog = (): HTMLDialogElement => host.querySelector<HTMLDialogElement>('dialog')!;
  const button = (label: string): HTMLButtonElement | undefined =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (candidate) => candidate.textContent.trim() === label,
    );

  it('confirms a single file with the platform Trash name, focuses Cancel first and warns about metadata', async () => {
    await setup({ platform: 'win32' });
    expect(dialog().getAttribute('role')).toBe('alertdialog');
    expect(dialog().hasAttribute('open')).toBe(true);
    expect(host.querySelector('.title')?.textContent).toBe('Move “sunset.jpg” to Recycle Bin?');
    expect(host.querySelector('.copy')?.textContent).toContain(
      'The file moves to Recycle Bin. Its tags and favorite status in SG Tag are permanently removed and cannot be undone.',
    );
    expect(document.activeElement).toBe(button('Cancel'));

    button('Move to Recycle Bin')?.click();
    expect(confirmed).toBe(1);
    expect(canceled).toBe(0);
  });

  it('shows the exact count for multi-file deletions and notes skipped offline files', async () => {
    await setup({
      platform: 'linux',
      preview: {
        total: 12,
        trashable: 10,
        missing: 0,
        offline: 2,
        withMetadata: 4,
        singleName: null,
        singleMissing: false,
      },
    });
    expect(host.querySelector('.title')?.textContent).toBe('Move 10 files to Trash?');
    expect(host.querySelector('.copy')?.textContent).toContain(
      'Tags and favorites on 4 files in SG Tag are permanently removed and cannot be undone.',
    );
    expect(host.querySelector('.copy')?.textContent).toContain(
      '2 files on drives that are not connected will be skipped.',
    );
    expect(button('Move 10 files to Trash')).toBeDefined();
  });

  it('handles missing-only files and offline-only selections clearly', async () => {
    await setup({
      preview: {
        total: 1,
        trashable: 0,
        missing: 1,
        offline: 0,
        withMetadata: 1,
        singleName: 'vanished.mov',
        singleMissing: true,
      },
    });
    expect(host.querySelector('.title')?.textContent).toBe('Remove “vanished.mov” from SG Tag?');
    expect(button('Remove from library')).toBeDefined();

    TestBed.resetTestingModule();
    await setup({
      platform: 'darwin',
      preview: {
        total: 2,
        trashable: 0,
        missing: 0,
        offline: 2,
        withMetadata: 0,
        singleName: null,
        singleMissing: false,
      },
    });
    expect(host.querySelector('.title')?.textContent).toBe('Cannot move files to Trash');
    expect(host.querySelector('.copy')?.textContent).toContain(
      'The selected files are on drives that are not connected.',
    );
    expect(button('Close')).toBeDefined();
    expect(host.querySelectorAll('button')).toHaveLength(1);
  });

  it('cancels on Escape and backdrop click when idle, and absorbs both while busy', async () => {
    await setup();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    dialog().dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(canceled).toBe(1);

    // Backdrop click directly on the <dialog> element cancels.
    dialog().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(canceled).toBe(2);

    // While busy, buttons stay focusable (aria-disabled) and ignore clicks and Escape.
    fixture.componentRef.setInput('busy', true);
    await fixture.whenStable();
    expect(button('Moving…')?.getAttribute('aria-disabled')).toBe('true');
    expect(button('Cancel')?.getAttribute('aria-disabled')).toBe('true');
    button('Moving…')?.click();
    button('Cancel')?.click();
    dialog().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    dialog().dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(confirmed).toBe(0);
    expect(canceled).toBe(2);
  });

  it('reports partial failures in an alert region and caps the listed items at five', async () => {
    const failures: TrashFailure[] = Array.from({ length: 7 }, (_, index) => ({
      id: index + 1,
      name: `clip-${index + 1}.mp4`,
      message: 'File in use',
    }));
    await setup({
      platform: 'win32',
      preview: {
        total: 10,
        trashable: 10,
        missing: 0,
        offline: 0,
        withMetadata: 0,
        singleName: null,
        singleMissing: false,
      },
      failures,
      completedCount: 3,
    });
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(
      'Moved 3 of 10 files to Recycle Bin. Cannot move 7 files:',
    );
    expect(host.querySelectorAll('.failure-list li')).toHaveLength(5);
    expect(alert?.textContent).toContain('And 2 more.');
    expect(document.activeElement).toBe(button('Close'));
  });
});
