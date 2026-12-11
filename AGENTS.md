# sg-desktop

Three Electron desktop apps, SG Tag, Video Tool and VideoDB, in one pnpm workspace, and the code
they share. This file holds the rules for every app and package; each folder's own `AGENTS.md` adds
what is specific to it.

## Layout

| Folder                  | Holds                                                                                                                |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `apps/sg-tag`           | SG Tag: tags and retrieves local images and videos (Angular, Electron, a worker with SQLite)                         |
| `apps/video-tool`       | Video Tool: quick ffmpeg treatments for a batch of videos (Angular, Electron)                                        |
| `apps/video-db`         | VideoDB: catalogs films and series from local folders (Angular, Electron, a worker with SQLite)                      |
| `apps/gallery`          | Shows every kit piece in both schemes and runs the kit's specs (Angular only, never released)                        |
| `packages/ui`           | `@sg/ui`, the UI kit the apps share: renderer source with no build step                                              |
| `packages/electron-kit` | `@sg/electron-kit`, the Electron shell, preload and shared utilities the apps share                                  |
| `scripts/`              | Repository scripts: `design-tokens.ts` writes `DESIGN.md`; `tooling/` shares lint configs, CI scope and hook runners |
| `tests/`                | Checks of the repository itself                                                                                      |

Each app began as its own repository: its `package.json`, scripts, configuration, `README.md`,
`PRODUCT.md` and `docs/` are in its folder.

- Before editing under `apps/<name>` or `packages/<name>`, read that folder's `AGENTS.md` and its
  `README.md`.
- `DESIGN.md` describes the look the apps share, and only the look: the rules that matter are in
  this file and in the lint rules and tests.
- Many files have the same path in more than one app (`src/main/window.ts`, `angular.json`): check
  which app a path is in before editing it. Never match apps with a `video-*` glob: it matches both
  `video-tool` and `video-db`.
- Once `packages/` holds the shared kit, never re-implement one of its pieces in an app: extend the
  kit.

## Commands

From the root:

- `pnpm install`: the whole workspace, and the git hooks. Native addons ship N-API prebuilt
  binaries, so no native rebuild runs on install.
- `pnpm format:check`: the root files and `packages/` (each app checks its own).
- `pnpm lint`: ESLint on the root scripts, hooks and tests.
- `pnpm typecheck`: TypeScript on the root scripts, hooks and tests.
- `pnpm test`: the repository checks, such as the files that must stay identical across the apps.
- `pnpm design-tokens`: rewrites `DESIGN.md`'s colors and radii from `packages/ui/src/tokens.css`.
  Run it after changing that sheet: `pnpm test` fails while they differ.

