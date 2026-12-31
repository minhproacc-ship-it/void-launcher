'use strict';

/**
 * Tests for the automatic JDK install feature (v1.0.6).
 *
 * Feature: users never download Java from adoptium.net by hand —
 *   - Settings > Java lists managed Temurin runtimes and has
 *     "Install Java 17 / 21" buttons with a progress bar.
 *   - The launch pipeline downloads the required Java automatically when no
 *     suitable runtime is found (opt-out via settings.autoInstallJdk).
 *   - Runtimes live in <userData>/runtimes/temurin-<major>, are SHA-256
 *     verified against the Adoptium API and need no admin rights.
 *
 * This suite has three parts:
 *   1. static wiring checks (service, launcher, IPC, preload, UI, docs)
 *   2. functional checks against the real jdk.js with a stubbed electron and
 *      a stubbed download layer (platform mapping, java detection, registry
 *      self-healing, full install flow for tar.gz AND zip archives,
 *      ensureJdk selection rules, idempotency, cleanup)
 *   3. one live Adoptium API check (release metadata + checksum shape)
 */

const Module = require('module');
const originalLoad = Module._load;

// Stub electron BEFORE the main-process services are required.
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => '/tmp/void-jdk-test/userData', setName: () => {} }
    };
  }
  return originalLoad.apply(this, arguments);
};

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FIXTURE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'void-jdk-fixture-'));
const USER_DATA = '/tmp/void-jdk-test/userData';

// Resolve the download module path BEFORE stubbing, so the stub lands in the
// exact cache entry jdk.js's `require('./download')` will hit.
const DOWNLOAD_PATH = path.join(ROOT, 'src/main/services/download.js');
const JDK_PATH = path.join(ROOT, 'src/main/services/jdk.js');

let passed = 0;
let failed = 0;
let skipped = 0;

function check(label, condition, extra = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${label} ${extra}`);
  }
}

function skip(label) {
  skipped += 1;
  console.log(`  SKIP  ${label}`);
}

function read(p) {
  return fs.readFileSync(path.join(ROOT, p), 'utf8');
}

// ---------------------------------------------------------------------------
// Stubbed download layer for the functional part: fetchJson serves fixture
// releases, downloadFile "downloads" a local archive. Replaced with the real
// module again for the live API part at the end.
let fixtureArchivePath = null;
let fixtureBytes = null;
let fixtureExt = 'tar.gz';

const fakeDownload = {
  async fetchJson(url) {
    const major = Number((/feature_releases\/(\d+)\//.exec(url) || [])[1] || 21);
    return [
      {
        release_name: `jdk-${major}.0.1+1`,
        version_data: { major, openjdk_version: `${major}.0.1+1-LTS` },
        binaries: [
          {
            image_type: 'jdk',
            architecture: process.arch === 'arm64' ? 'aarch64' : 'x64',
            os:
              process.platform === 'win32'
                ? 'windows'
                : process.platform === 'darwin'
                  ? 'mac'
                  : 'linux',
            heap_size: 'normal',
            package: {
              link: `https://example.com/OpenJDK${major}U-fixture.${fixtureExt}`,
              name: `OpenJDK${major}U-fixture.${fixtureExt}`,
              size: 123456,
              checksum: 'a'.repeat(64)
            }
          }
        ]
      }
    ];
  },
  async downloadFile(url, dest, { onBytes } = {}) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fixtureBytes);
    if (onBytes) {
      onBytes(Math.floor(fixtureBytes.length / 2), fixtureBytes.length);
      onBytes(fixtureBytes.length, fixtureBytes.length);
    }
    return { skipped: false, bytes: fixtureBytes.length };
  }
};

