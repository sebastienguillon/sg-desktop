# SG Tag

Tags and retrieves local images and videos. The root `AGENTS.md` holds the rules of every app; this
file adds what is specific to SG Tag. `README.md` explains its features, scripts and architecture,
and `PRODUCT.md` describes the product.

## Identity and data

- `name` `sg-tag`, `productName` `SG Tag`, `appId` `com.sebastienguillon.sgtag`. The bridge is
  `window.sgTag` (defined in `src/shared/product.ts`).
- Environment variables start with `SG_TAG_`: `SG_TAG_USER_DATA` (another data folder),
  `SG_TAG_DEV_PORT` (the `pnpm dev` port, 4317 by default), `SG_TAG_FFMPEG_DIR` (the ffmpeg and
  ffprobe to use first), `SG_TAG_DEV_SERVER_URL` (set by `scripts/dev.ts`), and for packaged smoke
  tests only `SG_TAG_SMOKE_TEST` (requires `SG_TAG_USER_DATA`).
- The data folder holds `library.db`, `backups/`, `window-state.json` and the `thumbnails/` cache.
  Tags exist only in `library.db`, which is copied once a day and before schema migrations into
  `backups/`. `pnpm start` opens the real library: set `SG_TAG_USER_DATA` to a new, empty folder
  first.
- A later version opening a library last opened by 2026.10.0-alpha.3 or earlier drops its tags, with
  no way back.

## Process layers

| Folder         | Runs in                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------ |
| `src/main`     | Main process: window, `app://`, `thumb://` and `media://`, dialogs, tags import and export |
| `src/preload`  | The bridge, exposed as `window.sgTag`                                                      |
| `src/renderer` | Angular: search, grid, tags, settings                                                      |
| `src/worker`   | Indexer, an Electron utility process: SQLite with FTS5, scanner, watcher, thumbnails       |
| `src/shared`   | The bridge interface, the worker's RPC contract and the model                              |

- The renderer reaches the worker over a `MessagePort`, through `WorkerClient`
  (`src/renderer/app/core/worker-client.ts`); the main process starts the worker through
  `@sg/electron-kit/main`'s `WorkerHost` and restarts it if it crashes. Nothing heavy runs in the
  main process or the renderer.
- `media://file/<id>?v=<mtime>` serves an indexed video by its id; `thumb://` serves thumbnails.
- The worker's native addons (`better-sqlite3`, `sharp`, `@parcel/watcher`) ship N-API prebuilt
  binaries (no rebuild on `pnpm install`), and Electron-side tests run on Electron's own Node
  (`scripts/electron-node.ts`), so the addons are tested under the same runtime as they ship. On
  Linux, `sharp` uses the official `@img/sharp-wasm32` WebAssembly build (configured via
  `pnpm-workspace.yaml`) to avoid Electron's system-GLib symbol collision with prebuilt Linux
  `libvips`; macOS and Windows keep native `sharp`.

## Only in SG Tag

- `sharp` (thumbnail rendering) and `@parcel/watcher` (live filesystem watching).
- `@angular/cdk/scrolling`, for the virtual grid in `browser/file-grid/file-grid.ts` and
  `tags/tags-page.ts` (VideoDB also uses it).
- The classification catalog (experimental) reads the media-understanding skill's output: its
  `media_catalogue.csv` and the stored `catalogueFile` setting key keep their British spelling.

## Not yet up to the root rules

- Some state is exposed as public writable signals, and five components call `WorkerClient`
  directly. New code goes through stores; existing code changes when it is reworked anyway.

## Testing

- Renderer specs replace the worker with `src/renderer/app/testing/fake-worker-client.ts`; worker
  specs build their libraries with `src/worker/testing/`.
- `src/worker/library.spec.ts` is sensitive to load: when it fails on a busy machine, run it alone
  before concluding anything.
