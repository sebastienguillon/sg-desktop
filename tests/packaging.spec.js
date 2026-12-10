// @ts-check
// Verifies packaged app hardening (Electron fuses and locale trimming) across every Electron app,
// and unit-tests the packaged smoke-test helper functions.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  appSmokeConfig,
  buildSmokeEnv,
  validateSmokeReport,
  verifyTrimmedLocales,
} from '../.github/scripts/smoke-test.js';
import { listElectronAppNames } from '../scripts/tooling/workspace.js';

const EXPECTED_FUSES = [
  'runAsNode: false',
  'enableCookieEncryption: false',
  'enableNodeOptionsEnvironmentVariable: false',
  'enableNodeCliInspectArguments: false',
  'enableEmbeddedAsarIntegrityValidation: true',
  'onlyLoadAppFromAsar: true',
  'grantFileProtocolExtraPrivileges: false',
  'resetAdHocDarwinSignature: true',
];

for (const app of listElectronAppNames()) {
  test(`${app} configures English-only locales and hardened Electron fuses`, () => {
    const config = readFileSync(
      new URL(`../apps/${app}/electron-builder.yml`, import.meta.url),
      'utf8',
    );
    assert.match(config, /^electronLanguages:\r?\n {2}- en-US\r?$/m);
    assert.match(config, /^electronFuses:\r?$/m);
    for (const line of EXPECTED_FUSES) {
      assert.match(config, new RegExp(`^  ${line}\\r?$`, 'm'), `${app} missing fuse ${line}`);
    }
  });
}

test('buildSmokeEnv strips app and Electron overrides and sets fuse probe variables', () => {
  const env = buildSmokeEnv(
    {
      PATH: '/usr/bin',
      SG_TAG_DEV_SERVER_URL: 'http://localhost:4317',
      ELECTRON_ENABLE_LOGGING: '1',
      NODE_OPTIONS: '--max-old-space-size=4096',
    },
    'sg-tag',
    '/tmp/profile',
  );
  assert.equal(env['PATH'], '/usr/bin');
  assert.equal(env['SG_TAG_DEV_SERVER_URL'], undefined);
  assert.equal(env['ELECTRON_ENABLE_LOGGING'], undefined);
  assert.equal(env['SG_TAG_USER_DATA'], '/tmp/profile');
  assert.equal(env['SG_TAG_SMOKE_TEST'], '1');
  assert.equal(env['ELECTRON_RUN_AS_NODE'], '1');
  assert.equal(env['NODE_OPTIONS'], '--sg-smoke-invalid-node-option');
  assert.deepEqual(appSmokeConfig('video-tool'), {
    envPrefix: 'VIDEO_TOOL_',
    bridge: 'videoTool',
  });
});

test('validateSmokeReport checks renderer fields and per-app details', () => {
  const sgTag = validateSmokeReport('sg-tag', {
    ok: true,
    app: 'SG Tag',
    version: '2026.12.0',
    electron: '44.11.6',
    node: '24.14.0',
    origin: 'app://bundle',
    bridge: 'sgTag',
    rendered: true,
    details: { sqliteVersion: '3.50.0', sharpBytes: 48, watched: true },
  });
  assert.equal(sgTag.app, 'SG Tag');

  assert.throws(
    () =>
      validateSmokeReport('sg-tag', {
        ok: true,
        origin: 'app://bundle',
        bridge: 'sgTag',
        rendered: true,
        details: { sqliteVersion: '3.50.0', sharpBytes: 0, watched: true },
      }),
    /sharpBytes/,
  );

  assert.throws(
    () =>
      validateSmokeReport('video-db', {
        ok: false,
        error: 'Cannot open catalog.',
      }),
    /Cannot open catalog\./,
  );

  const videoTool = validateSmokeReport('video-tool', {
    ok: true,
    app: 'Video Tool',
    version: '2026.11.0',
    electron: '44.11.6',
    node: '24.14.0',
    origin: 'app://bundle',
    bridge: 'videoTool',
    rendered: true,
    details: { settingsLoaded: true },
  });
  assert.equal(videoTool.app, 'Video Tool');
});

