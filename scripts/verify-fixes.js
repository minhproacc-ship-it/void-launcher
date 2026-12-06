'use strict';

/**
 * Regression tests for the v1.0.1 download fix.
 *
 * Bug: stream.pipeline() (callback flavour) requires a trailing callback.
 * Calling `pipeline(src, transform, writeStream)` threw
 *   "The 'streams[stream.length - 1]' property must be of type function.
 *    Received an instance of WriteStream"
 * which crashed BOTH game launches (client jar download) and Modrinth mod
 * installs. Fixed by using the promise-based pipeline from 'stream/promises'.
 *
 * These tests exercise the real download paths against live APIs:
 *   1. downloadFile + sha1File + skip path
 *   2. downloadBatch (concurrency, exactly what assets/libraries use)
 *   3. mojang.ensureClient  <- the exact code path that broke "Launch"
 *   4. modrinth.installMod  <- the exact code path that broke "Install"
 */

// Stub the electron module before any main-process service is required.
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => '/tmp/void-verify/userData', setName: () => {} },
      shell: { openPath: () => Promise.resolve(''), openExternal: () => Promise.resolve() }
    };
  }
  return originalLoad.apply(this, arguments);
};

const fs = require('fs');
const path = require('path');

const { downloadFile, downloadBatch, sha1File, fileMatches } = require('../src/main/services/download.js');
const mojang = require('../src/main/services/mojang.js');
const modrinth = require('../src/main/services/modrinth.js');
const instances = require('../src/main/services/instances.js');

let passed = 0;
let failed = 0;

function check(label, condition, extra = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${label} ${extra}`);
  }
}

async function main() {
  fs.rmSync('/tmp/void-verify', { recursive: true, force: true });
  fs.mkdirSync('/tmp/void-verify', { recursive: true });

  // ---------------------------------------------------------- unit level
  console.log('\n[download] pipeline fix (live file)');
  const manifest = await mojang.getManifest(true);
  const vEntry = manifest.versions.find((v) => v.id === '1.20.1');
  const vJson = await mojang.getVersionJson('1.20.1');

  // Small real file with a known sha1: the asset index.
  const indexInfo = vJson.assetIndex;
  const indexFile = '/tmp/void-verify/asset-index.json';
  const r1 = await downloadFile(indexInfo.url, indexFile, {
    sha1: indexInfo.sha1,
    size: indexInfo.size
  });
  check('downloadFile completes', r1.skipped === false, JSON.stringify(r1));
  check('file exists after download', fs.existsSync(indexFile));
  check('no .part leftover', !fs.existsSync(`${indexFile}.part`));

  const r2 = await downloadFile(indexInfo.url, indexFile, {
    sha1: indexInfo.sha1,
    size: indexInfo.size
  });
  check('second call skips (cached + sha1 ok)', r2.skipped === true);

  check('sha1File matches official sha1', (await sha1File(indexFile)) === indexInfo.sha1);
  check('fileMatches accepts valid file', await fileMatches(indexFile, { sha1: indexInfo.sha1 }));
  check('fileMatches rejects wrong sha1', !(await fileMatches(indexFile, { sha1: '0'.repeat(40) })));

  // ---------------------------------------------------------- batch level
  console.log('\n[download] downloadBatch (libraries path)');
  const libs = mojang.resolveLibraries(vJson).slice(0, 6); // keep it small
  const batch = await downloadBatch(
    libs.map((lib) => ({ url: lib.url, dest: lib.path, sha1: lib.sha1, size: lib.size })),
    { concurrency: 4 }
  );
  check('batch downloads 6 files', batch.files === 6, JSON.stringify(batch));
  check('every library on disk with right sha1', await libs.reduce(async (acc, lib) => {
    const ok = await acc;
    return ok && (await sha1File(lib.path)) === lib.sha1;
  }, Promise.resolve(true)));

  // ------------------------------------------------- launch crash scenario
  console.log('\n[mojang] ensureClient (exact launch crash path)');
  const clientJar = await mojang.ensureClient(vJson, { onProgress: () => {} });
  check('client jar downloaded', fs.existsSync(clientJar), clientJar);
  check('client jar sha1 verified by downloadFile', (await sha1File(clientJar)) === vJson.downloads.client.sha1);

  // ------------------------------------------------- mod install scenario
  console.log('\n[modrinth] installMod (exact mod install crash path)');
  const instance = await instances.create({
    name: 'fabric-test',
    version: '1.20.1',
    loader: 'fabric'
  });
  const progressEvents = [];
  const result = await modrinth.installMod(
    instance.id,
    'fabric-api', // Modrinth slug works as project id
    (progress) => progressEvents.push(progress)
  );
  check('installMod returns file info', Boolean(result && /\.jar$/i.test(result.file)), JSON.stringify(result));
  const modsDir = path.join(instances.getDirectory(instance.id), 'mods');
  const jarOnDisk = fs.existsSync(path.join(modsDir, result.file));
  check('mod jar written to instance mods/', jarOnDisk, modsDir);
  check('progress events emitted', progressEvents.length >= 2);

  const listed = await instances.listMods(instance.id);
  check('listMods sees the installed jar', listed.length === 1 && listed[0].file === result.file);

  // The user's exact toast was "Error invoking remote method
  // 'modrinth:installMod': TypeErr..."; make sure no throw escapes now.
  let installError = null;
  try {
    await modrinth.installMod(instance.id, 'sodium', () => {});
  } catch (err) {
    installError = err;
  }
  check('second installMod (sodium) also succeeds', installError === null, installError && installError.message);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
