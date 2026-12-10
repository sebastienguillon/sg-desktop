# VideoDB

Catalogs films and series from local folders, and finds one fast. The root `AGENTS.md` holds the
rules of every app; this file adds what is specific to VideoDB. `README.md` describes its features,
scripts and architecture, and `PRODUCT.md` describes the product.

## Identity and data

- `name` `video-db`, `productName` `VideoDB`, `appId` `com.sebastienguillon.videodb`. The bridge is
  `window.videoDb` (defined in `src/shared/product.ts`).
- Environment variables start with `VIDEO_DB_`: `VIDEO_DB_USER_DATA` (another data folder),
  `VIDEO_DB_DEV_PORT` (the `pnpm dev` port, 4320 by default), `VIDEO_DB_FFMPEG_DIR` (the ffmpeg and
  ffprobe folder to try first), `VIDEO_DB_DEV_SERVER_URL` (set by `scripts/dev.ts`), and for tests
  only `VIDEO_DB_REQUIRE_FFMPEG` (see `README.md`) and `VIDEO_DB_SMOKE_TEST` (requires
  `VIDEO_DB_USER_DATA`).
- The data folder holds `catalog.db`, `window-state.json`, `backups/`, `posters/`, `frames/` and
  `lookup-key` (encrypted by the OS). `pnpm start` and a packaged build open the real catalog in
  `%APPDATA%\VideoDB`: set `VIDEO_DB_USER_DATA` to a new, empty folder first.

## Process layers

| Folder         | Runs in                                                                           |
| -------------- | --------------------------------------------------------------------------------- |
| `src/main`     | Main process: window, `app://` and `poster://`, dialogs, catalog export, TMDb key |
| `src/preload`  | The bridge, exposed as `window.videoDb`                                           |
| `src/renderer` | Angular: films, series, people, files, folders, settings                          |
| `src/worker`   | Catalog utility process: SQLite with FTS5, scans, naming, probing, frames, TMDb   |
| `src/shared`   | Bridge interface, worker RPC contract, model and product literals                 |

- The renderer reaches the worker over a `MessagePort` through `WorkerClient`; `better-sqlite3`
  ships N-API prebuilt binaries (no rebuild on `pnpm install`), and Electron-side tests run on
  Electron's own Node (`scripts/electron-node.ts`).

## Only in VideoDB

- TMDb lookups run from the worker through Electron's `net` (using the system proxy); `eslint.config.js`
  has one exception on `src/worker/worker.ts` allowing runtime `electron` imports.
- The TMDb logo keeps its own colors, as required by TMDb attribution terms.
- `@angular/cdk/scrolling` is used in six renderer files.

## Not yet up to the root rules

- Origin: the shell was copied from SG Tag (`410fecf34`) with `originOf` from Video Tool
  (`3e17c95f2`); product literals live in `src/shared/product.ts`, and file signatures match SG Tag's
  content fingerprint.
- Uses a toolbar segmented navigation control and four modal dialogs; nine components load another
  component's stylesheet.
- The renderer fake bridge does not record calls; 23 public writable signals live in 10 stores under
  `src/renderer/app/core/`, and 26 direct worker calls live in 11 components.

## Testing

- Renderer specs replace the worker with `src/renderer/app/testing/fake-worker-client.ts`; worker
  specs use `src/worker/testing/` (`FakeTmdb`, `TestCatalog`, `temp-dir`).
- `src/worker/probe/frame.spec.ts` skips its ffmpeg cases when `ffmpeg` is absent unless
  `VIDEO_DB_REQUIRE_FFMPEG=1` (set on Linux and Windows CI).
- `src/worker/library.spec.ts`, `src/worker/frames/frames.spec.ts` and
  `src/worker/probe/frame.spec.ts` are sensitive to load: when one fails on a busy machine, run it
  alone before concluding anything.
