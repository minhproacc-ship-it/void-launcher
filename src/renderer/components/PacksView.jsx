import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from './icons.jsx';
import Modal from './Modal.jsx';
import api from '../lib/api.js';
import { formatBytes, formatCount, shortVersionList, timeAgo } from '../lib/util.js';

const PACK_TYPES = [
  { id: 'resourcepack', label: 'Resource Packs', folder: 'resourcepacks' },
  { id: 'shader', label: 'Shaders', folder: 'shaderpacks' }
];

const CATEGORIES = {
  resourcepack: [
    { value: '', label: 'All' },
    { value: '16x', label: '16x' },
    { value: '32x', label: '32x' },
    { value: '64x', label: '64x' },
    { value: '128x', label: '128x' },
    { value: '256x', label: '256x' },
    { value: '512x+', label: '512x+' },
    { value: 'realistic', label: 'Realistic' },
    { value: 'semi-realistic', label: 'Semi-realistic' },
    { value: 'vanilla-like', label: 'Vanilla-like' },
    { value: 'cartoon', label: 'Cartoon' }
  ],
  shader: [
    { value: '', label: 'All' },
    { value: 'potato', label: 'Potato' },
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'ultra', label: 'Ultra' },
    { value: 'realistic', label: 'Realistic' },
    { value: 'semi-realistic', label: 'Semi-realistic' },
    { value: 'fantasy', label: 'Fantasy' },
    { value: 'vanilla-like', label: 'Vanilla-like' }
  ]
};

const SORTS = [
  { id: 'relevance', label: 'Relevance' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'follows', label: 'Follows' },
  { id: 'newest', label: 'Newest' },
  { id: 'updated', label: 'Recently updated' }
];

const PALETTE = ['#7c5cff', '#4f8cff', '#3ddc97', '#ffb020', '#ff5470', '#22d3ee'];

function hashString(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33) ^ text.charCodeAt(i);
  return Math.abs(hash);
}

/** Square preview image with a deterministic gradient fallback. */
function PackThumb({ url, name, className = '' }) {
  const [broken, setBroken] = useState(false);
  const label = String(name || '?').trim();
  const initial = label.charAt(0).toUpperCase() || '?';
  const color = PALETTE[hashString(label) % PALETTE.length];
  const style = {
    background: `linear-gradient(135deg, ${color}, ${color}55)`,
    fontSize: Math.round(className.includes('pack-preview') ? 42 : 20)
  };
  if (url && !broken) {
    return (
      <div className={`${className} pack-thumb`} style={style}>
        <img src={url} alt={label} loading="lazy" onError={() => setBroken(true)} />
      </div>
    );
  }
  return (
    <div className={`${className} pack-thumb pack-thumb-fallback`} style={style}>
      {initial}
    </div>
  );
}

