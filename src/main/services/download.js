'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
// Promise-based pipeline: stream.pipeline() (callback flavour) REQUIRES a
// trailing callback; without one it throws
// "The 'streams[stream.length - 1]' property must be of type function"
// which crashed every download (game launch + mod installs).
const { pipeline: pipelineAsync } = require('stream/promises');
const { Readable, Transform } = require('stream');

const USER_AGENT =
  'VoidLauncher/1.0.15 (github.com/minhproacc-ship-it/void-launcher)';

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { 'User-Agent': USER_AGENT, ...(options.headers || {}) }
  });
  if (!res.ok) {
    throw new Error(`Request failed (${res.status} ${res.statusText}): ${url}`);
  }
  return res.json();
}

// Forge publishes its version index as maven-metadata.xml, so the loader
// service needs a plain-text sibling of fetchJson.
async function fetchText(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { 'User-Agent': USER_AGENT, ...(options.headers || {}) }
  });
  if (!res.ok) {
    throw new Error(`Request failed (${res.status} ${res.statusText}): ${url}`);
  }
  return res.text();
}

async function sha1File(file) {
  const hash = crypto.createHash('sha1');
  await pipelineAsync(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/** Adoptium ships SHA-256 checksums — Mojang/Fabric use SHA-1. */
async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  await pipelineAsync(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/** True when the file exists and matches the expected size / checksum. */
async function fileMatches(file, { sha1, sha256, size } = {}) {
  try {
    const stat = await fs.promises.stat(file);
    if (size && stat.size !== size) return false;
    if (sha1 && (await sha1File(file)) !== sha1) return false;
    if (sha256 && (await sha256File(file)) !== sha256) return false;
    return true;
  } catch {
    return false;
  }
}

class HashCounter extends Transform {
  constructor(hash, onData) {
    super();
    this._hash = hash;
    this._onData = onData;
    this.bytes = 0;
  }

  _transform(chunk, _encoding, next) {
    this._hash.update(chunk);
    this.bytes += chunk.length;
    if (this._onData) this._onData(this.bytes);
    this.push(chunk);
    next();
  }
}

/**
 * Streams `url` to `dest`, verifying sha1 (Mojang) or sha256 (Adoptium)
 * when provided. Returns { skipped, bytes }. Existing valid files are
 * skipped entirely.
 */
async function downloadFile(url, dest, { sha1, sha256, size, onBytes } = {}) {
  if (await fileMatches(dest, { sha1, sha256, size })) {
    return { skipped: true, bytes: size || 0 };
  }

  await fs.promises.mkdir(path.dirname(dest), { recursive: true });

  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`Download failed (HTTP ${res.status}): ${url}`);
  }

  const total = size || Number(res.headers.get('content-length')) || 0;
  const expected = sha1 || sha256;
  const hash = crypto.createHash(sha256 ? 'sha256' : 'sha1');
  const counter = new HashCounter(hash, (bytes) => onBytes && onBytes(bytes, total));
  const tmp = `${dest}.part`;

  await pipelineAsync(Readable.fromWeb(res.body), counter, fs.createWriteStream(tmp));

  if (expected) {
    const digest = hash.digest('hex');
    if (digest !== expected) {
      await fs.promises.rm(tmp, { force: true });
      throw new Error(
        `Checksum mismatch for ${path.basename(dest)} (expected ${expected}, got ${digest})`
      );
    }
  }

  await fs.promises.rename(tmp, dest);
  return { skipped: false, bytes: counter.bytes };
}

/**
 * Downloads a list of files with bounded concurrency and retries.
 * tasks: [{ url, dest, sha1?, size? }]
 * onProgress receives { doneFiles, totalFiles, doneBytes, totalBytes }.
 */
async function downloadBatch(tasks, { concurrency = 8, retries = 3, onProgress } = {}) {
  const totalFiles = tasks.length;
  let totalBytes = 0;
  for (const task of tasks) totalBytes += task.size || 0;

  let doneFiles = 0;
  let doneBytes = 0;
  let nextIndex = 0;
  const inFlight = new Map(); // task index -> received bytes
  const failures = [];

  let lastReport = 0;
  const report = (force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastReport < 100) return;
    lastReport = now;
    let live = 0;
    for (const value of inFlight.values()) live += value;
    onProgress({
      doneFiles,
      totalFiles,
      doneBytes: doneBytes + live,
      totalBytes
    });
  };

  const runTask = async (index) => {
    const task = tasks[index];
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        inFlight.set(index, 0);
        const result = await downloadFile(task.url, task.dest, {
          sha1: task.sha1,
          size: task.size,
          onBytes: (bytes) => {
            inFlight.set(index, bytes);
            report();
          }
        });
        inFlight.delete(index);
        doneFiles += 1;
        doneBytes += result.skipped ? task.size || 0 : result.bytes;
        report(true);
        return;
      } catch (err) {
        inFlight.delete(index);
        if (attempt >= retries) {
          failures.push({ url: task.url, dest: task.dest, error: err.message });
        }
      }
    }
  };

  const workers = [];
  const workerCount = Math.min(concurrency, tasks.length);
  for (let i = 0; i < workerCount; i++) {
    workers.push(
      (async () => {
        while (nextIndex < tasks.length) {
          const index = nextIndex++;
          await runTask(index);
        }
      })()
    );
  }
  await Promise.all(workers);
  report(true);

  if (failures.length) {
    const error = new Error(
      `${failures.length} download(s) failed. First failure: ${failures[0].error}`
    );
    error.failures = failures;
    throw error;
  }

  return { files: doneFiles, bytes: doneBytes };
}

module.exports = { fetchJson, fetchText, downloadFile, downloadBatch, fileMatches, sha1File, sha256File, USER_AGENT };
