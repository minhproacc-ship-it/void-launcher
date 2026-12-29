'use strict';

/**
 * Forge + NeoForge support (v1.0.12).
 *
 * Unlike Fabric/Quilt (a plain profile merge), Forge-lineage loaders ship an
 * INSTALLER: a Java program that patches the client jar, downloads the loader
 * libraries and writes a version profile into <dataDir>/versions. The service
 * here wraps the whole lifecycle:
 *
 *  - listLoaderVersions: builds available per Minecraft version
 *    (Forge via files.minecraftforge.net promotions + maven metadata,
 *     NeoForge via maven.neoforged.net metadata — the 1.20.1 line lives
 *     under a separate `forge` artifact, newer versions under `neoforge`)
 *  - checkCompatibility: Minecraft <-> modloader matrix (era floors,
 *    per-version builds, stale pinned loader versions)
 *  - runInstallerProcessor: downloads the installer jar and runs
 *    `java -jar <installer> --installClient <dataDir>` headlessly
 *    (writes a launcher_profiles.json stub first: the installer refuses to
 *    run without one), streaming progress + log lines
 *  - mergeInheritedProfile: the installed JSON only carries the loader half
 *    (it declares `inheritsFrom: <mc>`), so launch-time merges it over the
 *    vanilla version JSON the same way Fabric profiles are merged
 *
 * Everything network-shaped accepts injected implementations so the test
 * suite can run offline units and live end-to-end checks side by side.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const { fetchJson, fetchText, downloadFile } = require('./download');
const fabric = require('./fabric');
const paths = require('./paths');
const { exists } = require('./util');

const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const FORGE_METADATA_URL = `${FORGE_MAVEN}/maven-metadata.xml`;
const FORGE_PROMOTIONS_URL =
  'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged';
// NeoForge for 1.20.1 kept the old `forge` artifact id (47.1.x builds).
const NEOFORGE_1201_METADATA_URL = `${NEOFORGE_MAVEN}/forge/maven-metadata.xml`;
const NEOFORGE_METADATA_URL = `${NEOFORGE_MAVEN}/neoforge/maven-metadata.xml`;

const CACHE_TTL = 10 * 60 * 1000;
const metadataCaches = new Map();

async function cachedText(url, fetchTextImpl) {
  const entry = metadataCaches.get(url);
  if (entry && Date.now() - entry.at < CACHE_TTL) return entry.data;
  const data = await fetchTextImpl(url);
  metadataCaches.set(url, { at: Date.now(), data });
  return data;
}

// ------------------------------------------------------------ parsing ----

function parseMavenVersions(xml) {
  const out = [];
  const re = /<version>([^<]+)<\/version>/g;
  let match;
  while ((match = re.exec(String(xml || ''))) !== null) {
    out.push(match[1]);
  }
  return out;
}

function versionTuple(value) {
  return String(value)
    .split('.')
    .map((part) => parseInt(part, 10))
    .filter((part) => Number.isFinite(part));
}

function compareTuples(a, b) {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** True when a Minecraft version is >= `floor` ("1.13", "1.20.1", "26.1"...). */
function mcAtLeast(mcVersion, floor) {
  const a = versionTuple(mcVersion);
  const b = versionTuple(floor);
  if (!a.length || !b.length) return false;
  return compareTuples(a, b) >= 0;
}

/**
 * Modern (installer-processor era) Forge builds for one Minecraft version,
 * newest first. Legacy pre-1.13 artifact ids ("1.7.10-10.13.4.1614-1.7.10",
 * trailing "-client" markers, ...) never match, so 1.12.2 and older are
 * naturally absent — the compatibility floor does the rest.
 */
function forgeBuildsFor(mcVersion, xmlVersions) {
  const prefix = `${String(mcVersion)}-`;
  return xmlVersions
    .filter((v) => v.startsWith(prefix) && /^\d+(\.\d+)+$/.test(v.slice(prefix.length)))
    .map((v) => v.slice(prefix.length))
    .sort((a, b) => compareTuples(versionTuple(b), versionTuple(a)));
}

