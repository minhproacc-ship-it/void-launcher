'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const mojang = require('./mojang');
const fabric = require('./fabric');
const forge = require('./forge');
const accounts = require('./accounts');
const settingsSvc = require('./settings');
const instancesSvc = require('./instances');
const paths = require('./paths');
const jdk = require('./jdk');
const skins = require('./skins');
const localskins = require('./localskins');

const LAUNCHER_NAME = 'VoidLauncher';
const LAUNCHER_VERSION = '1.0.16';

// Progress weights per stage (percent of the total progress bar). The
// "loader" stage only fills for Forge/NeoForge instances (installer
// processor); its weight is reserved for everyone so the bar still sums
// to 100.
const STAGE_WEIGHTS = {
  version: 2,
  client: 5,
  loader: 10,
  libraries: 22,
  natives: 3,
  assets: 50,
  java: 3,
  launch: 5
};

const state = {
  running: false,
  instanceId: null,
  child: null,
  startedAt: null,
  exitCode: null
};

function status() {
  return {
    running: state.running,
    instanceId: state.instanceId,
    startedAt: state.startedAt,
    exitCode: state.exitCode
  };
}

function kill() {
  if (!state.child) return false;
  try {
    state.child.kill();
  } catch {
    // Process may already be gone.
  }
  return true;
}

// ---------------------------------------------------------------- Java ----

function expandGlob(pattern) {
  const star = pattern.indexOf('*');
  if (star === -1) {
    return fileExists(pattern) ? [pattern] : [];
  }
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  const lastSep = Math.max(prefix.lastIndexOf('/'), prefix.lastIndexOf('\\'));
  const dir = lastSep >= 0 ? prefix.slice(0, lastSep) : '.';
  const filePrefix = lastSep >= 0 ? prefix.slice(lastSep + 1) : prefix;

  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.startsWith(filePrefix))
    .map((entry) => (lastSep >= 0 ? `${dir}${path.sep}${entry}${suffix}` : `${entry}${suffix}`))
    .filter((candidate) => fileExists(candidate));
}

function fileExists(candidate) {
  try {
    fs.accessSync(candidate);
    return true;
  } catch {
    return false;
  }
}

function javaCandidates(settings) {
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  const list = [];

  if (settings.javaPath) list.push(settings.javaPath);
  // Managed Temurin runtimes downloaded from Adoptium come right after the
  // user's explicit choice: the launcher installed them on purpose.
  for (const runtime of jdk.listManaged()) {
    list.push(runtime.javaPath);
  }
  if (process.env.JAVA_HOME) {
    list.push(path.join(process.env.JAVA_HOME, 'bin', exe));
  }
  list.push('java'); // from PATH

  if (process.platform === 'win32') {
    const programDirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(
      Boolean
    );
    for (const base of programDirs) {
      list.push(`${base}\\Eclipse Adoptium\\*\\bin\\java.exe`);
      list.push(`${base}\\Java\\*\\bin\\java.exe`);
      list.push(`${base}\\Microsoft\\*\\bin\\java.exe`);
      list.push(`${base}\\Zulu\\*\\bin\\java.exe`);
    }
  } else if (process.platform === 'darwin') {
    list.push('/Library/Java/JavaVirtualMachines/*/Contents/Home/bin/java');
  } else {
    list.push('/usr/lib/jvm/*/bin/java');
    list.push('/usr/lib/jvm/*-openjdk*/bin/java');
  }

  return list.flatMap((pattern) => (pattern.includes('*') ? expandGlob(pattern) : [pattern]));
}

function parseJavaVersion(output) {
  const match = /version "([^"]+)"/.exec(output);
  if (!match) return null;
  const raw = match[1];
  if (raw.startsWith('1.')) {
    return { raw, major: parseInt(raw.split('.')[1], 10) || 8 };
  }
  return { raw, major: parseInt(raw.split(/[.+\-]/)[0], 10) || 0 };
}

/**
 * Picks the runtime that fits an instance best. Candidates arrive in priority
 * order; among the usable ones (major >= required) an exact match wins,
 * otherwise the OLDEST runtime that still satisfies the requirement — the
 * closest fit, so a 1.20.5 instance gets Java 21 even when a 25 is installed
 * too, and a 26.1 instance gets 25 rather than whatever sits first on PATH.
 */
