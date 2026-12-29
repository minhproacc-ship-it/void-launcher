'use strict';

const { ipcMain, shell, dialog } = require('electron');

const accounts = require('./services/accounts');
const settings = require('./services/settings');
const instances = require('./services/instances');
const modrinth = require('./services/modrinth');
const mojang = require('./services/mojang');
const fabric = require('./services/fabric');
const launcher = require('./services/launcher');
const updater = require('./services/updater');
const jdk = require('./services/jdk');
const modmanager = require('./services/modmanager');
const moddeps = require('./services/moddeps');

/**
 * Registers every IPC channel. `getWindow()` resolves to the BrowserWindow
 * so event pushes (progress, logs, status) always reach a live window.
 */
function registerIpc(getWindow) {
  const emit = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  };

  // ---------------------------------------------------------------- window
  ipcMain.on('window:minimize', () => {
    const win = getWindow();
    if (win) win.minimize();
  });
  ipcMain.on('window:maximize', () => {
    const win = getWindow();
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on('window:close', () => {
    const win = getWindow();
    if (win) win.close();
  });

  // -------------------------------------------------------------- accounts
  ipcMain.handle('accounts:list', () => accounts.getState());
  ipcMain.handle('accounts:create', (_e, name) => accounts.create(name));
  ipcMain.handle('accounts:setActive', (_e, id) => accounts.setActive(id));
  ipcMain.handle('accounts:remove', (_e, id) => accounts.remove(id));

  // -------------------------------------------------------------- settings
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => settings.set(patch));

  // ------------------------------------------------------------- instances
  ipcMain.handle('instances:list', () => instances.list());
  ipcMain.handle('instances:create', (_e, data) => instances.create(data));
  ipcMain.handle('instances:update', (_e, id, patch) => instances.update(id, patch));
  ipcMain.handle('instances:remove', (_e, id) => instances.remove(id));
  ipcMain.handle('instances:duplicate', (_e, id) => instances.duplicate(id));
  ipcMain.handle('instances:openDir', (_e, id) => instances.openDir(id));
  ipcMain.handle('instances:mods', (_e, id) => instances.listMods(id));

  // --------------------------------------------------------------- versions
  ipcMain.handle('versions:minecraft', () => mojang.listVersions());
  ipcMain.handle('versions:loaders', (_e, mcVersion, loader) =>
    fabric.listLoaderVersions(mcVersion, loader)
  );

  // --------------------------------------------------------------- modrinth
  ipcMain.handle('modrinth:search', (_e, params) => modrinth.search(params));
  ipcMain.handle('modrinth:versions', (_e, projectId, filters) =>
    modrinth.getVersions(projectId, filters)
  );
  // v1.0.10: installing a mod automatically resolves + downloads its required
  // dependencies (recursively) before the result reaches the renderer.
  ipcMain.handle('modrinth:installMod', (_e, instanceId, projectId) =>
    moddeps.installModWithDependencies(instanceId, projectId, (progress) => emit('modrinth:progress', progress))
  );
  ipcMain.handle('modrinth:removeMod', (_e, instanceId, file) => instances.removeMod(instanceId, file));
  ipcMain.handle('modrinth:modpackVersions', (_e, projectId) => modrinth.getModpackVersions(projectId));
  ipcMain.handle('modrinth:installModpack', (_e, projectId, versionId) =>
    modrinth.installModpack(projectId, versionId, (progress) => emit('modrinth:progress', progress))
  );

  // ------------------------------------------------------------ mod manager
  ipcMain.handle('mods:analyze', (_e, instanceId) => modmanager.analyze(instanceId));
  ipcMain.handle('mods:setEnabled', (_e, instanceId, file, enabled) =>
    modmanager.setEnabled(instanceId, file, enabled)
  );
  ipcMain.handle('mods:checkUpdates', (_e, instanceId) => modmanager.checkUpdates(instanceId));
  ipcMain.handle('mods:update', async (_e, instanceId, files) => {
    try {
      const result = await modmanager.updateMods(instanceId, files, (progress) =>
        emit('mods:progress', progress)
      );
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // --------------------------------------------------------------- launcher
  ipcMain.handle('launcher:launch', async (_e, instanceId) => {
    try {
      await launcher.launch(instanceId, {
        onProgress: (progress) => emit('launcher:progress', progress),
        onLog: (line) => emit('launcher:log', line),
        onStatus: (status) => emit('launcher:status-changed', status)
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('launcher:kill', () => launcher.kill());
  ipcMain.handle('launcher:status', () => launcher.status());

  // ------------------------------------------------------------------- jdk
  ipcMain.handle('jdk:status', () => jdk.status());
  ipcMain.handle('jdk:install', async (_e, major) => {
    try {
      const runtime = await jdk.install(Number(major), {
        onProgress: (progress) => emit('jdk:progress', progress)
      });
      return { ok: true, runtime };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // --------------------------------------------------------------- updater
  updater.bind(getWindow);
  ipcMain.handle('update:check', () => updater.check());
  ipcMain.handle('update:download', () => updater.download());
  ipcMain.handle('update:snooze', (_e, version) => updater.snooze(version));
  ipcMain.handle('update:install', () => updater.quitAndInstall());
  ipcMain.handle('update:status', () => updater.getStatus());

  // ------------------------------------------------------------------- util
  ipcMain.handle('util:openExternal', (_e, url) => {
    if (!/^https?:\/\//i.test(String(url))) {
      throw new Error('Only http(s) links can be opened.');
    }
    shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('util:openDataDir', async () => {
    const fs = require('fs');
    const paths = require('./services/paths');
    await fs.promises.mkdir(paths.dataDir, { recursive: true });
    shell.openPath(paths.dataDir);
    return { ok: true };
  });

  ipcMain.handle('util:pickJava', async () => {
    const win = getWindow();
    const result = await dialog.showOpenDialog(win, {
      title: 'Select Java executable',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Java executable', extensions: ['exe'] }]
          : [{ name: 'All files', extensions: ['*'] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });
}

module.exports = { registerIpc };
