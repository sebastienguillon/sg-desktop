# Electron kit

`@sg/electron-kit`: the Electron shell, preload and shared utilities the apps share. So far it
holds the scoped logger, bounded async helpers (`createLimiter`, `mapLimit`), `errorMessage`,
typed message-port RPC (`RpcClient`, `RpcServer`, `isRpcMessage`), and the renderer worker port
client (`WorkerPortClient`) (`@sg/electron-kit/shared`), worker port and disconnect forwarding
(`forwardWorkerPort`) (`@sg/electron-kit/preload`), byte-range file responses (`fileResponse`),
the `app://` protocol kit (`registerSchemes`, `appFile`, `serveApp`, `handleAppProtocol`,
`contentSecurityPolicy`, `IMMUTABLE_CACHE_HEADERS`), window chrome constants (`WINDOW_BACKGROUND`,
`TOOLBAR_HEIGHT`, `TRAFFIC_LIGHTS`, `trafficLightPosition`), zoom (`ZOOM_FACTORS`, `zoomCommand`,
`nextZoomFactor`, `zoom`, `handleZoom`), the application menu (`appMenuTemplate`, `setAppMenu`), the
hardened main window with persisted display-clamped bounds and crash/load-failure/unresponsive
recovery, session hardening, origin and trusted-sender IPC guards, process guards, the Windows
session-end guard, and utility-process worker hosting (`WorkerHost`) (`@sg/electron-kit/main`).

The kit is TypeScript source with no build step, split into three entry points matching the
process boundaries:

| Entry point                | Layer          | Restrictions              |
| -------------------------- | -------------- | ------------------------- |
| `@sg/electron-kit/shared`  | Any layer      | No Node, no Electron      |
| `@sg/electron-kit/preload` | Preload only   | No Node, CommonJS-clean   |
| `@sg/electron-kit/main`    | Main proc only | Node (`node:`) + Electron |

An app lists `"@sg/electron-kit": "workspace:*"` as a `devDependency` and maps the three entry
points in `tsconfig.base.json`, so Angular, esbuild and Vitest compile only what it imports.

## Scripts

| Script           | What it does                                                 |
| ---------------- | ------------------------------------------------------------ |
| `pnpm lint`      | ESLint with layer boundary rules                             |
| `pnpm typecheck` | TypeScript across preload, main, shared and spec projects    |
| `pnpm test`      | Vitest under plain Node (also compatible with Electron Node) |

Formatting is checked from the root, `pnpm format:check`.
