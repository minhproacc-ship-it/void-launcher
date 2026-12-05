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

export default function ModsView({ instances, selected, onSelect, pushToast, onOpenDir }) {
  const [tab, setTab] = useState('browse');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState('relevance');
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [installed, setInstalled] = useState([]);
  const [installingId, setInstallingId] = useState(null);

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

  const refreshInstalled = useCallback(async () => {
    if (!selected) {
      setInstalled([]);
      return;
    }
    try {
      setInstalled(await api.instances.mods(selected.id));
    } catch {
      setInstalled([]);
    }
  }, [selected]);

  useEffect(() => {
    refreshInstalled();
  }, [refreshInstalled]);

  const handleInstall = async (hit) => {
    if (!selected) return;
    setInstallingId(hit.projectId);
    try {
      const result = await api.modrinth.installMod(selected.id, hit.projectId);
      pushToast('success', 'Mod installed', `${hit.title} ${result.version}`);
      setResults((list) =>
        list.map((item) => (item.projectId === hit.projectId ? { ...item, installed: true } : item))
      );
      refreshInstalled();
    } catch (err) {
      pushToast('error', 'Install failed', err.message);
    } finally {
      setInstallingId(null);
    }
  };

  const handleRemove = async (file) => {
    if (!selected) return;
    try {
      await api.modrinth.removeMod(selected.id, file);
      pushToast('info', 'Mod removed', file);
      refreshInstalled();
    } catch (err) {
      pushToast('error', 'Could not remove mod', err.message);
    }
  };

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <h2 className="view-title">Mods</h2>
          <p className="view-sub">Install mods from Modrinth into your instances.</p>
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
            installed.map((mod) => (
              <div key={mod.file} className="installed-row">
                <Icon name="cube" size={16} />
                <span className="installed-name" title={mod.file}>
                  {mod.file}
                </span>
                <span className="installed-size">{formatBytes(mod.size)}</span>
                <span className={`badge ${mod.enabled ? 'badge-ok' : 'badge-muted'}`}>
                  {mod.enabled ? 'Enabled' : 'Disabled'}
                </span>
                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  title="Remove mod"
                  onClick={() => handleRemove(mod.file)}
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
