'use strict';

/**
 * Device-local custom skins (v1.0.16).
 *
 * The user picks a PNG from disk; it is stored under the launcher's data
 * directory, previewed on the account card + sidebar, and assigned to an
 * offline account. Skins never leave this device — there is no server, no
 * upload, and no other player can see them.
 *
 * Two halves:
 *
 *  1. Skin library (the launcher preview). Files are normalized on the way
 *     in: decoded with a small built-in PNG reader, legacy 64x32 textures
 *     are converted to the modern 64x64 layout (limbs mirrored into the
 *     left-limb slots, exactly like CustomSkinLoader does in game), the
 *     slim/classic arm model is detected from the arm strip (the same
 *     judge CustomSkinLoader uses), and the result is re-encoded. The
 *     renderer gets a data: URL, so previews need no web access.
 *
 *  2. In-game application (CustomSkinLoader). At launch the assigned PNG
 *     is copied into `<instance>/CustomSkinLoader/VoidLauncher/skins/`
 *     and an ExtraList entry named "VoidLauncher" (type Legacy) is queued
 *     for CustomSkinLoader. CSL folds ExtraList entries into the FRONT of
 *     its load list, so the local skin wins over Mojang/ely.by — but only
 *     for usernames that actually have a file (every other name falls
 *     through to the online sources unchanged). The ely.by pipeline
 *     (see skins.js) installs CustomSkinLoader into modded instances;
 *     vanilla instances cannot load mods and keep the default skin.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const paths = require('./paths');
const instancesSvc = require('./instances');
const { readJson, writeJson } = require('./util');

// The skin library lives beside settings.json, not inside any instance.
const STORE_DIR = path.join(paths.dataDir, 'custom-skins');
const INDEX_FILE = path.join(STORE_DIR, 'index.json');

// Upload guards. Real skins are 64x64 (or legacy 64x32) and a few KB.
const MAX_UPLOAD_BYTES = 512 * 1024;
const MAX_PIXELS = 1024 * 1024;
const NAME_PATTERN = /^[A-Za-z0-9_]{3,16}$/;

// CustomSkinLoader's on-disk layout (inside each instance's game dir).
const CSL_DATA_DIR = 'CustomSkinLoader';
const CSL_CONFIG_FILE = 'CustomSkinLoader.json';
const CSL_EXTRALIST_DIR = 'ExtraList';
// The ExtraList payload. `type: Legacy` + a local path (no http prefix)
// makes CSL read the file straight off disk; `model: auto` lets CSL judge
// slim/classic from the texture itself.
const CSL_SOURCE_NAME = 'VoidLauncher';
const CSL_SKIN_PATH = 'VoidLauncher/skins/{USERNAME}.png';

// ------------------------------------------------------------- PNG codec

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/**
 * Minimal PNG reader for 8-bit non-interlaced RGB(A) files — the only
 * variant real-world skins use. Throws a plain, user-presentable Error on
 * anything else.
 */
function decodePng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('That file is not a PNG image.');
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  let offset = 8;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) throw new Error('The PNG file is corrupted or truncated.');
    if (crc32(buf.subarray(offset + 4, dataEnd)) !== buf.readUInt32BE(dataEnd)) {
      throw new Error('The PNG file is corrupted (failed its checksum).');
    }

    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === 'IDAT') {
      idat.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height) throw new Error('The PNG file is corrupted or truncated.');
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error('Unsupported PNG variant — save the skin as a standard 8-bit RGB(A) PNG.');
  }
  if (interlace !== 0) {
    throw new Error('Interlaced PNGs are not supported — save the skin without interlacing.');
  }
  if (width * height > MAX_PIXELS) {
    throw new Error('That PNG image is too large.');
  }

  const bpp = colorType === 6 ? 4 : 3;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    throw new Error('The PNG file is corrupted or truncated.');
  }
  const stride = width * bpp;
  if (raw.length < (stride + 1) * height) {
    throw new Error('The PNG file is corrupted or truncated.');
  }

  // Undo the per-scanline filters (RFC 2083, all five types).
  const rgba = new Uint8Array(width * height * 4);
  let prev = null;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= bpp ? prev[x - bpp] : 0;
      let value = row[x];
      if (filter === 1) value = (value + a) & 0xff;
      else if (filter === 2) value = (value + b) & 0xff;
      else if (filter === 3) value = (value + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value = (value + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      } else if (filter > 4) {
        throw new Error('The PNG file is corrupted or truncated.');
      }
      out[x] = value;
    }
    for (let x = 0; x < width; x++) {
      const di = (y * width + x) * 4;
      rgba[di] = out[x * bpp];
      rgba[di + 1] = out[x * bpp + 1];
      rgba[di + 2] = out[x * bpp + 2];
      rgba[di + 3] = bpp === 4 ? out[x * bpp + 3] : 255;
    }
    prev = out;
  }

  return { width, height, rgba };
}

