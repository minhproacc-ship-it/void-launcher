'use strict';

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const { fetchJson, downloadFile, downloadBatch } = require('./download');
const { exists, copyDir } = require('./util');
const instancesSvc = require('./instances');
const paths = require('./paths');

const API = 'https://api.modrinth.com/v2';

const SORT_INDEXES = ['relevance', 'downloads', 'newest', 'updated', 'follows'];

function buildFacets(params) {
  const facets = [[`project_type:${params.projectType || 'mod'}`]];
  if (params.gameVersion) facets.push([`versions:${params.gameVersion}`]);
  if (params.loader) facets.push([`categories:${params.loader}`]);
  if (params.category) facets.push([`categories:${params.category}`]);
  return JSON.stringify(facets);
}

function mapSearchHit(hit) {
  return {
    projectId: hit.project_id,
    slug: hit.slug,
    title: hit.title,
    description: hit.description,
    author: String(hit.author || '').trim(),
    iconUrl: hit.icon_url || null,
    downloads: hit.downloads || 0,
    follows: hit.follows || 0,
    categories: hit.categories || [],
    versions: hit.versions || [],
    latestVersion: hit.latest_version || null,
    // v1.0.11: the pack browser needs to know whether a hit is a resource
    // pack or a shader pack (also handy for every other project type).
    projectType: hit.project_type || 'mod'
  };
}

function mapVersion(version) {
  return {
    id: version.id,
    name: version.name,
    versionNumber: version.version_number,
    versionType: version.version_type,
    gameVersions: version.game_versions || [],
    loaders: version.loaders || [],
    dateCreated: version.date_created || null,
    changelog: String(version.changelog || '').slice(0, 3000),
    files: (version.files || []).map((file) => ({
      url: file.url,
      filename: file.filename,
      primary: Boolean(file.primary),
      size: file.size || 0,
      hashes: file.hashes || {}
    }))
  };
}

/** Search the Modrinth catalog (mods, modpacks, ...). */
async function search(params) {
  const query = new URLSearchParams({
    query: String(params.query || ''),
    offset: String(params.offset ?? 0),
    limit: String(params.limit ?? 20),
    index: SORT_INDEXES.includes(params.index) ? params.index : 'relevance',
    facets: buildFacets(params)
  });
  const data = await fetchJson(`${API}/search?${query.toString()}`);
  return {
    hits: (data.hits || []).map(mapSearchHit),
    total: data.total_hits || 0
  };
}

/** Version list for a project, optionally filtered by MC version and loader. */
async function getVersions(projectId, { gameVersion, loader } = {}) {
  const query = new URLSearchParams();
  if (gameVersion) query.set('game_versions', JSON.stringify([gameVersion]));
  if (loader) query.set('loaders', JSON.stringify([loader]));

  let url = `${API}/project/${encodeURIComponent(projectId)}/version`;
  if (query.toString()) url += `?${query.toString()}`;

  let versions = await fetchJson(url);
  if (!Array.isArray(versions) || versions.length === 0) {
    // Retry without filters so users still get *something* installable.
    versions = await fetchJson(`${API}/project/${encodeURIComponent(projectId)}/version`);
  }
  return (Array.isArray(versions) ? versions : []).map(mapVersion);
}

async function getModpackVersions(projectId) {
  return getVersions(projectId, {});
}

/** Basic project info (slug, title) — used by the mod manager update links. */
async function getProject(projectId) {
  const data = await fetchJson(`${API}/project/${encodeURIComponent(projectId)}`);
  return {
    id: data.id,
    slug: data.slug,
    title: data.title,
    projectType: data.project_type || 'mod'
  };
}

/**
 * Full project detail for the pack browser preview (v1.0.11): description,
 * icon and the screenshot gallery used for the big preview image.
 */
