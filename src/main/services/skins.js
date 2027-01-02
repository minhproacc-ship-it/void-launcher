'use strict';

/**
 * ely.by custom skin system (v1.0.15).
 *
 * Two halves:
 *
 *  1. Profile lookups against the ely.by skins service
 *     (https://skinsystem.ely.by) so the launcher can preview every
 *     account's skin and cape. Textures are keyed by username only — no
 *     account, no auth. (In-game, CustomSkinLoader's default load list
 *     tries the Mojang API first and ely.by second, so premium players
 *     keep their own skins.)
 *
 *  2. In-game skin support for offline accounts: CustomSkinLoader (CSL)
 *     is auto-installed into modded instances at launch. CSL's default
 *     load list already includes ElyBy, so skins load by username with
 *     zero configuration. Vanilla instances cannot load mods and are
 *     skipped (they keep the default skin).
 */

const fs = require('fs');
const path = require('path');

const { downloadFile, USER_AGENT } = require('./download');
const modrinth = require('./modrinth');
const instancesSvc = require('./instances');

// The skins service moved off the old skins-system.ely.by host — the
// documented (and currently answering) domain is skinsystem.ely.by.
const ELY_BASE = 'https://skinsystem.ely.by';
const ELY_HOMEPAGE = 'https://ely.by/';

// CustomSkinLoader's Modrinth project (slug doubles as the id for the
// public API) and the file name shape of every official release.
const CSL_SLUG = 'customskinloader';
const CSL_FILE_PATTERN = /^customskinloader.*\.jar(\.disabled)?$/i;

const PROFILE_TTL_MS = 5 * 60 * 1000;
const NAME_PATTERN = /^[A-Za-z0-9_]{3,16}$/;

// nickname (lowercase) -> { profile, at }
const profileCache = new Map();

/** ely.by hands out http:// storage links; the CSP only allows https. */
function toHttps(url) {
  return String(url || '').replace(/^http:\/\//i, 'https://');
}

/**
 * Parses the /textures/{nickname} payload:
 * { SKIN: { url, metadata: { model } }, CAPE: { url } } — either texture
 * may be absent. Returns null when the player has no skin at all.
 */
function parseTextures(payload) {
  const skin = payload && payload.SKIN;
  if (!skin || !skin.url) return null;
  return {
    skin: {
      url: toHttps(skin.url),
      model: skin.metadata && skin.metadata.model === 'slim' ? 'slim' : 'classic'
    },
    cape: payload.CAPE && payload.CAPE.url ? { url: toHttps(payload.CAPE.url) } : null
  };
}

/**
 * ely.by skin profile for a nickname. The textures endpoint answers
 * 204 (no content) when nothing is registered, so this cannot go through
 * fetchJson — the empty body would choke res.json().
 */
async function getProfile(nickname, { timeoutMs = 10000 } = {}) {
  const name = String(nickname || '').trim();
  if (!NAME_PATTERN.test(name)) {
    const err = new Error('Invalid Minecraft username.');
    err.code = 'INVALID_NAME';
    throw err;
  }

  const key = name.toLowerCase();
  const cached = profileCache.get(key);
  if (cached && Date.now() - cached.at < PROFILE_TTL_MS) {
    return cached.profile;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${ELY_BASE}/textures/${encodeURIComponent(name)}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 204 || res.status === 404) {
    const profile = { found: false, nickname: name, source: 'ely.by' };
    profileCache.set(key, { profile, at: Date.now() });
    return profile;
  }
  if (!res.ok) {
    throw new Error(`ely.by skins request failed (HTTP ${res.status}).`);
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  const parsed = parseTextures(payload);
  const profile = parsed
    ? { found: true, nickname: name, source: 'ely.by', ...parsed }
    : { found: false, nickname: name, source: 'ely.by' };
  profileCache.set(key, { profile, at: Date.now() });
  return profile;
}

/**
 * Existing CustomSkinLoader jar in the instance's mods folder (if any).
 * Every official CSL release is named CustomSkinLoader*.jar, so the file
 * name is a reliable fast-path probe — no jar metadata to unpack at
 * launch time. A disabled copy is reported as such and left alone:
 * the user turned it off on purpose.
 */
async function findSkinMod(instanceId) {
  const modsDir = path.join(instancesSvc.getDirectory(instanceId), 'mods');
  let entries;
  try {
    entries = await fs.promises.readdir(modsDir);
  } catch {
    return null;
  }
  const hit = entries.find((entry) => CSL_FILE_PATTERN.test(entry));
  if (!hit) return null;
  return { file: hit, enabled: !/\.disabled$/i.test(hit) };
}

/**
 * Picks the CSL build that fits the instance: an exact (game version +
 * loader) match first, then the newest build that at least carries the
 * loader tag (the Universal jar spans a wide version range).
 */
function pickCslVersion(versions, mcVersion, loader) {
  if (!Array.isArray(versions) || versions.length === 0) return null;
  const hasFile = (v) => Array.isArray(v.files) && v.files.length > 0;
  const tagged = (v) => Array.isArray(v.loaders) && v.loaders.includes(loader);
  const forVersion = (v) =>
    Array.isArray(v.gameVersions) && v.gameVersions.includes(mcVersion);
  return (
    versions.find((v) => tagged(v) && forVersion(v) && hasFile(v)) ||
    versions.find((v) => tagged(v) && hasFile(v)) ||
    null
  );
}

/**
 * Makes sure a modded instance carries CustomSkinLoader so ely.by skins
 * (and capes) work in-game for offline accounts. Idempotent: an
 * existing jar — enabled or disabled — short-circuits the download.
 */
async function ensureSkinMod(instanceId, { onProgress } = {}) {
  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  const loader = instance.loader || 'vanilla';
  if (loader === 'vanilla') {
    return { ok: true, supported: false, reason: 'vanilla', file: null };
  }

  const existing = await findSkinMod(instanceId);
  if (existing) {
    return {
      ok: true,
      supported: true,
      installed: false,
      alreadyPresent: true,
      enabled: existing.enabled,
      file: existing.file
    };
  }

  onProgress && onProgress({ stage: 'search', detail: 'Finding CustomSkinLoader' });
  const versions = await modrinth.getVersions(CSL_SLUG, {
    gameVersion: instance.version,
    loader
  });
  const match = pickCslVersion(versions, instance.version, loader);
  if (!match) {
    throw new Error(`No CustomSkinLoader build supports ${loader} ${instance.version} yet.`);
  }
  const file = modrinth.primaryFile(match);
  if (!file) throw new Error('The CustomSkinLoader version has no downloadable file.');

  const modsDir = path.join(instancesSvc.getDirectory(instanceId), 'mods');
  const dest = path.join(modsDir, path.basename(file.filename));
  onProgress && onProgress({ stage: 'download', detail: `Downloading ${file.filename}` });
  await downloadFile(file.url, dest, {
    sha1: file.hashes && file.hashes.sha1,
    size: file.size
  });

  return {
    ok: true,
    supported: true,
    installed: true,
    version: match.versionNumber,
    file: file.filename
  };
}

module.exports = {
  ELY_BASE,
  ELY_HOMEPAGE,
  CSL_SLUG,
  getProfile,
  ensureSkinMod,
  findSkinMod,
  pickCslVersion,
  parseTextures,
  toHttps
};
