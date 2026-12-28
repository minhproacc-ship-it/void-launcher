'use strict';

/**
 * Self-update service (Windows/macOS/Linux installers built by electron-builder).
 *
 * Update source: GitHub Releases of minhproacc-ship-it/void-launcher.
 *   - electron-builder embeds the publish config (electron-builder.yml) into
 *     app-update.yml inside the packaged app; electron-updater reads that file
 *     at runtime, so users never configure anything.
 *   - On start (packaged builds only) we check for updates. Nothing downloads
 *     until the user decides: the update card shows the changelog of the new
 *     version with **Update now** and **Remind me later** (v1.0.7).
 *       - Update now   -> downloadUpdate() in the background; the update bar
 *                         tracks progress and it is applied on quit or via
 *                         "Restart now".
 *       - Remind later -> the version is snoozed for 24 h in settings.json.
 *
 * Every state change is pushed to the renderer on the `update:status` channel:
 *   { status: 'checking' | 'available' | 'downloading' | 'ready' | 'uptodate'
 *     | 'snoozed' | 'error',
 *     version?: string, notes?: { added, changed, fixed, removed, other },
 *     percent?: number, retry?: boolean, message?: string }
 */

const { autoUpdater } = require('electron-updater');

const settings = require('./settings');
const { parseReleaseNotes, isSnoozed } = require('./update-info');

const STATUS_CHANNEL = 'update:status';
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // re-check every 4 hours

let emitStatus = () => {};
let started = false;
let lastStatus = null;
let intervalId = null;

// Where the user is in the update flow:
//   idle -> available (card shown) -> downloading -> ready
//   snoozed = available but postponed for < 24 h
let phase = 'idle';
let pending = null; // last { version, notes } so a failed download can resurface the card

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

/** A new version showed up: show the changelog card unless the user
 *  postponed this exact version less than 24 hours ago. */
async function onAvailable(info) {
  if (phase === 'downloading' || phase === 'ready') return; // already opted in

  pending = { version: info.version, notes: parseReleaseNotes(info.releaseNotes) };

  let snooze = null;
  try {
    ({ updateSnooze: snooze } = await settings.get());
  } catch {
    /* settings are never worth failing an update over */
  }

  if (isSnoozed(snooze, info.version)) {
    phase = 'snoozed';
    push({ status: 'snoozed', version: info.version });
    return;
  }

  phase = 'available';
  push({ status: 'available', ...pending });
}

/** Only start in packaged builds (dev has no app-update.yml to read). */
function start() {
  if (started) return;
  started = true;

  // Opt-in downloads: the update card decides when the download starts.
  autoUpdater.autoDownload = false;
  // Whatever was downloaded is still applied when the launcher closes.
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => push({ status: 'checking' }));
  autoUpdater.on('update-available', (info) => onAvailable(info));
  autoUpdater.on('update-not-available', () => {
    phase = 'idle';
    push({ status: 'uptodate' });
  });
  autoUpdater.on('download-progress', (progress) => {
    phase = 'downloading';
    push({
      status: 'downloading',
      percent: Math.round(progress.percent),
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    phase = 'ready';
    push({ status: 'ready', version: info.version });
  });
  autoUpdater.on('error', (err) => {
    // Download failures are surfaced by download() itself (it re-opens the
    // card with a retry hint); everything else stays silent like before.
    if (phase === 'downloading') return;
    push({ status: 'error', message: err ? String(err.message || err) : 'unknown' });
  });

  check();
  intervalId = setInterval(check, CHECK_INTERVAL_MS);
}

/** The user picked "Update now" on the notification card. */
async function download() {
  if (phase !== 'available' || !pending) {
    return { ok: false, error: 'No update is waiting for a decision.' };
  }
  phase = 'downloading';
  try {
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (err) {
    // Put the card back so the user can try again.
    phase = 'available';
    push({ status: 'available', ...pending, retry: true });
    return { ok: false, error: err ? String(err.message || err) : 'download failed' };
  }
}

/** The user picked "Remind me later": silence this version for 24 h. */
async function snooze(version) {
  const clean = String(version || (pending && pending.version) || '').trim();
  try {
    await settings.set({ updateSnooze: { version: clean, at: Date.now() } });
  } catch {
    /* snoozing is best-effort */
  }
  if (phase === 'available') phase = 'snoozed';
  push({ status: 'snoozed', version: clean });
  return { ok: true };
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

module.exports = { bind, start, stop, check, getStatus, download, snooze, quitAndInstall };
