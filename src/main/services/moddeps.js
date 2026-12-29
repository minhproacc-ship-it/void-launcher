'use strict';

/**
 * Automatic mod dependencies (v1.0.10).
 *
 * Installing a mod from Modrinth now pulls its dependencies too: the jar's
 * metadata (fabric.mod.json / quilt.mod.json) is parsed for required
 * `depends` entries and every dependency that is not already satisfied by an
 * enabled mod is fetched from Modrinth — recursively, so dependencies of
 * dependencies land in mods/ as well.
 *
 * Resolution order per dependency id:
 *   1. built-in module knowledge — Fabric API module ids such as
 *      `fabric-rendering-v1` are provided by the `fabric-api` umbrella jar
 *   2. the dependency id itself as a Modrinth project slug (underscores
 *      swapped for dashes) — what the slug equals for most mods
 *   3. a Modrinth search that only accepts an exact slug match, so nothing
 *      unrelated is ever auto-downloaded
 *
 * A disabled copy that already fits the required range is enabled instead of
 * re-downloaded, and an enabled copy that is too old is replaced (the old jar
 * is disabled, never deleted). Optional `suggests` entries are respected and
 * never auto-installed.
 */

const path = require('path');

const instancesSvc = require('./instances');
const modrinth = require('./modrinth');
const modmanager = require('./modmanager');
const { downloadFile } = require('./download');

// Dependency ids that describe the environment, not other mods.
const SKIP_DEP_IDS = new Set([
  'minecraft',
  'java',
  'fabricloader',
  'quilt_loader',
  'quiltloader',
  'forge'
]);

// Fabric API module ids (fabric-rendering-v1, fabric-resource-loader-v0, ...)
// are satisfied by the fabric-api umbrella jar on Modrinth.
const FABRIC_MODULE_PATTERN = /^fabric-[a-z0-9]+(?:-[a-z0-9]+)*-v\d+$/i;

const KNOWN_PROVIDERS = [
  {
    pattern: FABRIC_MODULE_PATTERN,
    project: 'fabric-api',
    modId: 'fabric-api',
    title: 'Fabric API'
  }
];

/** Hard caps so a pathological dependency graph cannot run away. */
const MAX_AUTO_INSTALLS = 30;
const MAX_DEPTH = 8;

function knownProvider(depId) {
  const key = String(depId || '').toLowerCase();
  return KNOWN_PROVIDERS.find((provider) => provider.pattern.test(key)) || null;
}

function slugCandidates(depId) {
  const key = String(depId || '').toLowerCase();
  const out = [];
  const push = (value) => {
    const dashed = value.replace(/_/g, '-');
    if (!out.includes(dashed)) out.push(dashed);
  };
  push(key);
  // Alias groups (fabric <-> fabric-api, ...) resolve to each other's slugs.
  for (const alias of modmanager.aliasesOf(key)) push(alias);
  return out;
}

/** True when an installed mod (by mod id) provides the given dependency id. */
function providesDependency(modId, depId) {
  if (!modId) return false;
  if (modmanager.sameModId(modId, depId)) return true;
  const known = knownProvider(depId);
  return Boolean(known && modmanager.sameModId(modId, known.modId));
}

/**
 * Whether an enabled/disabled installed mod satisfies the dependency. For
 * module ids backed by an umbrella jar (fabric-*-vN) the umbrella's own
 * version says nothing about the module version, so the range is skipped.
 */
function satisfiesDependency(mod, depId, range) {
  if (!providesDependency(mod.modId, depId)) return false;
  if (knownProvider(depId)) return true;
  return modmanager.versionInRange(mod.modVersion, range);
}

/** Required (non-optional) mod dependencies of a metadata / scanMods object. */
function collectRequiredDeps(metadata) {
  const depends = metadata && metadata.depends;
  if (!depends || typeof depends !== 'object') return [];
  const out = [];
  for (const [id, range] of Object.entries(depends)) {
    const key = String(id).toLowerCase();
    if (SKIP_DEP_IDS.has(key)) continue;
    out.push({ id: key, range: String(range == null ? '*' : range) });
  }
  return out;
}

function loaderFilterOf(instance) {
  return instance.loader === 'vanilla' ? null : instance.loader;
}

/**
 * Finds the Modrinth project that provides a dependency. Returns
 * { versions, title, via } or null when nothing trustworthy matches.
 */
