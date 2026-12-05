'use strict';

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const { fetchJson, downloadFile, downloadBatch } = require('./download');
const { exists, readJson, writeJson } = require('./util');
const paths = require('./paths');

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const RESOURCE_BASE = 'https://resources.download.minecraft.net';

const OS_NAME =
  process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
// Values used by Mojang library rules ("x86" for 32-bit) and ${arch} natives keys ("32"/"64").
const ARCH_RULE = process.arch === 'ia32' ? 'x86' : process.arch; // x86 | x64 | arm64
const ARCH_BITS = process.arch === 'ia32' ? '32' : '64';

let manifestCache = null;
let manifestCacheTime = 0;

const cachedManifestFile = () => path.join(paths.cacheDir, 'version_manifest.json');

async function getManifest(force = false) {
  if (!force && manifestCache && Date.now() - manifestCacheTime < 10 * 60 * 1000) {
    return manifestCache;
  }
  const manifest = await fetchJson(MANIFEST_URL);
  manifestCache = manifest;
  manifestCacheTime = Date.now();
  try {
    await writeJson(cachedManifestFile(), manifest);
  } catch {
    // Cache write is best-effort only.
  }
  return manifest;
}

/** All known versions, falling back to the on-disk cache when offline. */
async function listVersions() {
  try {
    const manifest = await getManifest();
    return manifest.versions || [];
  } catch (err) {
    const cached = await readJson(cachedManifestFile());
    if (cached && Array.isArray(cached.versions)) return cached.versions;
    throw err;
  }
}

/** Fetch (and cache) the full version JSON for a single Minecraft version. */
async function getVersionJson(versionId, { onProgress } = {}) {
  const manifest = await getManifest();
  const entry = (manifest.versions || []).find((v) => v.id === versionId);
  if (!entry) {
    throw new Error(`Unknown Minecraft version: ${versionId}`);
  }

  const versionFile = path.join(paths.versionsDir, versionId, `${versionId}.json`);
  if (await exists(versionFile)) {
    try {
      return JSON.parse(await fs.promises.readFile(versionFile, 'utf8'));
    } catch {
      // Fall through and re-download a broken cached file.
    }
  }

  if (onProgress) {
    onProgress({ stage: 'version', percent: 1, detail: `Fetching metadata for ${versionId}` });
  }
  const versionJson = await fetchJson(entry.url);
  await fs.promises.mkdir(path.dirname(versionFile), { recursive: true });
  await fs.promises.writeFile(versionFile, JSON.stringify(versionJson, null, 2));
  return versionJson;
}

function ruleMatchesOs(rule) {
  const os = rule.os || {};
  if (os.name === 'arch') {
    return !os.arch || os.arch === ARCH_RULE;
  }
  if (os.name && os.name !== OS_NAME) return false;
  if (os.arch && os.arch !== ARCH_RULE) return false;
  // os.version is a regex against the OS release string (only used by a few old
  // macOS libraries). We do not have an exact release string, so allow it.
  return true;
}

/**
 * Evaluates Mojang feature rules. `features` enables optional argument groups,
 * e.g. { has_custom_resolution: true }.
 */
function rulesAllow(rules, features = {}) {
  if (!rules || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    if (!ruleMatchesOs(rule)) continue;
    if (rule.features) {
      let featureMatch = true;
      for (const [feature, expected] of Object.entries(rule.features)) {
        if (Boolean(features[feature]) !== Boolean(expected)) {
          featureMatch = false;
          break;
        }
      }
      if (!featureMatch) continue;
    }
    allowed = rule.action === 'allow';
  }
  return allowed;
}

/**
 * Flattens the libraries array into concrete download jobs for this OS,
 * including the matching natives classifier of each library.
 */
function resolveLibraries(versionJson) {
  const out = [];
  for (const lib of versionJson.libraries || []) {
    if (!rulesAllow(lib.rules)) continue;
    const downloads = lib.downloads || {};

    if (downloads.artifact) {
      out.push({
        name: lib.name,
        type: 'library',
        path: path.join(paths.librariesDir, ...downloads.artifact.path.split('/')),
        url: downloads.artifact.url,
        sha1: downloads.artifact.sha1 || null,
        size: downloads.artifact.size || null
      });
    }

    const nativesKeyRaw = lib.natives ? lib.natives[OS_NAME] : null;
    if (nativesKeyRaw) {
      const nativesKey = String(nativesKeyRaw).replace(/\$\{arch\}/g, ARCH_BITS);
      const classifier = downloads.classifiers ? downloads.classifiers[nativesKey] : null;
      if (classifier) {
        out.push({
          name: `${lib.name}:${nativesKey}`,
          type: 'native',
          path: path.join(paths.librariesDir, ...classifier.path.split('/')),
          url: classifier.url,
          sha1: classifier.sha1 || null,
          size: classifier.size || null,
          exclude: (lib.extract && lib.extract.exclude) || ['META-INF/']
        });
      }
    }
  }
  return out;
}

