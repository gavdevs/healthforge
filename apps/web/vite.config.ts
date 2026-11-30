import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // never let the service worker answer for the API or MCP endpoint —
      // a cached diary is worse than a slow one
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/mcp/, /^\/trpc/],
        runtimeCaching: [],
      },
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'healthforge',
        short_name: 'healthforge',
        description: 'Self-hosted food, weight, and workout tracking.',
        theme_color: '#2f7d6f',
        background_color: '#f6f8f7',
        display: 'standalone',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/trpc': 'http://localhost:3000',
      '/api': 'http://localhost:3000',
      // progress photos serve from the api's data dir (P4) — local files only
      '/media': 'http://localhost:3000',
    },
  },
});
