'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const LAUNCHER_VERSION = '1.0.16';

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// The single bridge between the sandboxed renderer and the main process.
contextBridge.exposeInMainWorld('void', {
  version: LAUNCHER_VERSION,
  platform: process.platform,

  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close')
  },

  accounts: {
    list: () => invoke('accounts:list'),
    create: (name) => invoke('accounts:create', name),
    setActive: (id) => invoke('accounts:setActive', id),
    remove: (id) => invoke('accounts:remove', id)
  },

  settings: {
    get: () => invoke('settings:get'),
    set: (patch) => invoke('settings:set', patch)
  },

  instances: {
    list: () => invoke('instances:list'),
    create: (data) => invoke('instances:create', data),
    update: (id, patch) => invoke('instances:update', id, patch),
    remove: (id) => invoke('instances:remove', id),
    duplicate: (id) => invoke('instances:duplicate', id),
    openDir: (id) => invoke('instances:openDir', id),
    mods: (id) => invoke('instances:mods', id)
  },

  versions: {
    minecraft: () => invoke('versions:minecraft'),
    loaders: (mcVersion, loader) => invoke('versions:loaders', mcVersion, loader)
  },

  // v1.0.12: Minecraft <-> modloader compatibility (Fabric/Quilt/Forge/NeoForge),
  // one call returning { compatible, reason, versions }.
  loaders: {
    check: (mcVersion, loader, loaderVersion) =>
      invoke('loaders:check', mcVersion, loader, loaderVersion)
  },

  modrinth: {
    search: (params) => invoke('modrinth:search', params),
    versions: (projectId, filters) => invoke('modrinth:versions', projectId, filters),
    installMod: (instanceId, projectId) => invoke('modrinth:installMod', instanceId, projectId),
    removeMod: (instanceId, file) => invoke('modrinth:removeMod', instanceId, file),
    modpackVersions: (projectId) => invoke('modrinth:modpackVersions', projectId),
    installModpack: (projectId, versionId) => invoke('modrinth:installModpack', projectId, versionId),
    onProgress: (callback) => subscribe('modrinth:progress', callback)
  },

  mods: {
    analyze: (instanceId) => invoke('mods:analyze', instanceId),
    setEnabled: (instanceId, file, enabled) => invoke('mods:setEnabled', instanceId, file, enabled),
    checkUpdates: (instanceId) => invoke('mods:checkUpdates', instanceId),
    update: (instanceId, files) => invoke('mods:update', instanceId, files),
    onProgress: (callback) => subscribe('mods:progress', callback)
  },

  packs: {
    project: (projectId) => invoke('packs:project', projectId),
    list: (instanceId) => invoke('packs:list', instanceId),
    install: (instanceId, projectId, options) => invoke('packs:install', instanceId, projectId, options),
    remove: (instanceId, file) => invoke('packs:remove', instanceId, file),
    checkUpdates: (instanceId) => invoke('packs:checkUpdates', instanceId),
    update: (instanceId, files) => invoke('packs:update', instanceId, files),
    onProgress: (callback) => subscribe('packs:progress', callback)
  },

  // v1.0.15: ely.by custom skins — profile lookups for the Accounts
  // preview, plus the CustomSkinLoader ensure-call behind the launch
  // pipeline (kept here so the UI can drive it too).
  // v1.0.16: `local` manages device-local PNG uploads (preview + per
  // account assignment); the game applies them at launch.
  skins: {
    profile: (nickname) => invoke('skins:profile', nickname),
    ensureMod: (instanceId) => invoke('skins:ensureMod', instanceId),
    local: {
      list: () => invoke('skins:listLocal'),
      upload: () => invoke('skins:uploadLocal'),
      assign: (accountName, skinId) => invoke('skins:assignLocal', accountName, skinId),
      clear: (accountName) => invoke('skins:clearLocal', accountName)
    }
  },

  launcher: {
    launch: (instanceId) => invoke('launcher:launch', instanceId),
    kill: () => invoke('launcher:kill'),
    status: () => invoke('launcher:status'),
    onProgress: (callback) => subscribe('launcher:progress', callback),
    onLog: (callback) => subscribe('launcher:log', callback),
    onStatus: (callback) => subscribe('launcher:status-changed', callback)
  },

  util: {
    openExternal: (url) => invoke('util:openExternal', url),
    openDataDir: () => invoke('util:openDataDir'),
    pickJava: () => invoke('util:pickJava')
  },

  jdk: {
    status: () => invoke('jdk:status'),
    install: (major) => invoke('jdk:install', major),
    onProgress: (callback) => subscribe('jdk:progress', callback)
  },

  updates: {
    check: () => invoke('update:check'),
    download: () => invoke('update:download'),
    snooze: (version) => invoke('update:snooze', version),
    install: () => invoke('update:install'),
    status: () => invoke('update:status'),
    onStatus: (callback) => subscribe('update:status', callback)
  }
});