function pickJavaFor(candidates, requiredMajor) {
  const required = Number(requiredMajor) || 0;
  const usable = candidates.filter((entry) => entry.major >= required);
  if (!usable.length) return null;
  const exact = usable.find((entry) => entry.major === required);
  if (exact) return exact;
  return usable.reduce((best, entry) => (entry.major < best.major ? entry : best));
}

/**
 * Finds a Java runtime for an instance. With `requiredMajor` the selection
 * fits the instance: the explicitly configured path wins while it is new
 * enough, otherwise managed Temurin runtimes and system installs compete
 * for the closest fit (see pickJavaFor). Without it the first working
 * candidate is returned (legacy behaviour).
 */
async function findJava(settings, requiredMajor) {
  const required = Number(requiredMajor) || 0;
  const probed = [];
  for (const candidate of javaCandidates(settings)) {
    let result;
    try {
      result = spawnSync(candidate, ['-version'], { encoding: 'utf8', timeout: 10000 });
    } catch {
      continue;
    }
    if (result.error) continue;
    const output = `${result.stderr || ''}${result.stdout || ''}`;
    const version = parseJavaVersion(output);
    if (!version) continue;
    const info = { path: candidate, rawVersion: version.raw, major: version.major, output };
    if (!required) return info;
    // The user's explicit pick wins as long as it can run the instance; a
    // too-old one is skipped in favour of the automatic per-instance pick.
    if (settings.javaPath && candidate === settings.javaPath && info.major >= required) {
      return info;
    }
    if (info.major === required) return info; // exact fit — nothing beats it
    probed.push(info);
  }
  return pickJavaFor(probed, required);
}