/**
 * NeoForge build -> Minecraft version.
 *  - 47.1.106            -> 1.20.1  (the 1.20.1 line kept Forge numbering)
 *  - 20.2.93             -> 1.20.2
 *  - 21.0.167            -> 1.21    (no ".0" patch in Minecraft ids)
 *  - 21.1.269            -> 1.21.1
 *  - 26.1.0.0            -> 26.1    (year-based Minecraft ids)
 * Anything with a -alpha/-beta suffix (or a non-release shape) -> null.
 */
function neoforgeMcOf(version) {
  const id = String(version);
  if (/^47\.\d+\.\d+$/.test(id)) return '1.20.1';
  const match = /^(\d+)\.(\d+)\.\d+(\.\d+)?$/.exec(id);
  if (!match) return null;
  const major = parseInt(match[1], 10);
  const minor = parseInt(match[2], 10);
  if (major >= 26) return `${major}.${minor}`; // year-based Minecraft ids
  return minor === 0 ? `1.${major}` : `1.${major}.${minor}`;
}

/** Loader versions for a Minecraft version, newest first. */
async function listLoaderVersions(mcVersion, loader, deps = {}) {
  const fetchTextImpl = deps.fetchTextImpl || fetchText;
  const fetchJsonImpl = deps.fetchJsonImpl || fetchJson;

  if (loader === 'forge') {
    const xml = await cachedText(FORGE_METADATA_URL, fetchTextImpl);
    const builds = forgeBuildsFor(mcVersion, parseMavenVersions(xml));
    let recommended = null;
    let latest = null;
    try {
      const promos = await cachedJson(FORGE_PROMOTIONS_URL, fetchJsonImpl);
      recommended = (promos.promos || {})[`${mcVersion}-recommended`] || null;
      latest = (promos.promos || {})[`${mcVersion}-latest`] || null;
    } catch {
      // Promotions only provide the "recommended/latest" badges; the build
      // list from maven metadata is enough without them.
    }
    return builds.slice(0, 25).map((build) => ({
      version: build,
      stable: true,
      recommended: build === recommended,
      latest: build === latest
    }));
  }

  if (loader === 'neoforge') {
    let entries;
    if (String(mcVersion) === '1.20.1') {
      const xml = await cachedText(NEOFORGE_1201_METADATA_URL, fetchTextImpl);
      entries = parseMavenVersions(xml)
        .filter((v) => /^1\.20\.1-(47\.\d+\.\d+)$/.test(v))
        .map((v) => v.slice('1.20.1-'.length))
        .sort((a, b) => compareTuples(versionTuple(b), versionTuple(a)));
    } else {
      const xml = await cachedText(NEOFORGE_METADATA_URL, fetchTextImpl);
      entries = parseMavenVersions(xml)
        .map((v) => ({ v, mc: neoforgeMcOf(v) }))
        .filter((entry) => entry.mc === mcVersion)
        .map((entry) => entry.v)
        .sort((a, b) => compareTuples(versionTuple(b), versionTuple(a)));
    }
    return entries.slice(0, 25).map((version, index) => ({
      version,
      stable: true,
      recommended: index === 0,
      latest: index === 0
    }));
  }

  throw new Error(`Unsupported loader: ${loader}`);
}

let promosJsonCache = null;
let promosJsonCacheTime = 0;

async function cachedJson(url, fetchJsonImpl) {
  if (url !== FORGE_PROMOTIONS_URL) return fetchJsonImpl(url);
  if (promosJsonCache && Date.now() - promosJsonCacheTime < CACHE_TTL) {
    return promosJsonCache;
  }
  const data = await fetchJsonImpl(url);
  promosJsonCache = data;
  promosJsonCacheTime = Date.now();
  return data;
}

// ------------------------------------------------------ compatibility ----

const LOADER_FLOORS = {
  forge: { mc: '1.13', label: 'Minecraft 1.13' },
  neoforge: { mc: '1.20.1', label: 'Minecraft 1.20.1' }
};

/**
 * Minecraft <-> modloader compatibility. One call answers "can this loader
 * run this Minecraft version at all" plus the version list to pick from,
 * so the create-instance form can warn before anything is downloaded.
 */
