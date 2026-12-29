'use strict';

/**
 * Mod manager (v1.0.9).
 *
 * Everything the "Installed" tab needs beyond raw file listing:
 *
 *  - enable/disable mods by renaming `x.jar` <-> `x.jar.disabled` (the file
 *    stays on disk, loaders skip non-.jar files)
 *  - metadata extraction from installed jars (fabric.mod.json, quilt.mod.json
 *    and a best-effort Forge fallback so those can be flagged as wrong-loader)
 *  - dependency analysis: missing dependencies, version conflicts, `breaks`
 *    conflicts, Minecraft/loader/Java version mismatches
 *  - duplicate detection (same mod id enabled twice, or an enabled + disabled
 *    copy of the same mod)
 *  - Modrinth-powered update checks (sha1 lookup) and bulk updates
 */

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const { sha1File, downloadFile } = require('./download');
const instancesSvc = require('./instances');
const launcherSvc = require('./launcher');
const modrinth = require('./modrinth');

const JAR_PATTERN = /\.jar(\.disabled)?$/i;
const DISABLED_SUFFIX = /\.disabled$/i;

// --------------------------------------------------------------- versions

/**
 * Parses a (possibly non-semver) version like "0.92.2+build", "1.20.1-rc.1"
 * into comparable segments. Build metadata (+...) is ignored, a pre-release
 * suffix sorts below the same release.
 */
function parseVersion(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const [core] = text.split('+');
  const [release, prerelease] = core.split('-');
  if (!release) return null;
  const parts = release.split('.').map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
  return { parts, prerelease: prerelease || null, raw: text };
}

/** -1 / 0 / 1 when comparable; NaN when either side is unparseable. */
function compareVersions(a, b) {
  const va = typeof a === 'string' ? parseVersion(a) : a;
  const vb = typeof b === 'string' ? parseVersion(b) : b;
  if (!va || !vb) return va && vb ? String(a) === String(b) ? 0 : NaN : NaN;

  const len = Math.max(va.parts.length, vb.parts.length);
  for (let i = 0; i < len; i++) {
    const x = va.parts[i];
    const y = vb.parts[i];
    if (x === undefined && y === undefined) break;
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x < y ? -1 : 1;
      continue;
    }
    const xs = x === undefined ? '0' : String(x);
    const ys = y === undefined ? '0' : String(y);
    if (xs !== ys) return xs < ys ? -1 : 1;
  }
  if (va.prerelease && !vb.prerelease) return -1;
  if (!va.prerelease && vb.prerelease) return 1;
  if (va.prerelease && vb.prerelease && va.prerelease !== vb.prerelease) {
    return va.prerelease < vb.prerelease ? -1 : 1;
  }
  return 0;
}

/** True when `version` starts with the same segments as `prefix`. */
function prefixMatches(version, prefix) {
  const vp = parseVersion(version);
  const pp = parseVersion(prefix);
  if (!vp || !pp) return String(version) === String(prefix);
  for (let i = 0; i < pp.parts.length; i++) {
    const x = vp.parts[i] === undefined ? '0' : String(vp.parts[i]);
    const y = pp.parts[i] === undefined ? '0' : String(pp.parts[i]);
    if (x !== y) return false;
  }
  return true;
}

/** `^1.2.3` -> >=1.2.3 <2.0.0 (npm majors rule: ^0.x.y bumps the minor). */
function caretUpperBound(value) {
  const parsed = parseVersion(value);
  if (!parsed) return null;
  const bumpAt = parsed.parts[0] === 0 && parsed.parts.length > 1 ? 1 : 0;
  const upper = parsed.parts.slice(0, bumpAt + 1);
  const head = upper[upper.length - 1];
  if (typeof head !== 'number') return null;
  upper[upper.length - 1] = head + 1;
  return upper.join('.');
}

