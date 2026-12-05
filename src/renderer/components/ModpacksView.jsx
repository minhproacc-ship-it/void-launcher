import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from './icons.jsx';
import { ProjectIcon } from './Avatar.jsx';
import Modal from './Modal.jsx';
import api from '../lib/api.js';
import { formatBytes, formatCount, shortVersionList, timeAgo, loaderLabel } from '../lib/util.js';

const SORTS = [
  { id: 'relevance', label: 'Relevance' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'follows', label: 'Follows' },
  { id: 'newest', label: 'Newest' }
];

export default function ModpacksView({ onInstalled, pushToast }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('relevance');
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null); // { hit, versions }
  const [installVersionId, setInstallVersionId] = useState(null);
  const [installProgress, setInstallProgress] = useState(null);

  const runSearch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.modrinth.search({
        query,
        projectType: 'modpack',
        index: sort,
        limit: 24
      });
      setResults(data.hits);
      setTotal(data.total);
    } catch (err) {
      setError(err.message);
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, [query, sort]);

  useEffect(() => {
    const timer = setTimeout(() => {
      runSearch().catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [runSearch]);

  useEffect(() => {
    const offProgress = api.modrinth.onProgress((progress) => {
      if (progress.type === 'modpack') {
        setInstallProgress(progress);
      }
    });
    return offProgress;
  }, []);

  const openDetail = async (hit) => {
    setDetail({ hit, versions: null });
    try {
      const versions = await api.modrinth.modpackVersions(hit.projectId);
      setDetail((current) => (current && current.hit.projectId === hit.projectId ? { ...current, versions } : current));
    } catch (err) {
      setDetail((current) => (current ? { ...current, versions: 'error' } : current));
      pushToast('error', 'Could not load versions', err.message);
    }
  };

  const install = async (version) => {
    if (!detail) return;
    setInstallVersionId(version.id);
    setInstallProgress({ stage: 'download', detail: 'Starting download', percent: 0 });
    try {
      const instance = await api.modrinth.installModpack(detail.hit.projectId, version.id);
      setDetail(null);
      await onInstalled(instance);
    } catch (err) {
      pushToast('error', 'Modpack install failed', err.message);
      setDetail(null);
    } finally {
      setInstallVersionId(null);
      setInstallProgress(null);
    }
  };

  const installing = installVersionId != null;

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <h2 className="view-title">Modpacks</h2>
          <p className="view-sub">
            One-click .mrpack installs from Modrinth — files, configs and overrides included.
          </p>
        </div>
      </div>

      <div className="filter-row">
        <div className="search-box">
          <Icon name="search" size={15} />
          <input
            className="input"
            placeholder="Search modpacks on Modrinth..."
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

      {error && (
        <div className="notice notice-error">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className="catalog-meta">
        {loading ? 'Searching Modrinth...' : `${total} modpack${total === 1 ? '' : 's'} found`}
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
              <div key={hit.projectId} className="mod-card mod-card-clickable" onClick={() => openDetail(hit)}>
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
                      {shortVersionList(hit.versions) && (
                        <>
                          <Icon name="cube" size={12} />
                          {shortVersionList(hit.versions)}
                        </>
                      )}
                    </span>
                    <span className="btn btn-primary btn-small">
                      <Icon name="package" size={13} />
                      View
                    </span>
                  </div>
                </div>
              </div>
            ))}
        {!loading && !error && results.length === 0 && (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name="package" size={24} />
            </div>
            <h3>No modpacks found</h3>
            <p>Try a different search term.</p>
          </div>
        )}
      </div>

      {detail && (
        <Modal
          title={detail.hit.title}
          onClose={() => !installing && setDetail(null)}
          width={640}
        >
          <div className="pack-detail">
            <div className="pack-detail-head">
              <ProjectIcon url={detail.hit.iconUrl} name={detail.hit.title} size={52} />
              <div>
                <p className="mod-desc">{detail.hit.description}</p>
                <span className="mod-stats">
                  <Icon name="download" size={12} />
                  {formatCount(detail.hit.downloads)}
                  <Icon name="star" size={12} />
                  {formatCount(detail.hit.follows)}
                </span>
              </div>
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
                  const file = version.files.find((f) => f.primary) || version.files[0];
                  const isInstalling = installVersionId === version.id;
                  return (
                    <div key={version.id} className="pack-version-row">
                      <div className="pack-version-main">
                        <span className="pack-version-name">
                          {version.versionNumber}
                          {index === 0 && <span className="badge badge-ok">Latest</span>}
                        </span>
                        <span className="pack-version-meta">
                          {loaderLabel(version.loaders[0] || 'vanilla')} ·{' '}
                          {shortVersionList(version.gameVersions, 2)} · {timeAgo(version.dateCreated)}
                          {file && ` · ${formatBytes(file.size)}`}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-small"
                        disabled={installing}
                        onClick={() => install(version)}
                      >
                        {isInstalling ? <span className="spinner" /> : <Icon name="download" size={13} />}
                        {isInstalling ? 'Installing' : 'Install'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {installing && installProgress && (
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