async function checkCompatibility(mcVersion, loader, loaderVersion = null, deps = {}) {
  if (!loader || loader === 'vanilla') {
    return { loader: 'vanilla', mcVersion, compatible: true, reason: null, versions: [] };
  }

  const base = { loader, mcVersion, compatible: false, reason: null, versions: [] };

  if (loader === 'fabric' || loader === 'quilt') {
    const listImpl = deps.fabricListImpl || fabric.listLoaderVersions;
    let versions;
    try {
      versions = await listImpl(mcVersion, loader);
    } catch (err) {
      return { ...base, reason: `Could not check ${loader} support: ${err.message}` };
    }
    if (!versions.length) {
      return { ...base, reason: `No ${loader} build exists for Minecraft ${mcVersion}.` };
    }
    if (loaderVersion && !versions.some((entry) => entry.version === loaderVersion)) {
      return {
        ...base,
        versions,
        reason: `${loader} ${loaderVersion} is not available for Minecraft ${mcVersion}.`
      };
    }
    return { ...base, compatible: true, versions };
  }

  if (loader === 'forge' || loader === 'neoforge') {
    const floor = LOADER_FLOORS[loader];
    if (!mcAtLeast(mcVersion, floor.mc)) {
      return {
        ...base,
        reason: `${loaderLabel(loader)} only exists from ${floor.label} onward.`
      };
    }
    let versions;
    try {
      versions = await listLoaderVersions(mcVersion, loader, deps);
    } catch (err) {
      return { ...base, reason: `Could not check ${loader} support: ${err.message}` };
    }
    if (!versions.length) {
      return { ...base, reason: `No ${loader} build exists for Minecraft ${mcVersion}.` };
    }
    if (loaderVersion && !versions.some((entry) => entry.version === loaderVersion)) {
      return {
        ...base,
        versions,
        reason: `${loaderLabel(loader)} ${loaderVersion} does not exist for Minecraft ${mcVersion}.`
      };
    }
    return { ...base, compatible: true, versions };
  }

  throw new Error(`Unsupported loader: ${loader}`);
}

function loaderLabel(loader) {
  if (loader === 'neoforge') return 'NeoForge';
  if (loader === 'forge') return 'Forge';
  return String(loader || 'unknown');
}

// ------------------------------------------------------------ installer ---

/** Where the installer jar for a loader build can be downloaded from. */
function installerUrl(mcVersion, loader, loaderVersion) {
  if (loader === 'forge') {
    return `${FORGE_MAVEN}/${mcVersion}-${loaderVersion}/forge-${mcVersion}-${loaderVersion}-installer.jar`;
  }
  if (loader === 'neoforge') {
    return String(mcVersion) === '1.20.1'
      ? `${NEOFORGE_MAVEN}/forge/${mcVersion}-${loaderVersion}/forge-${mcVersion}-${loaderVersion}-installer.jar`
      : `${NEOFORGE_MAVEN}/neoforge/${loaderVersion}/neoforge-${loaderVersion}-installer.jar`;
  }
  throw new Error(`Unsupported loader: ${loader}`);
}

/**
 * The version id the installer writes into versions/. Forge keeps
 * "<mc>-forge-<build>"; NeoForge (1.20.2+) uses bare "neoforge-<build>",
 * while the 1.20.1 line (47.x) still writes a forge-style id.
 */
function installedVersionId(mcVersion, loader, loaderVersion) {
  if (loader === 'forge') {
    return `${mcVersion}-forge-${loaderVersion}`;
  }
  if (loader === 'neoforge') {
    return String(mcVersion) === '1.20.1'
      ? `${mcVersion}-forge-${loaderVersion}`
      : `neoforge-${loaderVersion}`;
  }
  throw new Error(`Unsupported loader: ${loader}`);
}

