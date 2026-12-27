'use strict';

const { app, BrowserWindow, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const { registerIpc } = require('./ipc');
const updater = require('./services/updater');

app.setName('Void Launcher');

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || null;

// Launcher app icon (taskbar / dock / alt-tab). resources/icon.png sits at the
// project root in development and is packed into the asar by electron-builder
// in packaged builds, so this single relative path covers both cases.
function resolveIconPath() {
  const iconPath = path.join(__dirname, '..', '..', 'resources', 'icon.png');
  return fs.existsSync(iconPath) ? iconPath : undefined;
}

let mainWindow = null;

function getMainWindow() {
  return mainWindow;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 800,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    show: false,
    backgroundColor: '#07090d',
    title: 'Void Launcher',
    icon: resolveIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (DEV_SERVER_URL) {
    mainWindow.loadURL(DEV_SERVER_URL);
    mainWindow.webContents.once('did-finish-load', () => {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  // Keep the launcher window clean: open external links in the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

const hasSingleLock = app.requestSingleInstanceLock();
if (!hasSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    registerIpc(getMainWindow);
    createWindow();

    // Self-update from GitHub Releases. Only packaged builds ship the
    // app-update.yml that electron-updater needs, so dev mode stays quiet.
    if (app.isPackaged) updater.start();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  app.quit();
});