/** `~1.2.3` -> >=1.2.3 <1.3.0 */
function tildeUpperBound(value) {
  const parsed = parseVersion(value);
  if (!parsed) return null;
  if (parsed.parts.length === 1) return `${parsed.parts[0] + 1}`;
  const upper = parsed.parts.slice(0, 2);
  if (typeof upper[1] !== 'number') return null;
  upper[1] = upper[1] + 1;
  return upper.join('.');
}

function tokenSatisfies(version, token) {
  let op = '=';
  let value = token.trim();
  const match = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(value);
  if (match) {
    op = match[1] || '=';
    value = match[2];
  }
  if (!value || value === '*' || /^x$/i.test(value)) return true;

  // "1.20.x" / "1.20.X" / "1.20.*" wildcard ranges.
  if (/\.(x|X|\*)$/.test(value)) {
    return op === '=' || op === '>=' ? prefixMatches(version, value.replace(/\.(x|X|\*)$/, '')) : false;
  }
  // Fabric's Maven-ish semantics: a bare short prefix like "1.20" means 1.20.*
  if (op === '=' && /^\d+(\.\d+)?$/.test(value)) {
    return prefixMatches(version, value);
  }

  const cmp = compareVersions(version, value);
  if (Number.isNaN(cmp)) return String(version) === String(value);
  switch (op) {
    case '>':
      return cmp > 0;
    case '>=':
      return cmp >= 0;
    case '<':
      return cmp < 0;
    case '<=':
      return cmp <= 0;
    case '^': {
      if (cmp < 0) return false;
      const upper = caretUpperBound(value);
      return upper ? compareVersions(version, upper) < 0 : true;
    }
    case '~': {
      if (cmp < 0) return false;
      const upper = tildeUpperBound(value);
      return upper ? compareVersions(version, upper) < 0 : true;
    }
    default:
      return cmp === 0;
  }
}

/**
 * Practical semver-range subset used by fabric.mod.json / quilt.mod.json:
 * `*`, comparators (>=, <=, >, <, =, ^, ~), space-separated AND, `||` OR,
 * `1.20.x` wildcards and short prefix versions ("1.20" = 1.20.*).
 */
function versionInRange(version, range) {
  const rangeText = String(range == null ? '*' : range).trim() || '*';
  if (rangeText === '*') return true;
  return rangeText
    .split('||')
    .some((alternative) =>
      alternative
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .every((token) => tokenSatisfies(String(version), token))
    );
}

/** Smallest Java major implied by a lower bound, e.g. ">=17" or "^21" -> 17 / 21. */
function minJavaMajor(range) {
  let best = null;
  for (const alternative of String(range || '').split('||')) {
    for (const token of alternative.trim().split(/\s+/)) {
      const match = /^(>=|=|\^|~)?\s*v?(\d+)(?:\.|$)/.exec(token);
      if (!match) continue;
      const major = Number(match[2]);
      if (best === null || major < best) best = major;
    }
  }
  return best;
}

// -------------------------------------------------------------- jar parsing

function rangeList(value) {
  if (Array.isArray(value)) return value.join('||');
  return String(value == null ? '*' : value);
}

function readJsonEntry(zip, entryName) {
  const entry = zip.getEntry(entryName);
  if (!entry) return null;
  try {
    return JSON.parse(zip.readAsText(entry));
  } catch {
    return null;
  }
}

function normalizeEnv(raw) {
  const env = raw && typeof raw === 'object' ? raw : null;
  const client = env ? String(env.client || '') : '';
  if (client === 'required' || client === 'optional' || client === 'unsupported') return client;
  return null;
}

/**
 * Reads the metadata of one installed mod jar. Returns null for jars we
 * cannot identify (resource packs, plain libraries, ...).
 */