/** Encodes 8-bit RGBA pixels back into a PNG buffer (filter 0 rows). */
function encodePng(rgba, width, height) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < width * 4; x++) {
      raw[y * (width * 4 + 1) + 1 + x] = rgba[y * width * 4 + x];
    }
  }
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// ------------------------------------------------------ skin normalization

// Right-limb faces copied into the empty left-limb slots when a legacy
// 64x32 skin is upgraded to 64x64 (source x, source y, dest x, dest y,
// height — every face is 4px wide, mirrored horizontally, matching
// CustomSkinLoader's parseUserSkin conversion).
const LEGACY_LEG_FACES = [
  [4, 16, 20, 48, 4],
  [8, 16, 24, 48, 4],
  [0, 20, 16, 52, 12],
  [4, 20, 20, 52, 12],
  [8, 20, 24, 52, 12],
  [12, 20, 28, 52, 12]
];
const LEGACY_ARM_FACES = [
  [44, 16, 36, 48, 4],
  [48, 16, 40, 48, 4],
  [40, 20, 32, 52, 12],
  [44, 20, 36, 52, 12],
  [48, 20, 40, 52, 12],
  [52, 20, 44, 52, 12]
];

function convertLegacy(rgba) {
  const out = new Uint8Array(64 * 64 * 4);
  out.set(rgba.subarray(0, 64 * 32 * 4));
  const copyMirror = (srcX, srcY, dstX, dstY, w, h) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const si = ((srcY + y) * 64 + srcX + x) * 4;
        const di = ((dstY + y) * 64 + dstX + (w - 1 - x)) * 4;
        out[di] = rgba[si];
        out[di + 1] = rgba[si + 1];
        out[di + 2] = rgba[si + 2];
        out[di + 3] = rgba[si + 3];
      }
    }
  };
  for (const [sx, sy, dx, dy, h] of LEGACY_LEG_FACES) copyMirror(sx, sy, dx, dy, 4, h);
  for (const [sx, sy, dx, dy, h] of LEGACY_ARM_FACES) copyMirror(sx, sy, dx, dy, 4, h);
  return out;
}

/**
 * Slim/classic detection, ported from CustomSkinLoader's judgeType: the
 * background pixel at (63, 20) defines the "unused" color; the 2x12 strip
 * at (54-55, 20-31) sits in the area only classic (4px wide) arms paint,
 * so a fully background-colored strip means slim (3px) arms.
 */
function detectModel(rgba) {
  const px = (x, y) => {
    const i = (y * 64 + x) * 4;
    return ((rgba[i + 3] << 24) | (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]) >>> 0;
  };
  const bg = px(63, 20);
  const transparentBg = (bg >>> 24) === 0;
  const matches = (c) => (transparentBg ? (c >>> 24) === 0 : c === bg);
  for (let x = 54; x <= 55; x++) {
    for (let y = 20; y <= 31; y++) {
      if (!matches(px(x, y))) return 'classic';
    }
  }
  return 'slim';
}

/**
 * Validates + normalizes a raw upload: 64x64 passes through, legacy 64x32
 * is converted to 64x64, everything else is rejected. Returns the
 * re-encoded PNG buffer and the detected arm model.
 */
function normalizeSkin(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error('That PNG is too large — a skin file is well under 512 KB.');
  }
  const { width, height, rgba } = decodePng(buf);
  let pixels = rgba;
  if (width === 64 && height === 32) {
    pixels = convertLegacy(rgba);
  } else if (width !== 64 || height !== 64) {
    throw new Error(`Skins must be 64x64 or 64x32 pixels — this file is ${width}x${height}.`);
  }
  return { png: encodePng(pixels, 64, 64), model: detectModel(pixels) };
}

// ------------------------------------------------------------- the store

