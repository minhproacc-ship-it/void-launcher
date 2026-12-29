'use strict';

/**
 * Tests for the mod manager feature (v1.0.9).
 *
 * Feature (Mods > Installed tab):
 *  - enable/disable mods without deleting them (x.jar <-> x.jar.disabled)
 *  - dependency checks (missing deps, version conflicts)
 *  - incompatible-mod warnings (minecraft/loader/java mismatch, breaks,
 *    wrong loader, server-only jars)
 *  - duplicate detection (same mod id / same Modrinth project)
 *  - bulk updates from Modrinth (sha1 lookup, update-all, disabled state kept)
 *
 * [1] version range matcher unit tests
 * [2] jar metadata parsing (fabricated jars via adm-zip)
 * [3] pure analysis unit tests (analyzeMods)
 * [4] enable/disable rename round-trip on disk
 * [5] live Modrinth API: hash lookup + check/update end to end
 * [6] static wiring checks (ipc, preload, mock, UI, styles, README, versions)
 */

// Stub the electron module before any main-process service is required.
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => '/tmp/void-test/userData', setName: () => {} },
      shell: { openPath: () => Promise.resolve(''), openExternal: () => Promise.resolve() }
    };
  }
  return originalLoad.apply(this, arguments);
};

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const ROOT = path.join(__dirname, '..');
const {
  versionInRange,
  compareVersions,
  minJavaMajor,
  readModMetadata,
  analyzeMods,
  analyze,
  setModEnabled,
  checkUpdates,
  updateMods,
  scanMods
} = require('../src/main/services/modmanager');
const instancesSvc = require('../src/main/services/instances');
const modrinth = require('../src/main/services/modrinth');
const { downloadFile } = require('../src/main/services/download');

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

function makeJar(target, entries) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(entries)) {
    zip.addFile(name, Buffer.from(content, 'utf8'));
  }
  zip.writeZip(target);
  return target;
}

