'use strict';

/**
 * Tests for the automatic mod-dependency feature (v1.0.10).
 *
 * Feature (Mods > Browse, install button):
 *  - installing a mod parses the jar's `depends` metadata and fetches every
 *    missing required dependency from Modrinth, recursively
 *  - Fabric API module ids (fabric-rendering-v1, ...) resolve to the
 *    fabric-api umbrella jar
 *  - a disabled copy that fits is enabled instead of re-downloaded; an
 *    enabled copy that is too old is replaced (old jar disabled, kept)
 *  - dependencies that cannot be resolved are reported, never fatal
 *
 * [1] pure helper unit tests (collectRequiredDeps, providers, slugs)
 * [2] injected resolver end-to-end tests (fabricated jars, no network)
 * [3] live Modrinth end to end (sodium -> fabric-api, reinstall, re-enable)
 * [4] static wiring checks (ipc, preload, mock, UI, README, versions)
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
  installModWithDependencies,
  collectRequiredDeps,
  providesDependency,
  satisfiesDependency,
  knownProvider,
  slugCandidates,
  SKIP_DEP_IDS,
  MAX_AUTO_INSTALLS
} = require('../src/main/services/moddeps');
const instancesSvc = require('../src/main/services/instances');
const modmanager = require('../src/main/services/modmanager');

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

function fabricJar(modId, version, depends) {
  return JSON.stringify({ schemaVersion: 1, id: modId, version, name: modId, depends });
}

function modsDirOf(instanceId) {
  return path.join(instancesSvc.getDirectory(instanceId), 'mods');
}

async function makeInstance(name) {
  return instancesSvc.create({ name, version: '1.20.1', loader: 'fabric', loaderVersion: '0.16.9' });
}

// Builds a fully fake Modrinth for the injected runs. The catalog maps a
// project slug to its versions + the jar the fake downloader writes.
function fakeServices(catalog, searchHits = {}) {
  const downloads = [];
  const services = {
    async installMod(instanceId, projectId, onProgress) {
      const spec = catalog.primary[projectId];
      const modsDir = modsDirOf(instanceId);
      makeJar(path.join(modsDir, spec.file), { 'fabric.mod.json': fabricJar(spec.modId, spec.version, spec.depends) });
      onProgress && onProgress({ type: 'mod', stage: 'download', detail: spec.file });
      return { file: spec.file, version: spec.version };
    },
    async getVersions(slug) {
      const entry = catalog.projects[slug];
      if (!entry) throw new Error(`Request failed (404): ${slug}`);
      return entry.versions;
    },
    async search(params) {
      return { hits: searchHits[params.query] || [], total: (searchHits[params.query] || []).length };
    },
    async downloadFile(url, dest) {
      downloads.push(url);
      const slug = url.replace('mock://', '');
      const jar = catalog.jars[slug];
      if (!jar) throw new Error(`no fake jar for ${slug}`);
      makeJar(dest, { 'fabric.mod.json': fabricJar(jar.modId, jar.version, jar.depends) });
      return { skipped: false, bytes: 10 };
    }
  };
  return { services, downloads };
}

function versionEntry(versionNumber, slug) {
  return {
    id: `${slug}-${versionNumber}`,
    versionNumber,
    files: [
      { url: `mock://${slug}`, filename: `${slug}-${versionNumber}.jar`, primary: true, size: 10, hashes: {} }
    ]
  };
}

async function main() {
  fs.rmSync('/tmp/void-test', { recursive: true, force: true });
  await fs.promises.mkdir('/tmp/void-test/userData', { recursive: true });

  // ------------------------------------------------- [1] pure helpers
  console.log('\n[1] helpers — collectRequiredDeps / providers / slugs');
  check(
    'environment ids are skipped, mod ids kept',
    SKIP_DEP_IDS.has('minecraft') &&
      SKIP_DEP_IDS.has('java') &&
      SKIP_DEP_IDS.has('fabricloader') &&
      SKIP_DEP_IDS.has('quilt_loader') &&
      SKIP_DEP_IDS.has('forge') &&
      !SKIP_DEP_IDS.has('fabric-api')
  );
  const collected = collectRequiredDeps({
    depends: {
      minecraft: '~1.20.1',
      java: '>=17',
      fabricloader: '>=0.15',
      'cloth-config': '>=1.8',
      modmenu: '*',
      fabric: '*'
    },
    suggests: { sodium: '*' }
  });
  check(
    'collectRequiredDeps drops environment ids',
    collected.length === 3 &&
      collected.every((dep) => !SKIP_DEP_IDS.has(dep.id)) &&
      collected.find((dep) => dep.id === 'cloth-config').range === '>=1.8'
  );
  check('legacy fabric id kept as a real mod dep', collected.some((dep) => dep.id === 'fabric'));
  check('collectRequiredDeps ignores optional suggests', !collectRequiredDeps({ depends: {}, suggests: { sodium: '*' } }).length);
  check('collectRequiredDeps handles null metadata', collectRequiredDeps(null).length === 0);
  check(
    'collectRequiredDeps lowercases ids',
    collectRequiredDeps({ depends: { Indium: '*' } })[0].id === 'indium'
  );

  check('fabric module id maps to the fabric-api provider', knownProvider('fabric-rendering-v1') && knownProvider('fabric-rendering-v1').project === 'fabric-api');
  check('fabric-resource-loader-v0 also maps', knownProvider('fabric-resource-loader-v0') && knownProvider('fabric-resource-loader-v0').modId === 'fabric-api');
  check('plain mod id has no known provider', knownProvider('sodium') === null);
  check('fabric-api itself is not treated as a module', knownProvider('fabric-api') === null);

  check('direct id provides itself', providesDependency('sodium', 'sodium'));
  check('legacy fabric alias provides fabric-api', providesDependency('fabric', 'fabric-api'));
  check('fabric-api jar provides fabric-rendering-v1', providesDependency('fabric-api', 'fabric-rendering-v1'));
  check('sodium jar does not provide fabric-rendering-v1', !providesDependency('sodium', 'fabric-rendering-v1'));
  check('null mod id provides nothing', !providesDependency(null, 'sodium'));

  check(
    'module deps ignore the umbrella version range',
    satisfiesDependency({ modId: 'fabric-api', modVersion: '0.92.2+1.20.1' }, 'fabric-rendering-v1', '>=3.2.0')
  );
  check(
    'regular deps respect the version range',
    satisfiesDependency({ modId: 'cloth-config', modVersion: '1.10.0' }, 'cloth-config', '>=1.8') &&
      !satisfiesDependency({ modId: 'cloth-config', modVersion: '1.0.0' }, 'cloth-config', '>=1.8')
  );
  check(
    'slug candidates swap underscores for dashes',
    JSON.stringify(slugCandidates('cloth_config')) === JSON.stringify(['cloth-config'])
  );
  check('legacy fabric alias resolves to the fabric-api slug', slugCandidates('fabric').includes('fabric-api'));

  // ---------------------------------- [2] injected resolver scenarios
  console.log('\n[2] injected resolver — fabricated jars, no network');

  // --- (a) happy path: primary mod + one dependency, recursively two.
  {
    const instance = await makeInstance('Deps Happy');
    const catalog = {
      primary: {
        'mod-primary': {
          file: 'primary-1.0.0.jar',
          modId: 'primarymod',
          version: '1.0.0',
          depends: { minecraft: '~1.20.1', fabricloader: '>=0.15', 'cloth-config': '>=1.8' }
        }
      },
      projects: {
        'cloth-config': {
          versions: [versionEntry('1.10.0', 'cloth-config'), versionEntry('1.0.0', 'cloth-config')]
        }
      },
      jars: {
        'cloth-config': { modId: 'cloth-config', version: '1.10.0', depends: { modmenu: '*' } },
        modmenu: { modId: 'modmenu', version: '4.2.0', depends: {} }
      }
    };
    catalog.projects.modmenu = { versions: [versionEntry('4.2.0', 'modmenu')] };
    const { services, downloads } = fakeServices(catalog);
    const events = [];
    const result = await installModWithDependencies(instance.id, 'mod-primary', (p) => events.push(p), services);

    check('primary jar installed', fs.existsSync(path.join(modsDirOf(instance.id), 'primary-1.0.0.jar')));
    check(
      'cloth-config installed with the satisfying version',
      result.dependencies.some(
        (dep) => dep.id === 'cloth-config' && dep.action === 'installed' && dep.version === '1.10.0' && dep.verified
      )
    );
    check(
      'transitive dependency modmenu installed (depth 1)',
      result.dependencies.some((dep) => dep.id === 'modmenu' && dep.action === 'installed')
    );
    check('no failures in the happy path', result.failed.length === 0);
    check('exactly two dep downloads happened', downloads.length === 2 && downloads.includes('mock://cloth-config') && downloads.includes('mock://modmenu'));
    check('three jars on disk', fs.readdirSync(modsDirOf(instance.id)).length === 3);
    check('dependency progress events emitted', events.some((e) => e.stage === 'dependencies'));
  }

  // --- (b) unresolvable deps are reported, search fallback is slug-exact.
  {
    const instance = await makeInstance('Deps Missing');
    const catalog = {
      primary: {
        'mod-primary': {
          file: 'primary-1.0.0.jar',
          modId: 'primarymod',
          version: '1.0.0',
          depends: { 'does-not-exist': '*', 'cool_config': '*' }
        }
      },
      projects: { 'cool-config': { versions: [versionEntry('2.0.0', 'cool-config')] } },
      jars: { 'cool-config': { modId: 'cool_config', version: '2.0.0', depends: {} } }
    };
    // The search returns an unrelated project first and the exact slug second —
    // only the exact slug match may be auto-downloaded.
    const searchHits = {
      'cool_config': [
        { slug: 'totally-unrelated', projectId: 'unrelated', title: 'Unrelated' },
        { slug: 'cool-config', projectId: 'cool-config', title: 'Cool Config' }
      ]
    };
    const { services, downloads } = fakeServices(catalog, searchHits);
    const result = await installModWithDependencies(instance.id, 'mod-primary', null, services);

    check('primary still installed despite failures', fs.existsSync(path.join(modsDirOf(instance.id), 'primary-1.0.0.jar')));
    check('unknown dependency reported as not found', result.failed.some((dep) => dep.id === 'does-not-exist' && dep.reason === 'not found on Modrinth'));
    check('search fallback accepted the exact-slug hit', result.dependencies.some((dep) => dep.id === 'cool_config' && dep.verified));
    check('unrelated search hit never downloaded', downloads.every((url) => !url.includes('unrelated')));
  }

  // --- (c) a disabled copy that fits is enabled, not re-downloaded.
  {
    const instance = await makeInstance('Deps Disabled');
    const modsDir = modsDirOf(instance.id);
    makeJar(path.join(modsDir, 'cloth-config-1.10.0.jar.disabled'), {
      'fabric.mod.json': fabricJar('cloth-config', '1.10.0', {})
    });
    const catalog = {
      primary: {
        'mod-primary': {
          file: 'primary-1.0.0.jar',
          modId: 'primarymod',
          version: '1.0.0',
          depends: { 'cloth-config': '>=1.8' }
        }
      },
      projects: { 'cloth-config': { versions: [versionEntry('1.10.0', 'cloth-config')] } },
      jars: { 'cloth-config': { modId: 'cloth-config', version: '1.10.0', depends: {} } }
    };
    const { services, downloads } = fakeServices(catalog);
    const result = await installModWithDependencies(instance.id, 'mod-primary', null, services);

    check('disabled copy reported as enabled', result.dependencies.some((dep) => dep.id === 'cloth-config' && dep.action === 'enabled' && dep.file === 'cloth-config-1.10.0.jar'));
    check('nothing downloaded for the dependency', downloads.length === 0);
    check('jar was renamed back to enabled', fs.existsSync(path.join(modsDir, 'cloth-config-1.10.0.jar')) && !fs.existsSync(path.join(modsDir, 'cloth-config-1.10.0.jar.disabled')));
    check('disabled copy counts as verified', result.dependencies.every((dep) => dep.verified));
  }

  // --- (d) an enabled copy that is too old is replaced (kept, disabled).
  {
    const instance = await makeInstance('Deps Outdated');
    const modsDir = modsDirOf(instance.id);
    makeJar(path.join(modsDir, 'cloth-config-1.0.0.jar'), {
      'fabric.mod.json': fabricJar('cloth-config', '1.0.0', {})
    });
    const catalog = {
      primary: {
        'mod-primary': {
          file: 'primary-1.0.0.jar',
          modId: 'primarymod',
          version: '1.0.0',
          depends: { 'cloth-config': '>=1.8' }
        }
      },
      projects: {
        'cloth-config': { versions: [versionEntry('1.10.0', 'cloth-config'), versionEntry('1.0.0', 'cloth-config')] }
      },
      jars: { 'cloth-config': { modId: 'cloth-config', version: '1.10.0', depends: {} } }
    };
    const { services, downloads } = fakeServices(catalog);
    const result = await installModWithDependencies(instance.id, 'mod-primary', null, services);

    check('satisfying version picked for download', result.dependencies.some((dep) => dep.id === 'cloth-config' && dep.version === '1.10.0'));
    check('new version downloaded exactly once', downloads.length === 1 && downloads[0] === 'mock://cloth-config');
    check('new jar enabled on disk', fs.existsSync(path.join(modsDir, 'cloth-config-1.10.0.jar')));
    check('old jar kept but disabled', fs.existsSync(path.join(modsDir, 'cloth-config-1.0.0.jar.disabled')));
  }

  // --- (e) a jar that does not provide the requested id is flagged, and its
  //        own dependencies are not followed.
  {
    const instance = await makeInstance('Deps Wrong');
    const catalog = {
      primary: {
        'mod-primary': {
          file: 'primary-1.0.0.jar',
          modId: 'primarymod',
          version: '1.0.0',
          depends: { 'cloth-config': '*' }
        }
      },
      projects: { 'cloth-config': { versions: [versionEntry('1.10.0', 'cloth-config')] } },
      // The "cloth-config" project actually ships a different mod...
      jars: { 'cloth-config': { modId: 'wrong-mod', version: '9.9.9', depends: { 'extra-mod': '*' } } }
    };
    const { services } = fakeServices(catalog);
    const result = await installModWithDependencies(instance.id, 'mod-primary', null, services);

    const entry = result.dependencies.find((dep) => dep.id === 'cloth-config');
    check('mismatched jar reported as unverified', entry && entry.action === 'installed' && entry.verified === false);
    check('wrong jar kept on disk (best effort)', fs.existsSync(path.join(modsDirOf(instance.id), 'cloth-config-1.10.0.jar')));
    check('wrong jar dependencies are not followed', !result.dependencies.some((dep) => dep.id === 'extra-mod') && !result.failed.some((dep) => dep.id === 'extra-mod'));
  }

  // --- (f) the auto-install limit caps runaway graphs.
  {
    const instance = await makeInstance('Deps Limit');
    const depends = {};
    const projects = {};
    const jars = {};
    for (let i = 1; i <= MAX_AUTO_INSTALLS + 5; i += 1) {
      const id = `depmod-${String(i).padStart(2, '0')}`;
      depends[id] = '*';
      projects[id] = { versions: [versionEntry('1.0.0', id)] };
      jars[id] = { modId: id, version: '1.0.0', depends: {} };
    }
    const catalog = {
      primary: { 'mod-primary': { file: 'primary-1.0.0.jar', modId: 'primarymod', version: '1.0.0', depends } },
      projects,
      jars
    };
    const { services } = fakeServices(catalog);
    const result = await installModWithDependencies(instance.id, 'mod-primary', null, services);

    check(`downloads capped at ${MAX_AUTO_INSTALLS}`, result.dependencies.length === MAX_AUTO_INSTALLS);
    check('excess dependencies reported with the limit reason', result.failed.length === 5 && result.failed.every((dep) => dep.reason.includes('auto-install limit reached')));
  }

  // ------------------------------------------- [3] live Modrinth e2e
  console.log('\n[3] live API — sodium pulls Fabric API automatically');
  const live = await makeInstance('Deps Live');
  const liveEvents = [];
  const liveResult = await installModWithDependencies(live.id, 'AANobbMI', (p) => liveEvents.push(p));

  const liveMods = await modmanager.scanMods(live.id);
  check('sodium installed', liveResult.file.includes('sodium') && liveMods.some((m) => m.modId === 'sodium' && m.enabled));
  check(
    'fabric API installed automatically via module mapping',
    liveResult.dependencies.length >= 1 &&
      liveResult.dependencies.every((dep) => dep.via === 'fabric-api' && dep.verified) &&
      liveMods.some((m) => m.modId === 'fabric-api' && m.enabled)
  );
  check('live install reports no unresolvable dependencies', liveResult.failed.length === 0);
  check('live progress includes the dependencies stage', liveEvents.some((e) => e.stage === 'dependencies'));

  const liveBefore = fs.readdirSync(modsDirOf(live.id)).sort().join('|');
  const reinstall = await installModWithDependencies(live.id, 'AANobbMI', () => {});
  const liveAfter = fs.readdirSync(modsDirOf(live.id)).sort().join('|');
  check('reinstall downloads no new dependencies', reinstall.dependencies.length === 0);
  check('reinstall notes satisfied dependencies as skipped', reinstall.skipped.length >= 1 && reinstall.failed.length === 0);
  check('reinstall leaves the mods folder untouched', liveBefore === liveAfter);

  const fabricApiFile = liveMods.find((m) => m.modId === 'fabric-api');
  await modmanager.setModEnabled(live.id, fabricApiFile.file, false);
  const reenable = await installModWithDependencies(live.id, 'AANobbMI', () => {});
  check(
    'disabled fabric-api is re-enabled, not re-downloaded',
    reenable.dependencies.some((dep) => dep.action === 'enabled') &&
      fs.existsSync(path.join(modsDirOf(live.id), fabricApiFile.file)) &&
      !fs.existsSync(path.join(modsDirOf(live.id), `${fabricApiFile.file}.disabled`))
  );

  // --------------------------------------------- [4] static wiring
  console.log('\n[4] static wiring — ipc / preload / mock / UI / docs');
  const ipc = read('src/main/ipc.js');
  check(
    'ipc routes modrinth:installMod through moddeps',
    ipc.includes("require('./services/moddeps')") &&
      ipc.includes('moddeps.installModWithDependencies(instanceId, projectId') &&
      ipc.includes("ipcMain.handle('modrinth:installMod'")
  );

  const modmanagerSrc = read('src/main/services/modmanager.js');
  check(
    'modmanager exports sameModId + aliasesOf for the resolver',
    modmanagerSrc.includes('sameModId,') && modmanagerSrc.includes('aliasesOf')
  );

  const moddepsSrc = read('src/main/services/moddeps.js');
  check('moddeps handles the fabric module provider', moddepsSrc.includes("project: 'fabric-api'"));
  check('moddeps caps installs and depth', moddepsSrc.includes('MAX_AUTO_INSTALLS = 30') && moddepsSrc.includes('MAX_DEPTH = 8'));

  const preload = read('src/main/preload.js');
  check("preload LAUNCHER_VERSION is 1.0.14", preload.includes("LAUNCHER_VERSION = '1.0.14'"));

  const apiMock = read('src/renderer/lib/api.js');
  check('mock installMod returns dependencies + skipped + failed', apiMock.includes('dependencies, skipped, failed'));
  check('mock simulates the iris -> sodium -> fabric-api chain', apiMock.includes("'sodium'") && apiMock.includes("'fabric-api'") && apiMock.includes('Downloading dependency'));
  check('mock version bumped', apiMock.includes("'1.0.14 (browser preview)'"));

  const modsView = read('src/renderer/components/ModsView.jsx');
  check('ModsView toasts the added dependencies', modsView.includes('Dependencies added') && modsView.includes('result.dependencies'));
  check('ModsView warns about unresolvable dependencies', modsView.includes('Dependencies missing') && modsView.includes('result.failed'));

  const readme = read('README.md');
  check('README documents automatic dependencies', readme.includes('**Automatic dependencies**'));
  check('README lists verify-mod-deps', readme.includes('verify-mod-deps.js'));

  const pkg = JSON.parse(read('package.json'));
  check('package.json version is 1.0.14', pkg.version === '1.0.14', `got ${pkg.version}`);
  check('launcher.js + download.js version strings', read('src/main/services/launcher.js').includes("'1.0.14'") && read('src/main/services/download.js').includes('VoidLauncher/1.0.14'));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
