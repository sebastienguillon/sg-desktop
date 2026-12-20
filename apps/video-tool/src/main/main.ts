import {
  APP_ORIGIN,
  guardSessionEnd,
  hardenSession,
  installProcessGuards,
  isSmokeTestEnabled,
  runBootSmokeTest,
  setAppMenu,
  trustedOriginOf,
  WINDOW_STATE_FILE,
} from '@sg/electron-kit/main';
import { createLogger } from '@sg/electron-kit/shared';
import { IpcChannel } from '@shared/desktop-api';
import { BRIDGE_NAME, COPYRIGHT, ENV, PRODUCT_NAME } from '@shared/product';
import { app, BrowserWindow, dialog } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AudioLibrary } from './audio-library';
import { DownloadQueue } from './downloads/download-queue';
import { systemEncoding } from './downloads/output-encoding';
import type { YtDlpWorkspace } from './downloads/yt-dlp';
import { emptyWorkspace, YtDlpLocator, ytDlpEnvironment } from './downloads/yt-dlp';
import { removeUnfinishedInstalls } from './downloads/yt-dlp-release';
import {
  addVideos,
  broadcast,
  FileOpenings,
  parseStrings,
  registerIpc,
  YtDlpInstalls,
} from './ipc';
import type { MediaTools } from './media/media-tools';
import { loadMediaTools } from './media/media-tools';
import { probeAudio } from './media/probe';
import { renderThumbnail } from './media/thumbnail';
import { contentSecurityPolicy, handleProtocols, registerSchemes } from './protocols';
import { Queue } from './queue';
import { SettingsStore } from './settings-store';
import { launchPaths, pathKey } from './video-files';
import type { Work } from './window';
import { createMainWindow, stopQuestion } from './window';

const log = createLogger('main');

/** Set by `pnpm dev`: load the renderer from the Angular dev server instead of the bundle. */
const devServer = nonEmpty(process.env[ENV.devServerUrl]);
const rendererUrl = devServer ?? `${APP_ORIGIN}/`;

/** Separate profile (settings, audio list, window state), e.g. for development or tests. */
const userDataOverride = nonEmpty(process.env[ENV.userData]);
if (userDataOverride !== null) {
  app.setPath('userData', path.resolve(userDataOverride));
}
const smokeTest = isSmokeTestEnabled(process.env, ENV.smokeTest, ENV.userData);

/** How long quitting waits for ffmpeg and yt-dlp to stop and partial files to go, at most. */
const STOP_TIMEOUT_MS = 15_000;

/**
 * Files this launch was asked to open ("Open with", files dropped on the app's icon); not the app
 * folder that development passes to Electron. A running instance gets them as `additionalData`:
 * the `argv` it receives may be reordered.
 */
const launchFiles = launchPaths(process.argv.slice(1), process.cwd()).filter(
  (file) => pathKey(file) !== pathKey(app.getAppPath()),
);

installProcessGuards();
registerSchemes();

/** Files to open, gathered until the video list exists; `openFiles` then adds them at once. */
const pendingFiles = [...launchFiles];
let openFiles = (files: readonly string[]): void => {
  pendingFiles.push(...files);
};
/** Brings the window up, once there can be one. */
let showWindow = (): void => {
  // Starting up: the window is on its way.
};

// macOS opens files through events, which can come before the app is ready.
app.on('open-file', (event, file) => {
  event.preventDefault();
  showWindow();
  openFiles([file]);
});
app.on('second-instance', (_event, _argv, _workingDirectory, additionalData) => {
  showWindow();
  openFiles(filesOf(additionalData));
});

if (app.requestSingleInstanceLock({ files: launchFiles })) {
  main().catch((error: unknown) => {
    log.error('Startup failed:', error);
    app.exit(1);
  });
} else {
  app.quit();
}

