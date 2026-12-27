'use strict';

/**
 * Managed Java runtimes — automatic JDK installs from Adoptium (Eclipse Temurin).
 *
 * Users no longer download a JDK by hand: when the launcher finds no suitable
 * Java (or the detected one is too old for the Minecraft version), it fetches
 * a Temurin build straight from the Adoptium API and unpacks it into the
 * launcher data folder. No admin rights, no registry, nothing global — the
 * runtime lives in `<userData>/runtimes/temurin-<major>` and is fully removed
 * by deleting that folder.
 *
 * API used (Adoptium v3, no key required):
 *   GET /v3/assets/feature_releases/{major}/ga
 *       ?architecture={arch}&os={os}&image_type=jdk
 *   → [{ release_name, version_data, binaries: [{ package: { link, name, size,
 *       checksum (sha256) } }] }]
 * Windows ships .zip archives, Linux/macOS .tar.gz; both are extracted with
 * the appropriate tool and the SHA-256 checksum from the API is verified
 * before extraction.
 *
 * Exposed on the `jdk:progress` channel:
 *   { stage: 'idle' | 'meta' | 'download' | 'extract' | 'done',
 *     percent: 0-100, detail: string }
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const paths = require('./paths');
const dl = require('./download');
const { writeJson, copyDir } = require('./util');

const ADOPTIUM_API = 'https://api.adoptium.net/v3';
// Java lines the launcher can manage. The launch pipeline needs 8/16/17/21
// (one per Minecraft era); 25 is the newest LTS for users who want it.
const SUPPORTED_MAJORS = [8, 16, 17, 21, 25];

const state = {
  busy: false,
  progress: { stage: 'idle', percent: 0, detail: '' }
};

function report(stage, percent, detail) {
  state.progress = { stage, percent, detail };
}

// ------------------------------------------------------------- platform ----

/** Maps process.platform/arch onto the Adoptium API identifiers. */
function platformParams() {
  const osMap = { win32: 'windows', darwin: 'mac', linux: 'linux' };
  const archMap = { x64: 'x64', arm64: 'aarch64' };
  const os = osMap[process.platform];
  const arch = archMap[process.arch];
  if (!os || !arch) {
    throw new Error(`Adoptium has no JDK for ${process.platform}/${process.arch}.`);
  }
  return { os, arch, archive: os === 'windows' ? 'zip' : 'tar.gz' };
}

// -------------------------------------------------------------- registry ----

/** Directory of the managed runtime for a Java major (e.g. runtimes/temurin-21). */
function runtimeDir(major) {
  return path.join(paths.runtimesDir, `temurin-${major}`);
}

/** Marker file describing an installed managed runtime. */
function markerFile(major) {
  return path.join(paths.runtimesDir, `temurin-${major}.json`);
}

function readMarker(major) {
  try {
    return JSON.parse(fs.readFileSync(markerFile(major), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * A managed runtime counts as installed only when its marker exists AND the
 * recorded java executable is still on disk (a deleted folder self-heals).
 */
function getManaged(major) {
  const marker = readMarker(major);
  if (!marker || !marker.javaPath) return null;
  try {
    fs.accessSync(marker.javaPath);
  } catch {
    return null;
  }
  return {
    major: Number(major),
    version: marker.version,
    releaseName: marker.releaseName,
    javaPath: marker.javaPath,
    installedAt: marker.installedAt || null
  };
}

function listManaged() {
  let names = [];
  try {
    names = fs.readdirSync(paths.runtimesDir);
  } catch {
    return []; // no runtimes dir yet
  }
  const out = [];
  for (const name of names) {
    const match = /^temurin-(\d+)\.json$/.exec(name);
    if (!match) continue;
    const entry = getManaged(Number(match[1]));
    if (entry) out.push(entry);
  }
  return out.sort((a, b) => a.major - b.major);
}

// ----------------------------------------------------------------- API ------

/**
 * Resolves the newest GA Temurin release for a Java major on this platform.
 * Returns { major, version, releaseName, url, filename, size, sha256 }.
 */
async function fetchRelease(major) {
  const { os, arch } = platformParams();
  const url =
    `${ADOPTIUM_API}/assets/feature_releases/${major}/ga` +
    `?architecture=${arch}&os=${os}&image_type=jdk`;
  const releases = await dl.fetchJson(url);

  const release = Array.isArray(releases) && releases[0];
  if (!release || !Array.isArray(release.binaries)) {
    throw new Error(`Adoptium returned no GA release for Java ${major}.`);
  }

  // The archive (not the .msi/.exe installer): portable, no admin rights.
  const binary = release.binaries.find(
    (entry) =>
      entry.image_type === 'jdk' &&
      entry.architecture === arch &&
      entry.os === os &&
      entry.heap_size === 'normal' &&
      entry.package &&
      entry.package.link &&
      entry.package.checksum
  );
  const pkg = binary && binary.package;
  if (!pkg) {
    throw new Error(`Adoptium has no JDK archive for ${os}/${arch} Java ${major}.`);
  }

  return {
    major: Number(major),
    version:
      (release.version_data && release.version_data.openjdk_version) ||
      release.release_name,
    releaseName: release.release_name,
    url: pkg.link,
    filename: pkg.name,
    size: pkg.size || 0,
    sha256: pkg.checksum
  };
}

// ------------------------------------------------------------ extraction ----

function extractZip(archive, dest) {
  const AdmZip = require('adm-zip');
  return new Promise((resolve, reject) => {
    try {
      const zip = new AdmZip(archive);
      zip.extractAllToAsync(dest, true, (err) => (err ? reject(err) : resolve()));
    } catch (err) {
      reject(err);
    }
  });
}

function extractTarGz(archive, dest) {
  return new Promise((resolve, reject) => {
    // `tar` ships with every Linux distribution and macOS.
    const child = spawn('tar', ['-xzf', archive, '-C', dest], { stdio: 'ignore' });
    child.on('error', () => reject(new Error('tar is required to extract the JDK.')));
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`tar exited with code ${code}.`))
    );
  });
}

/** Locates bin/java(.exe) inside an extracted archive (depth-limited BFS). */
function findJavaExecutable(root, maxDepth = 3) {
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift();
    const candidate = path.join(dir, 'bin', exe);
    try {
      fs.accessSync(candidate);
      return candidate;
    } catch {
      // keep searching
    }
    if (depth >= maxDepth) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
      }
    }
  }
  return null;
}

