# sg-desktop

Two Electron desktop apps, SG Tag and Video Tool, in one pnpm workspace. Code both apps use will
move to `packages/`; nothing has moved yet.

## Layout

| Folder            | Holds                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `apps/sg-tag`     | SG Tag: tags and retrieves local images and videos (Angular, Electron, a worker with SQLite) |
| `apps/video-tool` | Video Tool: quick ffmpeg treatments for a batch of videos (Angular, Electron)                |
| `packages/`       | Code shared by the apps (empty for now)                                                      |
| `tests/`          | Checks of the repository itself                                                              |

Each app is its former repository, moved as it was with its history: its `package.json`, scripts,
configuration, `PRODUCT.md`, `README.md` and `docs/` are in its folder.

Before editing under `apps/<name>` or `packages/<name>`, read that folder's `AGENTS.md` when it has
one, and its `README.md`. Many files have the same path in both apps (`src/main/window.ts`,
`angular.json`): check which app a path is in before editing it.

## Commands

From the root:

- `pnpm install`: the whole workspace, and the git hooks. SG Tag's postinstall rebuilds its native
  modules for Electron.
- `pnpm format:check`: the root files and `packages/` (each app checks its own).
- `pnpm test`: the repository checks, such as the files that must stay identical in both apps.

From `apps/<name>`, in Git Bash: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build`,
and `pnpm package:dir` for an unpacked build. Never run the two apps' Electron-side tests at the
same time.

## Rules

- Toolchain versions live in the `catalog` of `pnpm-workspace.yaml`; packages name them as
  `catalog:`. There is one lockfile, at the root. Never run a bare `pnpm update` and never delete
  the lockfile: either moves every package to its latest version.
- Never change an app's `name`, `productName` or `appId`: they decide its data folder and the
  identity of the installed app.
- Until a file both apps hold is shared, a change to one copy is made to the other in the same pull
  request. `tests/identical-files.spec.js` lists the files that must stay identical.
- American English everywhere: interface text, names, comments and docs. Names other programs or
  saved data rely on keep their spelling.
- Conventional Commits with the app or package as scope: `sg-tag`, `video-tool`, `ui`,
  `electron-kit`, `gallery`, or `repo` and `release`. The hooks lint and format staged files, check
  the message, and type-check and test the apps a push touches.
- A release is the commit `chore(release): <app> <version>`, tagged `<app>-v<version>` (see an app's
  `README.md`, Releasing).

The plan this repository follows is kept outside it, in the owner's T3 Code project
`video-tool-sg-tag-comparison`; ask the owner before starting its next step.