function readModMetadata(jarPath) {
  const zip = new AdmZip(jarPath);

  const quilt = readJsonEntry(zip, 'quilt.mod.json');
  if (quilt && quilt.quilt_loader && quilt.quilt_loader.id) {
    const loader = quilt.quilt_loader;
    const depends = {};
    const suggests = {};
    for (const dep of Array.isArray(loader.depends) ? loader.depends : []) {
      if (!dep || !dep.id) continue;
      const range = rangeList(dep.versions);
      if (dep.optional) suggests[String(dep.id).toLowerCase()] = range;
      else depends[String(dep.id).toLowerCase()] = range;
    }
    const breaks = {};
    for (const dep of Array.isArray(loader.breaks) ? loader.breaks : []) {
      if (dep && dep.id) breaks[String(dep.id).toLowerCase()] = rangeList(dep.versions);
    }
    return {
      loader: 'quilt',
      modId: String(loader.id),
      name: (loader.metadata && String(loader.metadata.name || '').trim()) || String(loader.id),
      version: String(loader.version || ''),
      depends,
      suggests,
      breaks,
      envClient: null
    };
  }

  const fabric = readJsonEntry(zip, 'fabric.mod.json');
  if (fabric && fabric.id) {
    const mapDep = (source) => {
      const out = {};
      if (!source || typeof source !== 'object') return out;
      for (const [key, value] of Object.entries(source)) {
        out[String(key).toLowerCase()] = rangeList(value);
      }
      return out;
    };
    const env = normalizeEnv(fabric.environment) || normalizeEnv(fabric.env);
    return {
      loader: 'fabric',
      modId: String(fabric.id),
      name: String(fabric.name || '').trim() || String(fabric.id),
      version: String(fabric.version || ''),
      depends: mapDep(fabric.depends),
      suggests: mapDep(fabric.suggests),
      breaks: mapDep(fabric.breaks),
      envClient: env
    };
  }

  // Forge fallback: enough to warn "this jar will not load on Fabric/Quilt".
  const toml = zip.getEntry('META-INF/mods.toml');
  if (toml) {
    const text = zip.readAsText(toml);
    const modId = /^\s*modId\s*=\s*"([^"]+)"/m.exec(text);
    if (modId) {
      return {
        loader: 'forge',
        modId: modId[1],
        name: modId[1],
        version: '',
        depends: {},
        suggests: {},
        breaks: {},
        envClient: null
      };
    }
  }
  const legacy = readJsonEntry(zip, 'mcmod.info');
  if (legacy && Array.isArray(legacy) && legacy[0] && legacy[0].modid) {
    return {
      loader: 'forge',
      modId: String(legacy[0].modid),
      name: String(legacy[0].name || legacy[0].modid),
      version: String(legacy[0].version || ''),
      depends: {},
      suggests: {},
      breaks: {},
      envClient: null
    };
  }
  return null;
}

// ---------------------------------------------------------------- analysis

const ALIAS_GROUPS = [
  ['fabric', 'fabric-api'],
  ['quilt_loader', 'quiltloader']
];

function aliasesOf(modId) {
  const key = String(modId || '').toLowerCase();
  for (const group of ALIAS_GROUPS) {
    if (group.includes(key)) return group;
  }
  return [key];
}

function sameModId(a, b) {
  const key = String(b || '').toLowerCase();
  return aliasesOf(a).includes(key);
}

function modLabel(mod) {
  return mod.modName || mod.modId || mod.file;
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };

/**
 * Pure analysis pass over parsed mods — no filesystem access, so the whole
 * dependency / compatibility / duplicate logic is unit-testable.
 */