From `apps/<name>`, in Git Bash: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build`,
and `pnpm package:dir` for an unpacked build (not the gallery). From `packages/<name>`:
`pnpm lint && pnpm typecheck` (plus `pnpm test` for `@sg/electron-kit`; `@sg/ui`'s specs run in
the gallery's `pnpm test`).

- Never run two apps' Electron-side tests at the same time. When a test fails while the machine is
  busy, run that file alone before concluding anything.
- Dev ports and environment prefixes: SG Tag (`4317`, `SG_TAG_`), Video Tool (`4318`,
  `VIDEO_TOOL_`), gallery (`4319`), VideoDB (`4320`, `VIDEO_DB_`).
- Never run an app on the owner's data. `pnpm dev` uses `.dev-data/`; before `pnpm start` or a
  packaged build, set the app's `<PREFIX>_USER_DATA` to a new, empty folder.
- Never stop `electron.exe` or an app by its image name: the owner's own instance may be running.

## Angular

- Signals only: `input()`, `output()`, `model()`, `viewChild()`, `computed()`, `effect()`,
  `resource()`. No RxJS, no decorators for inputs, outputs or queries, no forms library, no
  NgModules, no explicit change-detection setting.
- `inject()` in field initializers; cleanup through `DestroyRef`; host bindings and listeners in the
  `host: {}` object.
- Files and classes carry no type suffix: `file-tile.ts` exports `FileTile`. One folder per
  component, with `.ts`, `.html`, `.css` and `.spec.ts`. Selectors are `app-…` in apps and `kit-…`
  in the kit.
- Built-in control flow only. Members only the template uses are `protected`.
- State that outlives a view lives in root-provided `*Store` classes with private signals, read-only
  exposure and intent methods. Components do not call the bridge or the worker client directly. New
  code follows this; existing code that does not is changed only when it is reworked anyway.

## Interface

- Colors only through tokens (`var(--…)`): the kit's, in `packages/ui/src/tokens.css`, then an app's
  own in its app sheet. No `::ng-deep`, no `!important`. Component CSS starts with
  `:host { display: … }`.
- Controls, toolbars and status text take the kit's classes, from `packages/ui/src/base.css`
  (`.button`, `.input`, `.hint`, `.error-text`…), never a copy in a component; a component places
  them but does not restyle them. An error under a field is `class="hint error-text"`.
- stylelint refuses a component selector that names a kit class, even in context (`.row .button`),
  and any `@keyframes`. Place a control with a class of its own (`class="input url"`, then `.url`);
  a size or a look a control lacks is a variant added to the kit, with its demo.
- Icons are the kit's: `<kit-icon name="…" />` from `@sg/ui`, sized by `font-size` and colored by
  `color`; the app's root component renders `<kit-icon-sprite />` once. An icon the sprite lacks is
  added to the kit.
- A panel the user resizes has the kit's `<kit-splitter>` before it. The panel draws its left
  border, which the splitter lies over; the app keeps the width within what the window has room
  for, and saves it once committed (dropped, or moved by a key), not on every move of a drag.
- Every `<button>` has a `type`. Icon-only buttons carry `aria-label` and `title`.
- A busy or blocked control stays focusable: `[attr.aria-disabled]` plus an early return in its
  handler. `[disabled]` is only for actions that do not apply.
- Live regions exist before their content: an always-present `role="status"` element; errors in
  `role="alert"`.
- Destructive actions confirm inline with the kit's `kitConfirm` (`Confirm`, `ConfirmQuestion`,
  `ConfirmCancel`): it sets `role="alertdialog"`, labels it by the question, focuses Cancel first,
  cancels on Escape, and returns focus to the trigger. No modal dialog for a confirmation, except
  grid-level file deletion where no inline anchor exists: that uses a native `<dialog>` with the
  same `role="alertdialog"`, Cancel-first focus, Escape cancel, and focus-return guarantees.
- Focus is never left on `<body>` after an action removes the focused element. The kit's helpers
  place it: `focusAfterRender` once the view shows the change, `keepFocusIn` only if the user has
  not moved it elsewhere meanwhile, and `focusLost` tells whether it fell back to the page.
- Tooltips are the native `title` attribute. Truncated text repeats its full value in `title`.
- Shortcuts are matched on the character typed, so they follow the keyboard layout. Digits are also
  matched by key code (`Digit0`–`Digit9`, `Numpad0`–`Numpad9`), because AZERTY types digits only
  with Shift. ⌘ on macOS, Ctrl elsewhere, never both; ⌘/Ctrl+comma opens Settings.

## Wording

- English, sentence case, no contractions, no exclamation marks, no "please".
- American spelling everywhere: interface text, names, comments and docs. Names that other programs
  or saved data rely on keep their spelling: the media-understanding skill's `media_catalogue.csv`
  and manifest format, SG Tag's stored `catalogueFile` setting key, ARIA's `aria-labelledby`,
  migrations already shipped, and search keywords people may type in British spelling
  (`is:favourite`).
- The single ellipsis character `…` ends labels that open a dialog, and in-progress text. Failures
  start with "Cannot".
- Platform nouns are resolved at run time (Finder, Explorer, Trash, Recycle Bin); "Show in folder"
  is the fallback label. The kit's `revealLabel(platform)` names the action that shows a file.

## Electron

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`. The renderer is served from
  `app://bundle/` through `@sg/electron-kit/main` (`registerSchemes`, `handleAppProtocol`,
  `serveApp`, `contentSecurityPolicy`), never `file://`, with the CSP set by the protocol handler
  and `request.signal` cancellation propagated. Navigation away from the app's own origin is
  blocked.
- One typed bridge interface in `src/shared/desktop-api.ts`, exposed as one global (named in
  `src/shared/product.ts`), which the renderer injects as `DESKTOP`, made with the kit's
  `createDesktopToken`; the kit's `ipcErrorMessage` drops the channel name Electron puts before its
  errors. Every IPC entry point checks the sender frame's origin with `@sg/electron-kit/main`
  (`isTrustedSender`, `assertTrustedSender`, `originOf`), rejects an untrusted sender with an error,
  and validates each argument at run time.
- Main windows are opened through `@sg/electron-kit/main` (`createMainWindow`, `hardenSession`,
  `installProcessGuards`, `guardSessionEnd`): sandboxed, context-isolated, navigation-locked,
  persisting window bounds clamped to display work areas, recovering from load failures, renderer
  crashes and unresponsive windows, and trimming reload/DevTools items from production menus.
