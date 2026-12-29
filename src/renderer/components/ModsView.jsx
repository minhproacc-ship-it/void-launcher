import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from './icons.jsx';
import { ProjectIcon } from './Avatar.jsx';
import api from '../lib/api.js';
import { formatBytes, formatCount, loaderLabel } from '../lib/util.js';

const CATEGORIES = [
  '',
  'optimization',
  'utility',
  'technology',
  'adventure',
  'magic',
  'decoration',
  'storage',
  'food',
  'equipment'
];

const SORTS = [
  { id: 'relevance', label: 'Relevance' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'newest', label: 'Newest' },
  { id: 'updated', label: 'Recently updated' },
  { id: 'follows', label: 'Follows' }
];

function issueIcon(severity) {
  if (severity === 'error') return 'alert';
  if (severity === 'warning') return 'alert';
  return 'info';
}

function IssueRow({ issue }) {
  const cls =
    issue.severity === 'error'
      ? 'issue-error'
      : issue.severity === 'warning'
        ? 'issue-warning'
        : 'issue-info';
  return (
    <div className={`issue ${cls}`}>
      <Icon name={issueIcon(issue.severity)} size={14} />
      <span>{issue.message}</span>
    </div>
  );
}

export default function ModsView({ instances, selected, onSelect, pushToast, onOpenDir }) {
  const [tab, setTab] = useState('browse');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState('relevance');
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [installingId, setInstallingId] = useState(null);

  // Mod manager state (Installed tab).
  const [report, setReport] = useState(null);
  const [updates, setUpdates] = useState(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState(null);

  const loaderFilter = selected && selected.loader !== 'vanilla' ? selected.loader : null;

  const runSearch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.modrinth.search({
        query,
        projectType: 'mod',
        index: sort,
        limit: 24,
        gameVersion: selected ? selected.version : null,
        loader: loaderFilter,
        category: category || null
      });
      setResults(data.hits);
      setTotal(data.total);
    } catch (err) {
      setError(err.message);
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, [query, sort, category, selected, loaderFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      runSearch().catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [runSearch]);

  const refresh = useCallback(async () => {
    if (!selected) {
      setReport(null);
      setUpdates(null);
      return;
    }
    try {
      setReport(await api.mods.analyze(selected.id));
    } catch {
      setReport(null);
    }
  }, [selected]);

  useEffect(() => {
    refresh();
    setUpdates(null);
  }, [refresh]);

  useEffect(() => api.mods.onProgress(setProgress), []);

  const installed = report ? report.mods : [];
  const issues = [...(report ? report.issues : []), ...(updates ? updates.duplicates : [])];
  const updateEntries = updates ? updates.entries : [];
  const updateCount = updateEntries.filter((entry) => entry.status === 'update').length;
  const filesToUpdate = updateEntries.filter((entry) => entry.status === 'update').map((entry) => entry.file);

  const updateFor = (file) => updateEntries.find((entry) => entry.file === file) || null;

  const handleInstall = async (hit) => {
    if (!selected) return;
    setInstallingId(hit.projectId);
    try {
      const result = await api.modrinth.installMod(selected.id, hit.projectId);
      // v1.0.10: the installer resolves required dependencies automatically —
      // tell the user exactly what landed next to the mod they picked.
      const deps = (result && result.dependencies) || [];
      const added = deps.filter((dep) => dep.action === 'installed' || dep.action === 'enabled');
      pushToast(
        'success',
        'Mod installed',
        added.length
          ? `${hit.title} ${result.version} + ${added.length} dependenc${added.length === 1 ? 'y' : 'ies'}`
          : `${hit.title} ${result.version}`
      );
      if (added.length) {
        pushToast('info', 'Dependencies added', added.map((dep) => dep.title || dep.id).join(', '));
      }
      const failed = (result && result.failed) || [];
      if (failed.length) {
        pushToast(
          'error',
          'Dependencies missing',
          `${failed.map((dep) => dep.id).join(', ')} could not be found on Modrinth — install them manually.`
        );
      }
      setResults((list) =>
        list.map((item) => (item.projectId === hit.projectId ? { ...item, installed: true } : item))
      );
      refresh();
    } catch (err) {
      pushToast('error', 'Install failed', err.message);
    } finally {
      setInstallingId(null);
    }
  };

  const handleRemove = async (mod) => {
    if (!selected) return;
    try {
      await api.modrinth.removeMod(selected.id, mod.file);
      pushToast('info', 'Mod removed', mod.modName || mod.file);
      refresh();
      setUpdates(null);
    } catch (err) {
      pushToast('error', 'Could not remove mod', err.message);
    }
  };

  const handleToggle = async (mod) => {
    if (!selected) return;
    try {
      await api.mods.setEnabled(selected.id, mod.file, !mod.enabled);
      pushToast(
        mod.enabled ? 'info' : 'success',
        mod.enabled ? 'Mod disabled' : 'Mod enabled',
        mod.modName || mod.file
      );
      await refresh();
      setUpdates(null);
    } catch (err) {
      pushToast('error', 'Could not toggle mod', err.message);
    }
  };

  const handleCheckUpdates = async () => {
    if (!selected) return;
    setCheckingUpdates(true);
    try {
      const result = await api.mods.checkUpdates(selected.id);
      setUpdates(result);
      const count = result.entries.filter((entry) => entry.status === 'update').length;
      if (count === 0) {
        pushToast('success', 'Mods are up to date', 'Every mod is already at its latest version for this instance.');
      } else {
        pushToast('info', `${count} update${count === 1 ? '' : 's'} available`, 'Pick Update all or update mods one by one.');
      }
    } catch (err) {
      pushToast('error', 'Update check failed', err.message);
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleUpdate = async (files) => {
    if (!selected || !files.length) return;
    setUpdating(true);
    try {
      const result = await api.mods.update(selected.id, files);
      if (result && result.ok === false) throw new Error(result.error || 'Unknown error');
      const count = result ? result.updated : 0;
      pushToast('success', 'Mods updated', `${count} mod${count === 1 ? '' : 's'} now on the latest version.`);
      await refresh();
      setUpdates(null);
    } catch (err) {
      pushToast('error', 'Update failed', err.message);
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <h2 className="view-title">Mods</h2>
          <p className="view-sub">Install mods from Modrinth and manage them per instance.</p>
        </div>
        {instances.length > 0 && (
          <label className="field field-inline">
            <span className="field-label">Instance</span>
            <select
              className="select"
              value={selected ? selected.id : ''}
              onChange={(event) => onSelect(event.target.value)}
            >
              {instances.map((instance) => (
                <option key={instance.id} value={instance.id}>
                  {instance.name} ({instance.version}, {loaderLabel(instance.loader)})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {selected && selected.loader === 'vanilla' && (
        <div className="notice notice-warn">
          <Icon name="alert" size={16} />
          <span>
            Vanilla instances cannot load mods. Create a Fabric or Quilt instance to use mods —
            they still run vanilla-style gameplay.
          </span>
        </div>
      )}

      <div className="tabs">
        <button
          type="button"
          className={`tab ${tab === 'browse' ? 'active' : ''}`}
          onClick={() => setTab('browse')}
        >
          Browse
        </button>
        <button
          type="button"
          className={`tab ${tab === 'installed' ? 'active' : ''}`}
          onClick={() => setTab('installed')}
        >
          Installed
          {installed.length > 0 && <span className="tab-count">{installed.length}</span>}
        </button>
        {selected && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => onOpenDir(selected.id)}
            title="Open the mods folder"
          >
            <Icon name="folder" size={13} />
            Folder
          </button>
        )}
      </div>

      {tab === 'browse' ? (
        <>
          <div className="filter-row">
            <div className="search-box">
              <Icon name="search" size={15} />
              <input
                className="input"
                placeholder="Search mods on Modrinth..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <select
              className="select select-fixed"
              value={sort}
              onChange={(event) => setSort(event.target.value)}
            >
              {SORTS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="chip-row">
            {CATEGORIES.map((item) => (
              <button
                key={item || 'all'}
                type="button"
                className={`chip ${category === item ? 'active' : ''}`}
                onClick={() => setCategory(item)}
              >
                {item ? item.charAt(0).toUpperCase() + item.slice(1) : 'All categories'}
              </button>
            ))}
          </div>

          {error && (
            <div className="notice notice-error">
              <Icon name="alert" size={16} />
              <span>{error}</span>
            </div>
          )}

          <div className="catalog-meta">
            {loading ? 'Searching Modrinth...' : `${total} result${total === 1 ? '' : 's'}`}
            {selected && loaderFilter ? ` · best match for ${selected.version} ${loaderLabel(selected.loader)}` : ''}
          </div>

          <div className="mod-grid">
            {loading && results.length === 0
              ? Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="mod-card skeleton-card">
                    <div className="skeleton skeleton-icon" />
                    <div className="skeleton-lines">
                      <div className="skeleton skeleton-line w-60" />
                      <div className="skeleton skeleton-line w-90" />
                      <div className="skeleton skeleton-line w-40" />
                    </div>
                  </div>
                ))
              : results.map((hit) => (
                  <div key={hit.projectId} className="mod-card">
                    <ProjectIcon url={hit.iconUrl} name={hit.title} size={44} />
                    <div className="mod-info">
                      <div className="mod-title-row">
                        <span className="mod-title">{hit.title}</span>
                        {hit.author && <span className="mod-author">by {hit.author}</span>}
                      </div>
                      <p className="mod-desc">{hit.description}</p>
                      <div className="mod-foot">
                        <span className="mod-stats">
                          <Icon name="download" size={12} />
                          {formatCount(hit.downloads)}
                          <Icon name="star" size={12} />
                          {formatCount(hit.follows)}
                        </span>
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          disabled={!selected || installingId === hit.projectId}
                          onClick={() => handleInstall(hit)}
                        >
                          {installingId === hit.projectId ? (
                            <span className="spinner" />
                          ) : (
                            <Icon name="download" size={13} />
                          )}
                          {hit.installed ? 'Reinstall' : 'Install'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
            {!loading && !error && results.length === 0 && (
              <div className="empty-state">
                <div className="empty-icon">
                  <Icon name="search" size={24} />
                </div>
                <h3>No mods found</h3>
                <p>Try a different search term or clear the filters.</p>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="mod-manager">
          <div className="manager-toolbar">
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={handleCheckUpdates}
              disabled={checkingUpdates || updating || installed.length === 0}
            >
              {checkingUpdates ? <span className="spinner" /> : <Icon name="refresh" size={13} />}
              {checkingUpdates ? 'Checking...' : 'Check for updates'}
            </button>
            {updateCount > 0 && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={() => handleUpdate(filesToUpdate)}
                disabled={updating}
                title={`Update ${updateCount} mod${updateCount === 1 ? '' : 's'} to their latest version`}
              >
                {updating ? <span className="spinner" /> : <Icon name="download" size={13} />}
                Update all ({updateCount})
              </button>
            )}
            {updating && progress && (
              <span className="manager-progress">
                {progress.detail}
                {progress.percent != null ? ` · ${progress.percent}%` : ''}
              </span>
            )}
            {report && installed.length > 0 && (
              <span className="manager-summary">
                {report.summary.enabledCount} enabled · {report.summary.disabledCount} disabled
                {issues.length > 0
                  ? ` · ${issues.filter((issue) => issue.severity === 'error').length} error${
                      issues.filter((issue) => issue.severity === 'error').length === 1 ? '' : 's'
                    }`
                  : ''}
              </span>
            )}
          </div>

          {report && issues.length > 0 && (
            <div className="issue-panel">
              <div className="issue-panel-head">
                <Icon name="alert" size={15} />
                <span>
                  {report.summary.errors > 0 &&
                    `${report.summary.errors} error${report.summary.errors === 1 ? '' : 's'}`}
                  {report.summary.errors > 0 && report.summary.warnings > 0 && ' · '}
                  {report.summary.warnings > 0 &&
                    `${report.summary.warnings} warning${report.summary.warnings === 1 ? '' : 's'}`}
                  {report.summary.errors === 0 && report.summary.warnings === 0 && 'Notes'}
                </span>
              </div>
              <div className="issue-list">
                {issues.slice(0, 10).map((issue, index) => (
                  <IssueRow key={index} issue={issue} />
                ))}
              </div>
            </div>
          )}

          <div className="installed-list">
            {installed.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">
                  <Icon name="cube" size={24} />
                </div>
                <h3>No mods installed</h3>
                <p>Switch to the Browse tab to install mods into this instance.</p>
              </div>
            ) : (
              installed.map((mod) => {
                const updateEntry = updateFor(mod.file);
                return (
                  <div key={mod.file} className={`installed-row ${mod.enabled ? '' : 'row-disabled'}`}>
                    <button
                      type="button"
                      className={`switch ${mod.enabled ? 'on' : ''}`}
                      role="switch"
                      aria-checked={mod.enabled}
                      onClick={() => handleToggle(mod)}
                      title={mod.enabled ? 'Disable (keeps the file)' : 'Enable this mod'}
                    >
                      <span className="switch-knob" />
                    </button>
                    <div className="mod-meta">
                      <span className="installed-name" title={mod.file}>
                        {mod.modName || mod.file}
                      </span>
                      <span className="mod-sub">
                        {mod.modId ? `${mod.modId} · ${mod.modVersion || 'unknown version'}` : 'no metadata'}
                        {mod.loader ? ` · ${mod.loader}` : ''} · {formatBytes(mod.size)}
                      </span>
                    </div>
                    {mod.issues && mod.issues.length > 0 && (
                      <span className={`badge ${mod.hasErrors ? 'badge-error' : mod.hasWarnings ? 'badge-warn' : 'badge-muted'}`}>
                        <Icon name={issueIcon(mod.hasErrors ? 'error' : mod.hasWarnings ? 'warning' : 'info')} size={11} />
                        {mod.issues.length}
                      </span>
                    )}
                    {updateEntry && updateEntry.status === 'update' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => handleUpdate([mod.file])}
                        disabled={updating}
                        title={`Update ${updateEntry.title || ''} to ${updateEntry.newVersion || 'the latest version'}`}
                      >
                        <Icon name="download" size={13} />
                        Update
                      </button>
                    )}
                    {updateEntry && updateEntry.status === 'latest' && (
                      <span className="badge badge-ok" title={updateEntry.currentVersion || ''}>
                        Up to date
                      </span>
                    )}
                    {updateEntry && updateEntry.status === 'update' && updateEntry.newVersion && (
                      <span className="badge badge-update" title={`New version: ${updateEntry.newVersion}`}>
                        {updateEntry.newVersion}
                      </span>
                    )}
                    <button
                      type="button"
                      className="icon-btn icon-btn-danger"
                      title="Remove mod"
                      onClick={() => handleRemove(mod)}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
