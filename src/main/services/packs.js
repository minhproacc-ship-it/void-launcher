'use strict';

/**
 * Resource pack & shader browser + manager (v1.0.11).
 *
 * Browsing and searching run through the regular Modrinth search service
 * (projectType "resourcepack" / "shader"), so this service owns everything
 * that happens on disk instead:
 *
 *  - install: one click picks the best version for the instance's Minecraft
 *    version and drops the .zip into resourcepacks/ or shaderpacks/
 *    (sha1-verified, identical files are skipped)
 *  - list: scans both folders of an instance
 *  - checkUpdates: every pack's sha1 is looked up on Modrinth
 *    (`POST /version_files` — works for manually dropped packs too), then
 *    the project's latest version for the instance's Minecraft version is
 *    compared with the installed one
 *  - updatePacks: downloads the latest version and removes the old file
 *
 * Pack versions on Modrinth declare shader-loader tags (iris, optifine, ...)
 * rather than mod loaders, so version filtering uses the Minecraft version
 * only — never the instance loader.
 *
 * `inject` overrides (getVersions / getProject / lookupFiles / downloadFile)
 * let the regression suite exercise the whole flow without network access.
 */

const fs = require('fs');
const path = require('path');

const instancesSvc = require('./instances');
const modrinth = require('./modrinth');
const { downloadFile, sha1File } = require('./download');

const PACK_TYPES = {
  resourcepack: { folder: 'resourcepacks', label: 'Resource pack' },
  shader: { folder: 'shaderpacks', label: 'Shader pack' }
};

const PACK_FILE_PATTERN = /\.zip$/i;

function normalizeType(type) {
  const key = String(type || '').toLowerCase();
  if (!PACK_TYPES[key]) {
    throw new Error('Unknown pack type — expected "resourcepack" or "shader".');
  }
  return key;
}

function packFolder(instanceId, type) {
  return path.join(instancesSvc.getDirectory(instanceId), PACK_TYPES[type].folder);
}

function typeOfFolder(name) {
  if (name === 'shaderpacks') return 'shader';
  return 'resourcepack';
}

/** Scans resourcepacks/ and shaderpacks/ for .zip files. */
async function listPacks(instanceId) {
  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  const out = [];
  for (const type of Object.keys(PACK_TYPES)) {
    const dir = packFolder(instanceId, type);
    await fs.promises.mkdir(dir, { recursive: true });
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !PACK_FILE_PATTERN.test(entry.name)) continue;
      const stat = await fs.promises.stat(path.join(dir, entry.name));
      out.push({
        file: entry.name,
        type,
        size: stat.size,
        modified: stat.mtimeMs
      });
    }
  }
  out.sort((a, b) => a.file.localeCompare(b.file));
  return out;
}

/**
 * Resolves the pack type from the Modrinth project itself. Only used when
 * the renderer does not already know it (defence in depth: a shader that
 * lands in resourcepacks/ is a broken install).
 */
async function resolveType(projectId, services) {
  const project = await services.getProject(projectId);
  const type = String(project.projectType || '').toLowerCase();
  return PACK_TYPES[type] ? type : null;
}

/**
 * Installs a resource pack / shader into an instance with one click:
 * picks the version that best matches the instance's Minecraft version
 * (or the explicitly requested `versionId`) and downloads the primary
 * file into the matching folder.
 *
 * Returns { file, version, versionId, type, skipped } — `skipped` is true
 * when the exact same file was already on disk.
 */
async function installPack(instanceId, projectId, options = {}, onProgress, inject = {}) {
  const services = {
    getVersions: inject.getVersions || modrinth.getVersions,
    getProject: inject.getProject || modrinth.getProjectDetail,
    downloadFile: inject.downloadFile || downloadFile
  };

  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  const requestedType = options.type ? normalizeType(options.type) : null;
  const type = requestedType || (await resolveType(projectId, services));
  if (!type) {
    throw new Error('This project is not a resource pack or shader pack.');
  }

  onProgress && onProgress({ stage: 'search', detail: 'Finding a compatible version' });

  const versions = await services.getVersions(projectId, { gameVersion: instance.version });
  if (!versions.length) {
    throw new Error(
      'No version of this pack matches this instance (try another Minecraft version).'
    );
  }

  const version = options.versionId
    ? versions.find((entry) => entry.id === options.versionId) || versions[0]
    : versions[0];
  const file = modrinth.primaryFile(version);
  if (!file) throw new Error('This version has no downloadable file.');

  const dest = path.join(packFolder(instanceId, type), path.basename(file.filename));

  onProgress && onProgress({ stage: 'download', detail: `Downloading ${file.filename}` });
  const result = await services.downloadFile(file.url, dest, {
    sha1: file.hashes && file.hashes.sha1,
    size: file.size
  });

  return {
    file: file.filename,
    version: version.versionNumber,
    versionId: version.id,
    type,
    skipped: Boolean(result && result.skipped)
  };
}

/** Removes a pack file from whichever folder it lives in. */
async function removePack(instanceId, file) {
  const name = path.basename(String(file));
  if (!PACK_FILE_PATTERN.test(name)) throw new Error('Invalid pack file.');

  for (const type of Object.keys(PACK_TYPES)) {
    const dir = packFolder(instanceId, type);
    const target = path.join(dir, name);
    const resolved = path.resolve(target);
    if (!resolved.startsWith(path.resolve(dir) + path.sep)) {
      throw new Error('Invalid pack file.');
    }
    try {
      await fs.promises.access(target);
    } catch {
      continue; // not in this folder
    }
    await fs.promises.rm(target, { force: true });
    return { ok: true, type };
  }
  throw new Error('Pack file not found.');
}