async function resolveProject(dep, instance, services) {
  const filters = { gameVersion: instance.version, loader: loaderFilterOf(instance) };

  const known = knownProvider(dep.id);
  if (known) {
    const versions = await services.getVersions(known.project, filters);
    if (versions.length) return { versions, title: known.title, via: known.project };
    return null;
  }

  for (const slug of slugCandidates(dep.id)) {
    try {
      const versions = await services.getVersions(slug, filters);
      if (versions.length) return { versions, title: dep.id, via: slug };
    } catch {
      // Not a project slug — try the next candidate.
    }
  }

  // Last resort: search, but only accept an exact slug match so unrelated
  // projects are never auto-downloaded.
  try {
    const result = await services.search({ query: dep.id, projectType: 'mod', ...filters });
    const wanted = String(dep.id).toLowerCase().replace(/_/g, '-');
    const hit = (result.hits || []).find((candidate) => candidate.slug === wanted);
    if (hit) {
      const versions = await services.getVersions(hit.projectId, filters);
      if (versions.length) return { versions, title: hit.title, via: hit.slug };
    }
  } catch {
    // Search is best effort.
  }
  return null;
}

/** Enable/disable one in-memory scanMods entry, keeping `mods` in sync. */
async function setEntryEnabled(instanceId, mods, entry, enabled) {
  const result = await modmanager.setModEnabled(instanceId, entry.file, enabled);
  entry.file = result.file;
  entry.enabled = result.enabled;
  return result;
}

/**
 * Installs a Modrinth project into an instance and then automatically
 * resolves + downloads every missing required dependency (recursively).
 *
 * `inject` overrides the install / getVersions / search / downloadFile
 * services — used verbatim by the regression suite.
 *
 * Returns { file, version, dependencies, skipped, failed } where
 * dependencies: [{ id, action: 'installed'|'enabled', file, version, title,
 * verified, via? }], skipped: [{ id, file, version }] and
 * failed: [{ id, reason }].
 */