export default function PacksView({ instances, selected, onSelect, pushToast, onOpenDir }) {
  const [type, setType] = useState('resourcepack');
  const [tab, setTab] = useState('browse');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState('relevance');
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [installingId, setInstallingId] = useState(null);
  const [installProgress, setInstallProgress] = useState(null);

  // Detail modal (preview gallery + version picker).
  const [detail, setDetail] = useState(null); // { hit, project, versions, versionId }
  const [previewIndex, setPreviewIndex] = useState(0);

  // Installed tab state.
  const [packs, setPacks] = useState(null);
  const [updates, setUpdates] = useState(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(null);

  const typeLabel = type === 'shader' ? 'shaders' : 'resource packs';

  // ------------------------------------------------------------- browsing
  const runSearch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.modrinth.search({
        query,
        projectType: type,
        index: sort,
        limit: 24,
        gameVersion: selected ? selected.version : null,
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
  }, [query, sort, category, selected, type]);

  useEffect(() => {
    const timer = setTimeout(() => {
      runSearch().catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [runSearch]);

  useEffect(() => {
    const offProgress = api.modrinth.onProgress((progress) => {
      if (progress.type === 'pack') setInstallProgress(progress);
    });
    return offProgress;
  }, []);

  // ----------------------------------------------------------- installed
  const refresh = useCallback(async () => {
    if (!selected) {
      setPacks(null);
      return;
    }
    try {
      setPacks(await api.packs.list(selected.id));
    } catch {
      setPacks(null);
    }
  }, [selected]);

  useEffect(() => {
    refresh();
    setUpdates(null);
  }, [refresh]);

  useEffect(() => api.packs.onProgress(setUpdateProgress), []);

  const entries = updates ? updates.entries : [];
  const updateCount = entries.filter((entry) => entry.status === 'update').length;
  const filesToUpdate = entries.filter((entry) => entry.status === 'update').map((entry) => entry.file);

  const entryFor = (file) => entries.find((entry) => entry.file === file) || null;

  // ------------------------------------------------------------ install
  const install = async (projectId, options, key) => {
    if (!selected) return;
    setInstallingId(key || projectId);
    setInstallProgress({ stage: 'search', detail: 'Finding a compatible version' });
    try {
      const result = await api.packs.install(selected.id, projectId, {
        type,
        ...(options || {})
      });
      if (result && result.skipped) {
        pushToast('info', 'Already installed', `${result.file} is already in this instance.`);
      } else {
        pushToast(
          'success',
          type === 'shader' ? 'Shader installed' : 'Resource pack installed',
          `${result.file} (${result.version}) — activate it in Minecraft's options menu.`
        );
      }
      setResults((list) =>
        list.map((hit) => (hit.projectId === projectId ? { ...hit, installed: true } : hit))
      );
      if (detail && detail.hit.projectId === projectId) setDetail(null);
      refresh();
    } catch (err) {
      pushToast('error', 'Install failed', err.message);
    } finally {
      setInstallingId(null);
      setInstallProgress(null);
    }
  };

  const openDetail = async (hit) => {
    setDetail({ hit, project: null, versions: null });
    setPreviewIndex(0);
    try {
      const [project, versions] = await Promise.all([
        api.packs.project(hit.projectId),
        api.modrinth.versions(hit.projectId, { gameVersion: selected ? selected.version : null })
      ]);
      setDetail((current) =>
        current && current.hit.projectId === hit.projectId ? { ...current, project, versions } : current
      );
    } catch (err) {
      setDetail((current) => (current ? { ...current, versions: 'error' } : current));
      pushToast('error', 'Could not load the pack', err.message);
    }
  };

  // ------------------------------------------------------ remove / update
  const handleRemove = async (pack) => {
    if (!selected) return;
    try {
      await api.packs.remove(selected.id, pack.file);
      pushToast('info', type === 'shader' ? 'Shader removed' : 'Resource pack removed', pack.title || pack.file);
      await refresh();
      setUpdates(null);
    } catch (err) {
      pushToast('error', 'Could not remove pack', err.message);
    }
  };

  const handleCheckUpdates = async () => {
    if (!selected) return;
    setCheckingUpdates(true);
    try {
      const result = await api.packs.checkUpdates(selected.id);
      setUpdates(result);
      const count = result.entries.filter((entry) => entry.status === 'update').length;
      if (count === 0) {
        pushToast('success', 'Packs are up to date', 'Every pack is already at its latest version for this instance.');
      } else {
        pushToast('info', `${count} update${count === 1 ? '' : 's'} available`, 'Pick Update all or update packs one by one.');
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
      const result = await api.packs.update(selected.id, files);
      if (result && result.ok === false) throw new Error(result.error || 'Unknown error');
      const count = result ? result.updated : 0;
      pushToast('success', 'Packs updated', `${count} pack${count === 1 ? '' : 's'} now on the latest version.`);
      await refresh();
      setUpdates(null);
    } catch (err) {
      pushToast('error', 'Update failed', err.message);
    } finally {
      setUpdating(false);
    }
  };

  const gallery = detail && detail.project && detail.project.gallery ? detail.project.gallery : [];
  const previewUrl =
    gallery.length > 0 && gallery[Math.min(previewIndex, gallery.length - 1)]
      ? gallery[Math.min(previewIndex, gallery.length - 1)].url
      : detail && detail.project && detail.project.iconUrl
        ? detail.project.iconUrl
        : detail
          ? detail.hit.iconUrl
          : null;

  const installedVisible = packs || [];

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <h2 className="view-title">Packs</h2>
          <p className="view-sub">
            Browse, preview and one-click install resource packs and shaders from Modrinth —
            with version management and updates.
          </p>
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
                  {instance.name} ({instance.version})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="tabs">
        {PACK_TYPES.map((packType) => (
          <button
            key={packType.id}
            type="button"
            className={`tab ${type === packType.id ? 'active' : ''}`}
            onClick={() => setType(packType.id)}
          >
            {packType.id === 'resourcepack' ? <Icon name="image" size={14} /> : <Icon name="star" size={14} />}
            {packType.label}
          </button>
        ))}
        <span className="tabs-spacer" />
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
          {installedVisible.length > 0 && <span className="tab-count">{installedVisible.length}</span>}
        </button>
        {selected && tab === 'installed' && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => onOpenDir(selected.id)}
            title={`Open the ${type === 'shader' ? 'shaderpacks' : 'resourcepacks'} folder`}
          >
            <Icon name="folder" size={13} />
            Folder
          </button>
        )}
      </div>

      {selected && type === 'shader' && selected.loader === 'vanilla' && tab === 'browse' && (
        <div className="notice notice-warn">
          <Icon name="alert" size={16} />
          <span>
            Vanilla instances cannot load shaders. Install a shader loader first — for example{' '}
            <strong>Iris</strong> from the Mods view on a Fabric/Quilt instance.
          </span>
        </div>
      )}

      {tab === 'browse' ? (
        <>
          <div className="filter-row">
            <div className="search-box">
              <Icon name="search" size={15} />
              <input
                className="input"
                placeholder={`Search ${typeLabel} on Modrinth...`}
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
            {(CATEGORIES[type] || []).map((item) => (
              <button
                key={item.value || 'all'}
                type="button"
                className={`chip ${category === item.value ? 'active' : ''}`}
                onClick={() => setCategory(item.value)}
              >
                {item.label}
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
            {loading ? `Searching Modrinth...` : `${total} ${typeLabel.replace(/s$/, '')}${total === 1 ? '' : 's'} found`}
            {selected ? ` · best match for ${selected.version}` : ''}
          </div>

          <div className="pack-grid">
            {loading && results.length === 0
              ? Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="pack-card skeleton-card">
                    <div className="skeleton pack-skeleton-thumb" />
                    <div className="skeleton-lines">
                      <div className="skeleton skeleton-line w-60" />
                      <div className="skeleton skeleton-line w-90" />
                      <div className="skeleton skeleton-line w-40" />
                    </div>
                  </div>
                ))
              : results.map((hit) => (
                  <div
                    key={hit.projectId}
                    className="pack-card"
                    onClick={() => openDetail(hit)}
                    title="Click to preview and pick a version"
                  >
                    <div className="pack-card-media">
                      <PackThumb url={hit.iconUrl} name={hit.title} className="pack-card-thumb" />
                      {shortVersionList(hit.versions, 1) && (
                        <span className="pack-card-version">{shortVersionList(hit.versions, 1)}</span>
                      )}
                    </div>
                    <div className="pack-card-body">
                      <div className="mod-title-row">
                        <span className="mod-title">{hit.title}</span>
                        {hit.author && <span className="mod-author">by {hit.author}</span>}
                      </div>
                      <p className="mod-desc pack-card-desc">{hit.description}</p>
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
                          onClick={(event) => {
                            event.stopPropagation();
                            install(hit.projectId, null, hit.projectId);
                          }}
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
                  <Icon name="image" size={24} />
                </div>
                <h3>No {typeLabel} found</h3>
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
              disabled={checkingUpdates || updating || installedVisible.length === 0}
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
                title={`Update ${updateCount} pack${updateCount === 1 ? '' : 's'} to the latest version`}
              >
                {updating ? <span className="spinner" /> : <Icon name="download" size={13} />}
                Update all ({updateCount})
              </button>
            )}
            {updating && updateProgress && (
              <span className="manager-progress">
                {updateProgress.detail}
                {updateProgress.percent != null ? ` · ${updateProgress.percent}%` : ''}
              </span>
            )}
            {packs && installedVisible.length > 0 && (
              <span className="manager-summary">
                {packs.filter((p) => p.type === 'resourcepack').length} resource pack
                {packs.filter((p) => p.type === 'resourcepack').length === 1 ? '' : 's'} ·{' '}
                {packs.filter((p) => p.type === 'shader').length} shader
                {packs.filter((p) => p.type === 'shader').length === 1 ? '' : 's'}
              </span>
            )}
          </div>

          <div className="installed-list">
            {installedVisible.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">
                  <Icon name="image" size={24} />
                </div>
                <h3>No packs installed</h3>
                <p>Switch to the Browse tab to install resource packs or shaders into this instance.</p>
              </div>
            ) : (
              installedVisible.map((pack) => {
                const entry = entryFor(pack.file);
                const isShader = pack.type === 'shader';
                return (
                  <div key={`${pack.type}/${pack.file}`} className="installed-row pack-row">
                    <PackThumb
                      url={pack.iconUrl || (entry ? entry.iconUrl : null)}
                      name={pack.title || (entry ? entry.title || pack.file : pack.file)}
                      className="pack-row-thumb"
                    />
                    <div className="mod-meta">
                      <span className="installed-name" title={pack.file}>
                        {pack.title || (entry ? entry.title || pack.file : pack.file)}
                      </span>
                      <span className="mod-sub">
                        {(entry && entry.currentVersion) || pack.version
                          ? `v${(entry && entry.currentVersion) || pack.version} · `
                          : ''}
                        {isShader ? 'Shader pack' : 'Resource pack'} · {formatBytes(pack.size)}
                        {entry && entry.status === 'update' && entry.newVersion
                          ? ` · v${entry.newVersion} available`
                          : ''}
                      </span>
                    </div>
                    <span className={`badge ${isShader ? 'badge-shader' : 'badge-pack'}`}>
                      {isShader ? 'Shader' : 'Textures'}
                    </span>
                    {entry && entry.status === 'update' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => handleUpdate([pack.file])}
                        disabled={updating}
                        title={`Update ${entry.title || ''} to ${entry.newVersion || 'the latest version'}`}
                      >
                        <Icon name="download" size={13} />
                        Update
                      </button>
                    )}
                    {entry && entry.status === 'latest' && (
                      <span className="badge badge-ok" title={entry.currentVersion || ''}>
                        Up to date
                      </span>
                    )}
                    {entry && entry.status === 'not-on-modrinth' && (
                      <span className="badge badge-muted" title="This file was not downloaded from Modrinth (or its version was removed).">
                        Not on Modrinth
                      </span>
                    )}
                    {entry && entry.projectUrl && (
                      <a
                        className="icon-btn"
                        href={entry.projectUrl}
                        title="Open on Modrinth"
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => {
                          event.preventDefault();
                          api.util.openExternal(entry.projectUrl);
                        }}
                      >
                        <Icon name="external" size={15} />
                      </a>
                    )}
                    <button
                      type="button"
                      className="icon-btn icon-btn-danger"
                      title="Remove pack"
                      onClick={() => handleRemove(pack)}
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

      {detail && (
        <Modal
          title={detail.hit.title}
          onClose={() => !installingId && setDetail(null)}
          width={720}
        >
          <div className="pack-detail">
            <div className="pack-preview-frame">
              <PackThumb url={previewUrl} name={detail.hit.title} className="pack-preview" />
              {gallery.length > 1 && (
                <div className="pack-preview-strip">
                  {gallery.slice(0, 6).map((shot, index) => (
                    <button
                      key={shot.url}
                      type="button"
                      className={`pack-thumb-mini ${index === previewIndex ? 'active' : ''}`}
                      onClick={() => setPreviewIndex(index)}
                      title={shot.title || `Screenshot ${index + 1}`}
                    >
                      <img src={shot.url} alt={shot.title || ''} loading="lazy" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="pack-detail-head">
              <div>
                <p className="mod-desc">
                  {(detail.project && detail.project.description) || detail.hit.description}
                </p>
                <span className="mod-stats">
                  <Icon name="download" size={12} />
                  {formatCount((detail.project && detail.project.downloads) || detail.hit.downloads)}
                  <Icon name="star" size={12} />
                  {formatCount((detail.project && detail.project.follows) || detail.hit.follows)}
                  <Icon name="cube" size={12} />
                  {shortVersionList(detail.hit.versions)}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={!selected || installingId === detail.hit.projectId}
                onClick={() => install(detail.hit.projectId, null, detail.hit.projectId)}
              >
                {installingId === detail.hit.projectId ? (
                  <span className="spinner" />
                ) : (
                  <Icon name="download" size={13} />
                )}
                Install latest
              </button>
            </div>

            <h4 className="pack-subtitle">Choose a version</h4>
            {detail.versions === null ? (
              <div className="skeleton-lines">
                <div className="skeleton skeleton-line w-90" />
                <div className="skeleton skeleton-line w-70" />
              </div>
            ) : detail.versions === 'error' ? (
              <div className="notice notice-error">
                <Icon name="alert" size={16} />
                <span>Could not load the version list. Close and try again.</span>
              </div>
            ) : (
              <div className="pack-versions">
                {detail.versions.slice(0, 8).map((version, index) => {
                  const isInstalling = installingId === version.id;
                  return (
                    <div key={version.id} className="pack-version-row">
                      <div className="pack-version-main">
                        <span className="pack-version-name">
                          {version.versionNumber}
                          {index === 0 && <span className="badge badge-ok">Latest</span>}
                        </span>
                        <span className="pack-version-meta">
                          {shortVersionList(version.gameVersions, 2)} · {timeAgo(version.dateCreated)}
                          {version.files[0] ? ` · ${formatBytes(version.files[0].size)}` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-small"
                        disabled={installingId != null}
                        onClick={() =>
                          install(detail.hit.projectId, { versionId: version.id }, version.id)
                        }
                      >
                        {isInstalling ? <span className="spinner" /> : <Icon name="download" size={13} />}
                        {isInstalling ? 'Installing' : 'Install'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {installingId != null && installProgress && (
              <div className="install-progress">
                <div className="progress">
                  <div
                    className="progress-fill"
                    style={{ width: `${installProgress.percent ?? 0}%` }}
                  />
                </div>
                <span className="progress-meta-text">{installProgress.detail}</span>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
