'use strict';

/**
 * Regression tests for the Windows installer + self-update feature.
 *
 * Feature: the launcher ships as an NSIS installer (VoidLauncher-Setup-x.y.z.exe)
 * and updates itself from GitHub Releases of minhproacc-ship-it/void-launcher.
 *   - electron-builder publishes to GitHub (publish config in electron-builder.yml,
 *     embedded as app-update.yml inside the packaged app).
 *   - src/main/services/updater.js wraps electron-updater: checks on start,
 *     re-checks every 4 h, and since v1.0.7 waits for the user's choice —
 *     the update card shows the changelog with Update now / Remind me later
 *     before anything downloads; installs on quit or on demand (Restart now).
 *   - The renderer shows a persistent update banner while downloading / ready.
 *   - A GitHub Actions workflow builds the installer on windows runners and
 *     publishes the release (exe + latest.yml + blockmap).
 *
 * Static checks only (no Electron, no network needed):
 *   1. dependency + builder config
 *   2. main-process updater service + wiring
 *   3. preload bridge + renderer UI + mock backend
 *   4. release workflow
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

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

function read(p) {
  return fs.readFileSync(path.join(ROOT, p), 'utf8');
}

console.log('verify-updater: Windows installer + auto-update from GitHub');

// --- 1. Dependency + electron-builder publish config --------------------------

const pkg = JSON.parse(read('package.json'));
check(
  'package.json declares electron-updater as a runtime dependency',
  Boolean(pkg.dependencies && pkg.dependencies['electron-updater']),
  '- dependencies.electron-updater missing'
);

const lock = JSON.parse(read('package-lock.json'));
check(
  'package-lock.json contains electron-updater',
  Boolean(lock.packages && lock.packages['node_modules/electron-updater']),
  '- not in lockfile yet (run npm install)'
);

const builderYml = read('electron-builder.yml');
check(
  'electron-builder.yml publishes to the GitHub provider',
  /^\s*provider:\s*github\s*$/m.test(builderYml),
  '- publish.provider missing'
);
check(
  'electron-builder.yml publish.owner is minhproacc-ship-it',
  /^\s*owner:\s*minhproacc-ship-it\s*$/m.test(builderYml)
);
check(
  'electron-builder.yml publish.repo is void-launcher',
  /^\s*repo:\s*void-launcher\s*$/m.test(builderYml)
);
check(
  'electron-builder.yml still builds the NSIS Windows target',
  /^\s*-\s+nsis\s*$/m.test(builderYml)
);

// --- 2. Main-process updater service + wiring ---------------------------------

const updaterJs = read('src/main/services/updater.js');
check(
  'updater.js requires electron-updater',
  /require\('electron-updater'\)/.test(updaterJs)
);
check(
  'updater.js keeps downloads opt-in (the update card decides)',
  /autoUpdater\.autoDownload\s*=\s*false/.test(updaterJs)
);
check(
  'updater.js installs the update on quit',
  /autoUpdater\.autoInstallOnAppQuit\s*=\s*true/.test(updaterJs)
);
check(
  'updater.js pushes statuses to the update:status channel',
  /update:status/.test(updaterJs)
);
check(
  'updater.js surfaces update-downloaded as the "ready" status',
  /'update-downloaded'/.test(updaterJs) && /status:\s*'ready'/.test(updaterJs)
);
check(
  'updater.js swallows check errors (offline launches stay quiet)',
  /checkForUpdates\(\)\.catch/.test(updaterJs)
);
check(
  'updater.js re-checks on an interval',
  /setInterval\(check/.test(updaterJs)
);
check(
  'updater.js implements the Update now / Remind me later flow (v1.0.7)',
  /async function download\(\)/.test(updaterJs) && /async function snooze\(/.test(updaterJs)
);
check(
  'updater.js parses release notes for the changelog card',
  /require\('\.\/update-info'\)/.test(updaterJs)
);

const indexJs = read('src/main/index.js');
check(
  'index.js starts the updater only in packaged builds (dev has no app-update.yml)',
  /app\.isPackaged\)\s*updater\.start\(\)/.test(indexJs)
);
check(
  'index.js requires the updater service',
  /require\('\.\/services\/updater'\)/.test(indexJs)
);

const ipcJs = read('src/main/ipc.js');
check(
  'ipc.js binds the updater to the window (status pushes)',
  /updater\.bind\(getWindow\)/.test(ipcJs)
);
check(
  'ipc.js exposes update:check',
  /ipcMain\.handle\('update:check'/.test(ipcJs)
);
check(
  'ipc.js exposes update:install (Restart now)',
  /ipcMain\.handle\('update:install'/.test(ipcJs)
);
check(
  'ipc.js exposes update:status (catch-up for late-rendered windows)',
  /ipcMain\.handle\('update:status'/.test(ipcJs)
);

// --- 3. Preload bridge + renderer UI + mock backend ---------------------------

const preloadJs = read('src/main/preload.js');
check(
  'preload.js bridges updates.check/install/status/onStatus',
  /updates:\s*\{/.test(preloadJs) &&
    /check:\s*\(\)\s*=>\s*invoke\('update:check'\)/.test(preloadJs) &&
    /install:\s*\(\)\s*=>\s*invoke\('update:install'\)/.test(preloadJs) &&
    /status:\s*\(\)\s*=>\s*invoke\('update:status'\)/.test(preloadJs) &&
    /onStatus:\s*\(callback\)\s*=>\s*subscribe\('update:status',\s*callback\)/.test(preloadJs)
);

const apiJs = read('src/renderer/lib/api.js');
check(
  'api.js mock provides the updates namespace (browser preview)',
  /updates:\s*\{/.test(apiJs) && /async check\(\)/.test(apiJs) && /onStatus\(/.test(apiJs)
);

const appJsx = read('src/renderer/App.jsx');
check(
  'App.jsx renders the UpdateBar',
  /<UpdateBar\s+state=\{update\}\s+onInstall=\{handleInstallUpdate\}\s*\/>/.test(appJsx)
);
check(
  'App.jsx subscribes to update statuses',
  /api\.updates\.onStatus/.test(appJsx)
);
check(
  'App.jsx catches up on a status pushed before mount',
  /api\.updates\.status\(\)/.test(appJsx)
);
check(
  'App.jsx installs the update through the bridge',
  /api\.updates\.install\(\)/.test(appJsx)
);

const updateBarJsx = read('src/renderer/components/UpdateBar.jsx');
check(
  'UpdateBar.jsx renders a Restart now button',
  /Restart now/.test(updateBarJsx)
);
check(
  'UpdateBar.jsx stays hidden unless downloading or ready',
  /status !== 'downloading' && state\.status !== 'ready'/.test(updateBarJsx)
);

const updateBarCss = read('src/renderer/styles/update-bar.css');
check(
  'update-bar.css styles the banner (persistent bottom-center)',
  /^\.update-bar\s*\{/m.test(updateBarCss) && /^\.update-bar-ready\s+\.icon/m.test(updateBarCss)
);

const mainJsx = read('src/renderer/main.jsx');
check(
  'main.jsx imports update-bar.css alongside global.css',
  /import '\.\/styles\/update-bar\.css';/.test(mainJsx)
);

// --- 4. Release workflow ------------------------------------------------------

const workflowPath = path.join(ROOT, '.github', 'workflows', 'build-release.yml');
check(
  '.github/workflows/build-release.yml exists',
  fs.existsSync(workflowPath)
);
if (fs.existsSync(workflowPath)) {
  const workflow = read('.github/workflows/build-release.yml');
  check(
    'workflow runs on windows runners',
    /runs-on:\s*windows-latest/.test(workflow)
  );
  check(
    'workflow has contents: write (create releases)',
    /contents:\s*write/.test(workflow)
  );
  check(
    'workflow builds the NSIS target',
    /electron-builder --win nsis/.test(workflow)
  );
  check(
    'workflow publishes with --publish always',
    /--publish always/.test(workflow)
  );
  check(
    'workflow installs dependencies (npm install)',
    /npm install/.test(workflow)
  );
  check(
    'workflow un-drafts the release (electron-builder drafts by default)',
    /--draft=false/.test(workflow)
  );
}

// --- Summary -------------------------------------------------------------------

console.log('');
console.log(`verify-updater: ${passed} passed, ${failed} failed, ${0} skipped`);
process.exit(failed === 0 ? 0 : 1);
