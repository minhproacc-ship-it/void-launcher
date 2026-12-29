'use strict';

/**
 * Tests for the resource pack & shader browser (v1.0.11).
 *
 * Feature (Packs view):
 *  - browse + search resource packs and shaders on Modrinth
 *  - image preview (card tiles + full gallery in the detail modal)
 *  - one-click install into resourcepacks/ or shaderpacks/
 *  - installed list + version management (Modrinth sha1 lookup) + updates
 *
 * [1] service unit tests with injected services (no network)
 * [2] disk round-trips: install -> list -> remove
 * [3] update flows with injected lookups (update / latest / not-on-modrinth)
 * [4] live Modrinth API: search, project detail, versions, real install
 * [5] static wiring checks (ipc, preload, mock, UI, styles, README, versions)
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
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const {
  listPacks,
  installPack,
  removePack,
  checkUpdates,
  updatePacks,
  normalizeType,
  PACK_TYPES
} = require('../src/main/services/packs');
const instancesSvc = require('../src/main/services/instances');
const modrinth = require('../src/main/services/modrinth');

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

const sha1 = (buffer) => crypto.createHash('sha1').update(buffer).digest('hex');

function mkVersion(id, versionNumber, filename, size) {
  return {
    id,
    name: `${id} build`,
    versionNumber,
    versionType: 'release',
    gameVersions: ['1.20.1'],
    loaders: ['minecraft'],
    dateCreated: new Date().toISOString(),
    changelog: '',
    files: [
      {
        url: `https://cdn.modrinth.com/mock/${filename}`,
        filename,
        primary: true,
        size: size || 2048,
        hashes: { sha1: 'ab' + String(id).padEnd(40, '0') }
      }
    ]
  };
}

async function main() {
  fs.rmSync('/tmp/void-verify', { recursive: true, force: true });
  await fs.promises.mkdir('/tmp/void-verify/userData/instances', { recursive: true });

  // ------------------------------------------------- [1] service units
  console.log('\n[1] installPack / normalizeType — injected services');
  check('normalizeType accepts resourcepack', normalizeType('resourcepack') === 'resourcepack');
  check('normalizeType accepts shader case-insensitively', normalizeType('Shader') === 'shader');
  let threw = false;
  try {
    normalizeType('mod');
  } catch {
    threw = true;
  }
  check('normalizeType rejects unknown type', threw);
  check('pack types map to the right folders', PACK_TYPES.resourcepack.folder === 'resourcepacks' && PACK_TYPES.shader.folder === 'shaderpacks');

  const instance = await instancesSvc.create({ name: 'Packs Lab', version: '1.20.1', loader: 'fabric' });
  const instanceDir = instancesSvc.getDirectory(instance.id);

  const downloads = [];
  const fakeDownload = async (url, dest, opts) => {
    downloads.push({ url, dest, opts, name: path.basename(dest) });
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, Buffer.from(`pack:${path.basename(dest)}`));
    return { skipped: false, bytes: 2048 };
  };
  const fakeVersions = [mkVersion('v-new', '2.0.0', 'demo-pack-2.0.0.zip'), mkVersion('v-old', '1.0.0', 'demo-pack-1.0.0.zip', 1024)];

  const progress = [];
  const report = (entry) => progress.push(entry);

  const installed = await installPack(
    instance.id,
    'demo-pack',
    { type: 'resourcepack' },
    report,
    { getVersions: async () => fakeVersions, downloadFile: fakeDownload, getProject: async () => ({ projectType: 'resourcepack' }) }
  );
  check('install returns the newest version', installed.version === '2.0.0' && installed.versionId === 'v-new');
  check('install lands in resourcepacks/', installed.file === 'demo-pack-2.0.0.zip' && fs.existsSync(path.join(instanceDir, 'resourcepacks', 'demo-pack-2.0.0.zip')));
  check('download verified with sha1 + size', downloads[0].opts.sha1 === fakeVersions[0].files[0].hashes.sha1 && downloads[0].opts.size === 2048);
  check('progress reports search then download', progress.length === 2 && progress[0].stage === 'search' && progress[1].stage === 'download');

  const exact = await installPack(
    instance.id,
    'demo-pack',
    { type: 'resourcepack', versionId: 'v-old' },
    null,
    { getVersions: async () => fakeVersions, downloadFile: fakeDownload, getProject: async () => ({ projectType: 'resourcepack' }) }
  );
  check('explicit versionId installs that version', exact.version === '1.0.0' && fs.existsSync(path.join(instanceDir, 'resourcepacks', 'demo-pack-1.0.0.zip')));

  const shader = await installPack(
    instance.id,
    'demo-shader',
    { type: 'shader' },
    null,
    { getVersions: async () => [mkVersion('s-new', '1.1.0', 'demo-shader-1.1.0.zip')], downloadFile: fakeDownload, getProject: async () => ({ projectType: 'shader' }) }
  );
  check('shaders land in shaderpacks/', shader.type === 'shader' && fs.existsSync(path.join(instanceDir, 'shaderpacks', 'demo-shader-1.1.0.zip')));

  const inferred = await installPack(
    instance.id,
    'demo-inferred',
    {},
    null,
    { getVersions: async () => [mkVersion('i-1', '1.0.0', 'demo-inferred-1.0.0.zip')], downloadFile: fakeDownload, getProject: async () => ({ projectType: 'shader', slug: 'demo-inferred', title: 'Demo Inferred' }) }
  );
  check('type inferred from the project when omitted', inferred.type === 'shader' && fs.existsSync(path.join(instanceDir, 'shaderpacks', 'demo-inferred-1.0.0.zip')));

  threw = false;
  try {
    await installPack(
      instance.id,
      'some-mod',
      {},
      null,
      { getVersions: async () => [mkVersion('m-1', '1.0.0', 'some-mod-1.0.0.zip')], downloadFile: fakeDownload, getProject: async () => ({ projectType: 'mod' }) }
    );
  } catch (err) {
    threw = /not a resource pack or shader/i.test(err.message);
  }
  check('non-pack projects rejected', threw);

  threw = false;
  try {
    await installPack(instance.id, 'demo-pack', { type: 'skyblock' }, null, {});
  } catch {
    threw = true;
  }
  check('invalid install type rejected before any request', threw);

  const skippedDownload = async () => ({ skipped: true, bytes: 0 });
  const skipped = await installPack(
    instance.id,
    'demo-pack',
    { type: 'resourcepack' },
    null,
    { getVersions: async () => fakeVersions, downloadFile: skippedDownload, getProject: async () => ({ projectType: 'resourcepack' }) }
  );
  check('already-on-disk file reports skipped', skipped.skipped === true);

  // ---------------------------------------------------- [2] disk flows
  console.log('\n[2] listPacks / removePack — disk round-trips');
  await fs.promises.writeFile(path.join(instanceDir, 'resourcepacks', 'notes.txt'), 'not a pack');
  await fs.promises.mkdir(path.join(instanceDir, 'resourcepacks', 'nested-dir'), { recursive: true });
  await fs.promises.writeFile(path.join(instanceDir, 'resourcepacks', 'nested-dir', 'inner.zip'), 'fake');

  const listed = await listPacks(instance.id);
  check('list merges both folders with types', listed.some((p) => p.type === 'resourcepack' && p.file === 'demo-pack-2.0.0.zip') && listed.some((p) => p.type === 'shader' && p.file === 'demo-shader-1.1.0.zip'));
  check('list ignores non-zip files and subdirectories', !listed.some((p) => p.file === 'notes.txt') && !listed.some((p) => p.file === 'inner.zip'));
  check('list exposes size and modified', listed.every((p) => p.size > 0 && p.modified > 0));

  threw = false;
  try {
    await removePack(instance.id, '../../escape.txt');
  } catch {
    threw = true;
  }
  check('remove rejects non-zip names (path traversal)', threw);
  threw = false;
  try {
    await removePack(instance.id, 'never-existed.zip');
  } catch {
    threw = true;
  }
  check('remove of a missing file throws', threw);

  const removed = await removePack(instance.id, 'demo-shader-1.1.0.zip');
  check('remove deletes from the right folder', removed.ok === true && !fs.existsSync(path.join(instanceDir, 'shaderpacks', 'demo-shader-1.1.0.zip')));

  // ----------------------------------------------- [3] update flows
  console.log('\n[3] checkUpdates / updatePacks — injected lookups');
  const currentBuffer = await fs.promises.readFile(path.join(instanceDir, 'resourcepacks', 'demo-pack-2.0.0.zip'));
  const currentSha = sha1(currentBuffer);
  const currentShaOld = sha1(Buffer.from(`pack:demo-pack-1.0.0.zip`));

  const lookup = {
    [currentSha]: { project_id: 'rp-demo', id: 'v-old', version_number: '1.0.0' },
    [currentShaOld]: { project_id: 'rp-demo', id: 'v-old', version_number: '1.0.0' }
  };

  const injectedLookups = {
    getVersions: async (projectId, filters) => {
      check('update lookups filter by MC version only', filters && filters.gameVersion === '1.20.1' && !filters.loader);
      return fakeVersions;
    },
    getProject: async () => ({ projectType: 'resourcepack', slug: 'demo-pack', title: 'Demo Pack', iconUrl: 'https://cdn.modrinth.com/icon.png' }),
    lookupFiles: async (hashes) => Object.fromEntries(hashes.filter((h) => lookup[h]).map((h) => [h, lookup[h]]))
  };

  const updateCheck = await checkUpdates(instance.id, injectedLookups);
  const byFile = Object.fromEntries(updateCheck.entries.map((entry) => [entry.file, entry]));
  check('outdated pack flagged for update', byFile['demo-pack-2.0.0.zip'] && byFile['demo-pack-2.0.0.zip'].status === 'update');
  check('update entry enriched with project info', byFile['demo-pack-2.0.0.zip'].title === 'Demo Pack' && byFile['demo-pack-2.0.0.zip'].iconUrl && byFile['demo-pack-2.0.0.zip'].projectUrl === 'https://modrinth.com/resourcepack/demo-pack');
  check('update entry carries from -> to versions', byFile['demo-pack-2.0.0.zip'].currentVersion === '1.0.0' && byFile['demo-pack-2.0.0.zip'].newVersion === '2.0.0');

  await fs.promises.writeFile(path.join(instanceDir, 'resourcepacks', 'mystery.zip'), 'hand-dropped pack');
  const withUnknown = await checkUpdates(instance.id, injectedLookups);
  const unknownEntry = withUnknown.entries.find((entry) => entry.file === 'mystery.zip');
  check('hand-dropped pack marked not-on-modrinth', unknownEntry && unknownEntry.status === 'not-on-modrinth');

  const updateResult = await updatePacks(instance.id, ['demo-pack-2.0.0.zip'], null, {
    getVersions: async () => fakeVersions,
    lookupFiles: injectedLookups.lookupFiles,
    downloadFile: async (url, dest) => {
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      await fs.promises.writeFile(dest, Buffer.from('pack:new'));
      return { skipped: false, bytes: 2048 };
    }
  });
  check('update downloads the new file', fs.existsSync(path.join(instanceDir, 'resourcepacks', 'demo-pack-2.0.0.zip')));
  check('update reports one updated pack', updateResult.updated === 1 && updateResult.results[0].status === 'updated' && updateResult.results[0].to === '2.0.0');

  // The updated file has new content — teach the injected lookup its new sha1.
  const updatedBuffer = await fs.promises.readFile(path.join(instanceDir, 'resourcepacks', 'demo-pack-2.0.0.zip')));
  const updatedLookup = {
    ...injectedLookups,
    lookupFiles: async (hashes) =>
      Object.fromEntries(
        hashes
          .map((h) => [h, { project_id: 'rp-demo', id: 'v-new', version_number: '2.0.0' }])
          .filter(([h]) => h === sha1(updatedBuffer))
      )
  };
  const latestCheck = await checkUpdates(instance.id, updatedLookup);
  const latestEntry = latestCheck.entries.find((entry) => entry.file === 'demo-pack-2.0.0.zip');
  check('freshly updated pack is up to date', latestEntry && latestEntry.status === 'latest' && latestEntry.currentVersion === '2.0.0');

  const noChange = await updatePacks(instance.id, ['demo-pack-2.0.0.zip'], null, {
    getVersions: async () => [mkVersion('v-old', '1.0.0', 'demo-pack-2.0.0.zip')],
    lookupFiles: async () => ({
      [sha1(await fs.promises.readFile(path.join(instanceDir, 'resourcepacks', 'demo-pack-2.0.0.zip')))]:
        { project_id: 'rp-demo', id: 'v-old', version_number: '1.0.0' }
    }),
    downloadFile: async () => ({ skipped: true, bytes: 0 })
  });
  check('already-latest update is a no-op', noChange.updated === 0 && noChange.results[0].status === 'latest');

  threw = false;
  try {
    await updatePacks(instance.id, ['missing.zip'], null, {});
  } catch {
    threw = true;
  }
  check('updating a missing file throws', threw);

  // ------------------------------------------------ [4] live Modrinth
  console.log('\n[4] live API — search, detail, real install');
  const packSearch = await modrinth.search({ query: 'faithful', projectType: 'resourcepack', limit: 5 });
  check('resourcepack search returns resource packs', packSearch.hits.length > 0 && packSearch.hits.every((hit) => hit.projectType === 'resourcepack'));

  const shaderSearch = await modrinth.search({ query: 'complementary', projectType: 'shader', limit: 5 });
  check('shader search returns shaders', shaderSearch.hits.length > 0 && shaderSearch.hits.every((hit) => hit.projectType === 'shader'));

  const detail = await modrinth.getProjectDetail('faithful-32x');
  check('project detail has type + icon + gallery', detail.projectType === 'resourcepack' && Boolean(detail.iconUrl) && Array.isArray(detail.gallery));

  const faithfulVersions = await modrinth.getVersions('faithful-32x', { gameVersion: '1.20.1' });
  check('faithful versions for 1.20.1 listed as zips', faithfulVersions.length >= 2 && faithfulVersions.every((v) => v.files.some((f) => /\.zip$/i.test(f.filename))));

  const liveInstance = await instancesSvc.create({ name: 'Packs Live', version: '1.20.1', loader: 'vanilla' });
  const liveDir = instancesSvc.getDirectory(liveInstance.id);
  const oldest = faithfulVersions[faithfulVersions.length - 1];
  const liveInstall = await installPack(liveInstance.id, 'faithful-32x', { type: 'resourcepack', versionId: oldest.id });
  check('live install lands in resourcepacks/', /\.zip$/i.test(liveInstall.file) && fs.existsSync(path.join(liveDir, 'resourcepacks', liveInstall.file)));

  const liveList = await listPacks(liveInstance.id);
  check('live list sees the installed pack', liveList.length === 1 && liveList[0].type === 'resourcepack' && liveList[0].file === liveInstall.file);

  const liveReinstall = await installPack(liveInstance.id, 'faithful-32x', { type: 'resourcepack', versionId: oldest.id });
  check('live re-install skips the identical file', liveReinstall.skipped === true);

  const liveCheck = await checkUpdates(liveInstance.id);
  const liveEntry = liveCheck.entries[0];
  check('live check identifies the project', liveEntry && liveEntry.projectId === detail.id && liveEntry.title === 'Faithful 32x');
  check('live check reports a status', liveEntry && (liveEntry.status === 'update' || liveEntry.status === 'latest') && Boolean(liveEntry.currentVersion));

  if (liveEntry.status === 'update') {
    const liveUpdate = await updatePacks(liveInstance.id, [liveEntry.file]);
    const afterUpdate = await listPacks(liveInstance.id);
    check(
      'live update downloads the newest zip',
      liveUpdate.updated === 1 &&
        afterUpdate.length === 1 &&
        fs.existsSync(path.join(liveDir, 'resourcepacks', liveUpdate.results[0].newFile))
    );
  } else {
    check('live update is a no-op when already latest', true);
  }

  const liveRemove = await removePack(liveInstance.id, (await listPacks(liveInstance.id))[0].file);
  check('live remove cleans the folder', liveRemove.ok === true && (await listPacks(liveInstance.id)).length === 0);

  // --------------------------------------------- [5] static wiring
  console.log('\n[5] wiring — ipc, preload, UI, mock, styles, README, versions');
  const ipc = read('src/main/ipc.js');
  const preload = read('src/main/preload.js');
  const sidebar = read('src/renderer/components/Sidebar.jsx');
  const app = read('src/renderer/App.jsx');
  const packsView = read('src/renderer/components/PacksView.jsx');
  const apiMock = read('src/renderer/lib/api.js');
  const icons = read('src/renderer/components/icons.jsx');
  const css = read('src/renderer/styles/global.css');
  const modrinthSrc = read('src/main/services/modrinth.js');
  const readme = read('README.md');
  const pkg = JSON.parse(read('package.json'));

  check('ipc registers all packs:* channels', ['packs:project', 'packs:list', 'packs:install', 'packs:remove', 'packs:checkUpdates', 'packs:update'].every((channel) => ipc.includes(`ipcMain.handle('${channel}'`)));
  check('pack install progress rides modrinth:progress as type pack', ipc.includes("emit('modrinth:progress', { type: 'pack', ...progress })"));
  check('pack update progress emits on packs:progress', ipc.includes("emit('packs:progress', progress)"));
  check('preload exposes the packs bridge', ['packs:project', 'packs:list', 'packs:install', 'packs:remove', 'packs:checkUpdates', 'packs:update'].every((channel) => preload.includes(`invoke('${channel}'`)) && preload.includes("subscribe('packs:progress'"));
  check('sidebar has the Packs nav entry', sidebar.includes("{ id: 'packs', label: 'Packs', icon: 'image' }"));
  check('app routes the packs view', app.includes('import PacksView') && app.includes("view === 'packs'"));
  check('image icon added', icons.includes('image: ['));

  check('PacksView searches by project type', packsView.includes('projectType: type'));
  check('PacksView renders preview images with fallback', packsView.includes('PackThumb') && packsView.includes('onError'));
  check('PacksView has one-click install from cards', packsView.includes("install(hit.projectId, null, hit.projectId)"));
  check('PacksView has a version picker in the detail modal', packsView.includes('Choose a version') && packsView.includes('{ versionId: version.id }'));
  check('PacksView has Install latest', packsView.includes('Install latest'));
  check('PacksView gallery strip switches the preview', packsView.includes('pack-preview-strip') && packsView.includes('setPreviewIndex'));
  check('PacksView installed tab manages updates', packsView.includes('Check for updates') && packsView.includes('Update all'));
  check('PacksView warns about shaders on vanilla instances', packsView.includes('cannot load shaders'));
  check('PacksView listens to pack progress', packsView.includes("api.packs.onProgress") && packsView.includes("progress.type === 'pack'"));

  check('mock search routes resource packs and shaders', apiMock.includes("params.projectType === 'resourcepack'") && apiMock.includes("params.projectType === 'shader'"));
  check('mock defines pack + shader catalogs', apiMock.includes('const PACK_HITS = [') && apiMock.includes('const SHADER_HITS = ['));
  check('mock packs section implements the full API', ['async project(projectId)', 'async list(instanceId)', 'async install(instanceId, projectId, options)', 'async remove(instanceId, file)', 'async checkUpdates(instanceId)', 'async update(instanceId, files)', 'onProgress(callback)'].every((marker) => apiMock.includes(marker)));
  check('mock packs progress listeners wired', apiMock.includes('packsProgress: new Set()') && apiMock.includes('listeners.packsProgress'));

  check('css styles the pack browser', ['.pack-grid', '.pack-card', '.pack-thumb', '.pack-preview', '.pack-preview-strip', '.badge-pack', '.badge-shader'].every((cls) => css.includes(cls)));
  check('modrinth service maps project types on hits', modrinthSrc.includes('projectType: hit.project_type'));
  check('modrinth service exports getProjectDetail', modrinthSrc.includes('async function getProjectDetail') && modrinthSrc.includes('getProjectDetail,'));
  check('getProjectDetail returns a gallery', modrinthSrc.includes('gallery: (Array.isArray(data.gallery)'));

  check('README documents the pack browser', /resource pack/i.test(readme) && /shader/i.test(readme) && readme.includes('Packs'));
  check('README tests section mentions verify-packs', readme.includes('verify-packs'));

  check('package.json version is 1.0.12', pkg.version === '1.0.12', `got ${pkg.version}`);
  check(
    'all runtime version strings say 1.0.12',
    read('src/main/services/launcher.js').includes("LAUNCHER_VERSION = '1.0.12'") &&
      preload.includes("LAUNCHER_VERSION = '1.0.12'") &&
      read('src/main/services/download.js').includes('VoidLauncher/1.0.12') &&
      apiMock.includes("'1.0.12 (browser preview)'")
  );
  check(
    'the missed v1.0.10 bump is healed (no 1.0.9 runtime strings)',
    !read('src/main/services/launcher.js').includes("'1.0.9'") &&
      !read('src/main/services/download.js').includes('VoidLauncher/1.0.9')
  );
  check(
    'older verify suites aligned with 1.0.12',
    ['scripts/verify-jdk.js', 'scripts/verify-update-notify.js', 'scripts/verify-modmanager.js', 'scripts/verify-java25.js', 'scripts/verify-mod-deps.js'].every(
      (rel) => read(rel).includes("'1.0.12'")
    )
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
