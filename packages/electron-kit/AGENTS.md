# Electron kit (`@sg/electron-kit`)

The Electron shell, preload and shared utilities the apps share. The root `AGENTS.md` holds the
rules of every app and package; this file adds what is specific to the kit. `README.md` explains
how an app uses it.

## Entry points

Four, mirroring the process layers of an Electron app, exported as raw TypeScript source with no
build step:

- `@sg/electron-kit/shared` (`src/shared/index.ts`): no Node, no Electron. Every app layer
  (renderer, preload, main, worker) may import it.
- `@sg/electron-kit/preload` (`src/preload/index.ts`): no Node; bundles into a sandboxed CommonJS
  preload script. Only an app's preload layer may import it.
- `@sg/electron-kit/node` (`src/node/index.ts`): Node (`node:` specifiers), no Electron, no native
  addons. Main processes, workers and Node scripts may import it.
- `@sg/electron-kit/main` (`src/main/index.ts`): Node (`node:` specifiers) and Electron main-process
  APIs. Only an app's main layer may import it.

An app imports one of these four entry points, never an internal file under `src/`.

## Rules

- `src/shared/log.ts` is the only file allowed to call `console` (`no-console: 'off'`).
- Never import from an app (`apps/*`, `@shared/*`) or from `@sg/ui`. An app passes its product
  values, allowlists and callbacks as arguments.
- Specs must pass under plain Node (`pnpm test`) and under an app's Electron Node
  (`scripts/electron-node.ts`), and must never require `ffmpeg` or native addons.
- `devDependencies` only in consuming apps (`"@sg/electron-kit": "workspace:*"`): every
  `dependencies` entry stays out of the bundles and is packed into the app.

## Adding a piece

1. A piece moves to a package when at least two apps hold it today. Start from the best copy, and
   keep what the others do that it lacks.
2. Place the piece and its spec in the narrowest layer it needs (`src/shared/`, `src/preload/`,
   `src/node/`, or `src/main/`), and export it from that layer's `index.ts`.
3. Wire every app that holds a copy, one at a time: SG Tag, then Video Tool, then VideoDB:
   - `"@sg/electron-kit": "workspace:*"` in `devDependencies`.
   - The four `@sg/electron-kit/*` `paths` entries in `tsconfig.base.json`.
4. Delete every app's own copy in the same pull request, and run each app's check command.

## Commands

From this folder: `pnpm lint`, `pnpm typecheck`, and `pnpm test`. The root `pnpm format:check`
checks formatting.
