'use strict';

/**
 * Regression tests for the v1.0.3 launcher app icon.
 *
 * Feature: the launcher uses resources/icon.png as its application icon.
 *   - BrowserWindow icon in dev AND packaged builds (single relative path:
 *     resources/icon.png is packed into the asar by electron-builder).
 *   - electron-builder picks it up as the app icon for every platform
 *     (auto .ico on Windows, .icns on macOS, AppImage/desktop icon on Linux)
 *     via buildResources: resources.
 *   - Every hardcoded version string is kept in sync at 1.0.3.
 *
 * These tests are static + filesystem checks only (no Electron needed):
 *   1. resources/icon.png is a valid square PNG >= 256x256
 *   2. src/main/index.js wires the icon into the BrowserWindow options
 *   3. electron-builder.yml configures buildResources + ships the icon
 *   4. version strings agree across package.json, main, preload, renderer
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

console.log('verify-icon: launcher application icon');

// --- 1. The icon file itself -------------------------------------------------

const iconPath = path.join(ROOT, 'resources', 'icon.png');
check('resources/icon.png exists', fs.existsSync(iconPath));

let iconOk = false;
let iconInfo = '';
if (fs.existsSync(iconPath)) {
  const buf = fs.readFileSync(iconPath);
  const isPng =
    buf.length > 24 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  iconInfo = `${width}x${height}, ${buf.length} bytes`;
  iconOk = isPng && width === height && width >= 256 && height >= 256;
  check(
    'icon is a valid square PNG >= 256x256 (ico/icns conversion requirement)',
    iconOk,
    `- got ${iconInfo}`
  );
}

// --- 2. BrowserWindow wiring (src/main/index.js) ------------------------------

const indexJs = read('src/main/index.js');
check(
  "index.js resolves the icon via path.join(__dirname, '..', '..', 'resources', 'icon.png')",
  /path\.join\(\s*__dirname\s*,\s*'\.\. '\s*,\s*'\.\. '\s*,\s*'resources'\s*,\s*'icon\.png'\s*\)/.test(
    indexJs
  )
);
check(
  'index.js guards with fs.existsSync (falls back to the default icon)',
  /fs\.existsSync\(iconPath\)/.test(indexJs)
);
check(
  'index.js passes icon: resolveIconPath() to the BrowserWindow options',
  /icon:\s*resolveIconPath\(\)/.test(indexJs)
);

// The same relative path must resolve from src/main to the real file:
// dev -> <project>/resources/icon.png, packaged -> <app.asar>/resources/icon.png.
const simulatedMainDir = path.join(ROOT, 'src', 'main');
const resolvedIcon = path.join(simulatedMainDir, '..', '..', 'resources', 'icon.png');
check(
  "path.join(src/main, '..', '..', 'resources/icon.png') points at the real file",
  resolvedIcon === iconPath && fs.existsSync(resolvedIcon),
  `- resolved to ${resolvedIcon}`
);

// --- 3. electron-builder configuration ---------------------------------------

const builderYml = read('electron-builder.yml');
check(
  'electron-builder.yml sets buildResources: resources (app icon source)',
  /^\s*buildResources:\s*resources\s*$/m.test(builderYml)
);
check(
  'electron-builder.yml ships resources/icon.png inside the app (files list)',
  /^\s*-\s+resources\/icon\.png\s*$/m.test(builderYml)
);

// --- 4. Version consistency (v1.0.3) ------------------------------------------

const pkg = JSON.parse(read('package.json'));
const version = pkg.version;
check(
  'package.json version is a semver string',
  /^\d+\.\d+\.\d+$/.test(String(version)),
  `- got ${version}`
);

const launcherJs = read('src/main/services/launcher.js');
check(
  'launcher.js LAUNCHER_VERSION matches package.json',
  new RegExp(`LAUNCHER_VERSION\\s*=\\s*'${version}'`).test(launcherJs)
);

const preloadJs = read('src/main/preload.js');
check(
  'preload.js LAUNCHER_VERSION matches package.json (exposed to the renderer)',
  new RegExp(`LAUNCHER_VERSION\\s*=\\s*'${version}'`).test(preloadJs)
);

const downloadJs = read('src/main/services/download.js');
check(
  'download.js User-Agent is VoidLauncher/<version>',
  new RegExp(`VoidLauncher/${version} \\(github\\.com/`).test(downloadJs)
);

const apiJs = read('src/renderer/lib/api.js');
check(
  'api.js browser-preview version matches package.json',
  new RegExp(`version: '${version} \\(browser preview\\)'`).test(apiJs)
);

const sidebarJsx = read('src/renderer/components/Sidebar.jsx');
check(
  'Sidebar.jsx renders v{api.version} (no hardcoded version left)',
  /v\{api\.version\}/.test(sidebarJsx) && !/v\d+\.\d+\.\d+/.test(sidebarJsx)
);

const lock = JSON.parse(read('package-lock.json'));
check(
  'package-lock.json root version matches package.json',
  lock.version === version
);
check(
  'package-lock.json packages[""] version matches package.json',
  (lock.packages && lock.packages[''] && lock.packages[''].version) === version
);

// --- Summary -------------------------------------------------------------------

console.log('');
console.log(`verify-icon: ${passed} passed, ${failed} failed, ${0} skipped`);
process.exit(failed === 0 ? 0 : 1);
