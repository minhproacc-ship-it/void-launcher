import React from 'react';
import { Icon } from './icons.jsx';
import { loaderLabel, timeAgo } from '../lib/util.js';

export default function InstanceCard({
  instance,
  active,
  onSelect,
  onDuplicate,
  onDelete,
  gameRunning
}) {
  return (
    <div
      className={`instance-card ${active ? 'active' : ''} ${gameRunning ? 'running' : ''}`}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') onSelect();
      }}
    >
      <div
        className="instance-icon"
        style={{ background: `linear-gradient(135deg, ${instance.iconColor}, ${instance.iconColor}55)` }}
      >
        {String(instance.name || '?').trim().charAt(0).toUpperCase()}
      </div>

      <div className="instance-info">
        <span className="instance-name">{instance.name}</span>
        <span className="instance-meta">
          <span className="badge">{instance.version}</span>
          <span className={`badge badge-loader badge-${instance.loader}`}>
            {loaderLabel(instance.loader)}
          </span>
        </span>
        <span className="instance-sub">
          {instance.modpack ? 'Modpack' : 'Custom'} · Played {timeAgo(instance.lastPlayed)}
        </span>
      </div>

      {gameRunning && <span className="running-pill">RUNNING</span>}

      <div className="instance-actions" onClick={(event) => event.stopPropagation()}>
        <button
          type="button"
          className="icon-btn"
          title="Duplicate instance"
          onClick={() => onDuplicate(instance.id)}
        >
          <Icon name="copy" size={15} />
        </button>
        <button
          type="button"
          className="icon-btn icon-btn-danger"
          title="Delete instance"
          onClick={() => onDelete(instance.id)}
        >
          <Icon name="trash" size={15} />
        </button>
      </div>
    </div>
  );
}