/**
 * Checks every installed pack against Modrinth: each zip's sha1 is looked up
 * (`POST /version_files`), then the project's latest version for the
 * instance's Minecraft version is fetched and compared.
 */
async function checkUpdates(instanceId, inject = {}) {
  const services = {
    getVersions: inject.getVersions || modrinth.getVersions,
    getProject: inject.getProject || modrinth.getProjectDetail,
    lookupFiles: inject.lookupFiles || modrinth.lookupFiles
  };

  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  const packs = await listPacks(instanceId);
  if (!packs.length) {
    return { entries: [], checkedAt: new Date().toISOString() };
  }

  const dirOf = (type) => packFolder(instanceId, type);
  const byHash = new Map();
  for (const pack of packs) {
    pack.sha1 = await sha1File(path.join(dirOf(pack.type), pack.file));
    byHash.set(pack.sha1, pack);
  }

  const lookup = await services.lookupFiles([...byHash.keys()]);

  // Group by Modrinth project so each project is fetched only once.
  const projects = new Map();
  for (const pack of packs) {
    const version = pack.sha1 ? lookup[pack.sha1] : null;
    if (!version || !version.project_id) continue;
    if (!projects.has(version.project_id)) projects.set(version.project_id, []);
    projects.get(version.project_id).push({ pack, current: version });
  }

  const projectInfo = new Map();
  for (const projectId of projects.keys()) {
    try {
      const [project, versions] = await Promise.all([
        services.getProject(projectId),
        services.getVersions(projectId, { gameVersion: instance.version })
      ]);
      projectInfo.set(projectId, { project, latest: versions[0] || null });
    } catch {
      projectInfo.set(projectId, { project: null, latest: null });
    }
  }

  const entries = [];
  for (const pack of packs) {
    const current = pack.sha1 ? lookup[pack.sha1] : null;
    const base = {
      file: pack.file,
      type: pack.type,
      size: pack.size,
      modified: pack.modified,
      status: 'not-on-modrinth'
    };
    if (!current) {
      entries.push(base);
      continue;
    }
    const info = projectInfo.get(current.project_id) || { project: null, latest: null };
    const latest = info.latest;
    const hasUpdate = Boolean(latest && latest.id !== current.id);
    entries.push({
      ...base,
      status: hasUpdate ? 'update' : 'latest',
      projectId: current.project_id,
      projectUrl: info.project
        ? `https://modrinth.com/${info.project.projectType || 'resourcepack'}/${info.project.slug}`
        : null,
      title: info.project ? info.project.title : pack.file,
      iconUrl: info.project ? info.project.iconUrl || null : null,
      currentVersion: current.version_number,
      currentVersionId: current.id,
      newVersionId: latest ? latest.id : null,
      newVersion: latest ? latest.versionNumber : null,
      newFile: latest ? modrinth.primaryFile(latest) : null,
      changelog: latest ? String(latest.changelog || '').slice(0, 2000) : null
    });
  }

  return { entries, checkedAt: new Date().toISOString() };
}

/**
 * Bulk update: for each selected file, resolve its Modrinth project, fetch
 * the latest compatible version, download it and remove the old zip.
 */
async function updatePacks(instanceId, files, onProgress, inject = {}) {
  const services = {
    getVersions: inject.getVersions || modrinth.getVersions,
    lookupFiles: inject.lookupFiles || modrinth.lookupFiles,
    downloadFile: inject.downloadFile || downloadFile
  };

  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  const wanted = new Set((Array.isArray(files) ? files : []).map((file) => path.basename(String(file))));
  const packs = (await listPacks(instanceId)).filter((pack) => wanted.has(pack.file));
  if (!packs.length) throw new Error('No matching packs to update.');

  const total = packs.length;
  const results = [];

  for (let index = 0; index < packs.length; index++) {
    const pack = packs[index];
    const report = (detail) =>
      onProgress &&
      onProgress({
        done: index,
        total,
        detail,
        percent: total ? Math.round((index / total) * 100) : 0
      });

    report(`Checking ${pack.file}...`);
    const hash = await sha1File(path.join(packFolder(instanceId, pack.type), pack.file));
    const lookup = await services.lookupFiles([hash]);
    const current = lookup[hash];
    if (!current || !current.project_id) {
      results.push({ file: pack.file, status: 'not-on-modrinth' });
      continue;
    }

    const versions = await services.getVersions(current.project_id, {
      gameVersion: instance.version
    });
    const latest = versions[0] || null;
    if (!latest || latest.id === current.id) {
      results.push({ file: pack.file, status: 'latest', version: current.version_number });
      continue;
    }

    const file = modrinth.primaryFile(latest);
    if (!file) {
      results.push({ file: pack.file, status: 'latest', version: current.version_number });
      continue;
    }

    const target = path.join(packFolder(instanceId, pack.type), path.basename(file.filename));
    report(`Downloading ${file.filename}...`);
    await services.downloadFile(file.url, target, {
      sha1: file.hashes && file.hashes.sha1,
      size: file.size
    });

    // Only remove the old zip when the download landed under a different name.
    if (path.basename(file.filename) !== pack.file) {
      await fs.promises.rm(path.join(packFolder(instanceId, pack.type), pack.file), { force: true });
    }

    results.push({
      file: pack.file,
      newFile: path.basename(file.filename),
      status: 'updated',
      from: current.version_number,
      to: latest.versionNumber
    });
  }

  onProgress && onProgress({ done: total, total, detail: 'Updates complete', percent: 100 });
  return { results, updated: results.filter((entry) => entry.status === 'updated').length };
}

module.exports = {
  listPacks,
  installPack,
  removePack,
  checkUpdates,
  updatePacks,
  normalizeType,
  PACK_TYPES
};
