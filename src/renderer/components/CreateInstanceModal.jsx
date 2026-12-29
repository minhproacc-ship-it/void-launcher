import React, { useEffect, useMemo, useState } from 'react';
import Modal from './Modal.jsx';
import { Icon } from './icons.jsx';
import api from '../lib/api.js';
import { loaderLabel } from '../lib/util.js';

const LOADERS = [
  { id: 'vanilla', label: 'Vanilla', hint: 'Unmodified Minecraft' },
  { id: 'fabric', label: 'Fabric', hint: 'Lightweight, fast updates' },
  { id: 'quilt', label: 'Quilt', hint: 'Fabric-compatible fork' },
  { id: 'forge', label: 'Forge', hint: 'Huge mod ecosystem' },
  { id: 'neoforge', label: 'NeoForge', hint: 'Modern Forge successor' }
];

export default function CreateInstanceModal({ onClose, onCreated }) {
  const [name, setName] = useState('');
  const [version, setVersion] = useState('');
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [loader, setLoader] = useState('vanilla');
  const [loaderVersion, setLoaderVersion] = useState('');
  const [ramMB, setRamMB] = useState(2048);
  const [versions, setVersions] = useState(null);
  const [loaderInfo, setLoaderInfo] = useState(null);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [list, settings] = await Promise.all([api.versions.minecraft(), api.settings.get()]);
        if (cancelled) return;
        setVersions(list);
        setRamMB(settings.ramMB || 2048);
        const latestRelease = list.find((entry) => entry.type === 'release');
        if (latestRelease) setVersion(latestRelease.id);
      } catch (err) {
        if (!cancelled) setError(`Could not load the version list: ${err.message}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // v1.0.12: one compatibility call per (version, loader) pair answers both
  // "does this loader exist for this Minecraft version" and "which builds
  // can I pick from" — Forge recommended/latest badges included.
  useEffect(() => {
    let cancelled = false;
    if (loader === 'vanilla' || !version) {
      setLoaderInfo(null);
      setLoaderVersion('');
      return undefined;
    }
    (async () => {
      setLoaderInfo(null);
      try {
        const info = await api.loaders.check(version, loader);
        if (cancelled) return;
        setLoaderInfo(info);
        const list = info.versions || [];
        const preferred = list.find((entry) => entry.recommended) || list[0];
        setLoaderVersion(preferred ? preferred.version : '');
      } catch (err) {
        if (!cancelled) {
          setLoaderInfo({ compatible: false, reason: err.message, versions: [] });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loader, version]);

  const loaderVersions = loaderInfo ? loaderInfo.versions || [] : null;
  const loaderMeta = LOADERS.find((option) => option.id === loader) || LOADERS[0];

  const shownVersions = useMemo(() => {
    if (!versions) return [];
    return showSnapshots ? versions : versions.filter((entry) => entry.type === 'release');
  }, [versions, showSnapshots]);

  const handleCreate = async () => {
    setError(null);
    if (!name.trim()) {
      setError('Give your instance a name.');
      return;
    }
    if (!version) {
      setError('Pick a Minecraft version.');
      return;
    }
    if (loader !== 'vanilla' && loaderInfo && loaderInfo.compatible === false) {
      setError(loaderInfo.reason || `This Minecraft version has no ${loaderLabel(loader)} support.`);
      return;
    }
    if (loader !== 'vanilla' && !loaderVersion) {
      setError(`No ${loaderLabel(loader)} version available for ${version} yet — try another version or Vanilla.`);
      return;
    }
    setCreating(true);
    try {
      const instance = await api.instances.create({
        name: name.trim(),
        version,
        loader,
        loaderVersion: loader === 'vanilla' ? null : loaderVersion,
        ramMB
      });
      await onCreated(instance);
    } catch (err) {
      setError(err.message);
      setCreating(false);
    }
  };

  return (
    <Modal title="New instance" onClose={creating ? null : onClose} width={540}>
      <label className="field">
        <span className="field-label">Name</span>
        <input
          className="input"
          placeholder="e.g. Survival 1.21"
          value={name}
          maxLength={40}
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
      </label>

      <label className="field">
        <span className="field-label">Minecraft version</span>
        <select
          className="select"
          value={version}
          onChange={(event) => setVersion(event.target.value)}
          disabled={!versions}
        >
          {shownVersions.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.id}
              {entry.type === 'snapshot' ? ' (snapshot)' : ''}
            </option>
          ))}
        </select>
      </label>

      <label className="checkbox-row checkbox-row-small">
        <input
          type="checkbox"
          checked={showSnapshots}
          onChange={(event) => setShowSnapshots(event.target.checked)}
        />
        <span>Show snapshots</span>
      </label>

      <div className="field">
        <span className="field-label">Mod loader</span>
        <div className="loader-choice">
          {LOADERS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`loader-option ${loader === option.id ? 'active' : ''}`}
              onClick={() => setLoader(option.id)}
            >
              <span className="loader-option-name">{option.label}</span>
              <span className="loader-option-hint">{option.hint}</span>
            </button>
          ))}
        </div>
      </div>

      {loader !== 'vanilla' && (
        <label className="field">
          <span className="field-label">{loaderMeta.label} version</span>
          <select
            className="select"
            value={loaderVersion}
            onChange={(event) => setLoaderVersion(event.target.value)}
            disabled={!loaderVersions || !loaderVersions.length}
          >
            {loaderVersions === null && <option value="">Loading...</option>}
            {loaderVersions !== null && !loaderVersions.length && (
              <option value="">No build for {version}</option>
            )}
            {loaderVersions !== null &&
              loaderVersions.map((entry) => (
                <option key={entry.version} value={entry.version}>
                  {entry.version}
                  {entry.recommended ? ' (recommended)' : entry.latest ? ' (latest)' : ''}
                  {!entry.stable && !entry.recommended && !entry.latest ? ' (beta)' : ''}
                </option>
              ))}
          </select>
        </label>
      )}

      {loader !== 'vanilla' && loaderInfo && loaderInfo.compatible === false && (
        <div className="notice notice-warn">
          <Icon name="alert" size={16} />
          <span>{loaderInfo.reason}</span>
        </div>
      )}

      <div className="field">
        <span className="field-label">
          RAM: <span className="settings-value">{(ramMB / 1024).toFixed(1).replace(/\.0$/, '')} GB</span>
        </span>
        <input
          type="range"
          className="range"
          min={512}
          max={16384}
          step={512}
          value={ramMB}
          style={{ '--range-fill': `${((ramMB - 512) / (16384 - 512)) * 100}%` }}
          onChange={(event) => setRamMB(Number(event.target.value))}
        />
      </div>

      {error && (
        <div className="notice notice-error">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose} disabled={creating}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleCreate}
          disabled={creating || (loader !== 'vanilla' && loaderInfo && loaderInfo.compatible === false)}
        >
          {creating ? <span className="spinner" /> : <Icon name="plus" size={14} />}
          Create instance
        </button>
      </div>
    </Modal>
  );
}
