import React, { useState } from 'react';
import { Icon } from './icons.jsx';
import api, { isElectron } from '../lib/api.js';

export default function SettingsView({ settings, onSaved, pushToast }) {
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await api.settings.set(form);
      onSaved();
      pushToast('success', 'Settings saved');
      setForm(saved);
    } catch (err) {
      pushToast('error', 'Could not save settings', err.message);
    } finally {
      setSaving(false);
    }
  };

  const handlePickJava = async () => {
    const picked = await api.util.pickJava();
    if (picked) set({ javaPath: picked });
  };

  const ramGB = (form.ramMB / 1024).toFixed(1).replace(/\.0$/, '');

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <h2 className="view-title">Settings</h2>
          <p className="view-sub">Launcher-wide defaults. Instances can override memory and JVM args.</p>
        </div>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSave}>
          {saving ? <span className="spinner" /> : <Icon name="check" size={14} />}
          Save changes
        </button>
      </div>

      <div className="settings-grid">
        <section className="card settings-card">
          <h3 className="settings-title">
            <Icon name="cpu" size={16} />
            Memory
          </h3>
          <div className="settings-row">
            <span className="field-label">Allocated RAM</span>
            <span className="settings-value">{ramGB} GB</span>
          </div>
          <input
            type="range"
            className="range"
            min={512}
            max={16384}
            step={512}
            value={form.ramMB}
            style={{ '--range-fill': `${((form.ramMB - 512) / (16384 - 512)) * 100}%` }}
            onChange={(event) => set({ ramMB: Number(event.target.value) })}
          />
          <p className="hint">
            2-4 GB is enough for vanilla; modded packs often want 4-8 GB. Never allocate more than
            two thirds of your total RAM.
          </p>
        </section>

        <section className="card settings-card">
          <h3 className="settings-title">
            <Icon name="coffee" size={16} />
            Java
          </h3>
          <label className="field">
            <span className="field-label">Java executable (empty = auto-detect)</span>
            <div className="input-affix">
              <input
                className="input"
                placeholder="Auto-detect (JAVA_HOME, PATH, common install dirs)"
                value={form.javaPath}
                onChange={(event) => set({ javaPath: event.target.value })}
              />
              {isElectron && (
                <button type="button" className="btn btn-ghost btn-small" onClick={handlePickJava}>
                  Browse
                </button>
              )}
            </div>
          </label>
          <label className="field">
            <span className="field-label">Extra JVM arguments</span>
            <input
              className="input"
              placeholder="-XX:+UseG1GC -XX:MaxGCPauseMillis=50"
              value={form.javaArgs}
              onChange={(event) => set({ javaArgs: event.target.value })}
            />
          </label>
          <p className="hint">
            Minecraft 1.18+ needs Java 17 and 1.20.5+ needs Java 21. Void Launcher checks this
            before starting the game.
          </p>
        </section>

        <section className="card settings-card">
          <h3 className="settings-title">
            <Icon name="maximize" size={14} />
            Game window
          </h3>
          <div className="field-row">
            <label className="field">
              <span className="field-label">Width</span>
              <input
                className="input"
                type="number"
                min={320}
                max={4096}
                value={form.width}
                onChange={(event) => set({ width: Number(event.target.value) })}
              />
            </label>
            <label className="field">
              <span className="field-label">Height</span>
              <input
                className="input"
                type="number"
                min={240}
                max={4096}
                value={form.height}
                onChange={(event) => set({ height: Number(event.target.value) })}
              />
            </label>
          </div>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.keepConsoleOpen}
              onChange={(event) => set({ keepConsoleOpen: event.target.checked })}
            />
            <span>Keep the game console attached after launch</span>
          </label>
        </section>

        <section className="card settings-card">
          <h3 className="settings-title">
            <Icon name="folder" size={16} />
            Data
          </h3>
          <p className="hint">
            Instances, downloaded assets, libraries and accounts are stored in the launcher data
            folder. Moving or deleting it resets the launcher.
          </p>
          {isElectron && (
            <button type="button" className="btn" onClick={() => api.util.openDataDir()}>
              <Icon name="external" size={14} />
              Open data folder
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
