import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // A new version waits until the person taps the update button in the notes header (see src/update.ts).
      registerType: 'prompt',
      includeAssets: ['icon.svg'],
      workbox: {
        // The KJV text (~4.5 MB) is precached so the Bible works fully offline, and so is Strong's Concordance
        // (strongs-dict.json and kjv-strongs.json, ~6.3 MB together). So is the PDF reader (for
        // importing books into the Library) so that works offline too. So is the Hymnal (hymnal.pdf, ~7.5 MB),
        // which is used in church where there may be no signal.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,json,woff2,pdf}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        // The privacy policy is its own page, not part of the app.
        navigateFallbackDenylist: [/privacy\.html$/],
      },
      manifest: {
        name: 'Rubies - Bible Notes',
        short_name: 'Rubies',
        description: 'Sermon note taking with the King James Bible',
        theme_color: '#8b1e3f',
        background_color: '#faf7f2',
        display: 'standalone',
        orientation: 'any',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  build: { chunkSizeWarningLimit: 1500 },
  test: { environment: 'node' },
});
