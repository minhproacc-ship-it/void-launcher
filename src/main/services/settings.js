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
  // v1.0.13: launcher look — { mode: 'dark' | 'light', accent: '#rrggbb' }.
  // The renderer mirrors these values in src/renderer/lib/theme.js; both
  // sides normalize the same way (unknown mode -> dark, bad hex -> violet).
  theme: { mode: 'dark', accent: '#7c5cff' },
  // v1.0.15: ely.by custom skins — { enabled, installMod }. `enabled`
  // gates the skin previews (Accounts tab + sidebar); `installMod` gates
  // the automatic CustomSkinLoader install at launch. The renderer
  // mirrors this contract (Settings > Skins + the browser preview mock).
  skinSystem: { enabled: true, installMod: true },
  // Keep the console overlay open after the game starts.
  keepConsoleOpen: true,
  // Internal — set by the updater when the user picks "Remind me later":
  // { version: '1.2.3', at: <ms epoch> }. While it matches the latest
  // release and is younger than 24 h the update card stays hidden.
  updateSnooze: null
};

let cache = null;

const THEME_MODES = ['dark', 'light'];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

// Disk can hold anything (hand-edited, older version, partial patch) —
// always hand the renderer a complete, sane theme object.
function normalizeTheme(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const mode = THEME_MODES.includes(source.mode) ? source.mode : DEFAULTS.theme.mode;
  const accent = HEX_COLOR.test(String(source.accent || ''))
    ? String(source.accent).toLowerCase()
    : DEFAULTS.theme.accent;
  return { mode, accent };
}

// Disk can hold anything here too — only explicit `false` turns a skin
// option off; anything else (missing keys, junk) restores the default.
function normalizeSkinSystem(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: source.enabled !== false,
    installMod: source.installMod !== false
  };
}

async function get() {
  if (cache) return { ...cache };
  const stored = await readJson(paths.settingsFile, {});
  cache = { ...DEFAULTS, ...stored };
  cache.theme = normalizeTheme(cache.theme);
  cache.skinSystem = normalizeSkinSystem(cache.skinSystem);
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

  // Theme patches may be partial ({ mode } or { accent } alone) — merge
  // with the current theme, then sanitize both fields.
  if (patch.theme && typeof patch.theme === 'object') {
    next.theme = normalizeTheme({ ...current.theme, ...patch.theme });
  } else {
    next.theme = normalizeTheme(current.theme);
  }

  // Same deal for the skin system options (each checkbox saves alone).
  if (patch.skinSystem && typeof patch.skinSystem === 'object') {
    next.skinSystem = normalizeSkinSystem({ ...current.skinSystem, ...patch.skinSystem });
  } else {
    next.skinSystem = normalizeSkinSystem(current.skinSystem);
  }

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
