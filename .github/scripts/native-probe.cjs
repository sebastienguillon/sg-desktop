// @ts-check
// Loads an app's native modules from a packaged build, under the packaged Electron's own Node, and
// uses each once: the release workflow runs it on each OS after packaging.
//   ELECTRON_RUN_AS_NODE=1 <packaged executable> native-probe.cjs <resources folder> <module>...
// Modules are required through app.asar, as the app does; Electron reads the unpacked ones from
// app.asar.unpacked.
'use strict';

const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');

/**
 * @param {NodeJS.Require} load
 * @param {string} name
 */
async function probeModule(load, name) {
  switch (name) {
    case 'better-sqlite3': {
      const Database = load('better-sqlite3');
      const db = new Database(':memory:');
      const { version } = db.prepare('select sqlite_version() as version').get();
      db.close();
      console.log(`better-sqlite3: SQLite ${version}`);
      break;
    }
    case 'sharp': {
      const sharp = load('sharp');
      const png = await sharp({
        create: { width: 2, height: 2, channels: 3, background: '#000000' },
      })
        .png()
        .toBuffer();
      console.log(`sharp: ${png.length} bytes of PNG`);
      break;
    }
    case '@parcel/watcher': {
      const watcher = load('@parcel/watcher');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-probe-'));
      try {
        const subscription = await watcher.subscribe(dir, () => undefined);
        await subscription.unsubscribe();
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      console.log('@parcel/watcher: watched a folder');
      break;
    }
    default:
      throw new Error(`Unknown native module: ${name}`);
  }
}

async function main() {
  const [resources, ...modules] = process.argv.slice(2);
  if (!resources || modules.length === 0) {
    throw new Error('Usage: native-probe.cjs <resources folder> <module>...');
  }
  const load = createRequire(path.join(path.resolve(resources), 'app.asar', 'package.json'));
  console.log(`Electron ${process.versions.electron}, Node ${process.versions.node}`);

  for (const name of modules) {
    await probeModule(load, name);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
