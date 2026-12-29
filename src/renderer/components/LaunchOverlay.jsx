import React, { useEffect, useMemo, useRef } from 'react';
import { Icon } from './icons.jsx';
import { classifyLogLine } from '../lib/util.js';

// v1.0.12: the "Mod loader" step only fills for Forge/NeoForge instances —
// their installer processor runs at first launch. Fabric/Quilt merge their
// profile during "Version metadata" and Vanilla never installs a loader.
const STAGES = [
  { id: 'version', label: 'Version metadata' },
  { id: 'client', label: 'Client jar' },
  { id: 'loader', label: 'Mod loader' },
  { id: 'libraries', label: 'Libraries' },
  { id: 'natives', label: 'Natives' },
  { id: 'assets', label: 'Assets' },
  { id: 'java', label: 'Java runtime' },
  { id: 'launch', label: 'Launch' }
];

export default function LaunchOverlay({ state, instance, onClose, onKill }) {
  const consoleRef = useRef(null);

  useEffect(() => {
    const node = consoleRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [state.logs.length]);

  const usesInstaller =
    instance && (instance.loader === 'forge' || instance.loader === 'neoforge');
  const stages = useMemo(
    () => STAGES.filter((stage) => stage.id !== 'loader' || usesInstaller),
    [usesInstaller]
  );
  const stageIndex = stages.findIndex((stage) => stage.id === state.stage);

  return (
    <div className="overlay">
      <div className="launch-panel">
        <div className="launch-head">
          <div className="launch-head-text">
            <h2>
              {state.error
                ? 'Launch failed'
                : state.running
                  ? 'Minecraft is running'
                  : state.exitCode != null
                    ? 'Game exited'
                    : 'Launching'}
            </h2>
            <p>
              {instance ? `${instance.name} · ${instance.version}` : ''}
              {state.error ? '' : state.detail ? ` · ${state.detail}` : ''}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Hide panel">
            <Icon name="close" size={16} />
          </button>
        </div>

        {state.error ? (
          <div className="launch-body">
            <div className="notice notice-error">
              <Icon name="alert" size={16} />
              <span>{state.error}</span>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        ) : !state.running && state.exitCode == null ? (
          <div className="launch-body">
            <div className="launch-stages">
              {stages.map((stage, index) => {
                const done = state.running || index < stageIndex;
                const active = !state.running && index === stageIndex;
                return (
                  <div key={stage.id} className={`launch-stage ${done ? 'done' : ''} ${active ? 'active' : ''}`}>
                    {done ? (
                      <Icon name="check" size={13} />
                    ) : active ? (
                      <span className="spinner spinner-small" />
                    ) : (
                      <span className="stage-dot" />
                    )}
                    <span>{stage.label}</span>
                  </div>
                );
              })}
            </div>
            <div className="progress">
              <div className="progress-fill" style={{ width: `${state.percent}%` }} />
            </div>
            <div className="progress-meta">
              <span>{state.detail}</span>
              <span>{state.percent}%</span>
            </div>
          </div>
        ) : (
          <div className="launch-body">
            <div className="console" ref={consoleRef}>
              {state.logs.map((line, index) => (
                <div key={index} className={`console-line console-${classifyLogLine(line)}`}>
                  {line}
                </div>
              ))}
            </div>
            <div className="launch-console-actions">
              {state.running ? (
                <button type="button" className="btn btn-danger" onClick={onKill}>
                  <Icon name="close" size={13} />
                  Kill game process
                </button>
              ) : (
                <span className="launch-exit-note">
                  {state.exitCode != null ? `Exited with code ${state.exitCode}` : ''}
                </span>
              )}
              <button type="button" className="btn" onClick={onClose}>
                {state.running ? 'Hide panel' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
