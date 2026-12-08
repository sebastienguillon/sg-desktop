# UI kit

`@sg/ui`: the look and the interface pieces that the apps share, so that they, and the apps after
them, stay alike. So far it holds the design tokens, `src/tokens.css`, the base and control CSS,
`src/base.css`, the icons, `src/icon` (Lucide's, under the ISC license), the splitter before a panel
the user resizes, `src/splitter`, inline confirmations, `src/confirm`, and small renderer helpers:
where the focus goes after a change, `src/focus`, durations in milliseconds, `src/duration`, file
sizes, `src/file-size`, and the desktop bridge token, `src/desktop`. The other pieces move here from
the apps one at a time.

The kit is TypeScript and CSS source with no build step. An app lists it as a devDependency,
`"@sg/ui": "workspace:*"`, maps `@sg/ui` in its `tsconfig.base.json`, and compiles the pieces it
imports with its own code. `AGENTS.md` lists the steps.

The [gallery](../../apps/gallery/README.md) shows every piece in the light and the dark scheme, and
runs the kit's specs.

## Scripts

| Script           | What it does                                       |
| ---------------- | -------------------------------------------------- |
| `pnpm lint`      | ESLint on the TypeScript, stylelint on the CSS     |
| `pnpm typecheck` | The Angular compiler checks the code and templates |

Formatting is checked from the root, `pnpm format:check`.