async function readInstalledVersionJson(installedId, dataDir) {
  const file = path.join(dataDir, 'versions', installedId, `${installedId}.json`);
  if (!(await exists(file))) return null;
  try {
    return JSON.parse(await fs.promises.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Forge installers refuse to start when the target has no launcher profile
 * ("There is no Minecraft launcher profile ... you need to run the launcher
 * first"). Every third-party launcher writes this stub instead.
 */
async function ensureLauncherProfilesStub(dataDir) {
  const file = path.join(dataDir, 'launcher_profiles.json');
  if (await exists(file)) return false;
  await fs.promises.writeFile(
    file,
    JSON.stringify({ profiles: {}, settings: {}, version: 3 }, null, 2)
  );
  return true;
}

function makeLineSplitter(callback) {
  let buffer = '';
  return (chunk) => {
    buffer += chunk.toString('utf8');
    const parts = buffer.split('\n');
    buffer = parts.pop();
    for (const part of parts) {
      const line = part.replace(/\r$/, '');
      if (line.trim()) callback(line);
    }
  };
}

/**
 * Tracks installer progress from its console output. The phases are
 * recognisable in both Forge and NeoForge installers:
 *   download phase -> "Considering library" / "Downloading library from"
 *   processor phase -> "Patching ..." (binpatch application is by far the
 *   longest step), then "Injecting profile" and "Successfully installed".
 */
function makeProgressTracker(report) {
  let fraction = 0.01;
  let phase = 'download';
  let downloadLines = 0;
  let patchLines = 0;
  return (line) => {
    if (/Downloading library|Download completed|Considering /.test(line)) {
      downloadLines += 1;
      fraction = Math.max(fraction, Math.min(0.5, 0.02 + downloadLines * 0.02));
    } else if (/Patching |Running processors|Extracting /.test(line)) {
      if (phase !== 'processors') fraction = Math.max(fraction, 0.5);
      phase = 'processors';
      patchLines += 1;
      fraction = Math.max(fraction, Math.min(0.95, 0.5 + patchLines * 0.0006));
    } else if (/Injecting profile/.test(line)) {
      fraction = Math.max(fraction, 0.96);
    } else if (/Successfully installed/.test(line)) {
      fraction = Math.max(fraction, 0.99);
    }
    report(fraction, line);
  };
}

/**
 * Runs the Forge/NeoForge installer processor headlessly:
 *   java -jar <installer> --installClient <dataDir>
 *
 * Success is NOT just "exit code 0": the installer is known to exit 0 after
 * "There was an error during installation", so the expected version JSON
 * must exist afterwards and the log must be free of the known failure text.
 */
async function runInstallerProcessor(
  { mcVersion, loader, loaderVersion, javaPath, dataDir = paths.dataDir, onLine, onProgress },
  { spawnImpl = spawn, downloadFileImpl = downloadFile } = {}
) {
  const installedId = installedVersionId(mcVersion, loader, loaderVersion);
  const alreadyInstalled = await readInstalledVersionJson(installedId, dataDir);
  if (alreadyInstalled) {
    return { skipped: true, installedId, loaderVersion, versionJson: alreadyInstalled };
  }

  await fs.promises.mkdir(path.join(dataDir, 'versions'), { recursive: true });
  await fs.promises.mkdir(path.join(dataDir, 'libraries'), { recursive: true });
  await ensureLauncherProfilesStub(dataDir);

  const report = (fraction, detail) => {
    if (onProgress) onProgress(Math.max(0, Math.min(1, fraction)), detail);
  };

  const url = installerUrl(mcVersion, loader, loaderVersion);
  const installerPath = path.join(
    paths.cacheDir,
    'installers',
    `${loader}-${mcVersion}-${loaderVersion}-installer.jar`
  );
  report(0.01, `Downloading ${loaderLabel(loader)} ${loaderVersion} installer`);
  await downloadFileImpl(url, installerPath, {
    onBytes: (bytes, total) => {
      const fraction = total ? bytes / total : 0.2;
      report(0.01 + fraction * 0.04, `Downloading installer (${Math.round(fraction * 100)}%)`);
    }
  });

  const log = [];
  const pushLog = (line) => {
    log.push(line);
    if (onLine) onLine(`[${loaderLabel(loader)} installer] ${line}`);
  };
  const track = makeProgressTracker((fraction, line) => report(fraction, line));

  const attempt = () =>
    new Promise((resolve, reject) => {
      let child;
      try {
        child = spawnImpl(javaPath, ['-jar', installerPath, '--installClient', dataDir], {
          cwd: dataDir,
          stdio: ['ignore', 'pipe', 'pipe']
        });
      } catch (err) {
        reject(new Error(`Could not start the ${loaderLabel(loader)} installer: ${err.message}`));
        return;
      }

      const onOutput = (line) => {
        pushLog(line);
        track(line);
      };
      const stdoutSplitter = makeLineSplitter(onOutput);
      const stderrSplitter = makeLineSplitter(onOutput);
      child.stdout.on('data', stdoutSplitter);
      child.stderr.on('data', stderrSplitter);

      child.on('error', (err) => {
        reject(new Error(`The ${loaderLabel(loader)} installer could not run: ${err.message}`));
      });

      child.on('close', async (code) => {
        const tail = log.slice(-4).join(' | ');
        if (code !== 0) {
          reject(new Error(`The ${loaderLabel(loader)} installer failed (exit ${code}). ${tail}`));
          return;
        }
        if (/There was an error during installation/.test(log.join('\n'))) {
          reject(new Error(`The ${loaderLabel(loader)} installer reported an error. ${tail}`));
          return;
        }
        const versionJson = await readInstalledVersionJson(installedId, dataDir);
        if (!versionJson) {
          reject(
            new Error(
              `The ${loaderLabel(loader)} installer finished but did not create ${installedId}. ${tail}`
            )
          );
          return;
        }
        report(1, `${loaderLabel(loader)} ${loaderVersion} installed`);
        resolve({ skipped: false, installedId, loaderVersion, versionJson });
      });
    });

  try {
    return await attempt();
  } catch (err) {
    // A truncated cached installer jar fails instantly with "Invalid or
    // corrupt jarfile". Installer jars carry no published checksum, so this
    // is detected here instead: drop the cache and try one fresh download.
    if (!/Invalid or corrupt jarfile/.test(err.message)) throw err;
    log.length = 0;
    if (onLine) onLine(`[${loaderLabel(loader)} installer] Cached installer was corrupt — re-downloading`);
    await fs.promises.rm(installerPath, { force: true });
    await downloadFileImpl(url, installerPath);
    return await attempt();
  }
}

/**
 * Launch-time entry point: resolves the pinned (or newest) loader build for
 * an instance and makes sure its version profile is installed. Re-runs are
 * free — an existing version JSON short-circuits the installer.
 */
async function ensureLoaderInstalled(instance, { javaPath, onLine, onProgress, dataDir, deps } = {}) {
  const mcVersion = instance.version;
  let loaderVersion = instance.loaderVersion;
  if (!loaderVersion) {
    const versions = await listLoaderVersions(mcVersion, instance.loader, deps);
    if (!versions.length) {
      throw new Error(
        `No ${loaderLabel(instance.loader)} build exists for Minecraft ${mcVersion}.`
      );
    }
    const pick = versions.find((entry) => entry.recommended) || versions[0];
    loaderVersion = pick.version;
  }
  return runInstallerProcessor(
    { mcVersion, loader: instance.loader, loaderVersion, javaPath, dataDir, onLine, onProgress },
    deps
  );
}

/**
 * The installer's version JSON only carries the loader half
 * (`inheritsFrom: <mc>`), so it is layered over the vanilla JSON — loader
 * libraries and arguments first, mirroring the Fabric profile merge.
 */
function mergeInheritedProfile(vanillaJson, installedJson) {
  const loaderGame = (installedJson.arguments && installedJson.arguments.game) ||
    (installedJson.minecraftArguments
      ? String(installedJson.minecraftArguments).trim().split(/\s+/)
      : []);
  const loaderJvm = (installedJson.arguments && installedJson.arguments.jvm) || [];
  return {
    ...vanillaJson,
    id: installedJson.id || vanillaJson.id,
    mainClass: installedJson.mainClass || vanillaJson.mainClass,
    libraries: [...(installedJson.libraries || []), ...(vanillaJson.libraries || [])],
    arguments: {
      game: [
        ...loaderGame,
        ...((vanillaJson.arguments && vanillaJson.arguments.game) || [])
      ],
      jvm: [
        ...loaderJvm,
        ...((vanillaJson.arguments && vanillaJson.arguments.jvm) || [])
      ]
    },
    minecraftArguments: vanillaJson.minecraftArguments || null
  };
}

function clearCaches() {
  metadataCaches.clear();
  promosJsonCache = null;
  promosJsonCacheTime = 0;
}

module.exports = {
  LOADER_FLOORS,
  listLoaderVersions,
  checkCompatibility,
  installerUrl,
  installedVersionId,
  readInstalledVersionJson,
  ensureLauncherProfilesStub,
  runInstallerProcessor,
  ensureLoaderInstalled,
  mergeInheritedProfile,
  parseMavenVersions,
  forgeBuildsFor,
  neoforgeMcOf,
  mcAtLeast,
  loaderLabel,
  clearCaches
};
