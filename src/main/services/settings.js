'use strict';

const paths = require('./paths');
const { readJson, writeJson } = require('./util');

const DEFAULTS = {
  // Default memory allocated to the game (MB).
  ramMB: 2048,
  // Absolute path to a Java executable. Empty = automatic: the launcher
  // detects the Java each instance needs (from the version metadata) and
  // picks the best-fitting runtime, downloading a managed Temurin JDK from
  // Adoptium when nothing suitable is installed.
  javaPath: '',
  // Extra JVM arguments, space separated (e.g. "-XX:+UseG1GC -Dfml.ignoreInvalidMinecraftCertificates=true").
  javaArgs: '',
  // Download a managed Temurin JDK from Adoptium when no suitable Java is
  // installed (the launch pipeline then uses it automatically).
  autoInstallJdk: true,
  // Game window size.
  width: 854,
  height: 480,
  // Keep the console overlay open after the game starts.
  keepConsoleOpen: true,
  // Internal — set by the updater when the user picks "Remind me later":
  // { version: '1.2.3', at: <ms epoch> }. While it matches the latest
  // release and is younger than 24 h the update card stays hidden.
  updateSnooze: null
};

let cache = null;

async function get() {
  if (cache) return { ...cache };
  const stored = await readJson(paths.settingsFile, {});
  cache = { ...DEFAULTS, ...stored };
  return { ...cache };
}

async function set(patch) {
  const current = await get();
  const next = { ...current, ...patch };

  next.ramMB = clamp(Math.round(Number(next.ramMB) || DEFAULTS.ramMB), 512, 32768);
  next.width = clamp(Math.round(Number(next.width) || DEFAULTS.width), 320, 4096);
  next.height = clamp(Math.round(Number(next.height) || DEFAULTS.height), 240, 4096);
  next.javaPath = String(next.javaPath || '').trim();
  next.javaArgs = String(next.javaArgs || '').trim();
  next.autoInstallJdk = next.autoInstallJdk !== false;
  next.keepConsoleOpen = next.keepConsoleOpen !== false;

  // The snooze is internal state (never shown in Settings), but it rides
  // along in the settings object so it survives restarts.
  if (patch.updateSnooze === undefined) {
    next.updateSnooze = current.updateSnooze ?? null;
  } else if (patch.updateSnooze && typeof patch.updateSnooze === 'object') {
    next.updateSnooze = {
      version: String(patch.updateSnooze.version || '').trim(),
      at: Number(patch.updateSnooze.at) || Date.now()
    };
  } else {
    next.updateSnooze = null;
  }

  await writeJson(paths.settingsFile, next);
  cache = next;
  return { ...next };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

module.exports = { get, set, DEFAULTS };
