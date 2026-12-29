import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles/global.css';
import './styles/update-bar.css';
import './styles/update-note.css';
// v1.0.12: Forge/NeoForge badge tints, kept out of the main design sheet.
import './styles/loader-badges.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
