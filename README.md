# sg-desktop

Desktop apps for macOS, Windows and Linux, built on Angular and Electron, and the code they share.

| App                                     | What it does                                                   |
| --------------------------------------- | -------------------------------------------------------------- |
| [SG Tag](apps/sg-tag/README.md)         | Tag and retrieve the images and videos on your computer, fast. |
| [Video Tool](apps/video-tool/README.md) | Remove, swap and trim: quick treatments for a batch of videos. |

Each app was its own repository until December 2026, and its history came along. Earlier releases
are in those repositories: [sg-tag](https://github.com/sebastienguillon/sg-tag/releases) and
[video-tool](https://github.com/sebastienguillon/video-tool/releases).

## Development

Node.js 24 (see `.nvmrc`) and pnpm 12. The exact pnpm version is pinned in `package.json`
(`packageManager`); pnpm switches to it by itself.

```sh
pnpm install   # every app, and the git hooks
```

Then work from an app's folder: its `README.md` lists its requirements and scripts. The UI kit the
apps share is in [`packages/ui`](packages/ui/README.md), and the [gallery](apps/gallery/README.md)
shows its pieces. [`DESIGN.md`](DESIGN.md) describes the look the apps share.

A pull request that changes the checks themselves (lint, format, type and test configuration, check
scripts, the git hooks, the workflows) or turns one off with a comment needs the owner's
`owner-approved` label: the Owner gate workflow fails without it.

## License

[MIT](LICENSE).
