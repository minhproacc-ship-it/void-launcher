'use strict';

/**
 * Tests for Forge + NeoForge support (v1.0.12).
 *
 * Feature:
 *  - loader build lists per Minecraft version (Forge promotions + maven
 *    metadata, NeoForge maven metadata incl. the 1.20.1 `forge` artifact)
 *  - Minecraft <-> modloader compatibility checks with human reasons
 *  - the installer processor: downloads the installer jar, writes the
 *    launcher_profiles.json stub, runs `--installClient` headlessly and
 *    verifies the version profile appeared
 *  - loader version selection in the create-instance form
 *  - Forge/NeoForge .mrpack modpacks
 *
 * [1] parsing units (no network)
 * [2] listLoaderVersions with injected fetchers
 * [3] checkCompatibility (era floors, empty builds, stale pins, fabric)
 * [4] installer plumbing: urls, ids, stub + processor with fake spawn
 * [5] mergeInheritedProfile
 * [6] live APIs: promotions, maven metadata, build lists, compatibility
 * [7] live installer processor: real Forge 1.20.1 install + idempotence
 * [8] static wiring (ipc, preload, instances, UI, mock, launcher, README)
 */

// Stub the electron module before any main-process service is required.
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => '/tmp/void-loaders/userData', setName: () => {} },
      shell: { openPath: () => Promise.resolve(''), openExternal: () => Promise.resolve() }
    };
  }
  return originalLoad.apply(this, arguments);
};

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..');
const forge = require('../src/main/services/forge');
const {
  parseMavenVersions,
  forgeBuildsFor,
  neoforgeMcOf,
  mcAtLeast,
  installedVersionId,
  installerUrl,
  listLoaderVersions,
  checkCompatibility,
  ensureLauncherProfilesStub,
  runInstallerProcessor,
  ensureLoaderInstalled,
  mergeInheritedProfile,
  clearCaches,
  loaderLabel
} = forge;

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

// ------------------------------------------------------------- fixtures ---

const FORGE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<metadata>
  <groupId>net.minecraftforge</groupId>
  <artifactId>forge</artifactId>
  <versioning>
    <versions>
      <version>1.20.1-47.4.29</version>
      <version>1.21.4-54.1.22</version>
      <version>1.20.1-47.4.32</version>
      <version>1.19.2-43.3.13</version>
      <version>1.20.1-47.4.30</version>
      <version>1.7.10-10.13.4.1614-1.7.10</version>
      <version>1.20.1-47.4.31</version>
      <version>1.12.2-14.23.5.2860</version>
    </versions>
  </versioning>
</metadata>`;

const FORGE_PROMOS = {
  homepage: 'https://files.minecraftforge.net/net/minecraftforge/forge/',
  promos: {
    '1.20.1-recommended': '47.4.31',
    '1.20.1-latest': '47.4.32',
    '1.21.4-recommended': '54.1.22'
  }
};

const NEOFORGE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<metadata>
  <groupId>net.neoforged</groupId>
  <artifactId>neoforge</artifactId>
  <versioning>
    <versions>
      <version>21.1.268</version>
      <version>20.4.253</version>
      <version>20.2.93-beta</version>
      <version>21.1.269</version>
      <version>0.25w14craftmine.3-beta</version>
      <version>21.0.167</version>
      <version>26.1.0.0-alpha.15+pre-3</version>
      <version>20.4.251</version>
    </versions>
  </versioning>
</metadata>`;

const NEOFORGE_1201_XML = `<?xml version="1.0" encoding="UTF-8"?>
<metadata>
  <groupId>net.neoforged</groupId>
  <artifactId>forge</artifactId>
  <versioning>
    <versions>
      <version>1.20.1-47.1.104</version>
      <version>1.20.1-47.1.7</version>
      <version>1.20.1-47.1.106</version>
      <version>1.21.1-21.1.269</version>
    </versions>
  </versioning>
</metadata>`;

const FETCHERS = {
  fetchTextImpl: async (url) => {
    if (url.includes('minecraftforge')) return FORGE_XML;
    if (url.includes('neoforged/neoforge')) return NEOFORGE_XML;
    if (url.includes('neoforged/forge')) return NEOFORGE_1201_XML;
    throw new Error(`unexpected fetchText url: ${url}`);
  },
  fetchJsonImpl: async (url) => {
    if (url.includes('promotions_slim')) return FORGE_PROMOS;
    throw new Error(`unexpected fetchJson url: ${url}`);
  }
};