- Custom-protocol URLs carry an id, never a path; a handler serves only files the app already lists.
- `window.open` is always denied; a URL opens in the browser only if it matches the allowlist of
  exact URLs or anchored URL patterns. Every permission request is denied.
- No network access unless the user asks. External programs run with an argument array, never
  through a shell, and are found only through absolute `PATH` entries.
- The only console access is `packages/electron-kit/src/shared/log.ts` (`createLogger` from
  `@sg/electron-kit/shared`). Layers (main, preload, renderer, worker) meet only in `src/shared`.
- Kits are devDependencies, never `dependencies`: every `dependencies` entry stays out of the bundles
  and is packed into the app.
- Packaged builds lock down the Electron binary with `electronFuses` (`runAsNode: false`,
  `enableNodeOptionsEnvironmentVariable: false`, `enableNodeCliInspectArguments: false`,
  `enableEmbeddedAsarIntegrityValidation: true`, `onlyLoadAppFromAsar: true`,
  `grantFileProtocolExtraPrivileges: false`, `resetAdHocDarwinSignature: true`), ship only `en-US`
  Chromium/Electron locales (`electronLanguages`), and are verified by `.github/scripts/smoke-test.js`
  through `@sg/electron-kit/main`'s `runBootSmokeTest`.

## Testing

- Renderer specs run through `ng test` (Vitest, jsdom, `TestBed`); Electron-side specs through
  Vitest.
- Renderer specs replace only the process boundary (the bridge, SG Tag's and VideoDB's worker
  clients): child components and stores are real. No shallow rendering, module mocks or snapshots.
- Drive the real DOM and assert the exact visible text. Test names are present-tense sentences
  without "should".
- New code uses a recording fake bridge with central fixtures.
- No `eslint-disable` or `stylelint-disable` comments.

## Changes

- Docs change in the same commit as the behavior: `PRODUCT.md`, `README.md`.
- Conventional Commits with the app or package as scope: `sg-tag`, `video-tool`, `video-db`, `ui`,
  `electron-kit`, `gallery`, or `repo` and `release`. One feature per pull request. The hooks lint
  and format staged files, check the message, and type-check and test the apps a push touches.
- Until a piece two or more apps have is shared, a change to one copy is made to every other copy in
  the same pull request. `tests/identical-files.spec.js` lists the files that must stay identical.
- Data from the owner's own files (paths, file and folder names, counts, sizes, tags, catalog
  contents) never goes into code, tests, docs or commit messages; examples are invented, with the
  same shape.
- The owner approves every change to the checks. A pull request that changes a lint, format, type
  or test configuration, a check or lifecycle script, the hooks, the workflows, `scripts/tooling/`,
  `pnpm-workspace.yaml`, `tests/`, `.impeccable/config.json`, `.claude/settings*.json` and
  `.claude/hooks/`, or that adds a comment or call turning a check off (`eslint-disable`,
  `@ts-expect-error`, `prettier-ignore`, `it.skip`…) or removes `// @ts-check`, fails the Owner
  gate until the owner adds the `owner-approved` label. A later push that changes check-related
  files removes `owner-approved` and requires re-approval. Agents never add that label: they say
  in the pull request what needs it.
- Toolchain versions live in the `catalog` of `pnpm-workspace.yaml`; packages name them as
  `catalog:`. There is one lockfile, at the root. Never run a bare `pnpm update` and never delete
  the lockfile: either moves every package to its latest version.
- Never move TypeScript outside Angular's supported range. An Electron major update changes all of
  these together: `.nvmrc`, `engines`, `@types/node`, the esbuild `target`, `.browserslistrc` (tied
  to Electron's Chromium) and the catalog entry. Then check that Electron's headers install, and run
  the full check command and `pnpm package:dir` for every app.
- Never change an app's `name`, `productName` or `appId`: they decide its data folder and the
  identity of the installed app.
- A release is the commit `chore(release): <app> <version>`, tagged `<app>-v<version>` (see an app's
  `README.md`, Releasing).
- Agents never push to `master`, merge a pull request, touch the `owner-approved` label or skip the
  git hooks (`--no-verify`, `git commit -n`, `LEFTHOOK=0`). In Claude Code, `.claude/settings.json`
  refuses these: its deny rules, and `.claude/hooks/guard.js` for the forms they miss.

The plan this repository follows is kept outside it, in the owner's T3 Code project
`video-tool-sg-tag-comparison`; ask the owner before starting its next step.
