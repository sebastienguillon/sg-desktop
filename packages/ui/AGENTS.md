# UI kit (`@sg/ui`)

The renderer code the apps share. The root `AGENTS.md` holds the rules of every app and package;
this file adds what is specific to the kit. `README.md` explains how an app uses it.

## Shape

- Source only, no build step: `package.json` exports `src/index.ts`, and each app compiles the kit
  with its own code.
- `src/index.ts` is the public API. An app imports `@sg/ui`, never a file inside it.
- A piece is a component, a directive, a pipe or a function, in its own folder
  (`src/<piece>/<piece>.ts`, with `.html`, `.css` and `.spec.ts` as it needs). Global CSS lives in
  sheets that an app lists first in its `angular.json` `styles`, in this order: the design tokens
  in `src/tokens.css`, each color as `light-dark(<light>, <dark>)`; then the base and the controls
  in `src/base.css` (`.button`, `.icon-button`, `.input`, `.input-group`, `.select`, `.choice`,
  `.hint`, `.error-text`, `.warning-text`, `.toolbar`, `.banner`, `.progress`, `.spin`,
  `.visually-hidden`, links and the focus ring).
- An app uses these classes as they are and never restyles them in a component's CSS: a variant
  an app needs is added to `src/base.css`, with its demo. The container places a control or a hint
  (gap, margin, width): the kit's classes have no outer margin.
- The apps' and the gallery's stylelint read the class names from this sheet, the first class of
  each selector, and refuse a component selector that names one. They also refuse `@keyframes`:
  the animations are this sheet's.
- Icons are Lucide symbols in `src/icon/icon-sprite.html`, which keeps Lucide's ISC notice. A new
  one is copied from lucide.dev with its attributes as they are, and goes in the sprite and in
  `ICON_NAMES` in `src/icon/icon.ts`, both in alphabetical order: the icon spec checks they match.
- Runs in the renderer only: no Node, no Electron, nothing from an app (`@shared/*` included). A
  piece takes what it needs through inputs, outputs or an injection token the app provides.
- The only place that may use `@angular/cdk` and `@angular/aria`.

## Naming

- Selectors start with `kit`: `kit-icon` for elements, `kitBusy` for attribute directives, and
  pipe names `kit…`.
- No type suffix: `splitter.ts` exports `Splitter`. Exported names do not repeat "Kit".
- Colors only through tokens (`var(--…)`), and only tokens that exist: stylelint refuses the others,
  as in the apps. A new color token comes with its swatch in the gallery's colors demo, and
  `tests/tokens.spec.js` checks the contrast pairs written in `tokens.css`. After changing a token,
  run `pnpm design-tokens` at the root: the root `DESIGN.md` holds a copy of the colors and radii.

## Adding a piece

1. A piece moves to a package when at least two apps hold it today. Start from the best copy, and
   keep what the others do that it lacks.
2. Write the piece and its spec here, and export it from `src/index.ts`.
3. Show it in the gallery: a demo component in `apps/gallery/src/app/` with every variant and state,
   listed with the piece's exports in `pieces.ts`. The gallery's spec fails until each export is
   listed.
4. A package the source imports is added to this `package.json` as a devDependency with `catalog:`.
   Without it, the build fails with `Could not resolve "<package>"`.
5. Wire every app that holds a copy, one at a time: SG Tag, then Video Tool, then VideoDB:
   - `"@sg/ui": "workspace:*"` in `devDependencies`. Never `dependencies`: those are left out of the
     bundles and packed into the app.
   - `"@sg/ui": ["../../packages/ui/src/index.ts"]` in `paths` in `tsconfig.base.json`, beside
     `@shared/*`. Without it, `ng test` fails with `Component '…' is not resolved`.
   - A global sheet goes in `angular.json`'s build `styles`, before the app's own sheet.
6. Delete every app's own copy in the same pull request, and run each app's check command.

## Commands

From this folder: `pnpm lint` (ESLint and stylelint) and `pnpm typecheck` (ngc checks the templates).
The root `pnpm format:check` formats the kit. Its specs run in the gallery: `pnpm test` in
`apps/gallery`.

## Testing

- The gallery's `ng test` runs every `src/**/*.spec.ts` (its `angular.json` `include`): `TestBed`
  needs an Angular application, so plain Vitest cannot run the kit's component specs.
- The root testing rules apply: real DOM, exact visible text, no shallow rendering or snapshots.
