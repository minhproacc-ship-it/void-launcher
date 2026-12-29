'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { shell } = require('electron');

const paths = require('./paths');
const { readJson, writeJson, copyDir } = require('./util');

const INDEX_FILE = path.join(paths.instancesDir, 'index.json');

const ICON_COLORS = [
  '#7c5cff',
  '#4f8cff',
  '#22d3ee',
  '#3ddc97',
  '#ffb020',
  '#ff5470',
  '#f472b6',
  '#a78bfa'
];

// v1.0.12: forge + neoforge join the club; their installers run at first
// launch (see services/forge.js).
const LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];

async function loadIndex() {
  const data = await readJson(INDEX_FILE, { instances: [] });
  return Array.isArray(data.instances) ? data.instances : [];
}

async function saveIndex(instances) {
  await writeJson(INDEX_FILE, { instances });
}

function directoryOf(id) {
  if (!/^[a-f0-9-]{10,40}$/i.test(id)) throw new Error('Invalid instance id.');
  return path.join(paths.instancesDir, id);
}

function getById(instances, id) {
  return instances.find((instance) => instance.id === id) || null;
}

async function list() {
  return loadIndex();
}

async function getByIdAsync(id) {
  const instances = await loadIndex();
  return getById(instances, id);
}

/**
 * Creates an instance and its folder layout:
 * <instance>/mods, config, saves, resourcepacks, shaderpacks
 */
async function create(data) {
  const name = String(data.name || '').trim().slice(0, 40);
  if (!name) throw new Error('Instance name is required.');

  const version = String(data.version || '').trim();
  if (!version) throw new Error('A Minecraft version is required.');

  const loader = LOADERS.includes(data.loader) ? data.loader : 'vanilla';
  const loaderVersion =
    loader === 'vanilla' ? null : String(data.loaderVersion || '').trim() || null;

  const instances = await loadIndex();

  const instance = {
    id: crypto.randomUUID(),
    name,
    version,
    loader,
    loaderVersion,
    ramMB: data.ramMB ? Math.round(Number(data.ramMB)) : null,
    javaArgs: String(data.javaArgs || '').trim(),
    iconColor:
      data.iconColor || ICON_COLORS[Math.floor(Math.random() * ICON_COLORS.length)],
    modpack: data.modpack || null,
    createdAt: new Date().toISOString(),
    lastPlayed: null
  };

  const dir = directoryOf(instance.id);
  for (const folder of ['mods', 'config', 'saves', 'resourcepacks', 'shaderpacks']) {
    await fs.promises.mkdir(path.join(dir, folder), { recursive: true });
  }

  instances.push(instance);
  await saveIndex(instances);
  return instance;
}

async function update(id, patch) {
  const instances = await loadIndex();
  const instance = getById(instances, id);
  if (!instance) throw new Error('Instance not found.');

  const allowed = ['name', 'version', 'loader', 'loaderVersion', 'ramMB', 'javaArgs', 'iconColor'];
  for (const key of allowed) {
    if (key in patch) instance[key] = patch[key];
  }
  if (!String(instance.name || '').trim().slice(0, 40)) {
    throw new Error('Instance name is required.');
  }
  if (!String(instance.version || '').trim()) {
    throw new Error('A Minecraft version is required.');
  }
  if (instance.loader === 'vanilla') instance.loaderVersion = null;

  await saveIndex(instances);
  return instance;
}

async function remove(id) {
  const instances = await loadIndex();
  const instance = getById(instances, id);
  if (!instance) throw new Error('Instance not found.');

  await fs.promises.rm(directoryOf(id), { recursive: true, force: true });
  await saveIndex(instances.filter((i) => i.id !== id));
  return { ok: true };
}

async function duplicate(id) {
  const instances = await loadIndex();
  const instance = getById(instances, id);
  if (!instance) throw new Error('Instance not found.');

  const copy = {
    ...instance,
    id: crypto.randomUUID(),
    name: `${instance.name} (copy)`.slice(0, 40),
    createdAt: new Date().toISOString(),
    lastPlayed: null
  };
  await copyDir(directoryOf(id), directoryOf(copy.id));
  instances.push(copy);
  await saveIndex(instances);
  return copy;
}

async function markPlayed(id) {
  const instances = await loadIndex();
  const instance = getById(instances, id);
  if (!instance) return;
  instance.lastPlayed = new Date().toISOString();
  await saveIndex(instances);
}

async function openDir(id) {
  const dir = directoryOf(id);
  await fs.promises.mkdir(dir, { recursive: true });
  shell.openPath(dir);
  return { ok: true };
}

/** Lists jar files in the instance's mods folder. */
async function listMods(id) {
  const modsDir = path.join(directoryOf(id), 'mods');
  await fs.promises.mkdir(modsDir, { recursive: true });
  const entries = await fs.promises.readdir(modsDir, { withFileTypes: true });
  const mods = [];
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    if (!/\.jar(\.disabled)?$/i.test(entry.name)) continue;
    const stat = await fs.promises.stat(path.join(modsDir, entry.name));
    mods.push({
      file: entry.name,
      enabled: !/\.disabled$/i.test(entry.name),
      size: stat.size,
      modified: stat.mtimeMs
    });
  }
  mods.sort((a, b) => a.file.localeCompare(b.file));
  return mods;
}

async function removeMod(id, file) {
  const modsDir = path.join(directoryOf(id), 'mods');
  const target = path.join(modsDir, path.basename(String(file)));
  const resolved = path.resolve(target);
  if (!resolved.startsWith(path.resolve(modsDir) + path.sep)) {
    throw new Error('Invalid mod file.');
  }
  await fs.promises.rm(target, { force: true });
  return { ok: true };
}

function getDirectory(id) {
  return directoryOf(id);
}

module.exports = {
  list,
  create,
  update,
  remove,
  duplicate,
  markPlayed,
  openDir,
  listMods,
  removeMod,
  getById: getByIdAsync,
  getDirectory
};
