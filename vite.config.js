import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Electron loads the built renderer via file://, so every asset URL must stay relative.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2022',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    strictPort: true
  },
  preview: {
    port: 4173,
    strictPort: true
  }
});
