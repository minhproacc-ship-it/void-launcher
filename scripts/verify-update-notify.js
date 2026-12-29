'use strict';

/**
 * Tests for the update notification feature (v1.0.7).
 *
 * Feature: when a new version is released, the launcher shows a changelog
 * card ("what's added / changed / fixed / removed") with two choices —
 * **Update now** (background download, applies on quit / Restart now) and
 * **Remind me later** (the version is snoozed for 24 h in settings.json).
 *
 * [1] runtime unit tests — src/main/services/update-info.js is dependency
 *     free, so the changelog parser and the snooze logic run in plain Node;
 * [2] static wiring checks — updater service, settings, ipc, preload,
 *     renderer card, styles, App wiring, mock backend, release notes.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { parseReleaseNotes, isSnoozed, stripMarkdown, SNOOZE_MS } = require('../src/main/services/update-info');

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

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

console.log('verify-update-notify: update card with changelog + remind-me-later');

// --- [1] runtime: changelog parsing -------------------------------------------

console.log('\n[1] update-info.js — parseReleaseNotes / isSnoozed');

const notes = [
  'Intro text that is not a heading.',
  '',
  '- Download `VoidLauncher-Setup-1.0.7.exe`, run it, done.', // bullet before any heading -> ignored
  '',
  '### Added',
  '- Update notification card with **Update now** and **Remind me later**',
  '- Smarter instance sorting',
  '',
  '### Changed',
  '- Downloads only start after you choose *Update now*',
  '2. Numbered items work too',
  '',
  '### Fixed',
  '- Fixed a crash when [the wiki](https://example.com) was offline',
  '',
  '### Removed',
  '- Legacy log4j workaround',
  '',
  '### Migration Notes',
  '- Weird custom section lands in other'
].join('\n');

const parsed = parseReleaseNotes(notes);
check(
  'intro bullets before the first heading are ignored',
  parsed.added.length === 2,
  `got ${parsed.added.length}`
);
check(
  'added section parsed',
  deepEqual(parsed.added, [
    'Update notification card with Update now and Remind me later',
    'Smarter instance sorting'
  ]),
  JSON.stringify(parsed.added)
);
check(
  'changed section parsed (dash + numbered items)',
  deepEqual(parsed.changed, [
    'Downloads only start after you choose Update now',
    'Numbered items work too'
  ]),
  JSON.stringify(parsed.changed)
);
check(
  'fixed section parsed with link markdown stripped',
  deepEqual(parsed.fixed, ['Fixed a crash when the wiki was offline']),
  JSON.stringify(parsed.fixed)
);
check('removed section parsed', deepEqual(parsed.removed, ['Legacy log4j workaround']));
check('unknown heading falls into other', deepEqual(parsed.other, ['Weird custom section lands in other']));

const aliasParsed = parseReleaseNotes(
  '## New Features\n- One\n### Fixes\n- Two\n## Updates\n- Three\n#### Removals\n- Four'
);
check(
  'heading aliases map to the canonical sections',
  aliasParsed.added[0] === 'One' &&
    aliasParsed.fixed[0] === 'Two' &&
    aliasParsed.changed[0] === 'Three' &&
    aliasParsed.removed[0] === 'Four',
  JSON.stringify(aliasParsed)
);

check(
  'array-of-notes format (generic providers) is normalized',
  parseReleaseNotes([{ note: '### Added' }, { note: '- Item one' }]).added[0] === 'Item one'
);
check('null notes parse to all-empty sections', deepEqual(parseReleaseNotes(null), {
  added: [],
  changed: [],
  fixed: [],
  removed: [],
  other: []
}));
check(
  'old-style release notes without sections parse to empty (UI shows fallback)',
  parseReleaseNotes('Windows installer (NSIS).\n\n- Download the exe.\n- SmartScreen may warn.').added.length === 0
);
check(
  'very long items are truncated',
  parseReleaseNotes('### Added\n- ' + 'x'.repeat(300)).added[0].length === 140
);
check(
  'sections are capped at 12 items',
  parseReleaseNotes('### Added\n' + Array.from({ length: 30 }, (_, i) => `- item ${i}`).join('\n')).added
    .length === 12
);
check('stripMarkdown drops backticks and bold', stripMarkdown('`code` and **bold**') === 'code and bold');

// isSnoozed -------------------------------------------------------------------

const now = 1700000000000;
check(
  'isSnoozed: same version snoozed 1 h ago -> true',
  isSnoozed({ version: '1.0.8', at: now - 3600000 }, '1.0.8', now) === true
);
check(
  'isSnoozed: same version snoozed 25 h ago -> false (remind again)',
  isSnoozed({ version: '1.0.8', at: now - 25 * 3600000 }, '1.0.8', now) === false
);
check(
  'isSnoozed: different version -> false',
  isSnoozed({ version: '1.0.8', at: now }, '1.0.11', now) === false
);
check('isSnoozed: null / garbage snooze -> false', isSnoozed(null, '1.0.8', now) === false && isSnoozed('yes', '1.0.8', now) === false && isSnoozed({ version: '1.0.8' }, '1.0.8', now) === false);
check('isSnoozed: clock rolled back still counts as snoozed', isSnoozed({ version: '1.0.8', at: now + 5000 }, '1.0.8', now) === true);
check('SNOOZE_MS is 24 hours', SNOOZE_MS === 24 * 60 * 60 * 1000);

// --- [2] static wiring ---------------------------------------------------------

console.log('\n[2] updater service');

const updaterJs = read('src/main/services/updater.js');
check(
  'updater.js requires the pure update-info helpers',
  /require\('\.\/update-info'\)/.test(updaterJs) &&
    /parseReleaseNotes/.test(updaterJs) &&
    /isSnoozed/.test(updaterJs)
);
check(
  'updater.js turns auto-download off (the user decides now)',
  /autoUpdater\.autoDownload\s*=\s*false/.test(updaterJs)
);
check(
  'updater.js still installs on quit',
  /autoUpdater\.autoInstallOnAppQuit\s*=\s*true/.test(updaterJs)
);
check(
  'updater.js pushes the available status with the parsed notes',
  /status:\s*'available'/.test(updaterJs) && /parseReleaseNotes\(info\.releaseNotes\)/.test(updaterJs)
);
check(
  'updater.js hides the card for a snoozed version',
  /status:\s*'snoozed'/.test(updaterJs) && /isSnoozed\(snooze,\s*info\.version\)/.test(updaterJs)
);
check(
  'updater.js exposes download() for "Update now"',
  /async function download\(\)/.test(updaterJs) && /autoUpdater\.downloadUpdate\(\)/.test(updaterJs)
);
check(
  'a failed download re-opens the card with a retry hint',
  /status:\s*'available',\s*\.\.\.pending,\s*retry:\s*true/.test(updaterJs)
);
check(
  'updater.js snoozes through the settings store',
  /settings\.set\(\{\s*updateSnooze:\s*\{\s*version:\s*clean,\s*at:\s*Date\.now\(\)\s*\}\s*\}\)/.test(
    updaterJs
  )
);
check(
  'updater.js keeps Restart now (quitAndInstall) intact',
  /function quitAndInstall\(\)/.test(updaterJs) && /autoUpdater\.quitAndInstall\(\)/.test(updaterJs)
);

console.log('\n[3] settings store');

const settingsJs = read('src/main/services/settings.js');
check('settings.js defaults updateSnooze to null', /updateSnooze:\s*null/.test(settingsJs));
check(
  'settings.js sanitizes the snooze object',
  /patch\.updateSnooze/.test(settingsJs) && /version:\s*String\(patch\.updateSnooze\.version/.test(settingsJs)
);
check(
  'settings.js keeps the snooze when a patch omits it',
  /next\.updateSnooze\s*=\s*current\.updateSnooze\s*\?\?\s*null/.test(settingsJs)
);

console.log('\n[4] ipc + preload bridge');

const ipcJs = read('src/main/ipc.js');
check(
  'ipc.js exposes update:download (Update now)',
  /ipcMain\.handle\('update:download',/.test(ipcJs)
);
check(
  'ipc.js exposes update:snooze (Remind me later)',
  /ipcMain\.handle\('update:snooze',/.test(ipcJs)
);
check(
  'ipc.js keeps update:check / update:install / update:status',
  /update:check/.test(ipcJs) && /update:install/.test(ipcJs) && /update:status/.test(ipcJs)
);

const preloadJs = read('src/main/preload.js');
check(
  'preload.js bridges updates.download and updates.snooze',
  /download:\s*\(\)\s*=>\s*invoke\('update:download'\)/.test(preloadJs) &&
    /snooze:\s*\(version\)\s*=>\s*invoke\('update:snooze',\s*version\)/.test(preloadJs)
);

console.log('\n[5] renderer card + wiring');

const cardJsx = read('src/renderer/components/UpdateNotification.jsx');
check(
  'UpdateNotification.jsx only renders for status "available"',
  /state\.status !== 'available'/.test(cardJsx)
);
check('UpdateNotification.jsx offers Update now', /Update now/.test(cardJsx));
check('UpdateNotification.jsx offers Remind me later', /Remind me later/.test(cardJsx));
check(
  'UpdateNotification.jsx renders the changelog sections',
  /'Added'/.test(cardJsx) && /'Changed'/.test(cardJsx) && /'Fixed'/.test(cardJsx) && /'Removed'/.test(cardJsx)
);
check(
  'UpdateNotification.jsx falls back when the notes are empty',
  /Bug fixes and improvements\./.test(cardJsx)
);
check(
  'UpdateNotification.jsx shows a retry hint after a failed download',
  /state\.retry/.test(cardJsx)
);

const noteCss = read('src/renderer/styles/update-note.css');
check(
  'update-note.css styles the card (bottom-right, colored sections)',
  /^\.update-note\s*\{/m.test(noteCss) &&
    /^\.update-note-added\s+\.update-note-label/m.test(noteCss) &&
    /^\.update-note-removed\s+\.update-note-label/m.test(noteCss)
);

const mainJsx = read('src/renderer/main.jsx');
check('main.jsx imports update-note.css', /import '\.\/styles\/update-note\.css';/.test(mainJsx));

const appJsx = read('src/renderer/App.jsx');
check(
  'App.jsx renders the UpdateNotification card',
  /<UpdateNotification[\s\S]*onUpdate=\{handleDownloadUpdate\}[\s\S]*onSnooze=\{handleSnoozeUpdate\}/.test(
    appJsx
  )
);
check('App.jsx starts the download through the bridge', /api\.updates\.download\(\)/.test(appJsx));
check('App.jsx snoozes through the bridge', /api\.updates\.snooze\(/.test(appJsx));
check('App.jsx still renders the UpdateBar (downloading / ready)', /<UpdateBar\s+state=\{update\}/.test(appJsx));

console.log('\n[6] mock backend (browser preview)');

const apiJs = read('src/renderer/lib/api.js');
check(
  'api.js mock simulates an available update with changelog',
  /status: 'available',\s*\n\s*version: '1\.0\.11'/.test(apiJs) && /notes:\s*\{/.test(apiJs)
);
check(
  'api.js mock implements download / snooze / status / onStatus',
  /async download\(\)/.test(apiJs) && /async snooze\(version\)/.test(apiJs) && /async status\(\)/.test(apiJs) && /listeners\.updateStatus/.test(apiJs)
);

console.log('\n[7] release notes template + version bump');

const workflow = read('.github/workflows/build-release.yml');
check(
  'workflow release notes carry ### Added / ### Changed sections',
  /### Added/.test(workflow) && /### Changed/.test(workflow)
);
check(
  'workflow notes mention Update now / Remind me later (the feature itself)',
  /Update now/.test(workflow) && /Remind me later/.test(workflow)
);

const txt = read('.github/build-release.yml.txt');
check(
  '.github/build-release.yml.txt matches the workflow (remote copy for the user)',
  // The workflow was copied over verbatim — comment header included — so the
  // five header lines may appear in both files: compare the bodies only.
  txt.split('\n').slice(5).join('\n').trim() === workflow.split('\n').slice(5).join('\n').trim()
);

const pkg = JSON.parse(read('package.json'));
check('package.json version is 1.0.11', pkg.version === '1.0.11', `got ${pkg.version}`);
check(
  'all version strings bumped to 1.0.11',
  read('src/main/services/launcher.js').includes("'1.0.11'") &&
    read('src/main/preload.js').includes("'1.0.11'") &&
    read('src/main/services/download.js').includes('VoidLauncher/1.0.11') &&
    read('src/renderer/lib/api.js').includes("'1.0.11 (browser preview)'")
);

// --- summary -------------------------------------------------------------------

console.log('');
console.log(`verify-update-notify: ${passed} passed, ${failed} failed, 0 skipped`);
process.exit(failed === 0 ? 0 : 1);