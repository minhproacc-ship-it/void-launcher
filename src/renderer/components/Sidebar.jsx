import React, { useEffect, useState } from 'react';
import { Logo, Icon } from './icons.jsx';
import { SkinHead } from './Avatar.jsx';
import api from '../lib/api.js';

const NAV = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'mods', label: 'Mods', icon: 'cube' },
  { id: 'packs', label: 'Packs', icon: 'image' },
  { id: 'modpacks', label: 'Modpacks', icon: 'package' },
  { id: 'settings', label: 'Settings', icon: 'gear' },
  { id: 'accounts', label: 'Accounts', icon: 'user' }
];

export default function Sidebar({ view, onNavigate, account, gameRunning, skinsOn = true }) {
  // 1.0.15: the sidebar avatar shows the active account's ely.by skin
  // head (gradient fallback until it loads). The main process caches the
  // profile, so this repeats the Accounts tab lookup for free.
  const [skinUrl, setSkinUrl] = useState(null);

  useEffect(() => {
    if (!account || skinsOn === false) {
      setSkinUrl(null);
      return;
    }
    let cancelled = false;
    api.skins
      .profile(account.name)
      .then((profile) => {
        if (!cancelled) setSkinUrl(profile && profile.found ? profile.skin.url : null);
      })
      .catch(() => {
        if (!cancelled) setSkinUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [account, skinsOn]);

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <Logo size={26} />
        <span className="sidebar-title">VOID</span>
      </div>

      <nav className="sidebar-nav">
        {NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav-item ${view === item.id ? 'active' : ''}`}
            onClick={() => onNavigate(item.id)}
          >
            <Icon name={item.icon} size={17} />
            <span className="nav-label">{item.label}</span>
            {item.id === 'home' && gameRunning && (
              <span className="nav-dot" title="Game running" />
            )}
          </button>
        ))}
      </nav>

      <button
        type="button"
        className="sidebar-account"
        onClick={() => onNavigate('accounts')}
        title="Manage accounts"
      >
        <SkinHead skinUrl={skinUrl} name={account ? account.name : '?'} size={34} />
        <div className="sidebar-account-text">
          <span className="sidebar-account-name">
            {account ? account.name : 'No account'}
          </span>
          <span className="sidebar-account-sub">
            {account ? 'Offline account' : 'Click to create one'}
          </span>
        </div>
      </button>

      <div className="sidebar-foot">v{api.version}</div>
    </aside>
  );
}
