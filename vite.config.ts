import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

// The lite single-threaded Stockfish build needs no special server headers, so it runs on GitHub Pages.
const ENGINE_FILES = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];
const engineDir = join(dirname(createRequire(import.meta.url).resolve('stockfish')), 'bin');

/** Serves the engine at ./stockfish/ in dev and copies it there in the build (the worker expects both files side by side). */
function stockfishEngine(): Plugin {
  return {
    name: 'stockfish-engine',
    configureServer(server) {
      server.middlewares.use('/stockfish/', (req, res, next) => {
        const file = ENGINE_FILES.find((f) => req.url?.split('?')[0] === `/${f}`);
        if (!file) return next();
        res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        res.end(readFileSync(join(engineDir, file)));
      });
    },
    generateBundle() {
      for (const file of ENGINE_FILES) {
        this.emitFile({ type: 'asset', fileName: `stockfish/${file}`, source: readFileSync(join(engineDir, file)) });
      }
    },
  };
}

// A relative base lets the same build work at a domain root or a GitHub Pages sub-path.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    stockfishEngine(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Chess Trainer',
        short_name: 'Chess',
        description: 'Drill chess opening lines from your Lichess studies and practice not blundering.',
        theme_color: '#161512',
        background_color: '#161512',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wasm}'],
        // The engine's .wasm is about 1.8 MB, close to Workbox's 2 MB default limit.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  test: {
    environment: 'node',
  },
  server: {
    // File-change events don't reach WSL for projects on a Windows drive (/mnt/c/...), so poll there.
    watch: process.env.WSL_DISTRO_NAME && process.cwd().startsWith('/mnt/') ? { usePolling: true, interval: 300 } : undefined,
  },
});