async function main(): Promise<void> {
  await app.whenReady();

  // App menu › About Video Tool. The version is shown once, not as "version (build)".
  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: app.getVersion(),
    version: '',
    copyright: COPYRIGHT,
  });
  setAppMenu({ dev: !app.isPackaged || devServer !== null });

  const dataDir = app.getPath('userData');
  // yt-dlp runs in a folder of its own: never wherever the app was started from, whose
  // `yt-dlp.conf` it would read. What runs left there is deleted before it runs again.
  const workDir = path.join(dataDir, 'yt-dlp-work');
  void emptyWorkspace(workDir);
  const workspace: YtDlpWorkspace = {
    cwd: workDir,
    env: ytDlpEnvironment(process.env, process.platform, os.homedir(), workDir),
  };
  // Looked for in the background, from the start: the window never waits for it, `getYtDlp` does.
  const managedDir = path.join(dataDir, 'bin');
  const ytDlp = new YtDlpLocator({ managedDir, workspace });
  void ytDlp.status();
  void removeUnfinishedInstalls(managedDir);
  const installs = new YtDlpInstalls();
  // What yt-dlp does not write in UTF-8 is in the system's encoding: asked in the background too.
  let fallbackEncoding: string | null = null;
  void systemEncoding().then((encoding) => {
    fallbackEncoding = encoding;
  });

  const startupAbort = new AbortController();
  // Looked for in the background, from the start: cached by binary fingerprint on unchanged
  // launches, and never blocking window creation when ffmpeg is probed fresh.
  let currentTools: MediaTools | null = null;
  const toolsReady = loadMediaTools(process.resourcesPath, {
    cacheFile: path.join(dataDir, 'media-tools-cache.json'),
    signal: startupAbort.signal,
  }).then((found) => {
    currentTools = found;
    if (found === null && !startupAbort.signal.aborted) {
      log.warn('ffmpeg or ffprobe was not found: videos cannot be processed.');
    }
    return found;
  });

  const store = await SettingsStore.load(dataDir);

  let evictThumbnails = (_ids: readonly string[]): void => {
    // Wired once protocol handlers are registered below.
  };
  const queue = new Queue({
    tools: toolsReady,
    onChange: (items) => {
      broadcast(IpcChannel.itemsChanged, items);
    },
    onRemove: (ids) => {
      evictThumbnails(ids);
    },
  });
  const downloads = new DownloadQueue({
    // What the last search found: yt-dlp may have been installed or updated since the app started.
    ytDlp: () => ytDlp.current()?.path ?? null,
    // yt-dlp merges and converts with the treatments' ffmpeg; without one, it looks for its own.
    ffmpegDir: () => (currentTools === null ? null : path.dirname(currentTools.ffmpeg)),
    workspace,
    fallbackEncoding: () => fallbackEncoding,
    onChange: (items) => {
      broadcast(IpcChannel.downloadsChanged, items);
    },
  });
  const library = new AudioLibrary({
    saved: store.tracks(),
    save: (tracks) => {
      store.setTracks(tracks);
    },
    probe: toolsReady.then((found) =>
      found === null ? null : (file, signal) => probeAudio(found, file, signal),
    ),
    onChange: (tracks) => {
      broadcast(IpcChannel.tracksChanged, tracks);
    },
  });
  void library.refresh();

  const trustedOrigin = trustedOriginOf(rendererUrl);
  const protocols = handleProtocols({
    rendererRoot: path.join(app.getAppPath(), 'dist', 'renderer', 'browser'),
    queue,
    library,
    renderThumbnail: toolsReady.then((found) =>
      found === null
        ? null
        : (file, durationSec, signal) => renderThumbnail(found, file, durationSec, signal),
    ),
  });
  evictThumbnails = protocols.evictThumbnails;
  const openings = new FileOpenings(pendingFiles.length > 0);
  registerIpc({
    queue,
    downloads,
    library,
    store,
    tools: toolsReady,
    ytDlp,
    workspace,
    installs,
    trustedOrigin,
    dataDir,
    openedFiles: openings,
  });
  hardenSession({
    devCsp:
      devServer === null ? null : { url: devServer, policy: contentSecurityPolicy(devServer) },
  });

  // A window opens on the treatments when files were opened that no window has shown yet
  // (`openedFiles`): those of this launch, those macOS handed over while it started, and those
  // opened while no window heard of them. Files that come later find the window on any tool:
  // `announce` has it switch to the treatments.
  const addFiles = (files: readonly string[], announce: boolean): void => {
    if (files.length === 0) {
      return;
    }
    addVideos(queue, files)
      .then(() => {
        if (announce) {
          broadcast(IpcChannel.filesOpened, openings.open());
        }
      })
      .catch((error: unknown) => {
        log.error('Cannot add the files to open:', error);
      });
  };
  if (!smokeTest) {
    addFiles(pendingFiles.splice(0), false);
  }
  openFiles = (files) => {
    addFiles(files, true);
  };

  // `stopping`: quitting is decided (confirmed, if videos were being processed or downloaded) and
  // the queues are being disposed of. `stopped`: done, the app may exit.
  let asking = false;
  let stopping = false;
  let stopped = false;

  /** What quitting would stop now: then it asks first. */
  const work = (): Work => ({ processing: queue.busy(), downloading: downloads.busy() });

  /**
   * Quits, after asking if videos are being processed or downloaded. ffmpeg and yt-dlp are always
   * stopped first, and an install of yt-dlp is aborted.
   */
  const quit = async (parent: BrowserWindow | null): Promise<void> => {
    if (asking || stopping) {
      return;
    }
    const busy = work();
    if (busy.processing || busy.downloading) {
      asking = true;
      const confirmed = await confirmStop(parent, busy).finally(() => {
        asking = false;
      });
      if (!confirmed) {
        // The app must stay within reach, even if its window is gone (closed by the page, say).
        if (process.platform !== 'darwin') {
          showWindow();
        }
        return;
      }
    }
    stopping = true;
    startupAbort.abort();
    protocols.dispose();
    library.dispose();
    ytDlp.dispose();
    const done = Promise.allSettled([
      queue.dispose(),
      downloads.dispose(),
      installs.abort(),
      store.flush(),
    ]).then(() => false);
    if (await Promise.race([done, delay(STOP_TIMEOUT_MS, true)])) {
      log.error(
        `Processing or downloads did not stop within ${STOP_TIMEOUT_MS / 1000} s; quitting anyway.`,
      );
    }
    stopped = true;
    app.quit();
  };

  let window: BrowserWindow | null = null;
  const openWindow = (): BrowserWindow => {
    const opened = createMainWindow({
      url: rendererUrl,
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      stateFile: path.join(dataDir, WINDOW_STATE_FILE),
      show: !smokeTest,
      recovery: !smokeTest,
    });
    opened.on('close', (event) => {
      // Closing the last window quits, except on macOS, where processing and downloads go on
      // without it.
      if (
        stopping ||
        process.platform === 'darwin' ||
        BrowserWindow.getAllWindows().length > 1 ||
        (!queue.busy() && !downloads.busy())
      ) {
        return;
      }
      event.preventDefault();
      void quit(opened);
    });
    opened.on('closed', () => {
      if (window === opened) {
        window = null;
      }
    });
    if (process.platform === 'win32') {
      guardSessionEnd(opened, {
        busy: () => queue.busy() || downloads.busy(),
        end: () => {
          // None of the quit flow runs: ffmpeg and yt-dlp are stopped and their partial files
          // deleted right here. An install has no time to remove its temporary file.
          log.warn('Windows is ending the session: processing and downloads stop.');
          startupAbort.abort();
          protocols.dispose();
          library.dispose();
          ytDlp.dispose();
          queue.abortNow();
          downloads.abortNow();
          void installs.abort();
          store.flushSync();
        },
      });
    }
    window = opened;
    return opened;
  };
  const initialWindow = openWindow();
  if (smokeTest) {
    runBootSmokeTest(initialWindow, {
      appName: PRODUCT_NAME,
      version: app.getVersion(),
      bridgeName: BRIDGE_NAME,
      expectedOrigin: APP_ORIGIN,
      reportDir: dataDir,
      check: () => Promise.resolve({ settingsLoaded: true }),
    });
  }

  showWindow = () => {
    if (stopping) {
      return;
    }
    const shown = window ?? openWindow();
    if (shown.isMinimized()) {
      shown.restore();
    }
    shown.focus();
  };
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && !stopping) {
      openWindow();
    }
  });
  // Audio files moved or put back while the app was in the background.
  app.on('browser-window-focus', () => {
    void library.refresh();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
  app.on('before-quit', (event) => {
    if (stopped) {
      return;
    }
    event.preventDefault();
    void quit(BrowserWindow.getFocusedWindow() ?? window);
  });
  // The renderer saves its last changes as its window closes, after `before-quit` when quitting
  // from the menu: they are written before the app exits. Everything else is stopped and closed by
  // now, and `app.quit()` would do nothing once `will-quit` was prevented: exit.
  app.on('will-quit', (event) => {
    event.preventDefault();
    void store.flush().finally(() => {
      app.exit();
    });
  });
}

/** Asks whether to stop the videos being processed or downloaded, and quit. */
async function confirmStop(parent: BrowserWindow | null, work: Work): Promise<boolean> {
  const options = stopQuestion(work);
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  return response === 1;
}

/** The files a second instance hands over; none when its data is not what it sends. */
function filesOf(additionalData: unknown): string[] {
  if (typeof additionalData !== 'object' || additionalData === null) {
    return [];
  }
  try {
    return parseStrings((additionalData as { readonly files?: unknown }).files, 'files');
  } catch {
    return [];
  }
}

function nonEmpty(value: string | undefined): string | null {
  return value === undefined || value === '' ? null : value;
}
