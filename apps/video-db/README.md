<img src="docs/brand/icon.svg" width="64" height="64" alt="">

# VideoDB

Catalog your films and series, and find one fast. Windows, macOS and Linux.

VideoDB is a desktop app for a personal collection of video files. You list the folders that hold
them; the app lists the files, recognizes them again after they are renamed or moved, and lets you
search them. It never changes a file, and it opens one only when you ask for a scan or a frame.

**Status: early development.** Five steps of the first version are built: the shell with folders,
scans and files; films with their directors, cast and characters, entered by hand; looking a film up
on TMDb, with its poster; series, with their seasons and episodes, read from the names of their
files; and looking a show up on TMDb, which titles its episodes. Films and shows can be looked up
many at once.

## Features

### Films

- **A film is an entry with files attached.** Its copies (another rip, another cut), the parts of a
  copy split over several files, and its extras (trailers, samples, interviews) are files of one
  film.
- **Proposed from names.** After a scan, a film is proposed for each new file, from its name and its
  folder: `[Vance, Martin - 1988] Morning Fog`, `1984 - Red Valley`,
  `Les Nuits d'argent - 1964 - Henri Delacroix`, `Shadow Bridge (1999)`, and release names such as
  `Glass.City.1986.Final.Cut.1080p.BluRay.x265-GROUP`. Files with the same title and year, or the
  same content, become copies of one film; `cd1` and `cd2` its parts; what lies in `Featurettes`,
  `Extras` or `Sample` its extras. A proposal is a guess, marked with a dot until you confirm or
  correct it. A folder named after a person (`Vance, Martin`) is not taken for a credit.
- **Edited by hand.** Title, year, original and other titles, directors, a cast of up to ten with
  the character each plays, seen, a rating, a note. What you type is never replaced by a later scan.
  Files can be moved to another film, two films made one, a film removed (its files stay).
