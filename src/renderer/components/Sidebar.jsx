import React from 'react';
import { Logo, Icon } from './icons.jsx';
import Avatar from './Avatar.jsx';
import api from '../lib/api.js';

const NAV = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'mods', label: 'Mods', icon: 'cube' },
  { id: 'packs', label: 'Packs', icon: 'image' },
  { id: 'modpacks', label: 'Modpacks', icon: 'package' },
  { id: 'settings', label: 'Settings', icon: 'gear' },
  { id: 'accounts', label: 'Accounts', icon: 'user' }
];

export default function Sidebar({ view, onNavigate, account, gameRunning }) {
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
        <Avatar name={account ? account.name : '?'} size={34} />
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