function analyzeMods(mods, instance) {
  const issues = [];
  const enabled = mods.filter((mod) => mod.enabled);
  const enabledWithId = enabled.filter((mod) => mod.modId);

  const findProvider = (depId) => enabledWithId.find((mod) => sameModId(mod.modId, depId));
  const findAny = (modId) => mods.filter((mod) => mod.modId && sameModId(mod.modId, modId));

  const instanceJavaMajor = launcherSvc.requiredJavaMajor(instance.version);

  for (const mod of enabledWithId) {
    for (const [depId, range] of Object.entries(mod.depends || {})) {
      const key = depId.toLowerCase();
      if (key === 'minecraft') {
        if (!versionInRange(instance.version, range)) {
          issues.push({
            type: 'incompatible-version',
            severity: 'error',
            file: mod.file,
            modId: mod.modId,
            key: 'minecraft',
            required: range,
            actual: instance.version,
            message: `${modLabel(mod)} requires Minecraft ${range} but this instance runs ${instance.version}.`
          });
        }
      } else if (key === 'fabricloader') {
        if (instance.loader === 'fabric' && !versionInRange(instance.loaderVersion, range)) {
          issues.push({
            type: 'incompatible-version',
            severity: 'error',
            file: mod.file,
            modId: mod.modId,
            key: 'fabricloader',
            required: range,
            actual: instance.loaderVersion,
            message: `${modLabel(mod)} needs Fabric Loader ${range} (installed: ${instance.loaderVersion}).`
          });
        }
      } else if (key === 'quilt_loader' || key === 'quiltloader') {
        if (instance.loader === 'quilt' && !versionInRange(instance.loaderVersion, range)) {
          issues.push({
            type: 'incompatible-version',
            severity: 'error',
            file: mod.file,
            modId: mod.modId,
            key: 'quilt_loader',
            required: range,
            actual: instance.loaderVersion,
            message: `${modLabel(mod)} needs Quilt Loader ${range} (installed: ${instance.loaderVersion}).`
          });
        }
      } else if (key === 'java') {
        const required = minJavaMajor(range);
        if (required && instanceJavaMajor && instanceJavaMajor < required) {
          issues.push({
            type: 'incompatible-version',
            severity: 'error',
            file: mod.file,
            modId: mod.modId,
            key: 'java',
            required: range,
            actual: `Java ${instanceJavaMajor}`,
            message: `${modLabel(mod)} needs Java ${range} but Minecraft ${instance.version} launches with Java ${instanceJavaMajor}.`
          });
        }
      } else {
        const provider = findProvider(key);
        if (!provider) {
          issues.push({
            type: 'missing-dependency',
            severity: 'error',
            file: mod.file,
            modId: mod.modId,
            depId: key,
            required: range,
            message: `${modLabel(mod)} requires ${key}${range === '*' ? '' : ` ${range}`}, which is not installed.`
          });
        } else if (!versionInRange(provider.modVersion, range)) {
          issues.push({
            type: 'dependency-version',
            severity: 'error',
            file: mod.file,
            modId: mod.modId,
            depId: key,
            required: range,
            found: provider.modVersion,
            message: `${modLabel(mod)} requires ${key} ${range} but ${provider.file} provides ${provider.modVersion}.`
          });
        }
      }
    }

    for (const [breakId, range] of Object.entries(mod.breaks || {})) {
      const key = breakId.toLowerCase();
      const other = findProvider(key);
      if (other && versionInRange(other.modVersion, range)) {
        issues.push({
          type: 'incompatible',
          severity: 'error',
          file: mod.file,
          modId: mod.modId,
          otherFile: other.file,
          otherModId: other.modId,
          message: `${modLabel(mod)} is incompatible with ${modLabel(other)} (${other.file}). Disable or remove one of them.`
        });
      }
    }

    if (mod.loader === 'forge' && instance.loader !== 'vanilla') {
      issues.push({
        type: 'wrong-loader',
        severity: 'warning',
        file: mod.file,
        modId: mod.modId,
        message: `${modLabel(mod)} is a Forge mod — it will not load on a ${instance.loader} instance.`
      });
    }
    if (mod.loader === 'quilt' && instance.loader === 'fabric') {
      issues.push({
        type: 'wrong-loader',
        severity: 'warning',
        file: mod.file,
        modId: mod.modId,
        message: `${modLabel(mod)} is a Quilt-only mod and may not load on a Fabric instance.`
      });
    }
    if (mod.envClient === 'unsupported') {
      issues.push({
        type: 'server-only',
        severity: 'info',
        file: mod.file,
        modId: mod.modId,
        message: `${modLabel(mod)} is server-side only — it does nothing in single player.`
      });
    }
  }

  for (const mod of enabled) {
    if (!mod.modId) {
      issues.push({
        type: 'unknown-mod',
        severity: 'info',
        file: mod.file,
        message: `${mod.file} is not a recognizable Fabric/Quilt mod jar.`
      });
    }
  }

  // Duplicate detection, grouped by mod id.
  const seen = new Set();
  for (const mod of mods) {
    if (!mod.modId || seen.has(mod.modId)) continue;
    seen.add(mod.modId);
    const group = findAny(mod.modId);
    if (group.length < 2) continue;
    const enabledCopies = group.filter((entry) => entry.enabled);
    if (enabledCopies.length > 1) {
      issues.push({
        type: 'duplicate-mod',
        severity: 'warning',
        modId: mod.modId,
        files: enabledCopies.map((entry) => entry.file),
        message: `${enabledCopies.length} copies of ${modLabel(mod)} are enabled at the same time — keep only one to avoid crashes.`
      });
    } else if (enabledCopies.length === 1) {
      issues.push({
        type: 'duplicate-mod',
        severity: 'info',
        modId: mod.modId,
        files: group.map((entry) => entry.file),
        message: `A disabled copy of ${modLabel(mod)} also exists (harmless).`
      });
    }
  }

  issues.sort((a, b) => {
    const order = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (order !== 0) return order;
    return String(a.file || a.modId || '').localeCompare(String(b.file || b.modId || ''));
  });

  // Attach per-mod issue badges.
  const decorated = mods.map((mod) => {
    const own = issues.filter(
      (issue) => issue.file === mod.file || (Array.isArray(issue.files) && issue.files.includes(mod.file))
    );
    return {
      ...mod,
      issues: own,
      hasErrors: own.some((issue) => issue.severity === 'error'),
      hasWarnings: own.some((issue) => issue.severity === 'warning')
    };
  });

  return {
    mods: decorated,
    issues,
    summary: {
      total: mods.length,
      enabledCount: enabled.length,
      disabledCount: mods.length - enabled.length,
      errors: issues.filter((issue) => issue.severity === 'error').length,
      warnings: issues.filter((issue) => issue.severity === 'warning').length,
      infos: issues.filter((issue) => issue.severity === 'info').length
    }
  };
}

