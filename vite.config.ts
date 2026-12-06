import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

// A relative base lets the same build work at a domain root or a GitHub Pages sub-path.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Chess Opening Trainer',
        short_name: 'Openings',
        description: 'Drill chess opening lines from your Lichess studies.',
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
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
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