/** Download the client jar for a version. Returns its absolute path. */
async function ensureClient(versionJson, { onProgress } = {}) {
  const client = versionJson.downloads && versionJson.downloads.client;
  if (!client) {
    throw new Error(`No client jar available for ${versionJson.id}`);
  }
  if (onProgress) {
    onProgress({ stage: 'client', percent: 3, detail: `Client jar (${formatBytes(client.size)})` });
  }
  const dest = path.join(paths.versionsDir, versionJson.id, `${versionJson.id}.jar`);
  await downloadFile(client.url, dest, { sha1: client.sha1, size: client.size });
  return dest;
}

/** Download every resolved library (vanilla + loader libraries). */
async function ensureLibraries(libraries, { onProgress } = {}) {
  const tasks = libraries.map((lib) => ({
    url: lib.url,
    dest: lib.path,
    sha1: lib.sha1,
    size: lib.size
  }));
  await downloadBatch(tasks, { concurrency: 8, onProgress });
}

/** Extract native jars into a per-version natives directory. */
async function extractNatives(libraries, nativesDir) {
  const nativeLibs = libraries.filter((lib) => lib.type === 'native');
  if (!nativeLibs.length) return nativesDir;

  await fs.promises.mkdir(nativesDir, { recursive: true });
  for (const lib of nativeLibs) {
    if (!(await exists(lib.path))) continue;
    const zip = new AdmZip(lib.path);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const excluded = (lib.exclude || []).some((prefix) => entry.entryName.startsWith(prefix));
      if (excluded) continue;
      entry.extractEntryTo(nativesDir, true, true);
    }
  }
  return nativesDir;
}

/**
 * Ensures the asset index and every asset object exist. Also mirrors assets
 * into the legacy virtual dir / instance resources dir when the index asks
 * for it (old versions only).
 */
async function ensureAssets(versionJson, gameDir, { onProgress } = {}) {
  const indexInfo = versionJson.assetIndex;
  if (!indexInfo) return;

  const indexFile = path.join(paths.assetsDir, 'indexes', `${indexInfo.id}.json`);
  await downloadFile(indexInfo.url, indexFile, { sha1: indexInfo.sha1, size: indexInfo.size });
  const index = JSON.parse(await fs.promises.readFile(indexFile, 'utf8'));

  const objects = Object.entries(index.objects || {});
  const tasks = objects.map(([logicalPath, obj]) => ({
    logicalPath,
    sha1: obj.hash,
    size: obj.size,
    url: `${RESOURCE_BASE}/${obj.hash.slice(0, 2)}/${obj.hash}`,
    dest: path.join(paths.assetsDir, 'objects', obj.hash.slice(0, 2), obj.hash)
  }));

  await downloadBatch(
    tasks.map(({ url, dest, sha1, size }) => ({ url, dest, sha1, size })),
    { concurrency: 16, onProgress }
  );

  if (index.virtual) {
    const virtualDir = path.join(paths.assetsDir, 'virtual', 'legacy');
    for (const task of tasks) {
      const target = path.join(virtualDir, ...task.logicalPath.split('/'));
      if (!(await exists(target))) {
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await fs.promises.copyFile(task.dest, target);
      }
    }
  }

  if (index.mapToResources) {
    const resourcesDir = path.join(gameDir, 'resources');
    for (const task of tasks) {
      const target = path.join(resourcesDir, ...task.logicalPath.split('/'));
      if (!(await exists(target))) {
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await fs.promises.copyFile(task.dest, target);
      }
    }
  }
}

function formatBytes(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

module.exports = {
  OS_NAME,
  getManifest,
  listVersions,
  getVersionJson,
  rulesAllow,
  resolveLibraries,
  ensureClient,
  ensureLibraries,
  extractNatives,
  ensureAssets,
  formatBytes
};
