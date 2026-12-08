# Video Tool

Quick ffmpeg treatments for a batch of videos, and downloads through yt-dlp. The root `AGENTS.md`
holds the rules of every app; this file adds what is specific to Video Tool. `README.md` explains its
features, scripts and architecture, and `PRODUCT.md` describes the product.

## Identity and data

- `name` `video-tool`, `productName` `Video Tool`, `appId` `com.sebastienguillon.videotool`. The
  bridge is `window.videoTool` (defined in `src/shared/product.ts`).
- Environment variables start with `VIDEO_TOOL_`: `VIDEO_TOOL_USER_DATA` (another data folder),
  `VIDEO_TOOL_DEV_PORT` (the `pnpm dev` port, 4318 by default), `VIDEO_TOOL_FFMPEG_DIR` (the ffmpeg
  and ffprobe to use first), `VIDEO_TOOL_DEV_SERVER_URL` (set by `scripts/dev.ts`), and for tests
  only `VIDEO_TOOL_REQUIRE_FFMPEG` and `VIDEO_TOOL_FIXTURE_FFMPEG_DIR` (see `README.md`).
- The data folder holds `settings.json` (settings and the audio list), `window-state.json`, Video
  Tool's own copy of yt-dlp in `bin/`, and `yt-dlp-work/`. `pnpm start` uses the real settings: set
  `VIDEO_TOOL_USER_DATA` to a new, empty folder first.

## Process layers

| Folder         | Runs in                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------- |
| `src/main`     | Main process: the video, download and audio lists, the queue, settings, dialogs, shell   |
| `src/preload`  | The bridge, exposed as `window.videoTool`; on macOS, the wheel events that zoom the page |
| `src/renderer` | Angular: the tools, lists, treatments and download options                               |
| `src/shared`   | The model, the bridge and its IPC channels, and the treatment rules                      |

- There is no worker: the main process runs ffprobe, ffmpeg and yt-dlp as child processes, one job
  at a time each, and sends the lists to the renderer as they change.
- The treatment rules in `src/shared` are applied by both sides: the renderer warns before a run,
  the main process refuses the same cases.
- The renderer is served over `app://`, video stills over `thumb://`, soundtracks over `track://`.

## Only in Video Tool

- No runtime npm dependencies and no native modules: ffmpeg, ffprobe and yt-dlp are separate
  programs. The Electron-side tests run on plain Node.
- Network access, each time on the user's request: the downloads yt-dlp makes, and the latest
  releases of yt-dlp (GitHub) and FFmpeg (ffmpeg.org), through Electron's `net.fetch`.
- Write `ffmpeg` in lower case for the program and FFmpeg for the project.

## Not yet up to the root rules

- Some component sheets do not start with `:host { display: … }`.

## Testing

- Renderer specs replace the bridge with `src/renderer/app/testing/fake-desktop.ts`.
- The ffmpeg integration specs (`src/main/media/*.spec.ts` that use `media/testing/fixtures.ts`, and
  `src/main/queue.spec.ts`) are skipped without ffmpeg and are sensitive to load: when one fails on
  a busy machine, run that file alone before concluding anything.