async function getProjectDetail(projectId) {
  const data = await fetchJson(`${API}/project/${encodeURIComponent(projectId)}`);
  return {
    id: data.id,
    slug: data.slug,
    title: data.title,
    description: data.description || '',
    projectType: data.project_type || 'mod',
    iconUrl: data.icon_url || null,
    downloads: data.downloads || 0,
    follows: data.follows || 0,
    gallery: (Array.isArray(data.gallery) ? data.gallery : []).map((shot) => ({
      url: shot.url,
      title: shot.title || null
    }))
  };
}

/**
 * Batch file lookup: maps every known sha1 to the Modrinth version the file
 * belongs to. Unknown hashes are simply absent from the response.
 */
async function lookupFiles(hashes) {
  if (!Array.isArray(hashes) || hashes.length === 0) return {};
  const data = await fetchJson(`${API}/version_files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ algorithm: 'sha1', hashes })
  });
  return data && typeof data === 'object' ? data : {};
}

function primaryFile(version) {
  return version.files.find((file) => file.primary) || version.files[0] || null;
}

/**
 * Installs a mod into an instance: picks the version that best matches the
 * instance's Minecraft version + loader, then drops the jar into mods/.
 */
async function installMod(instanceId, projectId, onProgress) {
  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  onProgress({ type: 'mod', stage: 'search', detail: 'Finding a compatible version' });

  const loaderFilter = instance.loader === 'vanilla' ? null : instance.loader;
  let versions = await getVersions(projectId, {
    gameVersion: instance.version,
    loader: loaderFilter
  });
  if (!versions.length) {
    versions = await getVersions(projectId, { gameVersion: instance.version });
  }
  if (!versions.length) {
    throw new Error(
      'No version of this project matches this instance (try another loader or Minecraft version).'
    );
  }

  const version = versions[0];
  const file = primaryFile(version);
  if (!file) throw new Error('This version has no downloadable file.');

  const dest = path.join(
    instancesSvc.getDirectory(instanceId),
    'mods',
    path.basename(file.filename)
  );

  onProgress({ type: 'mod', stage: 'download', detail: `Downloading ${file.filename}` });
  await downloadFile(file.url, dest, { sha1: file.hashes && file.hashes.sha1, size: file.size });

  return { file: file.filename, version: version.versionNumber };
}

/** Guards against path traversal inside .mrpack files. */
function safeJoin(root, relative) {
  const target = path.resolve(root, relative);
  const rootResolved = path.resolve(root);
  if (target !== rootResolved && !target.startsWith(rootResolved + path.sep)) {
    throw new Error(`Modpack file escapes the instance folder: ${relative}`);
  }
  return target;
}

/**
 * Full .mrpack installation:
 *  1. download the modpack archive
 *  2. parse modrinth.index.json (files, dependencies, hashes)
 *  3. create an instance for the pack's MC version + loader
 *  4. download every client-compatible file with sha1 verification
 *  5. copy the overrides folder (configs, saves, options, ...)
 */
async function installModpack(projectId, versionId, onProgress) {
  onProgress({ type: 'modpack', stage: 'search', detail: 'Fetching modpack versions' });

  const versions = await getModpackVersions(projectId);
  const version = versions.find((v) => v.id === versionId) || versions[0];
  if (!version) throw new Error('Modpack version not found.');

  const file = primaryFile(version);
  if (!file || !/\.mrpack$/i.test(file.filename)) {
    throw new Error('This modpack version has no .mrpack download.');
  }

  onProgress({ type: 'modpack', stage: 'download', detail: `Downloading ${file.filename}` });
  const mrpackPath = path.join(paths.cacheDir, 'mrpack', `${version.id}.mrpack`);
  await downloadFile(file.url, mrpackPath, {
    sha1: file.hashes && file.hashes.sha1,
    size: file.size
  });

  const extractDir = path.join(paths.cacheDir, 'mrpack', `${version.id}-extracted`);
  await fs.promises.rm(extractDir, { recursive: true, force: true });
  const zip = new AdmZip(mrpackPath);
  zip.extractAllTo(extractDir, true);

  const index = JSON.parse(
    await fs.promises.readFile(path.join(extractDir, 'modrinth.index.json'), 'utf8')
  );
  if (String(index.game || '').toLowerCase() !== 'minecraft') {
    throw new Error('This .mrpack is not a Minecraft modpack.');
  }
  if (typeof index.formatVersion !== 'number' || index.formatVersion > 1) {
    throw new Error(`Unsupported .mrpack format version: ${index.formatVersion}`);
  }

  const dependencies = index.dependencies || {};
  const mcVersion = dependencies.minecraft;
  if (!mcVersion) throw new Error('The modpack index has no Minecraft version.');

  // v1.0.12: .mrpack packs pin their loader through these dependency keys
  // ("forge": "47.4.32", "neoforge": "21.1.269"). The 1.20.1 NeoForge line
  // kept Forge-style ids, and some packs ship the "<mc>-" prefix, so strip
  // it — the forge service handles both shapes.
  const loader = dependencies['fabric-loader']
    ? 'fabric'
    : dependencies['quilt-loader']
      ? 'quilt'
      : dependencies.neoforge
        ? 'neoforge'
        : dependencies.forge
          ? 'forge'
          : 'vanilla';
  const rawLoaderVersion =
    dependencies['fabric-loader'] ||
    dependencies['quilt-loader'] ||
    dependencies.neoforge ||
    dependencies.forge ||
    null;
  const loaderVersion = rawLoaderVersion
    ? String(rawLoaderVersion).startsWith(`${mcVersion}-`)
      ? String(rawLoaderVersion).slice(mcVersion.length + 1)
      : String(rawLoaderVersion)
    : null;

  const packName = String(index.name || version.name || 'Modpack').trim().slice(0, 40);

  const instance = await instancesSvc.create({
    name: packName,
    version: mcVersion,
    loader,
    loaderVersion,
    modpack: {
      projectId: String(projectId),
      versionId: version.id,
      title: packName,
      iconUrl: null
    }
  });

  const instanceDir = instancesSvc.getDirectory(instance.id);

  try {
    // Files marked client:unsupported are skipped, optional client mods are kept.
    const files = (index.files || []).filter((entry) => {
      if (!entry.path || !Array.isArray(entry.downloads) || entry.downloads.length === 0) {
        return false;
      }
      if (entry.env && entry.env.client === 'unsupported') return false;
      return true;
    });

    onProgress({
      type: 'modpack',
      stage: 'files',
      detail: `Preparing ${files.length} files`,
      percent: 0
    });

    const tasks = files.map((entry) => ({
      url: entry.downloads[0],
      dest: safeJoin(instanceDir, entry.path),
      sha1: entry.hashes && entry.hashes.sha1,
      size: entry.fileSize || null
    }));

    await downloadBatch(tasks, {
      concurrency: 8,
      onProgress: (progress) =>
        onProgress({
          type: 'modpack',
          stage: 'files',
          detail: `Downloading files ${progress.doneFiles}/${progress.totalFiles}`,
          percent: progress.totalFiles
            ? Math.round((progress.doneFiles / progress.totalFiles) * 100)
            : null
        })
    });

    const overridesDir = path.join(extractDir, 'overrides');
    if (await exists(overridesDir)) {
      onProgress({
        type: 'modpack',
        stage: 'overrides',
        detail: 'Applying configs and settings',
        percent: 100
      });
      await copyDir(overridesDir, instanceDir);
    }
  } catch (err) {
    // Do not leave a half-installed pack behind.
    try {
      await instancesSvc.remove(instance.id);
    } catch {
      // Best effort cleanup.
    }
    throw err;
  } finally {
    await fs.promises.rm(extractDir, { recursive: true, force: true });
  }

  onProgress({ type: 'modpack', stage: 'done', detail: `${packName} installed`, percent: 100 });
  return instance;
}

module.exports = {
  search,
  getVersions,
  getModpackVersions,
  getProject,
  getProjectDetail,
  lookupFiles,
  primaryFile,
  installMod,
  installModpack
};