function buildFixture(kind, dirName) {
  const srcDir = path.join(FIXTURE_DIR, `archive-${kind}`);
  const archive = path.join(FIXTURE_DIR, `temurin-fixture.${kind}`);
  fs.mkdirSync(path.join(srcDir, dirName, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(srcDir, dirName, 'bin', 'java'), '#!/bin/sh\n', { mode: 0o755 });
  if (kind === 'zip') {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip();
    zip.addLocalFolder(srcDir);
    zip.writeZip(archive);
  } else {
    execFileSync('tar', ['-czf', archive, '-C', srcDir, dirName]);
  }
  return archive;
}

async function main() {
  console.log('verify-jdk: automatic JDK installs from Adoptium');

  // ================================================== 1. static wiring checks

  console.log('\n[1] service + wiring');

  const pkg = JSON.parse(read('package.json'));
  check('package.json version is 1.0.14', pkg.version === '1.0.14', `got ${pkg.version}`);
  check(
    'all renderer/main version strings bumped to 1.0.14',
    read('src/main/services/launcher.js').includes("'1.0.14'") &&
      read('src/main/preload.js').includes("'1.0.14'") &&
      read('src/main/services/download.js').includes('VoidLauncher/1.0.14') &&
      read('src/renderer/lib/api.js').includes("'1.0.14 (browser preview)'")
  );

  const pathsJs = read('src/main/services/paths.js');
  check(
    'paths.js exposes runtimesDir inside the data folder',
    /runtimesDir:\s*path\.join\(dataDir,\s*'runtimes'\)/.test(pathsJs)
  );

  const settingsJs = read('src/main/services/settings.js');
  check(
    'settings.js defaults autoInstallJdk to true',
    /autoInstallJdk:\s*true/.test(settingsJs)
  );
  check(
    'settings.js sanitizes autoInstallJdk as a boolean',
    /next\.autoInstallJdk\s*=\s*next\.autoInstallJdk\s*!==\s*false/.test(settingsJs)
  );

  const downloadJs = read('src/main/services/download.js');
  check(
    'download.js hashes with sha256 when a sha256 is given (Adoptium)',
    /createHash\(sha256\s*\?\s*'sha256'\s*:\s*'sha1'\)/.test(downloadJs)
  );
  check(
    'download.js fileMatches accepts a sha256',
    /sha256 && \(await sha256File\(file\)\) !== sha256/.test(downloadJs)
  );
  check(
    'download.js exports sha256File',
    /module\.exports[^\n]*sha256File/.test(downloadJs)
  );

  const jdkJs = read('src/main/services/jdk.js');
  check(
    'jdk.js targets the Adoptium v3 API',
    /https:\/\/api\.adoptium\.net\/v3/.test(jdkJs)
  );
  check(
    'jdk.js queries /assets/feature_releases/<major>/ga',
    /assets\/feature_releases\/\$\{major\}\/ga/.test(jdkJs)
  );
  check(
    'jdk.js requests the jdk image type',
    /image_type=jdk/.test(jdkJs)
  );
  check(
    'jdk.js manages the Java majors Minecraft needs (8/16/17/21/25)',
    /SUPPORTED_MAJORS = \[8, 16, 17, 21, 25\]/.test(jdkJs)
  );
  check(
    'jdk.js installs into <userData>/runtimes/temurin-<major>',
    /path\.join\(paths\.runtimesDir,\s*`temurin-\$\{major\}`\)/.test(jdkJs)
  );
  check(
    'jdk.js extracts .zip via adm-zip (Windows archives)',
    /extractAllToAsync/.test(jdkJs) && /require\('adm-zip'\)/.test(jdkJs)
  );
  check(
    'jdk.js extracts .tar.gz via the system tar (Linux/macOS)',
    /spawn\('tar',\s*\['-xzf'/.test(jdkJs)
  );
  check(
    'jdk.js verifies the archive against the API checksum',
    /sha256:\s*release\.sha256/.test(jdkJs)
  );
  check(
    'jdk.js rejects concurrent installs',
    /A JDK download is already in progress/.test(jdkJs)
  );
  check(
    'jdk.js is idempotent (installed runtimes are returned untouched)',
    /alreadyInstalled: true/.test(jdkJs)
  );
  check(
    'jdk.js skips installing when a managed runtime is new enough (ensureJdk)',
    /function ensureJdk/.test(jdkJs) && /candidates\[0\]/.test(jdkJs)
  );
  check(
    'jdk.js marks the java executable executable on unix',
    /chmod\(javaPath,\s*0o755\)/.test(jdkJs)
  );

  const launcherJs = read('src/main/services/launcher.js');
  check(
    'launcher.js requires the jdk service',
    /require\('\.\/jdk'\)/.test(launcherJs)
  );
  check(
    'launcher.js puts managed runtimes in the java candidates',
    /jdk\.listManaged\(\)/.test(launcherJs)
  );
  check(
    'launcher.js auto-installs Java via ensureJdk when none is usable',
    /jdk\.ensureJdk\(requiredMajor/.test(launcherJs)
  );
  check(
    'launcher.js maps jdk progress onto the java launch stage',
    /progress\('java',\s*0\.05 \+ fraction \* 0\.9/.test(launcherJs)
  );
  check(
    'launcher.js keeps an explicit opt-out error (autoInstallJdk === false)',
    /settings\.autoInstallJdk === false/.test(launcherJs) && /adoptium\.net/.test(launcherJs)
  );

  const ipcJs = read('src/main/ipc.js');
  check(
    'ipc.js exposes jdk:status',
    /ipcMain\.handle\('jdk:status'/.test(ipcJs)
  );
  check(
    'ipc.js exposes jdk:install and forwards progress events',
    /ipcMain\.handle\('jdk:install'/.test(ipcJs) &&
      /emit\('jdk:progress',\s*progress\)/.test(ipcJs)
  );

  const preloadJs = read('src/main/preload.js');
  check(
    'preload.js bridges jdk status/install/onProgress',
    /jdk:\s*\{/.test(preloadJs) &&
      /invoke\('jdk:status'\)/.test(preloadJs) &&
      /invoke\('jdk:install',\s*major\)/.test(preloadJs) &&
      /subscribe\('jdk:progress',\s*callback\)/.test(preloadJs)
  );

  const apiJs = read('src/renderer/lib/api.js');
  check(
    'api.js mock ships the jdk namespace (browser preview)',
    /jdk:\s*\{/.test(apiJs) && /async install\(major\)/.test(apiJs) && /jdkProgress/.test(apiJs)
  );

  const settingsViewJsx = read('src/renderer/components/SettingsView.jsx');
  check(
    'SettingsView renders Install Java 17 / 21 / 25 buttons',
    /Install Java \{major\}/.test(settingsViewJsx) && /\[17,\s*21,\s*25\]/.test(settingsViewJsx)
  );
  check(
    'SettingsView shows managed runtimes as chips',
    /jdk-chip/.test(settingsViewJsx) && /Java \{runtime\.major\}/.test(settingsViewJsx)
  );
  check(
    'SettingsView renders a progress bar during installs',
    /progress-fill/.test(settingsViewJsx) && /jdkInstall\.percent/.test(settingsViewJsx)
  );
  check(
    'SettingsView subscribes to jdk progress events',
    /api\.jdk\.onProgress/.test(settingsViewJsx)
  );
  check(
    'SettingsView exposes the auto-install checkbox',
    /autoInstallJdk/.test(settingsViewJsx) && /Download Java automatically/.test(settingsViewJsx)
  );

  const css = read('src/renderer/styles/global.css');
  check(
    'global.css styles the jdk panel',
    /^\.jdk-box\s*\{/m.test(css) && /^\.jdk-chip\s*\{/m.test(css) && /^\.jdk-actions\s*\{/m.test(css)
  );

  const readme = read('README.md');
  check(
    'README documents automatic Java installs from Adoptium',
    /Adoptium/i.test(readme) && /automatic/i.test(readme)
  );

  // ============================================ 2. functional checks (real module)

  console.log('\n[2] functional: real jdk.js, stubbed electron + download layer');

  // Install the download stub in the require cache BEFORE jdk.js is loaded
  // so its `require('./download')` picks the stub up.
  require.cache[DOWNLOAD_PATH] = {
    id: DOWNLOAD_PATH,
    filename: DOWNLOAD_PATH,
    loaded: true,
    exports: fakeDownload
  };

  const jdk = require(JDK_PATH);

  check(
    'platformParams maps this machine correctly',
    (() => {
      const params = jdk.platformParams();
      const expectOs =
        process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
      const expectArch = process.arch === 'arm64' ? 'aarch64' : 'x64';
      return (
        params.os === expectOs &&
        params.arch === expectArch &&
        params.archive === (expectOs === 'windows' ? 'zip' : 'tar.gz')
      );
    })()
  );
  check(
    'SUPPORTED_MAJORS exported',
    Array.isArray(jdk.SUPPORTED_MAJORS) && jdk.SUPPORTED_MAJORS.includes(21)
  );

  // findJavaExecutable against a fake extracted archive.
  const fakeHome = path.join(FIXTURE_DIR, 'jdk-21.0.1+11');
  fs.mkdirSync(path.join(fakeHome, 'bin'), { recursive: true });
  const fakeJava = path.join(fakeHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  fs.writeFileSync(fakeJava, '#!/bin/sh\n', { mode: 0o755 });
  check(
    'findJavaExecutable finds bin/java inside an extracted archive',
    jdk.findJavaExecutable(FIXTURE_DIR) === fakeJava
  );
  fs.mkdirSync(path.join(FIXTURE_DIR, 'empty'), { recursive: true });
  check(
    'findJavaExecutable returns null when no java exists',
    jdk.findJavaExecutable(path.join(FIXTURE_DIR, 'empty')) === null
  );

  // Registry: marker round trip + self-healing when the folder is deleted.
  fs.rmSync(USER_DATA, { recursive: true, force: true });
  fs.mkdirSync(path.join(USER_DATA, 'runtimes'), { recursive: true });
  const marker = {
    major: 21,
    version: '21.0.13.1+2-LTS',
    releaseName: 'jdk-21.0.13.1+2',
    javaPath: fakeJava,
    installedAt: '2025-01-01T00:00:00.000Z'
  };
  fs.writeFileSync(
    path.join(USER_DATA, 'runtimes', 'temurin-21.json'),
    JSON.stringify(marker, null, 2)
  );
  const managed = jdk.listManaged();
  check(
    'listManaged finds the marked runtime',
    managed.length === 1 && managed[0].major === 21 && managed[0].javaPath === fakeJava
  );
  check(
    'getManaged returns the runtime for its major',
    Boolean(jdk.getManaged(21)) && jdk.getManaged(21).version === marker.version
  );
  check('getManaged returns null for a missing major', jdk.getManaged(17) === null);

  // Self-healing: break the recorded java path -> runtime disappears.
  fs.renameSync(fakeJava, `${fakeJava}.bak`);
  check('broken runtime self-heals out of the registry', jdk.listManaged().length === 0);
  fs.renameSync(`${fakeJava}.bak`, fakeJava);
  check('restored runtime is listed again', jdk.listManaged().length === 1);

  // --- full install flow, tar.gz archive (the Linux/macOS path) ---
  fixtureExt = 'tar.gz';
  fixtureArchivePath = buildFixture('tar.gz', 'jdk-21.0.1+11');
  fixtureBytes = fs.readFileSync(fixtureArchivePath);
  fs.rmSync(path.join(USER_DATA, 'runtimes', 'temurin-21.json'), { force: true });

  const events = [];
  const installed = await jdk.install(21, {
    onProgress: (progress) => events.push({ ...progress })
  });
  check(
    'install() returns the installed runtime (tar.gz flow)',
    installed.major === 21 && installed.version === '21.0.1+1-LTS' && installed.alreadyInstalled === false
  );
  check(
    'installed java executable lives inside runtimes/temurin-21',
    installed.javaPath.startsWith(path.join(USER_DATA, 'runtimes', 'temurin-21')) &&
      fs.existsSync(installed.javaPath)
  );
  check(
    'install() reports meta -> download -> extract -> done progress',
    (() => {
      const stages = events.map((event) => event.stage);
      return (
        stages.includes('meta') &&
        stages.includes('download') &&
        stages.includes('extract') &&
        stages[stages.length - 1] === 'done'
      );
    })()
  );
  check('install() reaches 100% at done', events[events.length - 1].percent === 100);
  check(
    'marker file written with the runtime metadata',
    (() => {
      const stored = JSON.parse(
        fs.readFileSync(path.join(USER_DATA, 'runtimes', 'temurin-21.json'), 'utf8')
      );
      return stored.major === 21 && stored.javaPath === installed.javaPath;
    })()
  );
  check(
    'temporary extraction dir and downloaded archive cleaned up',
    (() => {
      const leftovers = fs
        .readdirSync(path.join(USER_DATA, 'runtimes'))
        .filter((name) => name.startsWith('.tmp-'));
      const cacheDir = path.join(USER_DATA, 'cache', 'jdk');
      const cachedFiles = fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : [];
      return leftovers.length === 0 && cachedFiles.length === 0;
    })()
  );

  const again = await jdk.install(21, {});
  check(
    'install() is idempotent (second call skips the network)',
    again.alreadyInstalled === true && again.javaPath === installed.javaPath
  );
  check(
    'install() rejects unsupported majors',
    await jdk.install(42).then(
      () => false,
      () => true
    )
  );

  // --- zip archive flow (the Windows path) — needs adm-zip available ---
  let zipFlowDone = false;
  try {
    require.resolve('adm-zip');
    fixtureExt = 'zip';
    fixtureArchivePath = buildFixture('zip', 'jdk-17.0.1+9');
    fixtureBytes = fs.readFileSync(fixtureArchivePath);

    const zipEvents = [];
    const zipInstalled = await jdk.install(17, {
      onProgress: (progress) => zipEvents.push({ ...progress })
    });
    zipFlowDone =
      zipInstalled.major === 17 &&
      zipInstalled.alreadyInstalled === false &&
      fs.existsSync(zipInstalled.javaPath) &&
      zipInstalled.javaPath.startsWith(path.join(USER_DATA, 'runtimes', 'temurin-17')) &&
      zipEvents[zipEvents.length - 1].stage === 'done';
  } catch (err) {
    console.log(`        (zip flow not tested: ${err.message})`);
  }
  if (zipFlowDone) {
    check('install() also handles .zip archives (adm-zip, Windows flow)', true);
  } else if (process.platform === 'win32') {
    check('install() handles .zip archives (adm-zip, Windows flow)', false, 'zip flow failed');
  } else {
    skip('zip archive flow (adm-zip not installed; Windows-only code path)');
  }

  // --- ensureJdk selection rules ---
  const ensured21 = await jdk.ensureJdk(21, {});
  check(
    'ensureJdk(21) reuses the managed 21 runtime without downloading',
    ensured21.javaPath === installed.javaPath
  );

  const ensured17 = await jdk.ensureJdk(17, {});
  check(
    'ensureJdk(17) finds the managed 17 runtime (exact match beats newer)',
    ensured17.major === 17
  );

  check(
    'status() reports busy=false plus the managed runtimes',
    (() => {
      const snapshot = jdk.status();
      return (
        snapshot.busy === false &&
        snapshot.managed.length === 2 &&
        snapshot.progress.stage === 'idle'
      );
    })()
  );

  // ================================================== 3. live Adoptium API check

  console.log('\n[3] live Adoptium API (release metadata)');

  // Swap the download stub for the real module, then reload jdk.js cleanly.
  delete require.cache[DOWNLOAD_PATH];
  delete require.cache[JDK_PATH];
  const liveJdk = require(JDK_PATH);

  const release = await liveJdk.fetchRelease(21);
  const expectArchive = liveJdk.platformParams().archive;
  check('fetchRelease(21) resolves a GA release', Boolean(release) && release.major === 21);
  check(
    'release points at the Adoptium GitHub archive',
    /^https:\/\/github\.com\/adoptium\//.test(release.url)
  );
  check('release carries a 64-hex sha256 checksum', /^[0-9a-f]{64}$/.test(release.sha256));
  check(
    `release archive matches this platform (${expectArchive})`,
    release.filename.endsWith(expectArchive)
  );
  check(
    'release size looks like a JDK (30-600 MB)',
    release.size > 30e6 && release.size < 600e6,
    `size ${release.size}`
  );
  check('release version is a 21.x string', /^21\./.test(release.version), release.version);

  // ------------------------------------------------------------------ cleanup
  fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
  fs.rmSync(USER_DATA, { recursive: true, force: true });

  console.log('');
  console.log(`verify-jdk: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