/** Archives pack exactly one top-level dir (jdk-21.0.x+y) — unwrap it. */
function singleTopLevelDir(dir) {
  const entries = fs
    .readdirSync(dir)
    .filter((name) => !name.startsWith('.') && !name.startsWith('__MACOSX'));
  if (entries.length === 1) {
    const candidate = path.join(dir, entries[0]);
    if (fs.statSync(candidate).isDirectory()) return candidate;
  }
  return dir;
}

async function moveDir(from, to) {
  try {
    await fs.promises.rename(from, to);
  } catch {
    // Cross-volume fallback: copy then remove the source.
    await copyDir(from, to);
    await fs.promises.rm(from, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- install --

/**
 * Installs a managed Temurin runtime for a Java major. Idempotent: an already
 * working runtime is returned without touching the network.
 *
 * Progress payloads pushed to onProgress:
 *   { stage: 'meta' | 'download' | 'extract' | 'done', percent, detail }
 */
async function install(major, { onProgress } = {}) {
  const target = Number(major);
  if (!Number.isInteger(target) || !SUPPORTED_MAJORS.includes(target)) {
    throw new Error(
      `Java ${major} is not a managed version (choose one of ${SUPPORTED_MAJORS.join(', ')}).`
    );
  }
  if (state.busy) {
    throw new Error('A JDK download is already in progress.');
  }
  const existing = getManaged(target);
  if (existing) {
    return { ...existing, alreadyInstalled: true };
  }

  const emitProgress = (stage, percent, detail) => {
    report(stage, percent, detail);
    if (onProgress) onProgress({ ...state.progress });
  };

  state.busy = true;
  try {
    emitProgress('meta', 0, `Looking up Temurin ${target} on Adoptium`);
    const release = await fetchRelease(target);

    const archivePath = path.join(paths.cacheDir, 'jdk', release.filename);
    emitProgress('download', 0, `Downloading Temurin ${release.version}`);
    await dl.downloadFile(release.url, archivePath, {
      size: release.size,
      sha256: release.sha256,
      onBytes: (done, total) => {
        const fraction = total ? done / total : 0;
        emitProgress(
          'download',
          Math.round(fraction * 100),
          `Downloading Temurin ${release.version} — ${Math.round(fraction * 100)}%`
        );
      }
    });

    emitProgress('extract', 0, 'Extracting the JDK archive');
    const tmpDir = path.join(paths.runtimesDir, `.tmp-temurin-${target}-${Date.now()}`);
    await fs.promises.mkdir(tmpDir, { recursive: true });
    try {
      if (release.filename.endsWith('.zip')) {
        await extractZip(archivePath, tmpDir);
      } else {
        await extractTarGz(archivePath, tmpDir);
      }

      const root = singleTopLevelDir(tmpDir);
      if (!findJavaExecutable(root)) {
        throw new Error('The downloaded JDK archive contains no java executable.');
      }

      const dest = runtimeDir(target);
      await fs.promises.rm(dest, { recursive: true, force: true });
      await moveDir(root, dest);

      const javaPath = findJavaExecutable(dest);
      if (!javaPath) {
        throw new Error('The extracted JDK has no java executable.');
      }
      if (process.platform !== 'win32') {
        await fs.promises.chmod(javaPath, 0o755).catch(() => {});
      }

      const info = {
        major: target,
        version: release.version,
        releaseName: release.releaseName,
        javaPath,
        installedAt: new Date().toISOString()
      };
      await fs.promises.mkdir(paths.runtimesDir, { recursive: true });
      await writeJson(markerFile(target), info);

      emitProgress('done', 100, `Temurin ${release.version} is ready`);
      return { ...info, alreadyInstalled: false };
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      await fs.promises.rm(archivePath, { force: true }).catch(() => {});
    }
  } finally {
    state.busy = false;
    report('idle', 0, '');
  }
}

/**
 * Returns a runtime satisfying `requiredMajor`, downloading one only when no
 * managed runtime is new enough. Prefer the exact major, then the oldest
 * managed runtime that is still >= required.
 */
async function ensureJdk(requiredMajor, { onProgress } = {}) {
  const required = Number(requiredMajor) || 21;
  const candidates = listManaged().filter((entry) => entry.major >= required);
  const exact = candidates.find((entry) => entry.major === required);
  const chosen = exact || candidates[0];
  if (chosen) return chosen;
  return install(required, { onProgress });
}

/** Snapshot for the renderer (Settings view) and late-subscribed listeners. */
function status() {
  let platform = null;
  try {
    platform = platformParams();
  } catch {
    platform = null;
  }
  return {
    busy: state.busy,
    progress: { ...state.progress },
    managed: listManaged(),
    supportedMajors: [...SUPPORTED_MAJORS],
    platform
  };
}

module.exports = {
  install,
  ensureJdk,
  status,
  listManaged,
  getManaged,
  fetchRelease,
  findJavaExecutable,
  platformParams,
  SUPPORTED_MAJORS,
  ADOPTIUM_API
};