const FORGE_VERSION_JSON = {
  id: '1.20.1-forge-47.4.32',
  inheritsFrom: '1.20.1',
  mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
  releaseTime: '2026-12-19T04:33:23+00:00',
  type: 'release',
  libraries: [
    { name: 'cpw.mods:securejarhandler:2.1.10', downloads: { artifact: { path: 'cpw/mods/securejarhandler/2.1.10/securejarhandler-2.1.10.jar' } } },
    { name: 'net.minecraftforge:fmlloader:1.20.1-47.4.32', downloads: { artifact: { path: 'net/minecraftforge/fmlloader/1.20.1-47.4.32/fmlloader-1.20.1-47.4.32.jar' } } }
  ],
  arguments: {
    game: ['--launchTarget', 'forgeclient', '--fml.forgeVersion', '47.4.32'],
    jvm: ['-DlibraryDirectory=${library_directory}', '-p', '${library_directory}/cpw/mods/bootstraplauncher.jar']
  }
};

async function main() {
  fs.rmSync('/tmp/void-loaders', { recursive: true, force: true });
  await fs.promises.mkdir('/tmp/void-loaders/userData', { recursive: true });
  clearCaches();

  // ---------------------------------------------- [1] parsing units
  console.log('\n[1] metadata parsing — maven versions, filters, mappings');
  const parsed = parseMavenVersions(FORGE_XML);
  check('maven <version> entries parsed', parsed.length === 8, `got ${parsed.length}`);

  const builds1201 = forgeBuildsFor('1.20.1', parsed);
  check(
    'forge builds for 1.20.1 newest first',
    JSON.stringify(builds1201) === JSON.stringify(['47.4.32', '47.4.31', '47.4.30', '47.4.29']),
    JSON.stringify(builds1201)
  );
  check('legacy 1.7.10 artifact format excluded', !builds1201.some((b) => b.startsWith('10.13')));
  check('1.12.2 build excluded for 1.20.1', !builds1201.some((b) => b.startsWith('14.')));
  check('other MC versions excluded', forgeBuildsFor('1.19.2', parsed).join() === '43.3.13');
  check('unknown MC version yields empty list', forgeBuildsFor('1.18', parsed).length === 0);

  const neoMap = {
    '47.1.106': '1.20.1',
    '20.2.93': '1.20.2',
    '20.4.253': '1.20.4',
    '21.0.167': '1.21',
    '21.1.269': '1.21.1',
    '26.1.0.0': '26.1'
  };
  for (const [version, mc] of Object.entries(neoMap)) {
    check(`neoforge ${version} maps to ${mc}`, neoforgeMcOf(version) === mc, `got ${neoforgeMcOf(version)}`);
  }
  check('neoforge beta suffix rejected', neoforgeMcOf('20.2.93-beta') === null);
  check('neoforge alpha suffix rejected', neoforgeMcOf('26.1.0.0-alpha.15+pre-3') === null);
  check('neoforge april-fools build rejected', neoforgeMcOf('0.25w14craftmine.3-beta') === null);

  check('mcAtLeast 1.20.1 >= 1.13', mcAtLeast('1.20.1', '1.13'));
  check('mcAtLeast 1.12.2 < 1.13', !mcAtLeast('1.12.2', '1.13'));
  check('mcAtLeast 1.19.4 < 1.20.1', !mcAtLeast('1.19.4', '1.20.1'));
  check('mcAtLeast 26.1 >= 1.20.1 (year-based)', mcAtLeast('26.1', '1.20.1'));
  check('loader floors declared', forge.LOADER_FLOORS.forge.mc === '1.13' && forge.LOADER_FLOORS.neoforge.mc === '1.20.1');
  check('labels for both loaders', loaderLabel('forge') === 'Forge' && loaderLabel('neoforge') === 'NeoForge');

  // ------------------------------------------- [2] listLoaderVersions
  console.log('\n[2] listLoaderVersions — injected fetchers, badges, ordering');
  const forgeList = await listLoaderVersions('1.20.1', 'forge', FETCHERS);
  check('forge 1.20.1 list has 4 builds', forgeList.length === 4, `got ${forgeList.length}`);
  check('forge newest build first', forgeList[0].version === '47.4.32', forgeList[0] && forgeList[0].version);
  check('recommended badge from promotions', forgeList.find((b) => b.version === '47.4.31').recommended === true);
  check('latest badge from promotions', forgeList.find((b) => b.version === '47.4.32').latest === true);
  check('non-promo builds carry no badges', !forgeList.find((b) => b.version === '47.4.30').recommended && !forgeList.find((b) => b.version === '47.4.30').latest);
  check('forge builds marked stable', forgeList.every((b) => b.stable));

  const neo1201 = await listLoaderVersions('1.20.1', 'neoforge', FETCHERS);
  check('neoforge 1.20.1 uses the 47.x line', neo1201[0].version === '47.1.106', neo1201[0] && neo1201[0].version);
  check('neoforge 1.20.1 sorted newest first', neo1201.map((b) => b.version).join() === '47.1.106,47.1.104,47.1.7');
  check('neoforge 1.20.1 newest flagged recommended', neo1201[0].recommended && neo1201[0].latest);

  const neo1211 = await listLoaderVersions('1.21.1', 'neoforge', FETCHERS);
  check('neoforge 1.21.1 builds only', neo1211.map((b) => b.version).join() === '21.1.269,21.1.268');
  const neo261 = await listLoaderVersions('26.1', 'neoforge', FETCHERS);
  check('year-based MC without stable neoforge yields empty', neo261.length === 0, `got ${neo261.length}`);

  let threw = false;
  try {
    await listLoaderVersions('1.20.1', 'liteloader', FETCHERS);
  } catch {
    threw = true;
  }
  check('unsupported loader rejected', threw);

  // ----------------------------------------- [3] checkCompatibility
  console.log('\n[3] checkCompatibility — floors, builds, stale pins');
  clearCaches();
  const vanillaCompat = await checkCompatibility('1.12.2', 'vanilla');
  check('vanilla always compatible', vanillaCompat.compatible === true);

  const forgeOld = await checkCompatibility('1.12.2', 'forge', null, FETCHERS);
  check('forge below 1.13 incompatible', forgeOld.compatible === false);
  check('forge floor reason mentions the era', /1\.13/.test(forgeOld.reason), forgeOld.reason);

  const neoOld = await checkCompatibility('1.19.4', 'neoforge', null, FETCHERS);
  check('neoforge below 1.20.1 incompatible', neoOld.compatible === false);
  check('neoforge floor reason mentions 1.20.1', /1\.20\.1/.test(neoOld.reason), neoOld.reason);

  const forgeOk = await checkCompatibility('1.20.1', 'forge', null, FETCHERS);
  check('forge 1.20.1 compatible', forgeOk.compatible === true);
  check('forge 1.20.1 lists builds', forgeOk.versions.length === 4);

  const neoOk = await checkCompatibility('1.21.1', 'neoforge', null, FETCHERS);
  check('neoforge 1.21.1 compatible', neoOk.compatible === true);

  const forgeNoBuild = await checkCompatibility('1.18', 'forge', null, FETCHERS);
  check('MC without forge builds incompatible', forgeNoBuild.compatible === false);
  check('no-build reason is human', /No forge build exists/.test(forgeNoBuild.reason), forgeNoBuild.reason);

  const stalePin = await checkCompatibility('1.20.1', 'forge', '47.4.99', FETCHERS);
  check('stale pinned forge build incompatible', stalePin.compatible === false);
  check('stale pin names the build', /47\.4\.99/.test(stalePin.reason), stalePin.reason);

  const goodPin = await checkCompatibility('1.20.1', 'forge', '47.4.31', FETCHERS);
  check('valid pinned forge build compatible', goodPin.compatible === true);

  const fabricMissing = await checkCompatibility('1.12.2', 'fabric', null, {
    fabricListImpl: async () => []
  });
  check('fabric without builds incompatible', fabricMissing.compatible === false);
  check('fabric reason names the loader', /No fabric build exists/.test(fabricMissing.reason), fabricMissing.reason);

  const fabricOk = await checkCompatibility('1.20.1', 'fabric', '0.16.9', {
    fabricListImpl: async () => [{ version: '0.16.9', stable: true }]
  });
  check('fabric passthrough compatible', fabricOk.compatible === true && fabricOk.versions.length === 1);

  const fabricBrokenPin = await checkCompatibility('1.20.1', 'fabric', '0.99.0', {
    fabricListImpl: async () => [{ version: '0.16.9', stable: true }]
  });
  check('fabric stale pin incompatible', fabricBrokenPin.compatible === false && /0\.99\.0/.test(fabricBrokenPin.reason));

  // -------------------------------------- [4] installer plumbing
  console.log('\n[4] installer urls, ids, stub, processor (fake spawn)');
  check(
    'forge installer url',
    installerUrl('1.20.1', 'forge', '47.4.32') ===
      'https://maven.minecraftforge.net/net/minecraftforge/forge/1.20.1-47.4.32/forge-1.20.1-47.4.32-installer.jar'
  );
  check(
    'neoforge installer url (modern)',
    installerUrl('1.21.1', 'neoforge', '21.1.269') ===
      'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.269/neoforge-21.1.269-installer.jar'
  );
  check(
    'neoforge installer url (1.20.1 forge artifact)',
    installerUrl('1.20.1', 'neoforge', '47.1.106') ===
      'https://maven.neoforged.net/releases/net/neoforged/forge/1.20.1-47.1.106/forge-1.20.1-47.1.106-installer.jar'
  );
  check('forge installed id', installedVersionId('1.20.1', 'forge', '47.4.32') === '1.20.1-forge-47.4.32');
  check('neoforge installed id (modern)', installedVersionId('1.21.1', 'neoforge', '21.1.269') === 'neoforge-21.1.269');
  check('neoforge installed id (1.20.1 keeps forge-style)', installedVersionId('1.20.1', 'neoforge', '47.1.106') === '1.20.1-forge-47.1.106');

  const stubDir = '/tmp/void-loaders/stub-data';
  await fs.promises.mkdir(stubDir, { recursive: true });
  const stubWritten = await ensureLauncherProfilesStub(stubDir);
  check('launcher_profiles.json stub written', stubWritten === true);
  const stubAgain = await ensureLauncherProfilesStub(stubDir);
  check('existing launcher_profiles.json untouched', stubAgain === false);
  const stubContent = JSON.parse(await fs.promises.readFile(path.join(stubDir, 'launcher_profiles.json'), 'utf8'));
  check('stub has profiles/settings/version', stubContent.profiles && stubContent.settings && stubContent.version === 3);

  const makeFakeChild = (dataDir, installedId, script) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => {
      script(child);
      if (installedId) {
        const dir = path.join(dataDir, 'versions', installedId);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${installedId}.json`), JSON.stringify(FORGE_VERSION_JSON));
      }
      child.emit('close', 0);
    });
    return child;
  };

  const successScript = (child) => {
    child.stdout.emit('data', Buffer.from('Downloading libraries\nConsidering library cpw.mods:securejarhandler\n'));
    child.stdout.emit('data', Buffer.from('  Downloading library from https://maven\n'));
    child.stdout.emit('data', Buffer.from('Patching net/minecraft/Util$3 1/1\nPatching net/minecraft/Util$4 1/1\n'));
    child.stderr.emit('data', Buffer.from('java.net.preferIPv4Stack=true\n'));
    child.stdout.emit('data', Buffer.from('Injecting profile\nSuccessfully installed client into launcher.\n'));
  };

  const procData = '/tmp/void-loaders/proc-data';
  const spawns = [];
  const downloaded = [];
  const lines = [];
  const progress = [];
  const fakeDownload = async (url, dest) => {
    downloaded.push({ url, dest });
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, Buffer.from('fake installer jar'));
    return { skipped: false, bytes: 20 };
  };

  const result = await runInstallerProcessor(
    {
      mcVersion: '1.20.1',
      loader: 'forge',
      loaderVersion: '47.4.30',
      javaPath: 'java',
      dataDir: procData,
      onLine: (line) => lines.push(line),
      onProgress: (fraction, detail) => progress.push({ fraction, detail })
    },
    {
      spawnImpl: (cmd, args, opts) => {
        spawns.push({ cmd, args, opts });
        return makeFakeChild(procData, '1.20.1-forge-47.4.30', successScript);
      },
      downloadFileImpl: fakeDownload
    }
  );
  check('processor resolves with the version json', result.versionJson.id === '1.20.1-forge-47.4.32');
  check('processor reports not skipped', result.skipped === false);
  check('installer jar downloaded once', downloaded.length === 1 && /forge-1\.20\.1-47\.4\.30-installer\.jar$/.test(downloaded[0].url), downloaded[0] && downloaded[0].url);
  check('processor spawns java -jar with --installClient', spawns.length === 1 && spawns[0].args.includes('--installClient') && spawns[0].args[0] === '-jar');
  check('spawn cwd is the data dir', spawns[0].opts.cwd === procData);
  check('launcher_profiles stub written before spawn', fs.existsSync(path.join(procData, 'launcher_profiles.json')));
  check('installer log lines forwarded', lines.some((l) => l.includes('[Forge installer] Successfully installed')));
  check('stderr lines forwarded too', lines.some((l) => l.includes('preferIPv4Stack')));
  const fractions = progress.map((p) => p.fraction);
  const monotonic = fractions.every((f, i) => i === 0 || f >= fractions[i - 1]);
  check('progress fractions never decrease', monotonic, JSON.stringify(fractions.slice(0, 6)));
  check('progress reaches 1', fractions[fractions.length - 1] === 1);
  check('progress caps below one before the end', fractions[fractions.length - 2] < 1);

  const skipResult = await runInstallerProcessor(
    { mcVersion: '1.20.1', loader: 'forge', loaderVersion: '47.4.30', javaPath: 'java', dataDir: procData },
    {
      spawnImpl: () => {
        throw new Error('should not spawn');
      },
      downloadFileImpl: async () => {
        throw new Error('should not download');
      }
    }
  );
  check('already-installed profile short-circuits', skipResult.skipped === true && skipResult.versionJson.id === '1.20.1-forge-47.4.32');

  const failData = '/tmp/void-loaders/fail-data';
  const failing = async (script, expected) => {
    try {
      await runInstallerProcessor(
        { mcVersion: '1.20.1', loader: 'forge', loaderVersion: '47.4.32', javaPath: 'java', dataDir: failData },
        {
          spawnImpl: (cmd, args, opts) => {
            const child = new EventEmitter();
            child.stdout = new EventEmitter();
            child.stderr = new EventEmitter();
            setImmediate(() => script(child));
            return child;
          },
          downloadFileImpl: fakeDownload
        }
      );
      return `resolved (expected ${expected})`;
    } catch (err) {
      return err.message;
    }
  };

  let message = await failing((child) => {
    child.stdout.emit('data', Buffer.from('Downloading libraries\n'));
    child.emit('close', 1);
  }, 'exit code failure');
  check('non-zero exit rejected', /exit 1/.test(message), message);

  message = await failing((child) => {
    child.stdout.emit('data', Buffer.from('There is no Minecraft launcher profile in this dir\n'));
    child.stdout.emit('data', Buffer.from('There was an error during installation\n'));
    child.emit('close', 0);
  }, 'error text failure');
  check('error text detected despite exit 0', /reported an error/.test(message), message);

  message = await failing((child) => {
    child.stdout.emit('data', Buffer.from('Successfully installed client into launcher.\n'));
    child.emit('close', 0);
  }, 'missing profile failure');
  check('missing version profile detected', /did not create/.test(message), message);

  // Corrupt cached installer jar: first spawn fails with the JVM's
  // "Invalid or corrupt jarfile" text, the processor drops the cache,
  // re-downloads and succeeds on the second run.
  const retryData = '/tmp/void-loaders/retry-data';
  const retrySpawns = [];
  let retryDownloads = 0;
  const retryLines = [];
  const retryResult = await runInstallerProcessor(
    {
      mcVersion: '1.20.1',
      loader: 'forge',
      loaderVersion: '47.4.29',
      javaPath: 'java',
      dataDir: retryData,
      onLine: (line) => retryLines.push(line)
    },
    {
      spawnImpl: (cmd, args, opts) => {
        retrySpawns.push(args);
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        setImmediate(() => {
          if (retrySpawns.length === 1) {
            child.stderr.emit(
              'data',
              Buffer.from('Error: Invalid or corrupt jarfile ' + args[1] + '\n')
            );
            child.emit('close', 1);
            return;
          }
          child.stdout.emit('data', Buffer.from('Downloading libraries\n'));
          child.stdout.emit('data', Buffer.from('Successfully installed client into launcher.\n'));
          const id = '1.20.1-forge-47.4.29';
          const dir = path.join(retryData, 'versions', id);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(FORGE_VERSION_JSON));
          child.emit('close', 0);
        });
        return child;
      },
      downloadFileImpl: async (url, dest) => {
        retryDownloads += 1;
        await fs.promises.mkdir(path.dirname(dest), { recursive: true });
        await fs.promises.writeFile(dest, Buffer.from('jar'));
        return { skipped: false, bytes: 3 };
      }
    }
  );
  check('corrupt installer jar triggers a retry', retrySpawns.length === 2, `spawns: ${retrySpawns.length}`);
  check('retry re-downloads the installer', retryDownloads === 2, `downloads: ${retryDownloads}`);
  check('retry recovers with the version json', retryResult.versionJson.id === '1.20.1-forge-47.4.32');
  check('retry explains itself in the log', retryLines.some((l) => l.includes('re-downloading')));

  clearCaches();
  const ensureResult = await ensureLoaderInstalled(
    { version: '1.20.1', loader: 'neoforge', loaderVersion: null },
    {
      javaPath: 'java',
      dataDir: '/tmp/void-loaders/ensure-data',
      deps: {
        ...FETCHERS,
        spawnImpl: (cmd, args, opts) =>
          makeFakeChild(
            '/tmp/void-loaders/ensure-data',
            '1.20.1-forge-47.1.106',
            (child) => {
              child.stdout.emit('data', Buffer.from('Downloading libraries\nInjecting profile\nSuccessfully installed client into launcher.\n'));
            }
          ),
        downloadFileImpl: fakeDownload
      }
    }
  );
  check(
    'ensureLoaderInstalled picks the newest neoforge build',
    ensureResult.loaderVersion === '47.1.106' && ensureResult.installedId === '1.20.1-forge-47.1.106',
    JSON.stringify({ loaderVersion: ensureResult.loaderVersion, installedId: ensureResult.installedId })
  );

  // ------------------------------------------ [5] mergeInheritedProfile
  console.log('\n[5] mergeInheritedProfile — installed JSON over vanilla');
  const vanillaJson = {
    id: '1.20.1',
    mainClass: 'net.minecraft.client.main.Main',
    assets: '5',
    assetIndex: { id: '5', url: 'https://example/5.json' },
    javaVersion: { majorVersion: 17 },
    libraries: [{ name: 'com.mojang:brigadier' }],
    arguments: {
      game: ['--username ${auth_player_name}', '--version ${version_name}'],
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}']
    }
  };
  const merged = mergeInheritedProfile(vanillaJson, FORGE_VERSION_JSON);
  check('merged id is the installed profile id', merged.id === '1.20.1-forge-47.4.32');
  check('merged mainClass is the loader one', merged.mainClass === 'cpw.mods.bootstraplauncher.BootstrapLauncher');
  check('loader libraries come first', merged.libraries[0].name.startsWith('cpw.mods:') && merged.libraries.length === 3);
  check('loader game arguments precede vanilla', merged.arguments.game[0] === '--launchTarget' && merged.arguments.game.includes('--username ${auth_player_name}'));
  check('loader jvm arguments precede vanilla', merged.arguments.jvm[0] === '-DlibraryDirectory=${library_directory}' && merged.arguments.jvm.includes('-cp'));
  check('vanilla assets + assetIndex preserved', merged.assets === '5' && merged.assetIndex.id === '5');
  check('vanilla javaVersion preserved', merged.javaVersion.majorVersion === 17);

  const legacyInstalled = {
    id: '1.13.2-forge-25.0.223',
    mainClass: 'net.minecraftforge.fml.loading.FMLTweaker',
    libraries: [{ name: 'net.minecraftforge:forge:1.13.2-25.0.223' }],
    minecraftArguments: '--launchTarget forgeclient --fml.forgeVersion 25.0.223'
  };
  const legacyMerged = mergeInheritedProfile(vanillaJson, legacyInstalled);
  check(
    'minecraftArguments fallback merged as game args',
    legacyMerged.arguments.game[0] === '--launchTarget' && legacyMerged.arguments.game.includes('--username ${auth_player_name}'),
    JSON.stringify(legacyMerged.arguments.game)
  );

  // -------------------------------------------------- [6] live APIs
  console.log('\n[6] live APIs — promotions, maven metadata, compatibility');
  clearCaches();
  const liveForge = await listLoaderVersions('1.20.1', 'forge');
  check('live forge 1.20.1 has builds', liveForge.length > 10, `got ${liveForge.length}`);
  check('live forge builds match 47.x.x', liveForge.every((b) => /^47\.\d+\.\d+$/.test(b.version)));
  const asTuple = (v) => v.split('.').map(Number);
  const cmpTuple = (a, b) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = (a[i] || 0) - (b[i] || 0);
      if (d) return d;
    }
    return 0;
  };
  const liveTuples = liveForge.map((b) => asTuple(b.version));
  check(
    'live forge newest first (numeric tuples)',
    liveTuples.every((t, i) => i === 0 || cmpTuple(liveTuples[i - 1], t) >= 0),
    liveForge.slice(0, 3).map((b) => b.version).join(', ') + ' … ' + liveForge.slice(-2).map((b) => b.version).join(', ')
  );
  check('live forge recommends a build', liveForge.some((b) => b.recommended));
  check('live forge marks a latest', liveForge.some((b) => b.latest));

  const liveNeo = await listLoaderVersions('1.21.1', 'neoforge');
  check('live neoforge 1.21.1 has builds', liveNeo.length > 10, `got ${liveNeo.length}`);
  check('live neoforge builds match 21.1.x', liveNeo.every((b) => /^21\.1\.\d+$/.test(b.version)));

  const liveNeo1201 = await listLoaderVersions('1.20.1', 'neoforge');
  check('live neoforge 1.20.1 on the 47.x line', liveNeo1201.length > 0 && /^47\.1\.\d+$/.test(liveNeo1201[0].version), liveNeo1201[0] && liveNeo1201[0].version);

  const liveCompatForge = await checkCompatibility('1.20.1', 'forge');
  check('live compatibility: forge 1.20.1 ok', liveCompatForge.compatible === true);
  const liveCompatNeo = await checkCompatibility('1.19.4', 'neoforge');
  check('live compatibility: neoforge 1.19.4 rejected', liveCompatNeo.compatible === false);
  const liveCompatFabric = await checkCompatibility('1.20.1', 'fabric');
  check('live compatibility: fabric 1.20.1 ok', liveCompatFabric.compatible === true && liveCompatFabric.versions.length > 0);

  // --------------------------------------- [7] live installer processor
  console.log('\n[7] live installer processor — real Forge 1.20.1-47.4.32 install');
  const liveData = '/tmp/void-loaders/live-data';
  const liveLines = [];
  const liveProgress = [];
  const liveResult = await runInstallerProcessor({
    mcVersion: '1.20.1',
    loader: 'forge',
    loaderVersion: '47.4.32',
    javaPath: 'java',
    dataDir: liveData,
    onLine: (line) => liveLines.push(line),
    onProgress: (fraction, detail) => liveProgress.push({ fraction, detail })
  });
  check('live installer created the version profile', liveResult.versionJson && liveResult.versionJson.id === '1.20.1-forge-47.4.32');
  check('live installed json declares inheritsFrom', liveResult.versionJson.inheritsFrom === '1.20.1');
  check('live installed json uses BootstrapLauncher', /BootstrapLauncher/.test(liveResult.versionJson.mainClass || ''));
  check('live installed json has loader libraries', (liveResult.versionJson.libraries || []).length > 10, `got ${(liveResult.versionJson.libraries || []).length}`);
  check('live installer log streamed', liveLines.some((l) => l.includes('Successfully installed')));
  const liveFractions = liveProgress.map((p) => p.fraction);
  check('live progress is monotonic', liveFractions.every((f, i) => i === 0 || f >= liveFractions[i - 1]));
  check('live progress reached 1', liveFractions[liveFractions.length - 1] === 1);
  check(
    'live installer patched client library present',
    fs.existsSync(path.join(liveData, 'libraries', 'net', 'minecraftforge', 'forge', '1.20.1-47.4.32', 'forge-1.20.1-47.4.32-client.jar'))
  );

  const liveSkip = await runInstallerProcessor({
    mcVersion: '1.20.1',
    loader: 'forge',
    loaderVersion: '47.4.32',
    javaPath: 'java',
    dataDir: liveData
  });
  check('second run short-circuits', liveSkip.skipped === true);

  // ---------------------------------------------- [8] static wiring
  console.log('\n[8] static wiring — ipc, preload, instances, UI, mock, launcher');
  const ipcJs = read('src/main/ipc.js');
  const preloadJs = read('src/main/preload.js');
  const launcherJs = read('src/main/services/launcher.js');
  const instancesJs = read('src/main/services/instances.js');
  const modalJs = read('src/renderer/components/CreateInstanceModal.jsx');
  const overlayJs = read('src/renderer/components/LaunchOverlay.jsx');
  const apiJs = read('src/renderer/lib/api.js');
  const utilJs = read('src/renderer/lib/util.js');
  const badgesCss = read('src/renderer/styles/loader-badges.css');
  const mainJsx = read('src/renderer/main.jsx');
  const modrinthJs = read('src/main/services/modrinth.js');
  const readme = read('README.md');
  const pkg = JSON.parse(read('package.json'));

  check('ipc routes forge/neoforge loader lists', /loader === 'forge' \|\| loader === 'neoforge'/.test(ipcJs) && ipcJs.includes("require('./services/forge')"));
  check('ipc exposes loaders:check', ipcJs.includes("ipcMain.handle('loaders:check'"));
  check('preload bridges loaders.check', preloadJs.includes('loaders:') && preloadJs.includes('check:'));
  check('instances LOADERS include forge + neoforge', instancesJs.includes("'forge', 'neoforge'"));

  check('create form offers Forge + NeoForge', modalJs.includes("{ id: 'forge'") && modalJs.includes("{ id: 'neoforge'"));
  check('create form checks compatibility', modalJs.includes('api.loaders.check'));
  check('create form shows incompatibility reason', modalJs.includes('notice-warn') && modalJs.includes('loaderInfo.reason'));
  check('create form disables create when incompatible', modalJs.includes('loaderInfo.compatible === false'));
  check('create form badges recommended builds', modalJs.includes('(recommended)'));
  check('launch overlay has a Mod loader stage', overlayJs.includes("{ id: 'loader', label: 'Mod loader' }"));
  check('launch overlay filters the loader stage', overlayJs.includes("stage.id !== 'loader'"));
  check('renderer labels NeoForge', utilJs.includes("return 'NeoForge'"));
  check('loader badges styled', badgesCss.includes('.badge-forge') && badgesCss.includes('.badge-neoforge'));
  check('badge sheet imported', mainJsx.includes('loader-badges.css'));

  check('mock exposes loaders.check', apiJs.includes('loaders: {') && apiJs.includes('async check('));
  check('mock has forge builds per MC version', apiJs.includes("'1.20.1': [") && apiJs.includes('47.4.32') && apiJs.includes('47.1.106'));
  check('mock loader list filters by MC for forge/neoforge', apiJs.includes('loaderVersions[loader][mcVersion]'));
  check('mrpack forge branch replaced by support', !modrinthJs.includes('not supported yet'));
  check('mrpack reads neoforge dependency', modrinthJs.includes('dependencies.neoforge'));

  check('launcher reserves a loader stage weight', /loader: \d+/.test(launcherJs));
  check('launcher runs the installer processor', launcherJs.includes('forge.ensureLoaderInstalled'));
  check('launcher merges the installed profile', launcherJs.includes('forge.mergeInheritedProfile'));
  check('forge service file exists', fs.existsSync(path.join(ROOT, 'src/main/services/forge.js')));

  check('README documents Forge/NeoForge', readme.includes('Forge & NeoForge support'));
  check('README lists verify-loaders.js', readme.includes('verify-loaders.js'));

  check('package.json version is 1.0.14', pkg.version === '1.0.14', `got ${pkg.version}`);
  check(
    'all runtime version strings say 1.0.14',
    launcherJs.includes("LAUNCHER_VERSION = '1.0.14'") &&
      preloadJs.includes("LAUNCHER_VERSION = '1.0.14'") &&
      read('src/main/services/download.js').includes('VoidLauncher/1.0.14') &&
      apiJs.includes("'1.0.14 (browser preview)'")
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