function emptyIndex() {
  return { version: 1, skins: [], assignments: {} };
}

async function loadIndex() {
  const stored = await readJson(INDEX_FILE, null);
  if (!stored || typeof stored !== 'object') return emptyIndex();
  const skins = Array.isArray(stored.skins)
    ? stored.skins.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string')
    : [];
  const assignments = {};
  if (stored.assignments && typeof stored.assignments === 'object') {
    for (const [name, id] of Object.entries(stored.assignments)) {
      if (NAME_PATTERN.test(name) && skins.some((s) => s.id === id)) {
        assignments[name] = id;
      }
    }
  }
  return { version: 1, skins, assignments };
}

async function saveIndex(index) {
  await writeJson(INDEX_FILE, index);
}

function skinFile(id) {
  return path.join(STORE_DIR, `${id}.png`);
}

async function readFileOrNull(file) {
  try {
    return await fs.promises.readFile(file);
  } catch {
    return null;
  }
}

// The library exists only to feed assignments (there is no skin-picker
// UI), so skins nobody references anymore are deleted on every write.
function gc(index) {
  const used = new Set(Object.values(index.assignments));
  const orphans = index.skins.filter((s) => !used.has(s.id));
  index.skins = index.skins.filter((s) => used.has(s.id));
  return orphans;
}

async function sweepOrphans(orphans) {
  for (const skin of orphans) {
    await fs.promises.rm(skinFile(skin.id), { force: true }).catch(() => {});
  }
}

/** Library + assignments for the renderer (skins carry a data: URL each). */
async function list() {
  let index = await loadIndex();

  // Maintenance pass: skins no assignment references anymore are deleted
  // (the library exists only to feed assignments), and assignments whose
  // file went missing are dropped.
  const used = new Set(Object.values(index.assignments));
  const orphans = index.skins.filter((skin) => !used.has(skin.id));
  let changed = orphans.length > 0;
  if (orphans.length) {
    index.skins = index.skins.filter((skin) => used.has(skin.id));
    await sweepOrphans(orphans);
  }

  const skins = [];
  for (const skin of index.skins) {
    const data = await readFileOrNull(skinFile(skin.id));
    if (!data) continue;
    skins.push({
      id: skin.id,
      name: skin.name,
      model: skin.model === 'slim' ? 'slim' : 'classic',
      size: skin.size || data.length,
      addedAt: skin.addedAt,
      dataUrl: `data:image/png;base64,${data.toString('base64')}`
    });
  }

  const keptIds = new Set(skins.map((skin) => skin.id));
  for (const [name, id] of Object.entries(index.assignments)) {
    if (!keptIds.has(id)) {
      delete index.assignments[name];
      changed = true;
    }
  }
  if (changed) await saveIndex(index);

  return { skins, assignments: { ...index.assignments } };
}

/**
 * Validates + stores an uploaded PNG. `filename` is only a display label.
 * The caller assigns the returned skin to an account right away (assign
 * garbage-collects whatever it replaces). Returns the stored skin
 * (id, name, model, size, dataUrl).
 */