async function installModWithDependencies(instanceId, projectId, onProgress, inject = {}) {
  const services = {
    installMod: inject.installMod || modrinth.installMod,
    getVersions: inject.getVersions || modrinth.getVersions,
    search: inject.search || modrinth.search,
    downloadFile: inject.downloadFile || downloadFile
  };

  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  const modsDir = path.join(instancesSvc.getDirectory(instanceId), 'mods');
  const report = (detail) =>
    onProgress && onProgress({ type: 'mod', stage: 'dependencies', detail });

  const base = await services.installMod(instanceId, projectId, onProgress);
  const result = { file: base.file, version: base.version, dependencies: [], skipped: [], failed: [] };

  let metadata = null;
  try {
    metadata = modmanager.readModMetadata(path.join(modsDir, base.file));
  } catch {
    metadata = null;
  }

  const required = collectRequiredDeps(metadata);
  if (required.length === 0) return result;

  report(`Checking dependencies of ${base.file}`);

  const mods = await modmanager.scanMods(instanceId);
  const queue = required.map((dep) => ({ ...dep, depth: 0 }));
  const visited = new Set(required.map((dep) => dep.id));
  let downloads = 0;

  const enqueue = (depends, depth) => {
    if (depth > MAX_DEPTH) return;
    for (const dep of collectRequiredDeps({ depends })) {
      if (visited.has(dep.id)) continue;
      visited.add(dep.id);
      queue.push({ ...dep, depth });
    }
  };

  while (queue.length) {
    const dep = queue.shift();

    // 1) Already satisfied by an enabled mod.
    const enabledProvider = mods.find(
      (mod) => mod.enabled && satisfiesDependency(mod, dep.id, dep.range)
    );
    if (enabledProvider) {
      result.skipped.push({
        id: dep.id,
        file: enabledProvider.file,
        version: enabledProvider.modVersion
      });
      enqueue(enabledProvider.depends, dep.depth + 1);
      continue;
    }

    // 2) A disabled copy fits — enable it instead of downloading again.
    const disabledProvider = mods.find(
      (mod) => !mod.enabled && satisfiesDependency(mod, dep.id, dep.range)
    );
    if (disabledProvider) {
      // An enabled copy with the wrong version must not stay active next to it.
      const enabledSibling = mods.find(
        (mod) =>
          mod !== disabledProvider && mod.enabled && providesDependency(mod.modId, dep.id)
      );
      if (enabledSibling) await setEntryEnabled(instanceId, mods, enabledSibling, false);
      await setEntryEnabled(instanceId, mods, disabledProvider, true);
      result.dependencies.push({
        id: dep.id,
        action: 'enabled',
        file: disabledProvider.file,
        version: disabledProvider.modVersion,
        title: disabledProvider.modName || dep.id,
        verified: true
      });
      enqueue(disabledProvider.depends, dep.depth + 1);
      continue;
    }

    if (downloads >= MAX_AUTO_INSTALLS) {
      result.failed.push({
        id: dep.id,
        reason: `auto-install limit reached (${MAX_AUTO_INSTALLS} downloads)`
      });
      continue;
    }

    // 3) Resolve on Modrinth and download the best matching version.
    let resolved = null;
    try {
      resolved = await resolveProject(dep, instance, services);
    } catch {
      resolved = null;
    }
    if (!resolved) {
      result.failed.push({ id: dep.id, reason: 'not found on Modrinth' });
      continue;
    }

    const version =
      resolved.versions.find((entry) =>
        modmanager.versionInRange(entry.versionNumber, dep.range)
      ) || resolved.versions[0];
    const file = modrinth.primaryFile(version);
    if (!file) {
      result.failed.push({ id: dep.id, reason: 'no downloadable file' });
      continue;
    }

    // A disabled copy of exactly this version just needs re-enabling.
    const disabledSameFile = mods.find(
      (mod) => !mod.enabled && mod.file === `${file.filename}.disabled`
    );
    if (disabledSameFile) {
      await setEntryEnabled(instanceId, mods, disabledSameFile, true);
      result.dependencies.push({
        id: dep.id,
        action: 'enabled',
        file: disabledSameFile.file,
        version: disabledSameFile.modVersion,
        title: disabledSameFile.modName || resolved.title,
        verified: providesDependency(disabledSameFile.modId, dep.id)
      });
      enqueue(disabledSameFile.depends, dep.depth + 1);
      continue;
    }

    downloads += 1;
    report(`Downloading dependency ${downloads}: ${resolved.title || dep.id}`);
    const dest = path.join(modsDir, file.filename);
    try {
      await services.downloadFile(file.url, dest, {
        sha1: file.hashes && file.hashes.sha1,
        size: file.size
      });
    } catch (err) {
      result.failed.push({ id: dep.id, reason: err.message });
      continue;
    }

    let depMeta = null;
    try {
      depMeta = modmanager.readModMetadata(dest);
    } catch {
      depMeta = null;
    }

    // An enabled copy that does not satisfy the requirement is superseded:
    // keep the file around (disabled) instead of deleting it.
    const enabledAny = mods.find(
      (mod) =>
        mod.enabled &&
        mod.file !== file.filename &&
        providesDependency(mod.modId, dep.id)
    );
    if (enabledAny) await setEntryEnabled(instanceId, mods, enabledAny, false);

    const entry = {
      file: file.filename,
      enabled: true,
      size: file.size || 0,
      modified: Date.now(),
      loader: depMeta ? depMeta.loader : null,
      modId: depMeta ? depMeta.modId : null,
      modName: depMeta ? depMeta.name : null,
      modVersion: depMeta ? depMeta.version : version.versionNumber,
      depends: depMeta ? depMeta.depends : {},
      suggests: depMeta ? depMeta.suggests : {},
      breaks: depMeta ? depMeta.breaks : {},
      envClient: depMeta ? depMeta.envClient : null
    };
    const replacedIndex = mods.findIndex((mod) => mod.file === entry.file);
    if (replacedIndex >= 0) mods.splice(replacedIndex, 1);
    mods.push(entry);

    result.dependencies.push({
      id: dep.id,
      action: 'installed',
      file: file.filename,
      version: entry.modVersion,
      title: entry.modName || resolved.title || dep.id,
      verified: depMeta ? providesDependency(depMeta.modId, dep.id) : false,
      via: resolved.via
    });

    // Only recurse into jars that really provide the dependency — a wrong
    // resolution's own dependencies would be noise.
    if (depMeta && providesDependency(depMeta.modId, dep.id)) {
      enqueue(depMeta.depends, dep.depth + 1);
    }
  }

  return result;
}

module.exports = {
  installModWithDependencies,
  collectRequiredDeps,
  providesDependency,
  satisfiesDependency,
  knownProvider,
  slugCandidates,
  SKIP_DEP_IDS,
  MAX_AUTO_INSTALLS,
  MAX_DEPTH
};
