import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { DesktopBridge } from '@shared/desktop-api';
import type { LibraryRoot, LibraryStatus, ScanProgress, ScanReport } from '@shared/model';
import { DEFAULT_SETTINGS, NO_COUNTS } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { WorkerClient } from '../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../testing/fake-worker-client';
import { textOf } from '../testing/fixtures';
import { FoldersPage } from './folders-page';

const report = (changes: Partial<ScanReport>): ScanReport => ({
  rootId: 1,
  startedAt: new Date(2026, 10, 29, 22, 9).getTime(),
  finishedAt: new Date(2026, 10, 29, 22, 10).getTime(),
  outcome: 'done',
  hold: null,
  counts: NO_COUNTS,
  problems: [],
  ...changes,
});

const films: LibraryRoot = {
  id: 1,
  path: 'D:\\Media\\Films',
  kind: 'films',
  online: true,
  fileCount: 500,
  missingCount: 0,
  lastScan: null,
};

describe('FoldersPage', () => {
  let fixture: ComponentFixture<FoldersPage>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let roots: LibraryRoot[];
  let pickFolder: DesktopBridge['pickFolder'];

  const render = async (): Promise<void> => {
    await settle();
    await fixture.whenStable();
  };
  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(FoldersPage);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  /** The text of the page, or of what `selector` finds, with single spaces. */
  const text = (selector?: string): string =>
    ((selector === undefined ? host : host.querySelector(selector))?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  const button = (label: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll('button')].find(
      (candidate) =>
        candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label,
    );
    if (found === undefined) {
      throw new Error(`No button "${label}" in: ${text()}`);
    }
    return found;
  };
  const click = async (label: string): Promise<void> => {
    button(label).click();
    await render();
  };
  const status = (scan: ScanProgress | null, probeUnavailable = false): LibraryStatus => ({
    scan,
    rescan: null,
    changes: { films: null, series: null },
    lastRescan: { films: null, series: null },
    fileCount: 500,
    missingCount: 0,
    titleCount: 600,
    showCount: 0,
    probeUnavailable,
    lookupReady: false,
    lookups: null,
    lastLookups: null,
  });
  /** As the worker says when a folder was listed, removed or scanned. */
  const change = async (next: LibraryRoot[]): Promise<void> => {
    roots = next;
    worker.emit('rootsChanged', null);
    await render();
  };

  beforeEach(() => {
    roots = [films];
    worker = new FakeWorkerClient();
    worker.respond('listRoots', () => roots);
    worker.respond('getStatus', () => status(null));
    worker.respond('search', () => ({ ids: new Int32Array(0), elapsedMs: 0 }));
    worker.respond('getSettings', () => DEFAULT_SETTINGS);
    pickFolder = () => Promise.resolve(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: { ...fakeDesktop, pickFolder: () => pickFolder() } },
      ],
    });
  });

  /** The texts of what `selector` finds, each with single spaces. */
  const all = (selector: string): string[] =>
    [...host.querySelectorAll(selector)].map((item) =>
      item.textContent.replace(/\s+/g, ' ').trim(),
    );

  it('lists the folders by kind, with what is known of each', async () => {
    roots = [
      films,
      {
        ...films,
        id: 2,
        path: 'D:\\Media\\Series',
        kind: 'series',
        online: false,
        fileCount: 11_200,
        missingCount: 3,
      },
      { ...films, id: 3, path: 'D:\\Films' },
    ];
    await mount();

    expect(all('.kind h2')).toEqual(['Films', 'Series']);
    const [filmSection, seriesSection] = host.querySelectorAll('.kind');
    const paths = (section: Element | undefined): string[] =>
      [...(section?.querySelectorAll('.root-path') ?? [])].map((path) => path.textContent);
    expect(paths(filmSection)).toEqual(['D:\\Media\\Films', 'D:\\Films']);
    expect(paths(seriesSection)).toEqual(['D:\\Media\\Series']);
    expect(all('.root-stats')).toEqual([
      '500 files',
      '500 files',
      'Not reachable right now. 11,200 files, 3 missing',
    ]);
    expect(all('.never')).toEqual(['Not scanned yet.', 'Not scanned yet.', 'Not scanned yet.']);
    expect(text('.lead')).toContain('lists the film folders to say what changed');
  });

  it('says so when no folder of a kind is listed', async () => {
    roots = [];
    await mount();

    expect(all('.none')).toEqual(['No film folder listed yet.', 'No series folder listed yet.']);
  });

  it('lists the folder chosen in the dialog as one of its kind, and reads nothing', async () => {
    roots = [];
    await mount();
    pickFolder = () => Promise.resolve('D:\\Media\\Films');
    worker.respond('addRoot', () => films);

    await click('Add a film folder…');
    pickFolder = () => Promise.resolve('D:\\Media\\Series');
    await click('Add a series folder…');

    expect(worker.callsTo('addRoot')).toEqual([
      ['D:\\Media\\Films', 'films'],
      ['D:\\Media\\Series', 'series'],
    ]);
    expect(worker.callsTo('scanRoot')).toEqual([]);
  });

  it('adds nothing when the dialog is canceled, and says why a folder is refused', async () => {
    await mount();

    await click('Add a film folder…');
    expect(worker.callsTo('addRoot')).toEqual([]);

    pickFolder = () => Promise.resolve('D:\\Media');
    worker.respond('addRoot', () => Promise.reject(new Error('This folder is already listed.')));
    await click('Add a film folder…');

    expect(text('.error-text')).toBe('This folder is already listed.');
  });

  it('scans a folder when its button is pressed, and then shows what the scan found', async () => {
    await mount();
    const done = report({
      counts: { ...NO_COUNTS, found: 500, added: 12, moved: 3, missing: 1, unchanged: 484 },
    });
    worker.respond('scanRoot', () => done);

    await click('Scan');
    expect(worker.callsTo('scanRoot')).toEqual([[1, { force: false }]]);

    await change([{ ...films, lastScan: done }]);
    expect(text('.report')).toBe(
      'Scanned on 2026-11-29 22:10. 500 video files found: 12 new, 3 renamed or moved, 1 missing, 484 unchanged.',
    );
  });

  it('shows how far the scan is, and stops it when asked', async () => {
    await mount();
    worker.respond('cancelScan', () => undefined);

    worker.emit('status', status({ rootId: 1, phase: 'reading', done: 11, total: 340 }));
    await render();

    expect(text('.scan-progress')).toBe('Reading file 12 of 340…');
    expect(host.querySelector('progress')?.value).toBe(11);
    expect(host.querySelector('progress')?.max).toBe(340);

    await click('Stop');
    expect(worker.callsTo('cancelScan')).toHaveLength(1);
  });

  it('lets no other folder be scanned or removed while a scan runs', async () => {
    roots = [films, { ...films, id: 2, path: 'D:\\Media\\Series' }];
    await mount();

    worker.emit('status', status({ rootId: 1, phase: 'listing', done: 0, total: 0 }));
    await render();

    expect(button('Scan').getAttribute('aria-disabled')).toBe('true');
    expect(button('Remove this folder from the list').getAttribute('aria-disabled')).toBe('true');
    await click('Scan');
    await click('Remove this folder from the list');
    expect(worker.callsTo('scanRoot')).toEqual([]);
    expect(host.querySelector('.confirm')).toBeNull();
  });

  it('does not offer to scan a folder that cannot be reached', async () => {
    roots = [{ ...films, online: false }];
    await mount();

    expect(button('Scan').disabled).toBe(true);
  });

  it('explains a held scan, and applies it once confirmed', async () => {
    roots = [
      {
        ...films,
        lastScan: report({
          outcome: 'held',
          hold: 'mostly-missing',
          counts: { ...NO_COUNTS, found: 30, unchanged: 30, missing: 470 },
        }),
      },
    ];
    await mount();
    worker.respond('scanRoot', () => report({}));

    expect(text('.held')).toContain('Nothing was changed. 470 of the files known in this folder');
    await click('Scan anyway');

    expect(worker.callsTo('scanRoot')).toEqual([[1, { force: true }]]);
  });

  it('explains a scan held because the folder is on another disk', async () => {
    roots = [{ ...films, lastScan: report({ outcome: 'held', hold: 'other-volume' }) }];
    await mount();

    expect(text('.held')).toContain('This folder is on another disk than at its last scan.');
  });

  it('lists the files a scan could not read', async () => {
    roots = [
      {
        ...films,
        lastScan: report({
          counts: { ...NO_COUNTS, found: 2, added: 2, unreadable: 1 },
          problems: [{ path: 'Keller, David/Amber Road.mkv', message: 'EIO: i/o error, read' }],
        }),
      },
    ];
    await mount();

    expect(text('summary')).toBe('1 file could not be read');
    expect(text('.problems')).toBe('Keller, David/Amber Road.mkv EIO: i/o error, read');
  });

  it('says that a stopped scan left the rest as it was', async () => {
    roots = [
      {
        ...films,
        lastScan: report({ outcome: 'canceled', counts: { ...NO_COUNTS, found: 9, added: 4 } }),
      },
    ];
    await mount();

    expect(text('.report')).toBe(
      'Scan stopped before its end on 2026-11-29 22:10. 4 new. Files it did not reach are as they were.',
    );
  });

  it('removes a folder only once that is confirmed', async () => {
    await mount();
    worker.respond('removeRoot', () => undefined);

    await click('Remove this folder from the list');
    const dialog = host.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(textOf(document.getElementById(dialog?.getAttribute('aria-labelledby') ?? ''))).toBe(
      'Take this folder off the list? Its 500 files leave the catalog. Nothing is deleted on disk.',
    );
    expect(document.activeElement).toBe(button('Cancel'));
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    button('Cancel').dispatchEvent(escape);
    await render();
    expect(escape.defaultPrevented).toBe(true);
    expect(host.querySelector('.confirm')).toBeNull();
    expect(document.activeElement).toBe(button('Remove this folder from the list'));

    await click('Remove this folder from the list');
    await click('Cancel');
    expect(host.querySelector('.confirm')).toBeNull();
    expect(document.activeElement).toBe(button('Remove this folder from the list'));
    expect(worker.callsTo('removeRoot')).toEqual([]);

    await click('Remove this folder from the list');
    await click('Remove');
    expect(worker.callsTo('removeRoot')).toEqual([[1]]);
  });

  it('says why a scan could not start', async () => {
    await mount();
    worker.respond('scanRoot', () =>
      Promise.reject(new Error('Cannot reach the folder: D:\\Media\\Films.')),
    );

    await click('Scan');

    expect(text('.error-text')).toBe('Cannot reach the folder: D:\\Media\\Films.');
  });

  it('shows how far the reading of running times is', async () => {
    await mount();

    worker.emit('status', status({ rootId: 1, phase: 'probing', done: 41, total: 498 }));
    await render();

    expect(text('.scan-progress')).toBe('Reading the length of file 42 of 498…');
  });

  it('says when running times could not be read, and what to do about it', async () => {
    await mount();
    expect(host.querySelector('.notice')).toBeNull();

    worker.emit('status', status(null, true));
    await render();

    expect(text('.notice')).toContain('ffprobe, which comes with FFmpeg, was not found');
    expect(text('.notice')).toContain('Install FFmpeg and scan again.');
  });

  it('leads to the other pages', async () => {
    await mount();

    expect([...host.querySelectorAll('app-nav a')].map((link) => link.textContent.trim())).toEqual([
      'Films',
      'Series',
      'People',
      'Files',
      'Folders',
      'Settings',
    ]);
  });
});
