'use strict';

/**
 * Tests for Java 25 + automatic per-instance Java selection (v1.0.8).
 *
 * Minecraft moved to a year-based version scheme with the winter 2025 drop:
 * 26.1 (and every release after it) ships on and requires Java 25, while
 * 1.20.5 – 1.21.11 stay on Java 21. The launcher therefore:
 *   - reads the requirement straight from the version JSON
 *     (`javaVersion.majorVersion` — Mojang's java-runtime-epsilon declares 25
 *     for the 26.x line), falling back to a static table for alpha/beta IDs;
 *   - picks the runtime that fits THE INSTANCE: exact major first, then the
 *     oldest runtime that is still new enough (so a 1.20.5 instance gets
 *     Java 21 even when a 25 is installed, and a 26.1 instance never starts
 *     on Java 21);
 *   - still auto-installs the missing Temurin JDK from Adoptium when no
 *     runtime satisfies the instance (opt-out in Settings unchanged).
 *
 * This suite has three parts:
 *   1. static wiring checks (launcher, Settings UI, jdk service, docs)
 *   2. functional checks of the pure selection logic against the real
 *      launcher.js (electron stubbed)
 *   3. live checks: Adoptium serves Java 25, and the latest Mojang release
 *      really declares Java 25 end to end (manifest -> version JSON ->
 *      detectJavaMajor).
 */

const Module = require('module');
const originalLoad = Module._load;

// Stub electron BEFORE the main-process services are required (paths.js
// wants app.getPath, instances.js wants shell).
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => '/tmp/void-java25-test/userData', setName: () => {} },
      shell: { openPath: () => {} }
    };
  }
  return originalLoad.apply(this, arguments);
};

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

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

function read(p) {
  return fs.readFileSync(path.join(ROOT, p), 'utf8');
}

