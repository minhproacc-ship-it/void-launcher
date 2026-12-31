import React, { useEffect, useState } from 'react';
import { Icon } from './icons.jsx';
import api, { isElectron } from '../lib/api.js';
import { ACCENT_PRESETS, DEFAULT_THEME, applyTheme, normalizeTheme } from '../lib/theme.js';

export default function SettingsView({ settings, onSaved, pushToast }) {
  const [form, setForm] = useState({ ...settings, theme: normalizeTheme(settings.theme) });
  const [saving, setSaving] = useState(false);
  const [jdkState, setJdkState] = useState(null);
  const [jdkInstall, setJdkInstall] = useState(null); // { major, stage, percent, detail }

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));

  // v1.0.13: theme changes preview instantly and persist on their own —
  // looks shouldn't wait for the Save button like gameplay settings do.
  const changeTheme = (patch) => {
    const theme = normalizeTheme({ ...form.theme, ...patch });
    set({ theme });
    applyTheme(theme);
    api.settings
      .set({ theme })
      .then((saved) => {
        if (saved && saved.theme) {
          set({ theme: normalizeTheme(saved.theme) });
          onSaved(); // keep the App-level settings copy in sync
        }
      })
      .catch((err) => pushToast('error', 'Could not save theme', err.message));
  };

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

  const refreshJdk = async () => {
    try {
      setJdkState(await api.jdk.status());
    } catch {
      setJdkState(null);
    }
  };

  // Managed runtimes + install progress from the main process.
  useEffect(() => {
    refreshJdk();
    const offProgress = api.jdk.onProgress((progress) => {
      setJdkInstall((current) => (current ? { ...current, ...progress } : current));
    });
    return offProgress;
  }, []);

  const handleInstallJdk = async (major) => {
    setJdkInstall({ major, stage: 'meta', percent: 0, detail: `Looking up Temurin ${major} on Adoptium` });
    try {
      const result = await api.jdk.install(major);
      if (!result || result.ok === false) {
        throw new Error((result && result.error) || 'Download failed.');
      }
      pushToast('success', 'Java installed', `Temurin ${result.runtime.version} is ready.`);
    } catch (err) {
      pushToast('error', 'Could not install Java', err.message);
    } finally {
      setJdkInstall(null);
      refreshJdk();
    }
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
            <Icon name="droplet" size={16} />
            Appearance
          </h3>
          <span className="field-label">Theme</span>
          <div className="theme-modes">
            {[
              { mode: 'dark', label: 'Dark', icon: 'moon' },
              { mode: 'light', label: 'Light', icon: 'sun' }
            ].map((option) => (
              <button
                key={option.mode}
                type="button"
                className={`theme-mode${form.theme.mode === option.mode ? ' active' : ''}`}
                onClick={() => changeTheme({ mode: option.mode })}
              >
                <Icon name={option.icon} size={15} />
                {option.label}
              </button>
            ))}
          </div>
          <span className="field-label">Accent color</span>
          <div className="accent-row">
            {ACCENT_PRESETS.map((color) => (
              <button
                key={color}
                type="button"
                className={`accent-swatch${form.theme.accent === color ? ' active' : ''}`}
                style={{ background: color }}
                title={color}
                aria-label={`Accent ${color}`}
                onClick={() => changeTheme({ accent: color })}
              />
            ))}
            <label className="accent-custom">
              <input
                type="color"
                value={form.theme.accent}
                onChange={(event) => changeTheme({ accent: event.target.value })}
              />
              Custom
            </label>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => changeTheme(DEFAULT_THEME)}>
              <Icon name="refresh" size={13} />
              Reset
            </button>
          </div>
          <p className="hint">
            Dark and Light recolor the whole launcher; the accent drives buttons, badges and
            gradients. Theme changes apply instantly — everything else on this page still uses
            Save changes.
          </p>
        </section>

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
                placeholder="Automatic — the launcher picks the right Java per instance"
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
          <div className="jdk-box">
            <span className="field-label">Managed runtimes (Adoptium Temurin)</span>
            <div className="jdk-runtime-list">
              {jdkState && jdkState.managed.length > 0 ? (
                jdkState.managed.map((runtime) => (
                  <span key={runtime.major} className="jdk-chip">
                    <Icon name="check" size={11} />
                    Java {runtime.major} · {runtime.version}
                  </span>
                ))
              ) : (
                <span className="jdk-empty">
                  None yet — grab one below or let the launcher download the right
                  Java automatically when you hit Play.
                </span>
              )}
            </div>
            <div className="jdk-actions">
              {[17, 21, 25].map((major) => (
                <button
                  key={major}
                  type="button"
                  className="btn btn-small"
                  disabled={Boolean(jdkInstall)}
                  onClick={() => handleInstallJdk(major)}
                >
                  <Icon name="download" size={13} />
                  Install Java {major}
                </button>
              ))}
            </div>
            {jdkInstall && (
              <div className="install-progress">
                <div className="progress">
                  <div className="progress-fill" style={{ width: `${jdkInstall.percent}%` }} />
                </div>
                <span className="progress-meta-text">{jdkInstall.detail}</span>
              </div>
            )}
          </div>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.autoInstallJdk !== false}
              onChange={(event) => set({ autoInstallJdk: event.target.checked })}
            />
            <span>Download Java automatically when none is found (Adoptium Temurin)</span>
          </label>
          <p className="hint">
            Minecraft 1.18+ needs Java 17, 1.20.5+ needs Java 21 and 26.1+ needs
            Java 25 — the launcher detects the right one per instance and picks
            it automatically (downloading it from Adoptium when missing).
            Downloaded runtimes live in the launcher data folder — point the
            field above at your own JDK instead if you prefer.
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
