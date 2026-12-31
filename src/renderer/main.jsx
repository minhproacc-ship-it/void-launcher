import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { applyTheme } from './lib/theme.js';
import './styles/global.css';
import './styles/update-bar.css';
import './styles/update-note.css';
// v1.0.12: Forge/NeoForge badge tints, kept out of the main design sheet.
import './styles/loader-badges.css';

// v1.0.13: paint the default theme before the first React render so the
// window never flashes unstyled; App.jsx re-applies the saved theme as
// soon as settings arrive.
applyTheme();

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
