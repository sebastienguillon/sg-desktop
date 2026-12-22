# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The author, first: VideoDB is a personal catalog for films and series stored in local folders. A
free, open-source (MIT) public release is planned, so other people who keep a local video
collection may use it later; no outside users exist yet.

## Product Purpose

Catalog local films and series, and find one fast. VideoDB scans the folders the user lists on
demand, proposes films, shows and episodes from file and folder names, tracks files across renames
and moves by content signature, keeps hand-entered notes, ratings and credits intact, and lets the
user search everything immediately.

Success: finding a film, episode or person takes seconds, hand-entered edits survive every later
scan and lookup, and no media file is ever modified or uploaded.

## Positioning

Four commitments define VideoDB, and future work must not trade any of them away:

- **Files are never changed.** VideoDB only reads listed folders when asked for a scan, a launch
  check or a frame grab. No file is renamed, moved, deleted or written to, and no sidecar file is
  placed beside media. The only file written outside the app's data folder is a JSON catalog export,
  to the path the user chooses in a save dialog.
- **Typed data is never replaced.** Whatever the user enters or confirms by hand (titles, years,
  credits, ratings, notes, seen state, other spellings of people) stays intact across later scans
  and TMDb lookups.
- **Nothing leaves the computer unless asked.** Network access happens only when the user asks to
  look up a film or a show (one at a time, or many at once) on The Movie Database (TMDb). Only the
  queried title, year, lookup language and matched TMDb id are sent; no file name, folder path,
  note or list of owned files leaves the computer.
- **Missing is not deleted.** Files not found by a later scan stay in the catalog marked missing. A
  scan that finds a folder on another volume, or most of its files gone, changes nothing until the
  user confirms it.

## Operating Context

- Desktop app (Electron) for Windows 10 and 11, macOS, and Linux (Debian, Ubuntu). The interface is
  rendered as a web page, with desktop conventions: macOS inset title bar, platform names for "Show
  in Finder" / "Show in Explorer", the system light or dark appearance.
- Media lives in ordinary folders (including external drives that come and go), listed as film
  folders or series folders. There is no file watcher: files are opened only when the user asks for
  a scan or a frame grab. An optional launch check lists film folders by name, size and date without
  opening any file.
- `ffprobe` and `ffmpeg` are optional separate programs, found in `VIDEO_DB_FFMPEG_DIR`, bundled
  `resources/bin/`, absolute `PATH` entries, or the usual macOS and Linux install folders. Without
  them, everything works except running times, picture sizes and on-demand frame grabs.
- TMDb lookups use the user's own free TMDb API key or read access token, checked with TMDb when
  saved and stored encrypted by the operating system (DPAPI, Keychain or the secret service) in
  `lookup-key`, outside `catalog.db`, its backups and exports. Where OS encryption is unavailable,
  the key stays in memory for the session only. Lookups run from the worker through Electron's `net`
  stack, following the system proxy; the renderer's CSP forbids direct web requests.
- The data folder (`%APPDATA%\VideoDB` on Windows, `~/Library/Application Support/VideoDB` on macOS,
  `~/.config/VideoDB` on Linux) holds `catalog.db` (SQLite with FTS5), `backups/` (daily copies,
  seven latest kept, plus copies before schema migrations), `posters/`, `frames/`, `lookup-key` and
  `window-state.json`.
- Status: alpha (2026.12.0-alpha.1), released through GitHub.

## Capabilities and Constraints

- **Films:** each film groups its files (copies, multi-part files such as `cd1`/`cd2`, extras under
  `Featurettes`, `Extras` or `Sample`). Scans propose films from file and folder names (marked with
  a dot until confirmed), recognize person folders without turning them into credits, and let the
  user edit title, year, original and other titles, directors, up to ten cast members with
  characters, seen state, rating and notes. Files can move between films, two films can merge, and
  removing a film leaves its files untouched.
- **Film views and search:** Details list (row per film with year, director, length and date added)
  or poster grid (remembered across launches), with the detail pane beside it; arrows navigate and
  Enter plays. Search matches titles, directors, actors, characters, file names and folders across
  case and accents, with `director:`, `actor:`, `character:`, `title:`, `year:` (including ranges),
  `rating:`, `is:` (`proposed`, `seen`, `missing`, `lookedup`, `unmatched`, `new`), `"quoted
phrases"` and `-excluded`.
- **Series:** top-level folders in a series folder become shows (person folders hold one show per
  subfolder). Episode names, seasons, multi-episode files, daily dates, samples and DVD folders are
  parsed from file and folder names, proposed until confirmed. The Series page shows seasons
  (specials first, unseasoned last), seen counts, mark-season-seen, episode editing, moving episodes
  between shows, and Enter to play the next unseen episode. Search covers show names, episode
  titles, creators, cast and file names with `title:`, `year:`, `rating:` and `is:` (`proposed`,
  `seen`, `unseen`, `missing`, `nofile`, `lookedup`, `unmatched`, `new`).
