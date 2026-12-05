import React from 'react';
import { Icon } from './icons.jsx';
import InstanceCard from './InstanceCard.jsx';
import { loaderLabel, timeAgo } from '../lib/util.js';

export default function HomeView({
  instances,
  selected,
  account,
  onSelect,
  onLaunch,
  onNewInstance,
  onDelete,
  onDuplicate,
  onOpenDir,
  runningId,
  preparing
}) {
  const thisInstanceRunning = Boolean(runningId && selected && runningId === selected.id);

  return (
    <div className="view">
      <section className="hero">
        <div className="hero-glow" />
        <div className="hero-main">
          <div className="hero-badge">
            {selected
              ? `${loaderLabel(selected.loader)} · ${selected.version}`
              : 'Void Launcher'}
          </div>
          <h1 className="hero-title">
            {selected ? selected.name : 'Create your first instance'}
          </h1>
          <p className="hero-sub">
            {selected
              ? `Last played ${timeAgo(selected.lastPlayed)} · ${
                  account ? `Playing as ${account.name}` : 'No offline account set up'
                }`
              : 'Vanilla, Fabric or Quilt — set up a profile in seconds.'}
          </p>
        </div>
        <div className="hero-actions">
          {selected && (
            <button
              type="button"
              className="icon-btn hero-side-btn"
              title="Open instance folder"
              onClick={() => onOpenDir(selected.id)}
            >
              <Icon name="folder" size={18} />
            </button>
          )}
          <button
            type="button"
            className={`btn-play ${thisInstanceRunning ? 'is-running' : ''}`}
            disabled={!selected || thisInstanceRunning || preparing}
            onClick={() => selected && onLaunch(selected.id)}
          >
            {thisInstanceRunning || preparing ? (
              <>
                <span className="spinner" />
                {thisInstanceRunning ? 'RUNNING' : 'LAUNCHING'}
              </>
            ) : (
              'PLAY'
            )}
          </button>
        </div>
      </section>

      <div className="section-head">
        <h2 className="section-title">
          Instances
          <span className="section-count">{instances.length}</span>
        </h2>
        <button type="button" className="btn btn-primary" onClick={onNewInstance}>
          <Icon name="plus" size={14} />
          New instance
        </button>
      </div>

      {instances.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <Icon name="cube" size={26} />
          </div>
          <h3>No instances yet</h3>
          <p>Create an instance to start playing, or install a modpack from Modrinth.</p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={onNewInstance}>
              <Icon name="plus" size={14} />
              Create instance
            </button>
          </div>
        </div>
      ) : (
        <div className="instance-grid">
          {instances.map((instance) => (
            <InstanceCard
              key={instance.id}
              instance={instance}
              active={Boolean(selected && selected.id === instance.id)}
              gameRunning={Boolean(runningId === instance.id)}
              onSelect={() => onSelect(instance.id)}
              onDuplicate={onDuplicate}
              onDelete={onDelete}
            />
          ))}
          <button type="button" className="instance-card instance-new" onClick={onNewInstance}>
            <Icon name="plus" size={22} />
            <span>New instance</span>
          </button>
        </div>
      )}
    </div>
  );
}
