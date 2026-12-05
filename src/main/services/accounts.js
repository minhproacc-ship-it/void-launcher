'use strict';

const crypto = require('crypto');

const paths = require('./paths');
const { readJson, writeJson } = require('./util');

// Minecraft usernames: 3-16 chars, letters/digits/underscore.
const NAME_PATTERN = /^[A-Za-z0-9_]{3,16}$/;

/**
 * Deterministic offline UUID, identical to what a Minecraft server computes
 * in offline mode: MD5("OfflinePlayer:" + name), forced to UUID v3 with the
 * RFC 4122 variant bits (Java's UUID.nameUUIDFromBytes).
 */
function offlineUUID(name) {
  const bytes = crypto.createHash('md5').update(`OfflinePlayer:${name}`, 'utf8').digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30; // version 3
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20)
  ].join('-');
}

async function loadState() {
  return (await readJson(paths.accountsFile)) || { accounts: [], activeId: null };
}

async function saveState(state) {
  await writeJson(paths.accountsFile, state);
}

async function getState() {
  const state = await loadState();
  const accounts = (state.accounts || []).map((account) => ({
    ...account,
    type: 'offline'
  }));
  const active = accounts.find((account) => account.id === state.activeId) || null;
  return { accounts, active };
}

async function getActive() {
  const state = await getState();
  return state.active;
}

async function create(name) {
  const trimmed = String(name || '').trim();
  if (!NAME_PATTERN.test(trimmed)) {
    throw new Error('Username must be 3-16 characters: letters, numbers and underscores only.');
  }
  const state = await loadState();
  if ((state.accounts || []).some((a) => a.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new Error('An account with this username already exists.');
  }

  const account = {
    id: crypto.randomUUID(),
    name: trimmed,
    uuid: offlineUUID(trimmed),
    type: 'offline',
    createdAt: new Date().toISOString()
  };

  state.accounts = state.accounts || [];
  state.accounts.push(account);
  if (!state.activeId) state.activeId = account.id;
  await saveState(state);
  return account;
}

async function setActive(id) {
  const state = await loadState();
  if (!(state.accounts || []).some((a) => a.id === id)) {
    throw new Error('Account not found.');
  }
  state.activeId = id;
  await saveState(state);
  return getState();
}

async function remove(id) {
  const state = await loadState();
  state.accounts = (state.accounts || []).filter((a) => a.id !== id);
  if (state.activeId === id) {
    state.activeId = state.accounts[0] ? state.accounts[0].id : null;
  }
  await saveState(state);
  return getState();
}

module.exports = { getState, getActive, create, setActive, remove, offlineUUID };