- **People:** lists every credited director, creator and actor with film and show counts, shows
  their credits beside the list, supports search (`is:director`, `is:actor`, `is:lookedup`, phrases
  and exclusions), renaming, other spellings and merging duplicate person entries.
- **TMDb lookups:** single lookup shows candidates for title and year and fills missing year,
  directors or creators, top ten cast with characters, other titles, poster and (for shows) episode
  titles and air dates while keeping hand edits. Batch lookup ("Look up") processes unlooked-up
  listed films or shows one at a time with one Stop button, auto-matching only unambiguous exact
  matches and leaving the rest under `is:unmatched` with reasons.
- **Files, folders, frames and export:** Folders page manages film and series roots with per-folder
  Scan and page-level Rescan; content signatures (size plus first and last 64 KiB) track renames and
  moves across volumes; Files page searches raw files (`is:missing`, `is:duplicate`,
  `is:unreadable`, `is:nofilm`), opens in the system player or shows in the file manager; an
  on-demand frame button captures one frame at 10% duration via `ffmpeg` into `frames/`, keyed by
  content signature; JSON export writes the full catalog (films, shows, hand edits and people's
  other spellings) to a standalone file.
- **Keyboard and zoom:** ⌘/Ctrl+, opens Settings; arrow keys move through virtualized lists; zoom
  uses ⌘/Ctrl with `+` or `=`, `-` and `0` (keypad included, on any keyboard layout), Ctrl + mouse
  wheel on Windows and Linux, or the View menu (50% to 300%, remembered across launches); ⌘/Ctrl+Q
  does not quit the app (Quit/Exit stays in the application menu without a keyboard shortcut).
- **Not built yet:** editing the credits of a show. DVD folders are listed as parts of one copy and
  disc images as one file; neither is opened to inspect contents inside.
- **TMDb terms:** this application uses TMDB and the TMDB APIs but is not endorsed, certified, or
  otherwise approved by TMDB. Settings displays that notice under TMDb's logo per TMDb's API terms
  of use, smaller than the app's own marks. TMDb asks that stored TMDb data be refreshed after six
  months and forbids commercial use without an agreement with TMDb.
- **Terminology:** _catalog_, _film_, _show_, _season_, _episode_, _person_, _credits_, _proposed_,
  _confirmed_, _lookup_, _other spellings_, _missing_, _frame_, _data folder_.
- **Architecture:** a utility-process worker owns SQLite, scanning, naming, probing, frame grabs and
  TMDb lookups, speaking directly with the renderer over a `MessagePort`. The main process owns the
  window, `app://` and `poster://` protocols, dialogs, catalog export and encrypted key storage.
- **License:** MIT, for the app's own code. The TMDb logo and name belong to TMDB and are used under
  TMDB's API terms of use, not under MIT. If installers ever bundle `ffmpeg`/`ffprobe`, releases
  must honor ffmpeg's license: an LGPL build comes with its license text and a pointer to its source;
  a GPL build (any with libx264 or libx265) must meet the GPL, which asks more.

## Brand Commitments

- Name: **VideoDB**. Tagline: "Catalog your films and series, and find one fast."
- App icon: three catalog rows on a near-black ground (`#141518`, the apps' dark window), each row a
  tile with a play mark cut out and two text lines beside it, the middle row selected on a slate
  band (`#25282e`) with its title in its tile's color. The three tiles run from coral to magenta
  through hot pink (`#ff5a56`, `#ff0088`, `#d233c3`, built in OKLCH around the apps' accent, hot
  pink `#ff0088`), with unselected titles (`#595d65`) and subtitles (`#32363d`) in cool dark slate.
  No text, since font rendering varies. `scripts/build-icons.ts` draws it (on Apple's grid with a
  drop shadow for macOS, nearly full bleed for Windows and Linux, snapped to the pixel grid at 16
  and 32 px) and writes the installer icons and `docs/brand/icon.svg` (`pnpm icons`).
- No wordmark or lockups yet.

## Evidence on Hand

- The working app and its README; no screenshots, users, testimonials or reviews yet.
- No published benchmarks exist: do not quote performance figures that have not been measured.

## Product Principles

1. **The user's files are theirs.** Read them on demand, never modify or delete them, and never let
   an offline drive or missing path erase catalog work.
2. **Hand edits win.** What the user typed or confirmed stays; later scans and lookups only fill in
   what is missing or wait for confirmation.
3. **Private by default.** Nothing leaves the computer unless the user asks for a TMDb lookup, and
   even then only the queried title, year, lookup language and matched id go out.
4. **Find anything fast.** Search across films, shows, episodes, people and files stays immediate,
   tolerant of case and accents, and usable from the keyboard.
5. **Built for one, careful for all.** Decisions serve the author's own collection first, while
   staying portable, predictable and safe on every platform.
