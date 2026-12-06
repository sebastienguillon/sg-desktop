# Gallery

A page that shows every piece of the [UI kit](../../packages/ui/README.md), each in the light and
the dark scheme side by side, to see how a piece looks in both apps' colors and to check it after a
change. It is for development only: it is never released.

```sh
pnpm dev   # http://localhost:4319
```

Open it in a Chromium-based browser: the kit is built for Electron's Chromium, as in the apps.

## Scripts

| Script              | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `pnpm dev`          | Serves the gallery on port 4319                                     |
| `pnpm build`        | Builds it into `dist/`                                              |
| `pnpm test`         | The gallery's specs and the kit's (Vitest, jsdom)                   |
| `pnpm lint`         | ESLint on the TypeScript and templates, stylelint on the CSS        |
| `pnpm typecheck`    | Angular compiler on the code and templates, TypeScript on the specs |
| `pnpm format:check` | Prettier                                                            |