async function importSkin(buffer, filename) {
  const { png, model } = normalizeSkin(buffer);
  const index = await loadIndex();
  const id = `skin-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const label = String(filename || 'skin.png').slice(0, 60);
  await fs.promises.mkdir(STORE_DIR, { recursive: true });
  await fs.promises.writeFile(skinFile(id), png);
  const skin = {
    id,
    name: label,
    model,
    size: png.length,
    addedAt: new Date().toISOString(),
    dataUrl: `data:image/png;base64,${png.toString('base64')}`
  };
  index.skins.push({ id: skin.id, name: skin.name, model: skin.model, size: skin.size, addedAt: skin.addedAt });
  await saveIndex(index);
  return skin;
}

/** Assigns a stored skin to an account name (device-local). */
async function setForAccount(accountName, skinId) {
  const name = String(accountName || '').trim();
  if (!NAME_PATTERN.test(name)) throw new Error('Invalid Minecraft username.');
  const index = await loadIndex();
  if (!index.skins.some((s) => s.id === skinId)) throw new Error('That skin no longer exists.');
  index.assignments[name] = skinId;
  await sweepOrphans(gc(index));
  await saveIndex(index);
  return { account: name, skinId };
}

/** Removes an account's assignment; deletes the file when unreferenced. */
async function clearForAccount(accountName) {
  const name = String(accountName || '').trim();
  if (!NAME_PATTERN.test(name)) throw new Error('Invalid Minecraft username.');
  const index = await loadIndex();
  delete index.assignments[name];
  await sweepOrphans(gc(index));
  await saveIndex(index);
  return { account: name };
}

/** Deletes a skin and every assignment pointing at it. */
async function remove(skinId) {
  const index = await loadIndex();
  const before = index.skins.length;
  index.skins = index.skins.filter((s) => s.id !== skinId);
  for (const [name, id] of Object.entries(index.assignments)) {
    if (id === skinId) delete index.assignments[name];
  }
  await fs.promises.rm(skinFile(skinId), { force: true }).catch(() => {});
  await saveIndex(index);
  return { removed: index.skins.length < before };
}

/** The skin currently assigned to an account (or null). */
async function getAssignment(accountName) {
  const name = String(accountName || '').trim();
  if (!NAME_PATTERN.test(name)) return null;
  const { skins, assignments } = await list();
  const id = assignments[name];
  if (!id) return null;
  const skin = skins.find((s) => s.id === id) || null;
  return skin ? { ...skin, account: name } : null;
}

// ------------------------------------------ in-game materialization (CSL)

/**
 * True when CustomSkinLoader's config already carries our source (the
 * ExtraList file is consumed and merged into the config on first run).
 */
async function extraListApplied(cslDir) {
  const config = await readJson(path.join(cslDir, CSL_CONFIG_FILE), null);
  if (!config || !Array.isArray(config.loadlist)) return false;
  return config.loadlist.some((entry) => entry && entry.name === CSL_SOURCE_NAME);
}

/**
 * Copies the account's assigned skin into the instance's
 * CustomSkinLoader folder and queues the ExtraList entry that puts the
 * local source ahead of every online one. Idempotent; cleans stale skins
 * (e.g. after the assignment was removed) every launch.
 */
async function ensureInstanceSkin(instanceId, accountName) {
  const instance = await instancesSvc.getById(instanceId);
  if (!instance) throw new Error('Instance not found.');

  const cslDir = path.join(instancesSvc.getDirectory(instanceId), CSL_DATA_DIR);
  const skinsDir = path.join(cslDir, 'VoidLauncher', 'skins');
  await fs.promises.mkdir(skinsDir, { recursive: true });

  // Only the current assignment may have a file — wipe the rest.
  for (const entry of await fs.promises.readdir(skinsDir)) {
    if (entry.toLowerCase().endsWith('.png')) {
      await fs.promises.rm(path.join(skinsDir, entry), { force: true }).catch(() => {});
    }
  }

  const assignment = await getAssignment(accountName);
  if (!assignment) {
    return { applied: false, reason: 'none', file: null, model: null, extraList: false };
  }

  await fs.promises.writeFile(path.join(skinsDir, `${assignment.account}.png`), Buffer.from(assignment.dataUrl.split(',')[1] || '', 'base64'));

  let wroteExtraList = false;
  const extraFile = path.join(cslDir, CSL_EXTRALIST_DIR, `${CSL_SOURCE_NAME}.json`);
  if (!(await extraListApplied(cslDir)) && !(await fs.promises.access(extraFile).then(() => true).catch(() => false))) {
    await fs.promises.mkdir(path.dirname(extraFile), { recursive: true });
    await fs.promises.writeFile(
      extraFile,
      JSON.stringify(
        {
          name: CSL_SOURCE_NAME,
          type: 'Legacy',
          skin: CSL_SKIN_PATH,
          model: 'auto',
          checkPNG: false
        },
        null,
        2
      )
    );
    wroteExtraList = true;
  }

  return {
    applied: true,
    file: `${CSL_SKIN_PATH.replace('{USERNAME}', assignment.account)}`,
    model: assignment.model,
    extraList: wroteExtraList
  };
}

module.exports = {
  // constants
  STORE_DIR,
  CSL_SOURCE_NAME,
  CSL_SKIN_PATH,
  NAME_PATTERN,
  // codec + normalization (unit-tested directly)
  decodePng,
  encodePng,
  convertLegacy,
  detectModel,
  normalizeSkin,
  // library
  list,
  importSkin,
  setForAccount,
  clearForAccount,
  remove,
  getAssignment,
  // in-game
  ensureInstanceSkin
};