function versionTuple(version) {
  return String(version)
    .split(/[.\-_pre]/)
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

/**
 * Minimum Java major required for a Minecraft version.
 *
 * Two version schemes are in circulation:
 *  - Classic `1.x` IDs (1.0 … 1.21.11), mapped by era: 1.20.5+ needs 21,
 *    1.18+ needs 17, 1.17 needs 16, everything older (alpha/beta included)
 *    runs on 8.
 *  - Year-based IDs introduced with the winter 2025 drop (`26.1`,
 *    `26.4-snapshot-7`, `26.4.1-rc-4`, …): 26.1 and every release after
 *    it ships on and requires Java 25 (Mojang's java-runtime-epsilon).
 *
 * `detectJavaMajor` below reads the requirement straight from the version
 * JSON when it is available; this table is the fallback.
 */
function requiredJavaMajor(mcVersion) {
  const id = String(mcVersion || '').trim();
  if (/^\d{2}\./.test(id)) return 25; // year-based scheme: 26.1 and later
  if (!id.startsWith('1.')) return 8; // alpha/beta/classic and unknown IDs
  const tuple = versionTuple(id);
  if (tuple.length >= 2) {
    if (compareTuples(tuple, [1, 20, 5]) >= 0) return 21; // 1.20.5 – 1.21.11
    if (compareTuples(tuple, [1, 18]) >= 0) return 17;
    if (compareTuples(tuple, [1, 17]) >= 0) return 16;
  }
  return 8;
}

/**
 * The Java major an instance actually needs, read from the version JSON
 * itself. Mojang declares `javaVersion.majorVersion` on every modern
 * version — releases, snapshots and the 26.x line included — which is the
 * source of truth (it also future-proofs majors beyond 25). The static
 * table above only fills in for metadata without the field (alpha/beta
 * versions, offline caches).
 */
function detectJavaMajor(vanillaJson, mcVersion) {
  const declared = vanillaJson && vanillaJson.javaVersion;
  const major = Number(declared && declared.majorVersion);
  if (Number.isInteger(major) && major >= 8 && major <= 64) return major;
  return requiredJavaMajor(mcVersion);
}

// -------------------------------------------------------------- args ------

function flattenArgs(entries, features) {
  const out = [];
  for (const entry of entries || []) {
    if (typeof entry === 'string') {
      out.push(entry);
      continue;
    }
    if (entry && typeof entry === 'object') {
      if (entry.rules && !mojang.rulesAllow(entry.rules, features)) continue;
      if (Array.isArray(entry.value)) {
        out.push(...entry.value.map(String));
      } else if (entry.value !== undefined && entry.value !== null) {
        out.push(String(entry.value));
      }
    }
  }
  return out;
}

function substitute(args, values) {
  return args.map((arg) =>
    arg.replace(/\$\{(\w+)\}/g, (match, key) => (key in values ? values[key] : match))
  );
}

const DEFAULT_JVM_ARGS = [
  '-Djava.library.path=${natives_directory}',
  '-Djna.tmpdir=${natives_directory}',
  '-Dorg.lwjgl.system.SharedLibraryExtractPath=${natives_directory}',
  '-Dio.netty.native.workdir=${natives_directory}',
  '-Dminecraft.launcher.brand=${launcher_name}',
  '-Dminecraft.launcher.version=${launcher_version}',
  '-cp',
  '${classpath}'
];

function buildArgv({
  mergedJson,
  instance,
  instanceDir,
  nativesDir,
  clientJar,
  classpath,
  account,
  ramMB,
  extraJvmArgs,
  width,
  height
}) {
  const features = { has_custom_resolution: true };

  const values = {
    auth_player_name: account.name,
    auth_uuid: account.uuid.replace(/-/g, ''),
    auth_access_token: '0',
    auth_xuid: '0',
    clientid: 'void-launcher',
    user_type: 'legacy',
    version_name: mergedJson.id,
    version_type: mergedJson.type || 'release',
    assets_index_name: mergedJson.assets || (mergedJson.assetIndex && mergedJson.assetIndex.id),
    assets_root: paths.assetsDir,
    game_assets: path.join(paths.assetsDir, 'virtual', 'legacy'),
    game_directory: instanceDir,
    natives_directory: nativesDir,
    launcher_name: LAUNCHER_NAME,
    launcher_version: LAUNCHER_VERSION,
    classpath: classpath.join(path.delimiter),
    classpath_separator: path.delimiter,
    library_directory: paths.librariesDir,
    resolution_width: String(width),
    resolution_height: String(height)
  };

  const jvmEntries =
    (mergedJson.arguments && mergedJson.arguments.jvm) || DEFAULT_JVM_ARGS;
  const jvmArgs = substitute(flattenArgs(jvmEntries, features), values);

  let gameEntries;
  if (mergedJson.arguments && Array.isArray(mergedJson.arguments.game)) {
    gameEntries = flattenArgs(mergedJson.arguments.game, features);
  } else if (mergedJson.minecraftArguments) {
    gameEntries = String(mergedJson.minecraftArguments).trim().split(/\s+/);
  } else {
    throw new Error('This version defines no game arguments.');
  }
  const gameArgs = substitute(gameEntries, values);

  // JVM heap sizes MUST carry an explicit unit suffix: without one the value
  // is parsed as raw BYTES ("-Xmx4096" = 4 KB, which aborts the JVM with
  // "Too small maximum heap"). Floats are rejected outright too, so clamp
  // to a sane integer before formatting.
  const heapMB = Math.max(512, Math.round(Number(ramMB) || 4096));
  const argv = [
    `-Xms${Math.min(512, heapMB)}m`,
    `-Xmx${heapMB}m`,
    ...(extraJvmArgs || []),
    ...jvmArgs,
    mergedJson.mainClass,
    ...gameArgs
  ];

  return argv;
}

// ------------------------------------------------------------ launching ---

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
 * Full launch pipeline for one instance:
 * metadata -> client jar -> libraries -> natives -> assets -> java -> spawn.
 */
async function launch(instanceId, { onProgress, onLog, onStatus } = {}) {
  if (state.running) {
    throw new Error('A game is already running. Close it before launching another one.');
  }

  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  const account = await accounts.getActive();
  if (!account) {
    throw new Error('No active account. Create an offline account first (Accounts tab).');
  }

  const settings = await settingsSvc.get();
  const instanceDir = instancesSvc.getDirectory(instanceId);
  const ramMB = Math.max(
    512,
    Math.round(Number(instance.ramMB) || Number(settings.ramMB) || 4096)
  );
  const extraJvmArgs = String(instance.javaArgs || settings.javaArgs || '')
    .split(/\s+/)
    .filter(Boolean);

  state.running = false;
  state.instanceId = instanceId;
  state.exitCode = null;

  const progress = (stage, stageFraction, detail) => {
    let base = 0;
    for (const key of Object.keys(STAGE_WEIGHTS)) {
      if (key === stage) break;
      base += STAGE_WEIGHTS[key];
    }
    const percent = Math.min(
      100,
      Math.round(base + STAGE_WEIGHTS[stage] * Math.max(0, Math.min(1, stageFraction)))
    );
    onProgress({ stage, percent, detail });
  };

  // 1. Version metadata (+ loader profile merge).
  progress('version', 0, `Fetching metadata for ${instance.version}`);
  const vanillaJson = await mojang.getVersionJson(instance.version);

  let mergedJson = vanillaJson;
  let loaderLibraries = [];
  if (instance.loader === 'fabric' || instance.loader === 'quilt') {
    const detail = `${instance.loader} ${instance.loaderVersion || 'latest'}`;
    progress('version', 0.4, `Fetching ${detail} profile`);

    let loaderVersion = instance.loaderVersion;
    if (!loaderVersion) {
      const available = await fabric.listLoaderVersions(instance.version, instance.loader);
      loaderVersion = available.length ? available[0].version : null;
      if (!loaderVersion) {
        throw new Error(`No ${instance.loader} loader exists for Minecraft ${instance.version}.`);
      }
      await instancesSvc.update(instance.id, { loaderVersion });
    }
    const profile = await fabric.getLoaderProfile(instance.version, instance.loader, loaderVersion);
    mergedJson = fabric.mergeProfile(vanillaJson, profile, instance.loader, loaderVersion);
    loaderLibraries = fabric.resolveLoaderLibraries(profile);
  }
  progress('version', 1, 'Metadata ready');

  // 2. Client jar.
  progress('client', 0, 'Downloading client jar');
  const clientJar = await mojang.ensureClient(vanillaJson, {
    onProgress: () => {}
  });
  progress('client', 1, 'Client jar ready');

  // 2.5 Forge/NeoForge: the loader ships an installer, not a profile
  // merge. On first launch it runs headlessly against the shared data
  // dir (it writes versions/<id>/<id>.json + the loader libraries), then
  // the installed JSON is layered over the vanilla one. Repeat launches
  // short-circuit on the cached version JSON.
  let resolvedJava = null;
  const usesInstaller = instance.loader === 'forge' || instance.loader === 'neoforge';
  if (usesInstaller) {
    const requiredMajor = detectJavaMajor(vanillaJson, instance.version);
    // The installer is a Java program itself, so the runtime has to be
    // available before anything else on this branch.
    progress('loader', 0, `Locating Java ${requiredMajor} for the ${forge.loaderLabel(instance.loader)} installer`);
    let installerJava = await findJava(settings, requiredMajor);
    if (!installerJava || installerJava.major < requiredMajor) {
      if (settings.autoInstallJdk === false) {
        throw new Error(
          `Minecraft ${instance.version} needs Java ${requiredMajor}+, but no suitable Java was found. ` +
            'Enable "Download Java automatically" in Settings or install one from adoptium.net.'
        );
      }
      const detail =
        `No Java ${requiredMajor}+ found — downloading Temurin ${requiredMajor} from Adoptium`;
      if (onLog) onLog({ instanceId, line: `[Void] ${detail}` });
      progress('loader', 0.02, detail);
      const runtime = await jdk.ensureJdk(requiredMajor, {
        onProgress: (step) => {
          const fraction = Math.max(0, Math.min(1, (step.percent || 0) / 100));
          progress('loader', 0.02 + fraction * 0.08, step.detail || 'Installing Java');
        }
      });
      installerJava = {
        path: runtime.javaPath,
        rawVersion: runtime.version,
        major: runtime.major
      };
    }
    resolvedJava = installerJava;

    const detail = `${forge.loaderLabel(instance.loader)} ${instance.loaderVersion || 'latest'}`;
    progress('loader', 0.1, `Running ${detail} installer`);
    const installed = await forge.ensureLoaderInstalled(instance, {
      javaPath: installerJava.path,
      onLine: (line) => {
        if (onLog) onLog({ instanceId, line });
      },
      onProgress: (fraction, text) => {
        progress('loader', 0.1 + fraction * 0.85, text || `Installing ${detail}`);
      }
    });
    if (installed.loaderVersion !== instance.loaderVersion) {
      await instancesSvc.update(instance.id, { loaderVersion: installed.loaderVersion });
    }
    mergedJson = forge.mergeInheritedProfile(vanillaJson, installed.versionJson);
    progress('loader', 1, `${forge.loaderLabel(instance.loader)} ${installed.loaderVersion} ready`);
  }

  // 3. Libraries (vanilla + loader).
  const libraries = mojang.resolveLibraries(mergedJson);
  progress('libraries', 0, `Checking ${libraries.length + loaderLibraries.length} libraries`);
  await mojang.ensureLibraries([...loaderLibraries, ...libraries], {
    onProgress: (p) => {
      const fraction = p.totalFiles ? p.doneFiles / p.totalFiles : 0;
      progress(
        'libraries',
        fraction,
        `Libraries ${p.doneFiles}/${p.totalFiles}`
      );
    }
  });

  // 4. Natives.
  progress('natives', 0, 'Extracting natives');
  const nativesDir = path.join(paths.versionsDir, vanillaJson.id, 'natives');
  await mojang.extractNatives(mojang.resolveLibraries(vanillaJson), nativesDir);
  progress('natives', 1, 'Natives ready');

  // 5. Assets.
  progress('assets', 0, 'Checking assets');
  const hasAssetIndex = Boolean(vanillaJson.assetIndex);
  if (hasAssetIndex) {
    await mojang.ensureAssets(vanillaJson, instanceDir, {
      onProgress: (p) => {
        const fraction = p.totalFiles ? p.doneFiles / p.totalFiles : 0;
        progress(
          'assets',
          fraction,
          `Assets ${p.doneFiles}/${p.totalFiles}`
        );
      }
    });
  }
  progress('assets', 1, 'Assets ready');

  // 6. Java. The version JSON declares the runtime each version needs
  // (javaVersion.majorVersion — snapshots and the 26.x line included), so
  // the launcher picks the runtime that fits THIS instance: the exact major
  // first, then the closest one that is new enough. Missing runtimes are
  // fixed automatically by downloading a managed Temurin JDK from Adoptium
  // (opt-out in Settings).
  const requiredMajor = detectJavaMajor(vanillaJson, instance.version);
  progress('java', 0, `Locating Java ${requiredMajor} for ${instance.version}`);
  let java = resolvedJava || (await findJava(settings, requiredMajor));
  const usable = java && java.major >= requiredMajor;
  if (!usable && settings.autoInstallJdk === false) {
    throw new Error(
      `Minecraft ${instance.version} needs Java ${requiredMajor}+, but no suitable Java was found. ` +
        'Enable "Download Java automatically" in Settings or install one from adoptium.net.'
    );
  }
  if (!usable) {
    const detail =
      `No Java ${requiredMajor}+ found — downloading Temurin ${requiredMajor} from Adoptium`;
    if (onLog) onLog({ instanceId, line: `[Void] ${detail}` });
    progress('java', 0.05, detail);
    const runtime = await jdk.ensureJdk(requiredMajor, {
      onProgress: (step) => {
        const fraction = Math.max(0, Math.min(1, (step.percent || 0) / 100));
        progress('java', 0.05 + fraction * 0.9, step.detail || 'Installing Java');
      }
    });
    java = { path: runtime.javaPath, rawVersion: runtime.version, major: runtime.major };
  }
  progress('java', 1, `Java ${java.major} (${java.rawVersion})`);

  // 6.5 v1.0.15: ely.by skin system. Modded instances get CustomSkinLoader
  // installed automatically so offline accounts show their ely.by skins in
  // game. Skin support must never block the launch — failures are logged
  // and the game starts anyway.
  // v1.0.16: device-local custom skins ride along — the assigned PNG is
  // copied into CustomSkinLoader's local folder and its ExtraList entry
  // puts it ahead of every online source, so an uploaded skin shows up in
  // game for this device only (no assignment -> the file is cleaned up and
n  // every online source keeps working untouched).
  const skinSystem = settings.skinSystem || {};
  if (skinSystem.enabled !== false && instance.loader && instance.loader !== 'vanilla') {
    try {
      const localSkin = await localskins.ensureInstanceSkin(instanceId, account.name);
      if (localSkin.applied && onLog) {
        onLog({
          instanceId,
          line: `[Void] Custom skin: ${account.name} (this device, ${localSkin.model} arms)`
        });
      }
    } catch (err) {
      if (onLog) onLog({ instanceId, line: `[Void] Custom skin skipped: ${err.message}` });
    }

    if (skinSystem.installMod !== false) {
      progress('launch', 0.05, 'Ensuring skin support (CustomSkinLoader)');
      try {
        const skinMod = await skins.ensureSkinMod(instanceId, {
          onProgress: (step) => progress('launch', 0.08, step.detail)
        });
        if (skinMod.installed) {
          if (onLog) {
            onLog({
              instanceId,
              line: `[Void] Skin support: CustomSkinLoader ${skinMod.version} installed (ely.by)`
            });
          }
        } else if (skinMod.alreadyPresent && onLog) {
          onLog({
            instanceId,
            line: `[Void] Skin support: CustomSkinLoader already present (${skinMod.enabled ? 'enabled' : 'disabled'})`
          });
        }
      } catch (err) {
        if (onLog) onLog({ instanceId, line: `[Void] Skin support skipped: ${err.message}` });
      }
    }
  }

  // 7. Build command and spawn.
  progress('launch', 0, 'Building launch arguments');
  const classpath = [...loaderLibraries, ...libraries]
    .filter((lib) => lib.type === 'library')
    .map((lib) => lib.path)
    .concat([clientJar]);

  const argv = buildArgv({
    mergedJson,
    instance,
    instanceDir,
    nativesDir,
    clientJar,
    classpath,
    account,
    ramMB,
    extraJvmArgs,
    width: settings.width,
    height: settings.height
  });

  await fs.promises.mkdir(instanceDir, { recursive: true });
  progress('launch', 0.5, 'Starting Minecraft');

  const child = spawn(java.path, argv, {
    cwd: instanceDir,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  state.child = child;
  state.running = true;
  state.instanceId = instanceId;
  state.startedAt = new Date().toISOString();
  state.exitCode = null;

  instancesSvc.markPlayed(instanceId).catch(() => {});

  const pushLog = (line) => onLog({ instanceId, line });
  pushLog(`[Void] Starting ${instance.name} (${instance.version}, ${instance.loader})`);
  pushLog(`[Void] Account: ${account.name} (offline)`);
  pushLog(`[Void] Java: ${java.path} (major ${java.major}, required ${requiredMajor})`);
  pushLog(`[Void] Heap: ${ramMB} MB`);

  const stdoutSplitter = makeLineSplitter(pushLog);
  const stderrSplitter = makeLineSplitter(pushLog);
  child.stdout.on('data', stdoutSplitter);
  child.stderr.on('data', stderrSplitter);

  child.on('error', (err) => {
    state.running = false;
    state.child = null;
    pushLog(`[Void] Failed to start the game: ${err.message}`);
    onStatus({ running: false, instanceId, error: err.message });
  });

  child.on('exit', (code) => {
    state.running = false;
    state.child = null;
    state.exitCode = code;
    pushLog(`[Void] Game exited with code ${code}`);
    onStatus({ running: false, instanceId, exitCode: code });
  });

  progress('launch', 1, 'Minecraft is starting');
  onStatus({ running: true, instanceId });

  return { ok: true, pid: child.pid, java: java.path, argv };
}

module.exports = {
  launch,
  kill,
  status,
  findJava,
  pickJavaFor,
  requiredJavaMajor,
  detectJavaMajor,
  buildArgv,
  LAUNCHER_VERSION
};
