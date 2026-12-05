# Gallery

Shows every piece of the UI kit (`packages/ui`) in the light and the dark scheme, and runs the
kit's specs. The root `AGENTS.md` holds the rules of every app; this file adds what is specific to
the gallery. `README.md` explains how to run it.

## Identity

- `name` `gallery`. Never released or packaged: no Electron, no installer, no version.
- Angular only, in a browser: `pnpm dev` serves it on port 4319. `.browserslistrc` is the apps' one
  (`tests/identical-files.spec.js`), so the kit is built for Electron's Chromium here too.

## Layout

| File                    | Holds                                                                    |
| ----------------------- | ------------------------------------------------------------------------ |
| `src/app/pieces.ts`     | Every kit piece the gallery shows: its name, its exports and its demo    |
| `src/app/app.ts`        | The page: one section per piece, a light pane beside a dark one          |
| `src/app/<piece>-demo/` | A piece's demo component: each of its variants and states, with fixtures |
| `src/app/demo.css`      | The layout the demos share: rows and captions, with no kit class name    |
| `src/styles.css`        | The page's own sheet: unlike an app window, the gallery page scrolls     |

## Rules

- Each export of `@sg/ui` is listed once in `pieces.ts`; the spec fails otherwise. A piece arrives
  with its demo, in the pull request that adds it to the kit.
- A demo uses the kit as an app does, through `@sg/ui`, and shows the piece in its real states
  rather than a description of them. It holds no logic of its own worth testing.
- The gallery's `angular.json` test `include` adds `../../../packages/ui/src/**/*.spec.ts` (relative
  to `src`), and `tsconfig.spec.json` includes the same files, so `pnpm test` and `pnpm typecheck`
  cover the kit's specs.