async function main() {
  console.log('verify-java25: Java 25 + automatic per-instance Java selection');

  // ================================================== 1. static wiring checks

  console.log('\n[1] static wiring');

  const pkg = JSON.parse(read('package.json'));
  check('package.json version is 1.0.14', pkg.version === '1.0.14', `got ${pkg.version}`);

  const launcherJs = read('src/main/services/launcher.js');
  check(
    "launcher.js declares LAUNCHER_VERSION 1.0.14",
    launcherJs.includes("LAUNCHER_VERSION = '1.0.14'")
  );
  check(
    'launcher.js maps year-based IDs (26.1+) onto Java 25',
    // string-includes keeps the check byte-safe (the previous nested-regex
    // form was pushed with lost escapes and did not even parse)
    launcherJs.includes('/^\\d{2}\\./.test(id)') &&
      launcherJs.includes('return 25; // year-based scheme')
  );
  check(
    'launcher.js keeps the classic 1.x era table (8/16/17/21)',
    /compareTuples\(tuple, \[1, 20, 5\]\)/.test(launcherJs) &&
      /compareTuples\(tuple, \[1, 18\]\)/.test(launcherJs) &&
      /compareTuples\(tuple, \[1, 17\]\)/.test(launcherJs)
  );
  check(
    'launcher.js reads javaVersion.majorVersion from the version JSON',
    /function detectJavaMajor/.test(launcherJs) &&
      /vanillaJson\.javaVersion/.test(launcherJs) &&
      /declared\.majorVersion/.test(launcherJs)
  );
  check(
    'launcher.js exports detectJavaMajor + pickJavaFor + requiredJavaMajor',
    /detectJavaMajor,/.test(launcherJs) &&
      /pickJavaFor,/.test(launcherJs) &&
      /requiredJavaMajor,/.test(launcherJs)
  );
  check(
    'launcher.js findJava accepts the per-instance requirement',
    /async function findJava\(settings, requiredMajor\)/.test(launcherJs)
  );
  check(
    'launcher.js honours an explicit settings path only while it is new enough',
    /candidate === settings\.javaPath && info\.major >= required/.test(launcherJs)
  );
  check(
    'launcher.js picks the exact runtime first, then the closest fit',
    /function pickJavaFor/.test(launcherJs) &&
      /entry\.major === required/.test(launcherJs) &&
      /entry\.major < best\.major/.test(launcherJs)
  );
  check(
    'launch() wires detectJavaMajor(vanillaJson, instance.version)',
    /detectJavaMajor\(vanillaJson, instance\.version\)/.test(launcherJs)
  );
  check(
    'launch() passes the requirement to findJava',
    /findJava\(settings, requiredMajor\)/.test(launcherJs)
  );
  check(
    'launch() keeps the automatic Temurin install for missing runtimes',
    /jdk\.ensureJdk\(requiredMajor/.test(launcherJs)
  );

  const jdkJs = read('src/main/services/jdk.js');
  check(
    'jdk.js manages Java 25 alongside 8/16/17/21',
    /SUPPORTED_MAJORS = \[8, 16, 17, 21, 25\]/.test(jdkJs)
  );

  const settingsViewJsx = read('src/renderer/components/SettingsView.jsx');
  check(
    'SettingsView offers Install Java 17 / 21 / 25 buttons',
    /\[17,\s*21,\s*25\]/.test(settingsViewJsx) &&
      /Install Java \{major\}/.test(settingsViewJsx)
  );
  check(
    'SettingsView explains the 26.1+ Java 25 requirement',
    /26\.1\+ needs/.test(settingsViewJsx) && /Java 25/.test(settingsViewJsx)
  );

  const readme = read('README.md');
  check(
    'README documents Java 25 / the 26.x requirement',
    /Java 25/.test(readme) && /26\.1/.test(readme)
  );

  const settingsJs = read('src/main/services/settings.js');
  check(
    'settings.js documents the per-instance automatic selection',
    /detects the Java each instance needs/.test(settingsJs)
  );

  // ============================================ 2. functional: selection logic

  console.log('\n[2] functional: real launcher.js, electron stubbed');

  const launcher = require(path.join(ROOT, 'src/main/services/launcher.js'));

  check('launcher exports LAUNCHER_VERSION 1.0.14', launcher.LAUNCHER_VERSION === '1.0.14');

  // --- requiredJavaMajor: static table (fallback path) ---
  const staticCases = [
    // year-based scheme -> 25
    ['26.4.1', 25],
    ['26.1', 25],
    ['26.4', 25],
    ['26.4-snapshot-10', 25],
    ['26.4-rc-4', 25],
    ['26.4-pre-3', 25],
    ['26.4.1-rc-4', 25],
    ['27.1', 25], // future drop, same LTS floor until Mojang says otherwise
    // classic 1.x scheme
    ['1.21.11', 21],
    ['1.21.4', 21],
    ['1.20.6', 21],
    ['1.20.5', 21],
    ['1.20.4', 17],
    ['1.18', 17],
    ['1.18.2', 17],
    ['1.19.4', 17],
    ['1.17', 16],
    ['1.17.1', 16],
    ['1.16.5', 8],
    ['1.12.2', 8],
    ['1.8.9', 8],
    ['1.0', 8],
    // pre-classic / alpha / beta and unknown IDs -> 8
    ['b1.7.3', 8],
    ['a1.2.6', 8],
    ['c0.30', 8],
    ['rd-132211', 8],
    ['24w14a', 8], // old weekly snapshot: static fallback, JSON wins at launch
    ['25w46a', 8],
    ['', 8],
    [null, 8],
    [undefined, 8]
  ];
  for (const [input, expected] of staticCases) {
    const got = launcher.requiredJavaMajor(input);
    check(
      `requiredJavaMajor(${JSON.stringify(input)}) === ${expected}`,
      got === expected,
      `got ${got}`
    );
  }

  // --- detectJavaMajor: version JSON wins, static table as fallback ---
  const detectCases = [
    [{ javaVersion: { component: 'java-runtime-epsilon', majorVersion: 25 } }, '26.4.1', 25],
    [{ javaVersion: { component: 'java-runtime-epsilon', majorVersion: 25 } }, '26.4-snapshot-10', 25],
    [{ javaVersion: { component: 'java-runtime-delta', majorVersion: 21 } }, '1.21.4', 21],
    [{ javaVersion: { component: 'java-runtime-delta', majorVersion: 21 } }, '1.20.5', 21],
    [{ javaVersion: { component: 'java-runtime-alpha', majorVersion: 16 } }, '1.17.1', 16],
    [{ javaVersion: { component: 'jre-legacy', majorVersion: 8 } }, '1.12.2', 8],
    [{ javaVersion: { component: 'jre-legacy', majorVersion: 8 } }, 'b1.7.3', 8],
    // missing / broken metadata falls back to the static table
    [{}, '1.20.6', 21],
    [{}, '26.1', 25],
    [null, '1.17.1', 16],
    [null, '26.4.1', 25],
    [{ javaVersion: {} }, '1.16.5', 8],
    [{ javaVersion: { majorVersion: '25' } }, '26.1', 25], // string coerces
    [{ javaVersion: { majorVersion: 2 } }, '1.21.4', 21], // out of range -> fallback
    [{ javaVersion: { majorVersion: -8 } }, '26.1', 25] // out of range -> fallback
  ];
  for (const [json, id, expected] of detectCases) {
    const got = launcher.detectJavaMajor(json, id);
    check(
      `detectJavaMajor(${id || 'no-id'} metadata ${json && json.javaVersion ? json.javaVersion.majorVersion : 'none'}) === ${expected}`,
      got === expected,
      `got ${got}`
    );
  }

  // --- pickJavaFor: the per-instance selection rules ---
  const pickCases = [
    // exact match wins even when newer runtimes sit higher in the list
    [
      [{ path: 'a', major: 8 }, { path: 'b', major: 21 }, { path: 'c', major: 25 }],
      21,
      'b'
    ],
    // exact match found mid-list after newer candidates
    [
      [{ path: 'c', major: 25 }, { path: 'b', major: 21 }, { path: 'a', major: 17 }],
      21,
      'b'
    ],
    // no exact match: the OLDEST runtime that still satisfies wins
    [
      [{ path: 'new', major: 25 }, { path: 'ok', major: 21 }],
      17,
      'ok'
    ],
    // nothing new enough -> null (the launcher then installs Temurin)
    [
      [{ path: 'old', major: 8 }, { path: 'mid', major: 17 }],
      21,
      null
    ],
    // Java 25 instances refuse 21
    [
      [{ path: 'a', major: 17 }, { path: 'b', major: 21 }],
      25,
      null
    ],
    // tie on the minimal major: candidate order decides (priority list)
    [
      [{ path: 'first', major: 21 }, { path: 'second', major: 21 }],
      21,
      'first'
    ],
    // empty pool
    [[], 21, null]
  ];
  for (const [candidates, required, expectedPath] of pickCases) {
    const picked = launcher.pickJavaFor(candidates, required);
    check(
      `pickJavaFor([${candidates.map((c) => c.major).join(', ')}], ${required}) -> ${expectedPath}`,
      (picked && picked.path) === expectedPath,
      picked ? `got ${picked.path}` : 'got null'
    );
  }
  check(
    'pickJavaFor(Java 25 candidates, 25) keeps the exact runtime',
    launcher.pickJavaFor([{ path: 't25', major: 25 }], 25).path === 't25'
  );

  // --- findJava: legacy first-match behaviour without a requirement ---
  const legacy = await launcher.findJava({ javaPath: '' });
  check(
    'findJava({}) without a requirement resolves (first match or null)',
    legacy === null || (legacy && Number.isInteger(legacy.major))
  );

  // ================================================== 3. live end-to-end checks

  console.log('\n[3] live APIs: Adoptium + Mojang');

  const jdk = require(path.join(ROOT, 'src/main/services/jdk.js'));
  const { fetchJson } = require(path.join(ROOT, 'src/main/services/download.js'));

  // Adoptium really serves GA Java 25 builds for this platform.
  const release = await jdk.fetchRelease(25);
  check('Adoptium fetchRelease(25) resolves a GA release', release.major === 25);
  check(
    'Java 25 release points at the Adoptium GitHub archive',
    /^https:\/\/github\.com\/adoptium\//.test(release.url)
  );
  check(
    'Java 25 release carries a 64-hex sha256 checksum',
    /^[0-9a-f]{64}$/.test(release.sha256)
  );
  check(
    `Java 25 archive matches this platform (${jdk.platformParams().archive})`,
    release.filename.endsWith(jdk.platformParams().archive)
  );
  check(
    'Java 25 release version is a 25.x string',
    /^25\./.test(release.version),
    release.version
  );
  check(
    'Java 25 release size looks like a JDK (30-600 MB)',
    release.size > 30e6 && release.size < 600e6,
    `size ${release.size}`
  );

  // The live Mojang manifest + the newest release JSON declare Java 25.
  const manifest = await fetchJson('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
  const latestId = manifest.latest.release;
  check(
    `latest Mojang release (${latestId}) uses the year-based scheme`,
    /^\d{2}\./.test(latestId),
    `got ${latestId}`
  );
  check(
    'requiredJavaMajor(latest release) === 25',
    launcher.requiredJavaMajor(latestId) === 25,
    `got ${launcher.requiredJavaMajor(latestId)}`
  );

  const latestEntry = manifest.versions.find((v) => v.id === latestId);
  const latestJson = await fetchJson(latestEntry.url);
  check(
    `Mojang declares javaVersion.majorVersion 25 for ${latestId}`,
    latestJson.javaVersion &&
      Number(latestJson.javaVersion.majorVersion) === 25,
    latestJson.javaVersion && latestJson.javaVersion.majorVersion
  );
  check(
    `detectJavaMajor(live ${latestId} JSON) === 25 end to end`,
    launcher.detectJavaMajor(latestJson, latestId) === 25
  );

  // And an old release still resolves to its era runtime through metadata.
  const oldEntry = manifest.versions.find((v) => v.id === '1.16.5');
  if (oldEntry) {
    const oldJson = await fetchJson(oldEntry.url);
    check(
      'detectJavaMajor(1.16.5 live JSON) === 8 (jre-legacy era)',
      launcher.detectJavaMajor(oldJson, '1.16.5') === 8
    );
  } else {
    skipped += 1;
    console.log('  SKIP  1.16.5 not in manifest (live JSON era check)');
  }

  // ------------------------------------------------------------------ cleanup
  console.log('');
  console.log(`verify-java25: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
