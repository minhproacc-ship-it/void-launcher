import React from 'react';
import { Icon } from './icons.jsx';

const SECTIONS = [
  { key: 'added', label: 'Added', icon: 'plus' },
  { key: 'changed', label: 'Changed', icon: 'refresh' },
  { key: 'fixed', label: 'Fixed', icon: 'check' },
  { key: 'removed', label: 'Removed', icon: 'close' },
  { key: 'other', label: 'Other', icon: 'info' }
];

/**
 * Update notification card (v1.0.7).
 *
 * Shown when the main process reports status "available": a new GitHub
 * release was found and the user has not postponed it. The card lists what
 * changed in the new version (parsed from the release notes) and offers the
 * two choices the user asked for:
 *   - "Update now"       -> onUpdate() starts the background download; the
 *                           UpdateBar then tracks progress and offers
 *                           "Restart now" when it is ready.
 *   - "Remind me later"  -> onSnooze() hides this version for 24 h.
 */
export default function UpdateNotification({ state, onUpdate, onSnooze }) {
  if (!state || state.status !== 'available') {
    return null;
  }

  const notes = state.notes || {};
  const sections = SECTIONS.filter(
    (section) => Array.isArray(notes[section.key]) && notes[section.key].length > 0
  );

  return (
    <div className="update-note" role="dialog" aria-label="Launcher update available">
      <div className="update-note-head">
        <div className="update-note-icon">
          <Icon name="download" size={16} />
        </div>
        <div className="update-note-head-text">
          <span className="update-note-title">
            Update {state.version ? `v${state.version}` : 'available'}
          </span>
          <span className="update-note-sub">A new version of Void Launcher is out.</span>
        </div>
      </div>

      {state.retry && (
        <div className="update-note-retry">
          The download failed — check your connection and try again.
        </div>
      )}

      <div className="update-note-changes">
        {sections.length === 0 ? (
          <div className="update-note-empty">Bug fixes and improvements.</div>
        ) : (
          sections.map((section) => (
            <div key={section.key} className={`update-note-group update-note-${section.key}`}>
              <div className="update-note-label">
                <Icon name={section.icon} size={12} />
                <span>{section.label}</span>
              </div>
              <ul className="update-note-list">
                {notes[section.key].map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>

      <div className="update-note-actions">
        <button type="button" className="btn btn-primary" onClick={onUpdate}>
          Update now
        </button>
        <button type="button" className="btn btn-ghost" onClick={onSnooze}>
          Remind me later
        </button>
      </div>
      <div className="update-note-foot">
        Downloads in the background — you can keep using the launcher.
      </div>
    </div>
  );
}
