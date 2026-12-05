import React, { useState } from 'react';
import { Icon } from './icons.jsx';
import Avatar from './Avatar.jsx';
import api from '../lib/api.js';
import { isValidMcUsername, timeAgo } from '../lib/util.js';

export default function AccountsView({ state, onChanged, pushToast }) {
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleCreate = async () => {
    setError(null);
    if (!isValidMcUsername(name)) {
      setError('Usernames are 3-16 characters: letters, numbers and underscores.');
      return;
    }
    setBusy(true);
    try {
      await api.accounts.create(name);
      setName('');
      await onChanged();
      pushToast('success', 'Account created', `${name} can now play offline.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (account) => {
    try {
      await api.accounts.setActive(account.id);
      await onChanged();
      pushToast('info', 'Account switched', `Now playing as ${account.name}`);
    } catch (err) {
      pushToast('error', 'Could not switch account', err.message);
    }
  };

  const handleRemove = async (account) => {
    try {
      await api.accounts.remove(account.id);
      await onChanged();
      pushToast('info', 'Account removed', account.name);
    } catch (err) {
      pushToast('error', 'Could not remove account', err.message);
    }
  };

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <h2 className="view-title">Accounts</h2>
          <p className="view-sub">Offline accounts work on any server running in offline mode.</p>
        </div>
      </div>

      <div className="notice notice-info">
        <Icon name="info" size={16} />
        <span>
          Offline accounts generate a deterministic UUID from the username, so your inventory and
          progress stay tied to the name. Servers with online-mode enabled will reject them, and
          Mojang-authenticated skins are not available.
        </span>
      </div>

      <section className="card account-create">
        <h3 className="settings-title">
          <Icon name="plus" size={16} />
          Add an offline account
        </h3>
        <div className="account-create-form">
          <input
            className="input"
            placeholder="Username (3-16 chars)"
            value={name}
            maxLength={16}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') handleCreate();
            }}
          />
          <button type="button" className="btn btn-primary" disabled={busy} onClick={handleCreate}>
            {busy ? <span className="spinner" /> : <Icon name="plus" size={14} />}
            Add account
          </button>
        </div>
        {error && <p className="field-error">{error}</p>}
      </section>

      <div className="account-list">
        {state.accounts.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name="user" size={24} />
            </div>
            <h3>No accounts yet</h3>
            <p>Create an offline account above to start playing.</p>
          </div>
        ) : (
          state.accounts.map((account) => (
            <div
              key={account.id}
              className={`account-card ${state.active && state.active.id === account.id ? 'active' : ''}`}
            >
              <Avatar name={account.name} size={44} />
              <div className="account-info">
                <span className="account-name">
                  {account.name}
                  {state.active && state.active.id === account.id && (
                    <span className="badge badge-ok">Active</span>
                  )}
                </span>
                <span className="account-uuid">{account.uuid}</span>
                <span className="account-sub">Offline · added {timeAgo(account.createdAt)}</span>
              </div>
              <div className="account-actions">
                {(!state.active || state.active.id !== account.id) && (
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => handleActivate(account)}
                  >
                    <Icon name="check" size={13} />
                    Use
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  title="Remove account"
                  onClick={() => handleRemove(account)}
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