test('verifyTrimmedLocales accepts English-only packages and rejects extra locales', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sg-locales-test-'));
  try {
    const winDir = path.join(dir, 'win-unpacked');
    const localesDir = path.join(winDir, 'locales');
    mkdirSync(localesDir, { recursive: true });
    writeFileSync(path.join(localesDir, 'en-US.pak'), '');
    verifyTrimmedLocales(path.join(winDir, 'SG Tag.exe'), 'win32');

    writeFileSync(path.join(localesDir, 'fr.pak'), '');
    assert.throws(() => verifyTrimmedLocales(path.join(winDir, 'SG Tag.exe'), 'win32'), /fr\.pak/);

    const appBundle = path.join(dir, 'SG Tag.app');
    const appResources = path.join(appBundle, 'Contents', 'Resources');
    const fwResources = path.join(
      appBundle,
      'Contents',
      'Frameworks',
      'Electron Framework.framework',
      'Resources',
    );
    mkdirSync(path.join(appResources, 'en.lproj'), { recursive: true });
    mkdirSync(path.join(fwResources, 'en.lproj'), { recursive: true });
    verifyTrimmedLocales(path.join(appBundle, 'Contents', 'MacOS', 'SG Tag'), 'darwin');

    mkdirSync(path.join(fwResources, 'de.lproj'), { recursive: true });
    assert.throws(
      () => verifyTrimmedLocales(path.join(appBundle, 'Contents', 'MacOS', 'SG Tag'), 'darwin'),
      /de\.lproj/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sharp uses @img/sharp-wasm32 on Linux and keeps native builds on macOS and Windows', () => {
  const workspace = readFileSync(new URL('../pnpm-workspace.yaml', import.meta.url), 'utf8');
  const lockfile = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8');
  const sgTagBuilder = readFileSync(
    new URL('../apps/sg-tag/electron-builder.yml', import.meta.url),
    'utf8',
  );

  const sharpCatalog = /^ {2}sharp:\s+'([^']+)'$/m.exec(workspace)?.[1];
  const wasmCatalog = /^ {2}'@img\/sharp-wasm32':\s+'([^']+)'$/m.exec(workspace)?.[1];
  assert.ok(sharpCatalog, 'pnpm-workspace.yaml catalog must pin sharp');
  assert.equal(wasmCatalog, sharpCatalog, '@img/sharp-wasm32 catalog range must match sharp');

  for (const pkg of [
    '@img/sharp-linux-x64',
    '@img/sharp-linux-arm64',
    '@img/sharp-libvips-linux-x64',
    '@img/sharp-libvips-linux-arm64',
  ]) {
    assert.match(
      workspace,
      new RegExp(`^ {2}'sharp>${pkg}':\\s+'-'$`, 'm'),
      `pnpm-workspace.yaml must drop ${pkg} via overrides`,
    );
    assert.doesNotMatch(
      lockfile,
      new RegExp(`^ {2}'${pkg}@`, 'm'),
      `pnpm-lock.yaml must not resolve ${pkg}`,
    );
  }

  const sharpLocked = /^ {2}sharp@([^:(]+):$/m.exec(lockfile)?.[1];
  const wasmLocked = /^ {2}'@img\/sharp-wasm32@([^']+)':$/m.exec(lockfile)?.[1];
  assert.ok(sharpLocked, 'pnpm-lock.yaml must lock sharp');
  assert.equal(wasmLocked, sharpLocked, '@img/sharp-wasm32 must lock to the same version as sharp');

  assert.match(sgTagBuilder, /^ {2}- '\*\*\/node_modules\/@img\/\*\*\/\*'$/m);
  assert.match(sgTagBuilder, /^ {4}- '!\*\*\/node_modules\/@img\/sharp-wasm32\/\*\*\/\*'$/m);
});
