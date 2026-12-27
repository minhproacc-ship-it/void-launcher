import React from 'react';
import { Icon } from './icons.jsx';

/**
 * Persistent banner for background self-updates.
 *
 * Pushed statuses (from the main process via `update:status`):
 *   - downloading: "Downloading launcher update — 42%"
 *   - ready:       "Update vX downloaded" + a "Restart now" button that
 *                  applies it immediately (autoUpdater.quitAndInstall).
 *
 * Anything else (checking / available / uptodate / error) stays silent —
 * updates should never interrupt the user.
 */
export default function UpdateBar({ state, onInstall }) {
  if (!state || (state.status !== 'downloading' && state.status !== 'ready')) {
    return null;
  }

  const label =
    state.status === 'ready'
      ? `Update ${state.version ? `v${state.version}` : ''} downloaded`
      : `Downloading launcher update${state.percent != null ? ` — ${state.percent}%` : ''}`;

  return (
    <div className={`update-bar update-bar-${state.status}`}>
      <Icon name={state.status === 'ready' ? 'check' : 'download'} size={16} />
      <div className="update-bar-text">
        <span className="update-bar-title">{label}</span>
        {state.status === 'ready' && (
          <span className="update-bar-detail">
            It will also be applied automatically when you close the launcher.
          </span>
        )}
      </div>
      {state.status === 'ready' && (
        <button type="button" className="btn btn-primary btn-small" onClick={onInstall}>
          Restart now
        </button>
      )}
    </div>
  );
}
