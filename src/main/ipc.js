'use strict';

const { ipcMain, shell, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

const accounts = require('./services/accounts');
const settings = require('./services/settings');
const instances = require('./services/instances');
const modrinth = require('./services/modrinth');
const mojang = require('./services/mojang');
const fabric = require('./services/fabric');
const forge = require('./services/forge');
const launcher = require('./services/launcher');
const updater = require('./services/updater');
const jdk = require('./services/jdk');
const modmanager = require('./services/modmanager');
const moddeps = require('./services/moddeps');
const packs = require('./services/packs');
const skins = require('./services/skins');
const localskins = require('./services/localskins');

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
  // v1.0.12: Forge/NeoForge builds come from their own maven metadata,
  // so the loader list is routed per loader family.
  ipcMain.handle('versions:loaders', (_e, mcVersion, loader) =>
    loader === 'forge' || loader === 'neoforge'
      ? forge.listLoaderVersions(mcVersion, loader)
      : fabric.listLoaderVersions(mcVersion, loader)
  );
  // v1.0.12: Minecraft <-> modloader compatibility (era floors, available
  // builds, stale pins) in one call, powering the create-instance form.
  ipcMain.handle('loaders:check', (_e, mcVersion, loader, loaderVersion) =>
    forge.checkCompatibility(mcVersion, loader, loaderVersion)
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

  // ------------------------------------------------- resource packs/shaders
  // v1.0.11: one-click install + update management for resource packs and
  // shaders. Browsing/searching reuses modrinth:search with projectType
  // "resourcepack" / "shader"; pack progress rides the modrinth:progress
  // channel with type "pack".
  ipcMain.handle('packs:project', (_e, projectId) => modrinth.getProjectDetail(projectId));
  ipcMain.handle('packs:list', (_e, instanceId) => packs.listPacks(instanceId));
  ipcMain.handle('packs:install', (_e, instanceId, projectId, options) =>
    packs.installPack(instanceId, projectId, options || {}, (progress) =>
      emit('modrinth:progress', { type: 'pack', ...progress })
    )
  );
  ipcMain.handle('packs:remove', (_e, instanceId, file) => packs.removePack(instanceId, file));
  ipcMain.handle('packs:checkUpdates', (_e, instanceId) => packs.checkUpdates(instanceId));
  ipcMain.handle('packs:update', async (_e, instanceId, files) => {
    try {
      const result = await packs.updatePacks(instanceId, files, (progress) =>
        emit('packs:progress', progress)
      );
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // --------------------------------------------------------------- skins
  // v1.0.15: ely.by custom skins. Profile lookups power the Accounts
  // preview; the ensure-call backs the launch pipeline (and stays
  // exposed for the UI).
  ipcMain.handle('skins:profile', (_e, nickname) => skins.getProfile(nickname));
  ipcMain.handle('skins:ensureMod', async (_e, instanceId) => {
    try {
      return { ok: true, ...(await skins.ensureSkinMod(instanceId)) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // v1.0.16: device-local custom skins (PNG uploads). The upload picks
  // the file (native dialog), the service validates + normalizes it, and
  // the renderer assigns it to an account. In-game application happens
  // at launch (see launcher.js).
  ipcMain.handle('skins:listLocal', () => localskins.list());
  ipcMain.handle('skins:uploadLocal', async () => {
    const win = getWindow();
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose a skin PNG',
      properties: ['openFile'],
      filters: [{ name: 'PNG images', extensions: ['png'] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    try {
      const buffer = await fs.promises.readFile(result.filePaths[0]);
      const skin = await localskins.importSkin(buffer, path.basename(result.filePaths[0]));
      return { ok: true, skin };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('skins:assignLocal', async (_e, accountName, skinId) => {
    try {
      return { ok: true, ...(await localskins.setForAccount(accountName, skinId)) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('skins:clearLocal', async (_e, accountName) => {
    try {
      return { ok: true, ...(await localskins.clearForAccount(accountName)) };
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