async function main() {
  fs.rmSync('/tmp/void-test', { recursive: true, force: true });
  await fs.promises.mkdir('/tmp/void-test/userData/instances', { recursive: true });

  // ------------------------------------------------ [1] version ranges
  console.log('\n[1] versionInRange — semver subset for fabric.mod.json ranges');
  check('star matches anything', versionInRange('1.20.1', '*') && versionInRange('0.0.1', '*'));
  check('exact match', versionInRange('1.20.1', '1.20.1') && !versionInRange('1.20.2', '1.20.1'));
  check('short prefix means x.y.* (fabric semantics)', versionInRange('1.20.1', '1.20') && versionInRange('1.20.4', '1.20') && !versionInRange('1.21', '1.20'));
  check('wildcard 1.20.x matches 1.20.6', versionInRange('1.20.6', '1.20.x') && !versionInRange('1.21', '1.20.x'));
  check('>= comparator', versionInRange('0.16.9', '>=0.15') && !versionInRange('0.14.9', '>=0.15'));
  check('<= comparator', versionInRange('1.19.2', '<=1.20') && !versionInRange('1.21', '<=1.20'));
  check('AND range >=1.20 <1.21', versionInRange('1.20.1', '>=1.20 <1.21') && !versionInRange('1.21', '>=1.20 <1.21'));
  check('tilde range ~1.20.1', versionInRange('1.20.4', '~1.20.1') && !versionInRange('1.21.1', '~1.20.1'));
  check('caret ^1.2.3 keeps major', versionInRange('1.9.9', '^1.2.3') && !versionInRange('2.0.0', '^1.2.3'));
  check('caret ^0.2.3 keeps minor (npm rule)', versionInRange('0.2.9', '^0.2.3') && !versionInRange('0.3.0', '^0.2.3'));
  check('OR alternatives ||', versionInRange('1.18.2', '1.16.5||1.18.2') && versionInRange('1.16.5', '1.16.5||1.18.2') && !versionInRange('1.20.1', '1.16.5||1.18.2'));
  check('build metadata ignored', versionInRange('0.92.2', '0.92.2+build.13') && versionInRange('0.92.2+1.20.1', '0.92.2'));
  check('compareVersions orders releases', compareVersions('1.20.10', '1.20.9') > 0 && compareVersions('1.20.1', '1.20.4') < 0 && compareVersions('1.20', '1.20.0') === 0);
  check('numeric segments compare numerically', compareVersions('1.21', '1.9') > 0);
  check('null range treated as any', versionInRange('9.9.9', null) && versionInRange('9.9.9', ''));
  check('minJavaMajor extracts >=17 / ^21 / 17.x', minJavaMajor('>=17') === 17 && minJavaMajor('^21') === 21 && minJavaMajor('17.x') === 17);
  check('minJavaMajor picks the lowest alternative', minJavaMajor('>=21||>=8') === 8);

  // ----------------------------------------------- [2] jar metadata
  console.log('\n[2] readModMetadata — fabricated jars');
  const jarDir = '/tmp/void-test/jars';
  await fs.promises.mkdir(jarDir, { recursive: true });

  const fabricJar = makeJar(path.join(jarDir, 'fabricmod.jar'), {
    'fabric.mod.json': JSON.stringify({
      schemaVersion: 1,
      id: 'testmod',
      version: '1.2.3',
      name: 'Test Mod',
      environment: { client: 'required', server: 'unsupported' },
      depends: { fabricloader: '>=0.15', minecraft: '~1.20.1', 'fabric-api': '*' },
      suggests: { modmenu: '*' },
      breaks: { sodium: '<0.5' }
    })
  });
  const fabricMeta = readModMetadata(fabricJar);
  check('fabric jar parsed: id/version/name', fabricMeta && fabricMeta.modId === 'testmod' && fabricMeta.version === '1.2.3' && fabricMeta.name === 'Test Mod');
  check('fabric jar parsed: loader', fabricMeta.loader === 'fabric');
  check('fabric jar parsed: depends keys', fabricMeta.depends && fabricMeta.depends.fabricloader === '>=0.15' && fabricMeta.depends['fabric-api'] === '*');
  check('fabric jar parsed: breaks + env', fabricMeta.breaks.sodium === '<0.5' && fabricMeta.envClient === 'required');

  const quiltJar = makeJar(path.join(jarDir, 'quiltmod.jar'), {
    'quilt.mod.json': JSON.stringify({
      schema_version: 1,
      quilt_loader: {
        id: 'quilttest',
        version: '2.0.0',
        metadata: { name: 'Quilt Test' },
        depends: [
          { id: 'fabric-api', versions: ['>=0.92.0'], optional: false },
          { id: 'modmenu', versions: '*', optional: true }
        ],
        breaks: [{ id: 'borked', versions: '*' }]
      }
    })
  });
  const quiltMeta = readModMetadata(quiltJar);
  check('quilt jar parsed: id/version/name', quiltMeta && quiltMeta.modId === 'quilttest' && quiltMeta.version === '2.0.0' && quiltMeta.name === 'Quilt Test');
  check('quilt required dep -> depends', quiltMeta.depends['fabric-api'] === '>=0.92.0');
  check('quilt optional dep -> suggests', quiltMeta.suggests.modmenu === '*');

  const forgeJar = makeJar(path.join(jarDir, 'forgemod.jar'), {
    'META-INF/mods.toml': 'modLoader="javafml"\nloaderVersion="[40,)"\nlicense="MIT"\n[[mods]]\nmodId="cheesymod"\nversion="1.0"'
  });
  const forgeMeta = readModMetadata(forgeJar);
  check('forge jar detected with modId', forgeMeta && forgeMeta.loader === 'forge' && forgeMeta.modId === 'cheesymod');

  const legacyJar = makeJar(path.join(jarDir, 'legacyforge.jar'), {
    'mcmod.info': JSON.stringify([{ modid: 'oldmod', name: 'Old Mod', version: '1.7.10' }])
  });
  const legacyMeta = readModMetadata(legacyJar);
  check('legacy forge mcmod.info detected', legacyMeta && legacyMeta.loader === 'forge' && legacyMeta.modId === 'oldmod');

  const plainJar = makeJar(path.join(jarDir, 'plain.jar'), { 'readme.txt': 'not a mod' });
  check('unknown jar returns null', readModMetadata(plainJar) === null);

  // --------------------------------------------- [3] pure analysis
  console.log('\n[3] analyzeMods — dependencies, conflicts, duplicates');
  const instance = { version: '1.20.1', loader: 'fabric', loaderVersion: '0.16.9' };
  const analysis = analyzeMods(
    [
      { file: 'fabric-api.jar', enabled: true, modId: 'fabric-api', modName: 'Fabric API', modVersion: '0.92.2+1.20.1', depends: {}, breaks: {}, envClient: null, loader: 'fabric' },
      { file: 'jei.jar', enabled: true, modId: 'jei', modName: 'JEI', modVersion: '15.3.0.4+1.20.1', depends: { 'fabric-api': '>=0.100.0', modmenu: '*' }, breaks: {}, envClient: null, loader: 'fabric' },
      { file: 'sodium-old.jar.disabled', enabled: false, modId: 'sodium', modName: 'Sodium', modVersion: '0.5.6', depends: {}, breaks: {}, envClient: null, loader: 'fabric' },
      { file: 'sodium-new.jar', enabled: true, modId: 'sodium', modName: 'Sodium', modVersion: '0.5.8', depends: { 'fabric-api': '*' }, breaks: {}, envClient: 'required', loader: 'fabric' },
      { file: 'irrelevant.jar', enabled: true, modId: null, modVersion: null, depends: {}, breaks: {}, envClient: null, loader: null }
    ],
    instance
  );

  const types = analysis.issues.map((issue) => issue.type);
  check('missing dependency detected (modmenu)', types.includes('missing-dependency'));
  check('dependency version conflict detected (fabric-api)', types.includes('dependency-version'));
  check('duplicate disabled copy reported as info', analysis.issues.some((issue) => issue.type === 'duplicate-mod' && issue.severity === 'info'));
  check('unknown jar reported as info', types.includes('unknown-mod'));
  check('summary counts', analysis.summary.total === 5 && analysis.summary.enabledCount === 4 && analysis.summary.disabledCount === 1);
  check('disabled mod is excluded from dep analysis (sodium-old has no deps errors)', !analysis.issues.some((issue) => issue.file === 'sodium-old.jar.disabled'));
  check('per-mod error badges attached', analysis.mods.find((m) => m.file === 'jei.jar').hasErrors === true);
  check('issue ordering: errors first', analysis.issues[0].severity === 'error');

  const conflict = analyzeMods(
    [
      { file: 'a.jar', enabled: true, modId: 'alpha', modName: 'Alpha', modVersion: '1.0.0', depends: {}, breaks: { beta: '*' }, envClient: null, loader: 'fabric' },
      { file: 'b.jar', enabled: true, modId: 'beta', modName: 'Beta', modVersion: '2.0.0', depends: {}, breaks: {}, envClient: null, loader: 'fabric' }
    ],
    instance
  );
  check('breaks conflict detected', conflict.issues.some((issue) => issue.type === 'incompatible' && issue.severity === 'error'));

  const mcMismatch = analyzeMods(
    [{ file: 'c.jar', enabled: true, modId: 'gamma', modName: 'Gamma', modVersion: '1.0.0', depends: { minecraft: '~1.19' }, breaks: {}, envClient: null, loader: 'fabric' }],
    instance
  );
  check('minecraft version mismatch detected', mcMismatch.issues.some((issue) => issue.type === 'incompatible-version' && issue.key === 'minecraft'));

  const loaderMismatch = analyzeMods(
    [{ file: 'd.jar', enabled: true, modId: 'delta', modName: 'Delta', modVersion: '1.0.0', depends: { fabricloader: '>=0.99' }, breaks: {}, envClient: null, loader: 'fabric' }],
    instance
  );
  check('fabric loader version mismatch detected', loaderMismatch.issues.some((issue) => issue.type === 'incompatible-version' && issue.key === 'fabricloader'));

  const javaMismatch = analyzeMods(
    [{ file: 'e.jar', enabled: true, modId: 'epsilon', modName: 'Epsilon', modVersion: '1.0.0', depends: { java: '>=21' }, breaks: {}, envClient: null, loader: 'fabric' }],
    instance
  );
  check('java requirement above instance java detected', javaMismatch.issues.some((issue) => issue.type === 'incompatible-version' && issue.key === 'java'));

  const serverOnly = analyzeMods(
    [{ file: 'f.jar', enabled: true, modId: 'zeta', modName: 'Zeta', modVersion: '1.0.0', depends: {}, breaks: {}, envClient: 'unsupported', loader: 'fabric' }],
    instance
  );
  check('server-only mod flagged as info', serverOnly.issues.some((issue) => issue.type === 'server-only' && issue.severity === 'info'));

  const forgeInFabric = analyzeMods(
    [{ file: 'g.jar', enabled: true, modId: 'eta', modName: 'Eta', modVersion: '1.0.0', depends: {}, breaks: {}, envClient: null, loader: 'forge' }],
    instance
  );
  check('forge mod on fabric instance flagged', forgeInFabric.issues.some((issue) => issue.type === 'wrong-loader' && issue.severity === 'warning'));

  const bothEnabledDuplicate = analyzeMods(
    [
      { file: 'h1.jar', enabled: true, modId: 'theta', modName: 'Theta', modVersion: '1.0.0', depends: {}, breaks: {}, envClient: null, loader: 'fabric' },
      { file: 'h2.jar', enabled: true, modId: 'theta', modName: 'Theta', modVersion: '1.1.0', depends: {}, breaks: {}, envClient: null, loader: 'fabric' }
    ],
    instance
  );
  check('two enabled copies of same id -> warning duplicate', bothEnabledDuplicate.issues.some((issue) => issue.type === 'duplicate-mod' && issue.severity === 'warning' && issue.files.length === 2));

  const aliasAnalysis = analyzeMods(
    [
      { file: 'api.jar', enabled: true, modId: 'fabric', modName: 'Fabric API', modVersion: '0.92.2', depends: {}, breaks: {}, envClient: null, loader: 'fabric' },
      { file: 'user.jar', enabled: true, modId: 'kappa', modName: 'Kappa', modVersion: '1.0.0', depends: { 'fabric-api': '*' }, breaks: {}, envClient: null, loader: 'fabric' }
    ],
    instance
  );
  check('fabric / fabric-api id alias satisfies dependency', !aliasAnalysis.issues.some((issue) => issue.type === 'missing-dependency'));

  // --------------------------------------- [4] enable/disable on disk
  console.log('\n[4] setModEnabled — rename round trip');
  const labInstance = await instancesSvc.create({
    name: 'ModMgr Lab',
    version: '1.20.1',
    loader: 'fabric',
    loaderVersion: '0.16.9'
  });
  const labMods = path.join(instancesSvc.getDirectory(labInstance.id), 'mods');
  makeJar(path.join(labMods, 'zebra.jar'), { 'fabric.mod.json': JSON.stringify({ id: 'zebra', version: '1.0.0', depends: {} }) });
  makeJar(path.join(labMods, 'yak.jar.disabled'), { 'fabric.mod.json': JSON.stringify({ id: 'yak', version: '1.0.0', depends: {} }) });

  const disabled = await setModEnabled(labInstance.id, 'zebra.jar', false);
  check('disabling renames to .disabled', disabled.enabled === false && fs.existsSync(path.join(labMods, 'zebra.jar.disabled')) && !fs.existsSync(path.join(labMods, 'zebra.jar')));
  const reenabled = await setModEnabled(labInstance.id, 'zebra.jar.disabled', true);
  check('enabling renames back', reenabled.enabled === true && fs.existsSync(path.join(labMods, 'zebra.jar')));
  const noop = await setModEnabled(labInstance.id, 'zebra.jar', true);
  check('no-op keeps the file (unchanged)', noop.unchanged === true && fs.existsSync(path.join(labMods, 'zebra.jar')));

  let threw = false;
  try {
    await setModEnabled(labInstance.id, '../../evil.txt', false);
  } catch {
    threw = true;
  }
  check('invalid file name rejected', threw);

  // ----------------------------------------- [5] live Modrinth flows
  console.log('\n[5] live API — lookup, checkUpdates, updateMods');
  const lookup = await modrinth.lookupFiles(['bcdbf37d9494e405cba210d7a80ed58e756297b5', 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef']);
  check('known sodium sha1 resolves', lookup['bcdbf37d9494e405cba210d7a80ed58e756297b5'] && lookup['bcdbf37d9494e405cba210d7a80ed58e756297b5'].version_number === 'mc1.20.1-0.5.13-fabric');
  check('unknown hash omitted', !lookup['deadbeefdeadbeefdeadbeefdeadbeefdeadbeef']);

  const updateInstance = await instancesSvc.create({
    name: 'ModMgr Updates',
    version: '1.20.1',
    loader: 'fabric',
    loaderVersion: '0.16.9'
  });
  const updateModsDir = path.join(instancesSvc.getDirectory(updateInstance.id), 'mods');
  const sodiumVersions = await modrinth.getVersions('AANobbMI', { gameVersion: '1.20.1', loader: 'fabric' });
  check('sodium versions for 1.20.1 listed', sodiumVersions.length >= 2);
  const oldest = sodiumVersions[sodiumVersions.length - 1];
  const secondOldest = sodiumVersions[sodiumVersions.length - 2];
  const latest = sodiumVersions[0];
  await downloadFile(oldest.files[0].url, path.join(updateModsDir, oldest.files[0].filename), {
    sha1: oldest.files[0].hashes.sha1,
    size: oldest.files[0].size
  });
  await downloadFile(secondOldest.files[0].url, path.join(updateModsDir, `${secondOldest.files[0].filename}.disabled`), {
    sha1: secondOldest.files[0].hashes.sha1,
    size: secondOldest.files[0].size
  });

  const realMeta = readModMetadata(path.join(updateModsDir, oldest.files[0].filename));
  check('real sodium jar metadata parsed', realMeta && realMeta.modId === 'sodium' && realMeta.loader === 'fabric');

  const scanned = await scanMods(updateInstance.id);
  check('scanMods sees enabled + disabled jars', scanned.length === 2 && scanned.filter((m) => m.enabled).length === 1);

  const updateCheck = await checkUpdates(updateInstance.id);
  const enabledEntry = updateCheck.entries.find((entry) => entry.enabled);
  const disabledEntry = updateCheck.entries.find((entry) => !entry.enabled);
  check('outdated enabled jar flagged for update', enabledEntry && enabledEntry.status === 'update' && enabledEntry.currentVersion === oldest.versionNumber);
  check('update target is the latest version', enabledEntry && enabledEntry.newVersion === latest.versionNumber && Boolean(enabledEntry.projectUrl));
  check('disabled outdated jar also flagged', disabledEntry && disabledEntry.status === 'update');
  check('same-project duplicate detected via sha1 (enabled + disabled)', updateCheck.duplicates.length === 1 && updateCheck.duplicates[0].severity === 'info');

  const progress = [];
  const updateResult = await updateMods(updateInstance.id, [oldest.files[0].filename], (p) => progress.push(p));
  check('updateMods updated one file', updateResult.updated === 1 && updateResult.results[0].status === 'updated');
  check('old jar removed after update', !fs.existsSync(path.join(updateModsDir, oldest.files[0].filename)));
  check('new jar present', fs.existsSync(path.join(updateModsDir, latest.files[0].filename)));
  check('progress events emitted with percent', progress.length >= 2 && progress[progress.length - 1].percent === 100);

  const recheck = await checkUpdates(updateInstance.id);
  const updatedEntry = recheck.entries.find((entry) => entry.file === latest.files[0].filename);
  check('updated jar reports latest after re-check', updatedEntry && updatedEntry.status === 'latest');

  const disabledUpdate = await updateMods(updateInstance.id, [`${secondOldest.files[0].filename}.disabled`], () => {});
  check('disabled jar stays disabled through update', disabledUpdate.results[0].status === 'updated' && fs.existsSync(path.join(updateModsDir, `${latest.files[0].filename}.disabled`)) && !fs.existsSync(path.join(updateModsDir, `${secondOldest.files[0].filename}.disabled`)));

  const analyzeReport = await analyze(updateInstance.id);
  // Real sodium 0.5.13 depends on two Fabric API submodules and this instance
  // has no Fabric API jar -> both are reported as missing dependencies, plus
  // the disabled sodium copy is reported as a harmless duplicate.
  check(
    'analyze() end to end: real sodium deps flagged, duplicate info',
    analyzeReport.summary.total === 2 &&
      analyzeReport.summary.errors === 2 &&
      analyzeReport.issues.filter((issue) => issue.type === 'missing-dependency').every((issue) => issue.depId.startsWith('fabric-rendering-')) &&
      analyzeReport.summary.infos === 1
  );

  // --------------------------------------------- [6] static wiring
  console.log('\n[6] static wiring — ipc / preload / mock / UI / styles / docs');
  const ipc = read('src/main/ipc.js');
  check('ipc registers mods:analyze', ipc.includes("ipcMain.handle('mods:analyze'"));
  check('ipc registers mods:setEnabled', ipc.includes("ipcMain.handle('mods:setEnabled'"));
  check('ipc registers mods:checkUpdates', ipc.includes("ipcMain.handle('mods:checkUpdates'"));
  check('ipc registers mods:update with progress emit', ipc.includes("ipcMain.handle('mods:update'") && ipc.includes("emit('mods:progress'"));

  const preload = read('src/main/preload.js');
  check('preload exposes the mods bridge', ['analyze:', 'setEnabled:', 'checkUpdates:', 'update:', 'onProgress:'].every((fragment) => preload.includes(`mods: ${fragment}`) || preload.includes(fragment)));
  check('preload LAUNCHER_VERSION is 1.0.11', preload.includes("LAUNCHER_VERSION = '1.0.11'"));

  const apiMock = read('src/renderer/lib/api.js');
  check('mock api has mods namespace', apiMock.includes('mods: {') && apiMock.includes('modsProgress'));
  check('mock analyze returns issues + summary', apiMock.includes('missing-dependency') && apiMock.includes('enabledCount'));
  check('mock version bumped', apiMock.includes("'1.0.11 (browser preview)'"));

  const modsView = read('src/renderer/components/ModsView.jsx');
  check('ModsView uses api.mods.analyze', modsView.includes('api.mods.analyze'));
  check('ModsView toggle switch wired', modsView.includes('api.mods.setEnabled') && modsView.includes("role=\"switch\""));
  check('ModsView update UI present', modsView.includes('api.mods.checkUpdates') && modsView.includes('Update all') && modsView.includes('api.mods.update'));
  check('ModsView renders the issue panel', modsView.includes('issue-panel') && modsView.includes('IssueRow'));

  const css = read('src/renderer/styles/global.css');
  check('switch + issue styles present', css.includes('.switch') && css.includes('.issue-panel') && css.includes('.badge-update'));

  const readme = read('README.md');
  check('README documents the mod manager', readme.includes('**Mod manager**') && readme.includes('x.jar.disabled'));
  check('README lists verify-modmanager', readme.includes('verify-modmanager.js'));

  const pkg = JSON.parse(read('package.json'));
  check('package.json version is 1.0.11', pkg.version === '1.0.11', `got ${pkg.version}`);
  check('launcher.js + download.js version strings', read('src/main/services/launcher.js').includes("'1.0.11'") && read('src/main/services/download.js').includes('VoidLauncher/1.0.11'));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
