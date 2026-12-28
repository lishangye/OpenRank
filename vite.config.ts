import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages project subpath. Static pages at nested routes require an
// absolute base so assets resolve from /OpenRank/assets/ on every page and on
// the 404 page served from nested missing paths. Override with OPENRANK_BASE_PATH.
const rawBase = process.env.OPENRANK_BASE_PATH || '/OpenRank/';
const base = `/${rawBase.replace(/^\/+|\/+$/g, '')}/`.replace(/\/{2,}/g, '/');

export default defineConfig({
  base,
  plugins: [react()],
  server: {
    port: 5173,
  },
  preview: {
    port: 4173,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