- **Looked up on TMDb, when you ask.** The lookup of a film shows the films that
  [The Movie Database](https://www.themoviedb.org) proposes for its title and year; the one you pick
  gives the film its year, who directed it, the first ten of its cast with their characters, its
  other titles and its poster. What you typed stays. The film keeps its name unless TMDb spells the
  same name better, or you ask to rename it. See [Lookups](#lookups) for what is sent.
- **Many films at once.** Look up, at the top of the Films page, looks up the films shown that were
  never looked up, one after the other, with one Stop for all. A film is given what TMDb knows of it
  when TMDb has exactly one film by exactly its title (as TMDb gives it, or as it was made) in
  exactly its year; it keeps its dot until you confirm it, so `is:lookedup is:proposed` lists what
  was matched for you to check. The others, and the films without a year, which are not sent, are
  left to look up by hand: `is:unmatched` lists them, and each says why. Once one is looked up, the
  next one in the list is selected.
- **Two views.** Details, a film per row with its year, director, length and date added; or a grid
  of posters, for the films that were looked up. The buttons at the top right switch between them,
  and the app opens in the one chosen last. Either way, the film selected is shown beside it, the
  arrows move, Enter plays it.
- **Search.** Words are looked for in titles, directors, actors, characters and the names and
  folders of files, whatever the case and accents. `director:vance`, `actor:bennett`,
  `character:arthur`, `title:`, `year:1988`, `year:1980-1989`, `rating:4`, `is:proposed`, `is:seen`,
  `is:missing`, `is:lookedup`, `is:unmatched`, `is:new`, `"quoted phrases"`, `-excluded`. Films
  named as typed come first.
- **Rescan.** The Rescan button of the Films page scans all the film folders one after the other,
  with one Stop for all. It then says what it found, and shows the films it made or gave a new file
  to: `is:new` finds them until a later scan finds new files.
- **Running time.** A scan reads the length and picture size of each file with `ffprobe` when
  present (see [Requirements](#requirements)). Without it everything else works.
- **Export.** The whole catalog, films and shows, with everything typed by hand, and the other
  spellings of people, can be written to a JSON file that reads without the app.

### Series

- **A show, its seasons, its episodes.** Each folder at the top of a series folder is a show; a
  folder named after a person holds a show in each of its folders. An episode has its copies, as a
  film does; what lies in a show's `Extras` folders is the show's own.
- **Read from names.** `S01E02`, `1x02`, `Season 1/02 - Title`, `102` (season 1, episode 2, when the
  other names of the show agree), `Episode 12`, `2014.05.08` for shows numbered by day, season
  folders such as `Season II`, and the folder of a release for a file named by nothing. Copies of
  one episode, two episodes in one file, samples and DVD folders are recognized. A file numbered by
  nothing is an episode without a number, titled after its name.
- **Proposed until confirmed.** As for films, a show is marked with a dot until you confirm it, and
  what you type is never replaced by a later scan. Nothing is written to the series folders.
- **The Series page** lists the shows with their year, how many episodes they have, and how many you
  saw. The show selected is shown beside: its seasons (specials first, episodes without a season
  last), each with how many were seen and a button to mark it all seen; each episode with its
  number, title, length, a Play button and a Seen box. An episode opens to change its season,
  number, date, title and note, and to show its files. Enter plays the first episode not seen yet.
- **Corrections.** Rename, date, rate and confirm a show. Check episodes to mark them seen, or to
  give them to another show or to a new one named in the picker. Make an episode of a file that was
  put with another by mistake. Remove an episode or a show; its files stay.
- **Looked up on TMDb, when you ask.** The lookup of a show shows the shows TMDb proposes for its
  name and the year it began; the one you pick gives the show its year, who created it, the ten in
  most of its episodes with their characters, its other titles and its poster, and confirms it. All
  of its seasons are then read, and each episode TMDb has takes its title, and the day it was first
  on: an episode is found by its season and number, by its number alone when TMDb has the show in
  one season, or by its day for a show numbered by day. One without a season that none of these
  finds, as one numbered through all the seasons (`084 - The Umbrella`), is found by its title when
  TMDb has exactly one episode by that title. Found by its number alone or by its title, an episode
  takes the season and number TMDb gives it: `084` becomes S06E01. A title you typed stays, and one
  read from a file name still finds the episode. The show says how many of its episodes were found,
  and marks the others "Not on TMDb", to check their season and number.
- **Many shows at once.** Look up, at the top of the Series page, looks up the shows listed that
  were never looked up, as for films. A show is given what TMDb knows of it, and its episodes their
  titles, when TMDb has exactly one show by exactly its name, begun in its year when it has one; it
  keeps its dot until you confirm it. A show without a year is sent by its name alone, and the first
  three pages of what TMDb finds are read, so that a second show by the same name (The Mailroom of
  2003 and of 2007) is seen: such a show is left to look up by hand, with the others TMDb has no
  sure match for. `is:unmatched` lists them, and each says why.
- **Search.** Words in the names of shows, the titles of episodes, who created a show and who is in
  it, and the names of files; a show found by an episode says which. `title:`, `year:`, `rating:`,
  `is:proposed`, `is:seen` (all of it seen), `is:unseen`, `is:missing`, `is:nofile`, `is:lookedup`,
  `is:unmatched`, `is:new`.
- **Rescan.** The Rescan button of the Series page scans all the series folders; `is:new` then finds
  the shows it made or gave a new file to.

### People

- **The People page** lists everyone credited in a film or a show: who directed it, created it, or
  plays in it, with how many films they directed, how many they are in, and how many shows. The
  person selected is shown beside, with each film and show they are credited in; one opens it on its
  own page.
- **Search.** Words in names, whatever the case and accents, other spellings included. `is:director`
  (directed a film or created a show), `is:actor`, `is:lookedup` (credited by a lookup), `"quoted
phrases"`, `-excluded`.
- **Rename** a person, or give them **other spellings**, one per line: `director:oliver` then finds
  the films of Martin Vance, a credit typed under another spelling goes to the same person, and so
  does a lookup that names them so. A new name that was one of the other spellings takes the place
  of the old one, which becomes another spelling.
- **Same person as another.** Two entries for one person (`Martin Vance`, `M. Vance`) are made one:
  the person picked keeps their name, and gets the credits of the other, whose name becomes one of
  their other spellings. A film that credited both keeps one credit. When both were known to TMDb,
  later lookups that name either go to the person kept.

### Files and folders

- **Folders.** You list folders on the Folders page, as folders of films or of series. Nothing
  outside them is ever read. A film is proposed for each file below a film folder, a show for each
  folder at the top of a series folder.
- **Scan on demand.** Files are opened only by a scan: of one folder, with its Scan button, or of
  all the folders of films or of series, with the Rescan of their page. There is no file watcher.
- **Changes at launch.** When the app opens, it lists the film folders by name, size and date,
  without opening any file, and the Films page says what was added, moved or removed since their
  last scan, with a button to rescan. Nothing changes in the catalog until then. Series folders are
  not listed. Settings can turn this off.
- **Signature.** Each file gets a signature from its content (its size plus its first and last
  64 KiB). A file that was renamed or moved, to another drive too, is recognized by it and keeps its
  entry. On the same volume a move is recognized without opening the file.
- **Missing is not deleted.** A file that a scan no longer finds stays in the catalog, marked
  missing. A scan that finds a folder on another disk, or most of its files gone, changes nothing
  until you confirm it.
- **The Files page** lists the files as they are on disk, with the film, or the show and episode,
  each belongs to. Words in file names and folders, in any order; `"quoted phrases"`, `-excluded`
  words, `is:missing`, `is:duplicate`, `is:unreadable`, `is:nofilm`.
- **Open** a file in the system player, or show it in its folder.
- **A frame of a file.** The picture button beside a file of a film or of an episode takes one frame
  of it, a tenth of the way in, and shows it above the file; the one on the line of an episode opens
  it with a frame of the copy that Play plays. It is taken with `ffmpeg` (optional, see
  [Requirements](#requirements)) and only when you ask: nothing is read of a file before. Frames are
  kept in the app's data, never beside the files, and are named after the content of their file: a
  file renamed or moved keeps its frame, and copies of one file share it.
- **Backups.** The catalog is copied once a day when the app starts, and before any change of its
  format. The seven latest daily copies are kept.

Not built yet: editing the credits of a show. DVD folders are listed as the parts of one copy, and
disc images as one file; neither is opened to find the film or the episodes inside.

## Lookups

Looking films and shows up is the only thing the app does on the internet, and it does it only when
you ask: for one film or show, with the button beside it, or for the films shown or the shows
listed, with Look up on the Films or the Series page.

- **What is sent.** For one film or show, the title and the year in the two fields of the lookup
  dialog; for the films shown, the title and the year of each, one film at a time, with a pause
  between two; for the shows listed, the name of each, and its year when it has one, likewise. With
  them, the language of lookups: English, unless chosen otherwise in Settings, whatever the language
  of the system. Then, for the film or show picked or matched, the id TMDb gave it, to read its
  credits and download its poster; for a show, to read all of its seasons too, whichever you have,
  so that what is asked says nothing of them. Nothing else of the catalog leaves the computer: no
  file name, no folder, no episode, no note, no list of what you own. A film without a year is never
  sent by a lookup of many.
- **Your own key.** Lookups need a TMDb API key (or read access token), free with a TMDb account.
  You give it once in Settings. It is checked with TMDb, then saved encrypted by the system (DPAPI,
  Keychain, the secret service) in a file of its own, `lookup-key`: not in the catalog, so not in
  its copies or exports. The window never gets it back. Where the system cannot encrypt, the key is
  kept until the app closes and not saved.
- **Who does the asking.** The worker, with Electron's network stack, so the proxy of the system is
  used. The window itself cannot reach any website: its content security policy forbids it. Posters
  are shown from the `posters/` folder of the app's data.
- **TMDb's terms.** This application uses TMDB and the TMDB APIs but is not endorsed, certified, or
  otherwise approved by TMDB. Settings shows that notice under TMDb's logo, as its
  [terms](https://www.themoviedb.org/api-terms-of-use) ask, smaller than the app's own marks. TMDb
  asks that what is kept from it be refreshed after six months: look it up again. Its terms also
  forbid commercial use without an agreement with TMDb.

## Requirements

- Node.js 24 (see the repository's `.nvmrc`) and pnpm 12, for development. The exact pnpm version is
  pinned in `package.json` (`packageManager`); pnpm switches to it by itself.
- `ffprobe` and `ffmpeg` (optional): used to read running times and picture sizes during scans, and
  to capture a frame on demand. Everything else works without them. VideoDB looks for them in order:
  1. in the folder named by `VIDEO_DB_FFMPEG_DIR`, when set;
  2. in the packaged app's `resources/bin/` (see [resources/bin](resources/bin/README.md));
  3. in absolute entries on the `PATH`;
  4. on macOS and Linux, in `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin` and `/snap/bin`.

## Development

With Node.js 24 and pnpm 12 installed, run `pnpm install` once from the repository root, then run
commands from `apps/video-db/`:

```sh
pnpm install   # from the repository root: installs every app and the git hooks
pnpm dev       # the app, with live reload
```

`pnpm dev` starts the Angular dev server on port 4320 and Electron, using `.dev-data/` as its data
folder so development never touches your real catalog. Edits to the interface (`src/renderer`)
reload live; edits to the Electron or worker side (`src/main`, `src/preload`, `src/worker`) rebuild
and restart the app.

To build an unpacked app or installer for the operating system you are on:

```sh
pnpm package       # installers, in release/
pnpm package:dir   # unpacked app only: quicker, to try a build
```

## Scripts

| Command                                | What it does                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm dev`                             | Angular dev server + Electron: UI edits reload live, Electron-side edits restart the app  |
| `pnpm start`                           | Production build, then run it **on your real catalog**                                    |
| `pnpm build`                           | Renderer (Angular CLI) and Electron/worker bundles (esbuild) into `dist/`                 |
| `pnpm package[:dir]`                   | Installers (or an unpacked app) in `release/`                                             |
| `pnpm icons`                           | Draws the app icon into `build/` and `docs/brand/icon.svg` (`scripts/build-icons.ts`)     |
| `pnpm test`                            | Renderer tests (`ng test`, Vitest) and Electron/worker tests (Vitest under Electron Node) |
| `pnpm test:renderer` / `test:electron` | One half of `pnpm test`                                                                   |
| `pnpm lint` / `typecheck`              | ESLint (type-aware, every layer) and stylelint / every TypeScript project                 |
| `pnpm lint:fix`                        | ESLint, applying its automatic fixes                                                      |
| `pnpm format` / `format:check`         | Prettier: rewrite files / only report them, as CI does                                    |

`pnpm dev` keeps its own data folder in `.dev-data/` and serves the UI on port 4320; quitting the
app, or Ctrl-C in the terminal, ends the session. `pnpm start` opens the installed app's real
catalog: set `VIDEO_DB_USER_DATA` to a new, empty folder first to try a production build safely.

| Environment variable      | Effect                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `VIDEO_DB_USER_DATA`      | Another data folder, for either command: `VIDEO_DB_USER_DATA=.dev-data pnpm start` |
| `VIDEO_DB_DEV_PORT`       | The port of `pnpm dev` (4320 by default)                                           |
| `VIDEO_DB_FFMPEG_DIR`     | A folder holding the `ffmpeg` and `ffprobe` to use first                           |
| `VIDEO_DB_REQUIRE_FFMPEG` | `1`: the frame tests fail without `ffmpeg`, instead of being skipped               |

Electron-side tests run on Electron's own Node runtime (`scripts/electron-node.ts`), so
`better-sqlite3` is tested under the same runtime as it ships. The frame tests
(`src/worker/probe/frame.spec.ts`) run the `ffmpeg` the app would find, and skip those cases when it
is absent unless `VIDEO_DB_REQUIRE_FFMPEG=1`. CI installs `ffmpeg` on Linux and Windows and sets
`VIDEO_DB_REQUIRE_FFMPEG=1` there.

## Architecture

```
Renderer (Angular 22)  ──MessagePort──▶  Catalog worker (Electron utility process)
  films, series, people,                   SQLite + FTS5, scans, naming, probing,
  files, folders, settings                 frames, TMDb lookups (Electron net)
        │  app://, poster://, ipc                ▲
        ▼                                        │ parent port
Main process: window, dialogs, export, key ──────┘
```

- **Catalog worker** (`src/worker`): owns the database (`better-sqlite3`, WAL, trigram FTS5) and all
  disk and network work. `naming/` parses film names (`parse-name.ts`), proposes films
  (`propose.ts`), and parses and proposes episodes (`parse-episode.ts`, `propose-episodes.ts`);
  `titles/` stores films, people and credits; `people/` handles other spellings and merges;
  `series/` manages shows, episodes and TMDb episode matching (`series-proposer.ts`,
  `match-episodes.ts`); `search/` finds files, films and shows; `probe/` runs `ffprobe` and `ffmpeg`
  for frames (`frames/`); `lookup/` talks to TMDb (`tmdb.ts`, `lookup-service.ts`) through
  Electron's `net`.
- **Main** (`src/main`): opens the hardened window, serves the renderer over `app://` (strict CSP)
  and cached posters and frames over `poster://`, handles dialogs and catalog export, stores the
  encrypted TMDb key (`lookup-key`), and restarts the worker if it crashes.
- **Preload** (`src/preload`): sandboxed, exposes the typed bridge as `window.videoDb` and forwards
  the worker `MessagePort`.
- **Renderer** (`src/renderer`): standalone components, signals, zoneless, OnPush (the Angular 22
  default), routed across Films, Series, People, Files, Folders and Settings, using `@sg/ui` tokens,
  base styles and pieces.
- **Shared contracts** (`src/shared`): typed RPC, bridge interface, domain model and product
  literals (`product.ts`). ESLint enforces that layers only meet there.

## Data

The catalog is one SQLite file, `catalog.db`, in the app data folder (`%APPDATA%\VideoDB` on
Windows, `~/Library/Application Support/VideoDB` on macOS, `~/.config/VideoDB` on Linux, unless
`VIDEO_DB_USER_DATA` names another), with its backups in `backups/` beside it. To restore a copy,
close the app and put the copy in place of `catalog.db`.

- **Posters** live in `posters/`, one file per film or show, named after its id; they can be
  downloaded again and are not copied with backups.
- **Frames** live in `frames/`, named after the content signature of the file they were taken from;
  frames of files that left the catalog are deleted on startup, and any can be deleted by hand.
- **TMDb key** lives in `lookup-key`, encrypted by the OS for your account on this computer only.
- **Window state** lives in `window-state.json` (size, position and maximized state).
- **Relative paths:** indexed file paths are stored relative to their listed folder.

## Releasing

Versions follow calendar versioning, `YYYY.M.PATCH` (no zero-padding, PATCH restarts at 0 each
month), with `-alpha.N` / `-beta.N` suffixes before a stable release.

1. Set `version` in `package.json`, commit it as `chore(release): video-db <version>`.
2. Tag that commit `video-db-v<version>` (annotated) and push the branch and the tag.
3. The **Release** workflow checks the tag against `package.json`, runs CI for VideoDB, builds the
   installers on macOS, Windows and Linux, and attaches them to a **draft** GitHub release (marked
   as a pre-release for `-alpha`/`-beta` versions).
4. Review the draft on GitHub. Its notes list the pull requests merged since VideoDB's previous
   release, the other apps' included: remove those, then publish it.

To try packaging without releasing, run the **Release** workflow manually on a branch, for this app
(`gh workflow run release.yml --ref master -f app=video-db`): the installers are kept as workflow
artifacts for a week.

## Conventions

Conventional Commits with the app as scope (`fix(video-db): …`), enforced by commitlint. Git hooks
are managed by lefthook at the repository root and installed by `pnpm install`: ESLint, stylelint
and Prettier on staged files before each commit, and type checks plus tests of the apps a push
touches before each push. stylelint keeps literal colors and unknown tokens out of component CSS: a
component takes its colors from the kit's tokens, `packages/ui/src/tokens.css`, and VideoDB's own,
in `src/renderer/styles.css`. Its controls and animations are the kit's, from
`packages/ui/src/base.css`: stylelint also refuses a component selector that names a kit class, and
any `@keyframes`.

CI runs on every push to `master` and on pull requests, for the apps a change touches: workflow lint
(actionlint), format, lint and type checks, then tests (with `ffmpeg` installed on Linux and
Windows) and a build on Linux, macOS and Windows.

## License

[MIT](LICENSE), for VideoDB's own code. The TMDB logo and name are trademarks of TMDB, used in
accordance with TMDB's [API terms of use](https://www.themoviedb.org/api-terms-of-use) and not under
MIT.
