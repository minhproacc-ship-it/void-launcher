import React from 'react';
import api from '../lib/api.js';
import { Icon, Logo } from './icons.jsx';

export default function Titlebar() {
  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <Logo size={17} />
        <span className="titlebar-name">Void Launcher</span>
      </div>
      <div className="titlebar-actions">
        <button
          className="titlebar-btn"
          onClick={() => api.window.minimize()}
          aria-label="Minimize window"
          type="button"
        >
          <Icon name="minimize" size={14} />
        </button>
        <button
          className="titlebar-btn"
          onClick={() => api.window.maximize()}
          aria-label="Maximize window"
          type="button"
        >
          <Icon name="maximize" size={12} />
        </button>
        <button
          className="titlebar-btn titlebar-close"
          onClick={() => api.window.close()}
          aria-label="Close window"
          type="button"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    </header>
  );
}