// ------------------------------------------------------------ file system

function modsDirOf(instanceId) {
  return path.join(instancesSvc.getDirectory(instanceId), 'mods');
}

/** Lists every installed jar with parsed metadata (enabled + disabled). */
async function scanMods(instanceId) {
  const modsDir = modsDirOf(instanceId);
  await fs.promises.mkdir(modsDir, { recursive: true });
  const entries = await fs.promises.readdir(modsDir, { withFileTypes: true });

  const mods = [];
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    if (!JAR_PATTERN.test(entry.name)) continue;
    const file = path.join(modsDir, entry.name);
    const stat = await fs.promises.stat(file);
    let metadata = null;
    try {
      metadata = readModMetadata(file);
    } catch {
      metadata = null;
    }
    mods.push({
      file: entry.name,
      enabled: !DISABLED_SUFFIX.test(entry.name),
      size: stat.size,
      modified: stat.mtimeMs,
      loader: metadata ? metadata.loader : null,
      modId: metadata ? metadata.modId : null,
      modName: metadata ? metadata.name : null,
      modVersion: metadata ? metadata.version : null,
      depends: metadata ? metadata.depends : {},
      suggests: metadata ? metadata.suggests : {},
      breaks: metadata ? metadata.breaks : {},
      envClient: metadata ? metadata.envClient : null
    });
  }
  mods.sort((a, b) => a.file.localeCompare(b.file));
  return mods;
}

