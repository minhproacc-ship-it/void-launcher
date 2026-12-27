'use strict';

/**
 * Self-update service (Windows/macOS/Linux installers built by electron-builder).
 *
 * Update source: GitHub Releases of minhproacc-ship-it/void-launcher.
 *   - electron-builder embeds the publish config (electron-builder.yml) into
 *     app-update.yml inside the packaged app; electron-updater reads that file
 *     at runtime, so users never configure anything.
 *   - On start (packaged builds only) we check for updates, download them in
 *     the background and apply them when the launcher quits — or immediately,
 *     when the user clicks "Restart now" on the update banner (update:install).
 *
 * Every state change is pushed to the renderer on the `update:status` channel:
 *   { status: 'checking' | 'available' | 'downloading' | 'ready' | 'uptodate'
 *     | 'error', version?: string, percent?: number, message?: string }
 */

const { autoUpdater } = require('electron-updater');

const STATUS_CHANNEL = 'update:status';
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // re-check every 4 hours

let emitStatus = () => {};
let started = false;
let lastStatus = null;
let intervalId = null;

function push(payload) {
  lastStatus = payload;
  emitStatus(payload);
}

/** Called from registerIpc with the window getter so events reach a live window. */
function bind(getWindow) {
  emitStatus = (payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(STATUS_CHANNEL, payload);
    }
  };
}

/** Cached state for windows opened / reloaded after a status was emitted. */
function getStatus() {
  return lastStatus;
}

function check() {
  // Never fatal: offline, rate-limited or dev builds simply stay silent.
  return autoUpdater.checkForUpdates().catch(() => null);
}

/** Only start in packaged builds (dev has no app-update.yml to read). */
function start() {
  if (started) return;
  started = true;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => push({ status: 'checking' }));
  autoUpdater.on('update-available', (info) =>
    push({ status: 'available', version: info.version })
  );
  autoUpdater.on('update-not-available', () => push({ status: 'uptodate' }));
  autoUpdater.on('download-progress', (progress) =>
    push({
      status: 'downloading',
      percent: Math.round(progress.percent),
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond
    })
  );
  autoUpdater.on('update-downloaded', (info) =>
    push({ status: 'ready', version: info.version })
  );
  autoUpdater.on('error', (err) =>
    push({ status: 'error', message: err ? String(err.message || err) : 'unknown' })
  );

  check();
  intervalId = setInterval(check, CHECK_INTERVAL_MS);
}

/** Restart the launcher and apply the downloaded update right away. */
function quitAndInstall() {
  autoUpdater.quitAndInstall();
}

/** Test hook: stop the background timer. */
function stop() {
  if (intervalId) clearInterval(intervalId);
  intervalId = null;
}

module.exports = { bind, start, stop, check, getStatus, quitAndInstall };
