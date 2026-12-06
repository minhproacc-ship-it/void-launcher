'use strict';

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

const accounts = require('../src/main/services/accounts.js');
const mojang = require('../src/main/services/mojang.js');
const fabric = require('../src/main/services/fabric.js');
const modrinth = require('../src/main/services/modrinth.js');
const launcher = require('../src/main/services/launcher.js');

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
  // ---------------------------------------------------------- accounts
  console.log('\n[accounts] offline UUID algorithm');
  const account = await accounts.create('Steve');
  check('create returns account', account && account.name === 'Steve');
  check('uuid is formatted v3', /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(account.uuid), account.uuid);
  const dup = await accounts.create('Steve').then(() => false).catch(() => true);
  check('duplicate name rejected', dup);
  const bad = await accounts.create('x').then(() => false).catch(() => true);
  check('invalid name rejected', bad);

  // ------------------------------------------------------------- mojang
  console.log('\n[mojang] version manifest (live API)');
  const versions = await mojang.listVersions();
  check('manifest has versions', Array.isArray(versions) && versions.length > 100, `got ${versions.length}`);
  check('manifest contains 1.20.1', versions.some((v) => v.id === '1.20.1'));

  const versionJson = await mojang.getVersionJson('1.20.1');
  check('version json downloads client', Boolean(versionJson.downloads && versionJson.downloads.client.sha1));
  check('version json has assetIndex', Boolean(versionJson.assetIndex && versionJson.assetIndex.id));
  check('version json has many libraries', (versionJson.libraries || []).length > 40, `got ${(versionJson.libraries || []).length}`);

  console.log('\n[mojang] library rules');
  check('allow-all + disallow osx on this OS', mojang.rulesAllow([{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }]));
  check('osx-only lib rejected on this OS', !mojang.rulesAllow([{ action: 'allow', os: { name: 'osx' } }]));
  check('no rules = allowed', mojang.rulesAllow(undefined));
  check('feature rule on', mojang.rulesAllow([{ action: 'allow', features: { has_custom_resolution: true } }], { has_custom_resolution: true }));
  check('feature rule off', !mojang.rulesAllow([{ action: 'allow', features: { has_custom_resolution: true } }], {}));

  const libs = mojang.resolveLibraries(versionJson);
  check('resolved libraries non-empty', libs.length > 0, `got ${libs.length}`);
  check('all lib paths inside libraries dir', libs.every((lib) => lib.path.startsWith('/tmp/void-test/userData/libraries')));

  // Modern versions (1.19+, LWJGL 3) ship natives as plain libraries without
  // classifiers; legacy versions (LWJGL 2) use natives-* classifiers.
  const legacyJson = await mojang.getVersionJson('1.12.2');
  const legacyLibs = mojang.resolveLibraries(legacyJson);
  const natives = legacyLibs.filter((lib) => lib.type === 'native');
  check('natives resolved for legacy version', natives.length > 0, `got ${natives.length}`);
  check('legacy natives carry exclude rules', natives.every((lib) => lib.exclude.includes('META-INF/')));

  // ------------------------------------------------------------- fabric
  console.log('\n[fabric] meta API (live)');
  const fabricLoaders = await fabric.listLoaderVersions('1.20.1', 'fabric');
  check('fabric loader versions listed', fabricLoaders.length > 0, `got ${fabricLoaders.length}`);
  const profile = await fabric.getLoaderProfile('1.20.1', 'fabric', fabricLoaders[0].version);
  check('profile mainClass KnotClient', /KnotClient/.test(profile.mainClass || ''), profile.mainClass);
  const loaderLibs = fabric.resolveLoaderLibraries(profile);
  check('loader libraries resolved', loaderLibs.length > 3, `got ${loaderLibs.length}`);
  check('loader lib urls on maven', loaderLibs.every((lib) => /^https:\/\/maven\./.test(lib.url)));
  const merged = fabric.mergeProfile(versionJson, profile, 'fabric', fabricLoaders[0].version);
  check('merged keeps loader mainClass', merged.mainClass === profile.mainClass);
  check('merged libraries stacked', merged.libraries.length > versionJson.libraries.length);

  const quiltLoaders = await fabric.listLoaderVersions('1.20.1', 'quilt');
  check('quilt loader versions listed', quiltLoaders.length > 0, `got ${quiltLoaders.length}`);

  // ----------------------------------------------------------- modrinth
  console.log('\n[modrinth] live API');
  const search = await modrinth.search({ query: 'sodium', projectType: 'mod', limit: 5 });
  check('search returns hits', search.hits.length > 0, `got ${search.hits.length}`);
  check('top hit is Sodium', /sodium/i.test(search.hits[0].title), search.hits[0].title);
  check('hits have downloads', search.hits.every((hit) => Number.isFinite(hit.downloads) && hit.downloads > 0));

  const versionsForProject = await modrinth.getVersions(search.hits[0].projectId, {
    gameVersion: '1.20.1',
    loader: 'fabric'
  });
  check('project versions listed', versionsForProject.length > 0, `got ${versionsForProject.length}`);
  check('versions have files', versionsForProject[0].files.length > 0);

  const packSearch = await modrinth.search({ query: 'fabulously optimized', projectType: 'modpack', limit: 3 });
  check('modpack search works', packSearch.hits.length > 0, packSearch.hits[0] && packSearch.hits[0].title);

  // ----------------------------------------------------------- launcher
  console.log('\n[launcher] java requirements + argv');
  check('1.16.5 needs java 8', launcher.requiredJavaMajor('1.16.5') === 8);
  check('1.17.1 needs java 16', launcher.requiredJavaMajor('1.17.1') === 16);
  check('1.18.2 needs java 17', launcher.requiredJavaMajor('1.18.2') === 17);
  check('1.20.1 needs java 17', launcher.requiredJavaMajor('1.20.1') === 17);
  check('1.20.5 needs java 21', launcher.requiredJavaMajor('1.20.5') === 21);
  check('1.21.4 needs java 21', launcher.requiredJavaMajor('1.21.4') === 21);

  const fakeAccount = { name: 'Steve', uuid: 'b50ad385-829d-3141-a216-7e7d7539ba7f' };
  const argv = launcher.buildArgv({
    mergedJson: {
      id: 'fabric-0.16.9-1.20.1',
      type: 'release',
      mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
      arguments: {
        jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'],
        game: [
          '--username ${auth_player_name}',
          '--uuid ${auth_uuid}',
          '--accessToken ${auth_access_token}',
          { rules: [{ action: 'allow', features: { has_custom_resolution: true } }], value: '--width ${resolution_width}' }
        ]
      },
      assets: '5'
    },
    instance: { javaArgs: '-XX:+UseG1GC' },
    instanceDir: '/tmp/game',
    nativesDir: '/tmp/natives',
    clientJar: '/tmp/client.jar',
    classpath: ['/tmp/lib1.jar', '/tmp/client.jar'],
    account: fakeAccount,
    ramMB: 4096,
    extraJvmArgs: ['-XX:+UseG1GC'],
    width: 854,
    height: 480
  });

  check('argv sets heap (MB, unit-suffixed)', argv.includes('-Xmx4096m') && argv.includes('-Xms512m'));
  check('argv includes custom jvm args', argv.includes('-XX:+UseG1GC'));
  check('argv classpath joined', argv.some((arg) => arg.includes('/tmp/lib1.jar')));
  check('argv mainClass present', argv.includes('net.fabricmc.loader.impl.launch.knot.KnotClient'));
  check('username substituted', argv.includes('--username Steve'));
  check('uuid dashed stripped', argv.includes('--uuid b50ad385829d3141a2167e7d7539ba7f'));
  check('resolution feature applied', argv.includes('--width 854'));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