/** Full analysis for the Mod Manager UI. */
async function analyze(instanceId) {
  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');
  const mods = await scanMods(instanceId);
  return analyzeMods(mods, instance);
}

/**
 * Enable/disable a mod by renaming `x.jar` <-> `x.jar.disabled`.
 * The file is never deleted, so re-enabling is instant.
 */
async function setModEnabled(instanceId, file, enabled) {
  const modsDir = modsDirOf(instanceId);
  const name = path.basename(String(file));
  if (!JAR_PATTERN.test(name)) throw new Error('Invalid mod file.');
  if (/\.disabled\.disabled$/i.test(name)) throw new Error('Invalid mod file.');

  const source = path.join(modsDir, name);
  const currentlyEnabled = !DISABLED_SUFFIX.test(name);
  if (currentlyEnabled === Boolean(enabled)) {
    return { file: name, enabled: currentlyEnabled, unchanged: true };
  }

  const targetName = enabled ? name.replace(DISABLED_SUFFIX, '') : `${name}.disabled`;
  const target = path.join(modsDir, targetName);
  try {
    await fs.promises.access(target);
    throw new Error(`${targetName} already exists in the mods folder.`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  await fs.promises.mkdir(modsDir, { recursive: true });
  await fs.promises.rename(source, target);
  return { file: targetName, enabled: Boolean(enabled) };
}

// ---------------------------------------------------------------- updates

function loaderFilterOf(instance) {
  return instance.loader === 'vanilla' ? null : instance.loader;
}

/**
 * Checks every installed mod against Modrinth:
 * each jar's sha1 is looked up (`POST /version_files`), then the project's
 * latest version for the instance's MC version + loader is fetched.
 * Also reports jars that resolve to the same Modrinth project (duplicates
 * that slipped in under different file names).
 */
async function checkUpdates(instanceId) {
  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');
  const modsDir = modsDirOf(instanceId);
  const mods = await scanMods(instanceId);
  if (!mods.length) return { entries: [], duplicates: [], checkedAt: new Date().toISOString() };

  const byHash = new Map();
  for (const mod of mods) {
    mod.sha1 = await sha1File(path.join(modsDir, mod.file));
    byHash.set(mod.sha1, mod);
  }

  const lookup = await modrinth.lookupFiles([...byHash.keys()]);

  // Group files by Modrinth project, then fetch project info + latest version once.
  const projects = new Map(); // projectId -> [{ mod, current }]
  for (const mod of mods) {
    const version = mod.sha1 ? lookup[mod.sha1] : null;
    if (!version || !version.project_id) continue;
    if (!projects.has(version.project_id)) projects.set(version.project_id, []);
    projects.get(version.project_id).push({ mod, current: version });
  }

  const projectInfo = new Map();
  for (const projectId of projects.keys()) {
    try {
      const [project, versions] = await Promise.all([
        modrinth.getProject(projectId),
        modrinth.getVersions(projectId, {
          gameVersion: instance.version,
          loader: loaderFilterOf(instance)
        })
      ]);
      projectInfo.set(projectId, { project, latest: versions[0] || null });
    } catch {
      projectInfo.set(projectId, { project: null, latest: null });
    }
  }

  const entries = [];
  for (const mod of mods) {
    const current = mod.sha1 ? lookup[mod.sha1] : null;
    const base = {
      file: mod.file,
      enabled: mod.enabled,
      modId: mod.modId,
      modName: mod.modName || mod.file,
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
      projectUrl: info.project ? `https://modrinth.com/${info.project.projectType || 'mod'}/${info.project.slug}` : null,
      title: info.project ? info.project.title : base.modName,
      currentVersion: current.version_number,
      currentVersionId: current.id,
      newVersionId: latest ? latest.id : null,
      newVersion: latest ? latest.versionNumber : null,
      newFile: latest ? latest.files.find((file) => file.primary) || latest.files[0] || null : null,
      changelog: latest ? String(latest.changelog || '').slice(0, 2000) : null
    });
  }

  // Same Modrinth project installed twice (sha-identified, works even when
  // jar metadata is missing).
  const duplicates = [];
  for (const [projectId, files] of projects) {
    if (files.length < 2) continue;
    const info = projectInfo.get(projectId);
    const title = info && info.project ? info.project.title : projectId;
    const enabledCopies = files.filter((entry) => entry.mod.enabled);
    if (enabledCopies.length > 1) {
      duplicates.push({
        type: 'duplicate-mod',
        severity: 'warning',
        projectId,
        title,
        files: enabledCopies.map((entry) => entry.mod.file),
        message: `${enabledCopies.length} copies of ${title} are enabled at the same time — keep only one to avoid crashes.`
      });
    } else {
      duplicates.push({
        type: 'duplicate-mod',
        severity: 'info',
        projectId,
        title,
        files: files.map((entry) => entry.mod.file),
        message: `A disabled copy of ${title} also exists (harmless).`
      });
    }
  }

  return { entries, duplicates, checkedAt: new Date().toISOString() };
}

/**
 * Bulk update: for each selected file, resolve its Modrinth project, fetch
 * the latest compatible version, download it and remove the old jar.
 * The enabled/disabled state is preserved.
 */
async function updateMods(instanceId, files, onProgress) {
  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');
  const modsDir = modsDirOf(instanceId);

  const wanted = new Set((Array.isArray(files) ? files : []).map((file) => path.basename(String(file))));
  const mods = (await scanMods(instanceId)).filter((mod) => wanted.has(mod.file));
  if (!mods.length) throw new Error('No matching mods to update.');

  const total = mods.length;
  const results = [];

  for (let index = 0; index < mods.length; index++) {
    const mod = mods[index];
    const report = (detail) =>
      onProgress &&
      onProgress({ done: index, total, detail, percent: total ? Math.round((index / total) * 100) : 0 });

    report(`Checking ${mod.file}...`);
    const hash = await sha1File(path.join(modsDir, mod.file));
    const lookup = await modrinth.lookupFiles([hash]);
    const current = lookup[hash];
    if (!current || !current.project_id) {
      results.push({ file: mod.file, status: 'not-on-modrinth' });
      continue;
    }

    const versions = await modrinth.getVersions(current.project_id, {
      gameVersion: instance.version,
      loader: loaderFilterOf(instance)
    });
    const latest = versions[0] || null;
    if (!latest || latest.id === current.id) {
      results.push({ file: mod.file, status: 'latest', version: current.version_number });
      continue;
    }

    const file = latest.files.find((entry) => entry.primary) || latest.files[0];
    if (!file) {
      results.push({ file: mod.file, status: 'latest', version: current.version_number });
      continue;
    }

    const keepDisabled = !mod.enabled;
    const targetName = keepDisabled ? `${file.filename}.disabled` : file.filename;
    const target = path.join(modsDir, targetName);

    report(`Downloading ${targetName}...`);
    await downloadFile(file.url, target, {
      sha1: file.hashes && file.hashes.sha1,
      size: file.size
    });

    // Only remove the old jar when the download landed under a different name.
    if (targetName !== mod.file) {
      await fs.promises.rm(path.join(modsDir, mod.file), { force: true });
    }

    results.push({
      file: mod.file,
      newFile: targetName,
      status: 'updated',
      from: current.version_number,
      to: latest.versionNumber
    });
  }

  onProgress && onProgress({ done: total, total, detail: 'Updates complete', percent: 100 });
  return { results, updated: results.filter((entry) => entry.status === 'updated').length };
}

module.exports = {
  analyze,
  analyzeMods,
  checkUpdates,
  updateMods,
  setModEnabled,
  scanMods,
  readModMetadata,
  versionInRange,
  compareVersions,
  minJavaMajor,
  sameModId,
  aliasesOf
};
