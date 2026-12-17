import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/** Only local-emulator QA builds get loopback access; production CSP is untouched. */
function emulatorCsp(): Plugin {
  return {
    name: 'auralis-emulator-csp',
    transformIndexHtml(html) {
      if (process.env.VITE_FIREBASE_EMULATORS !== '1') return html;
      return html
        .replace(
          "connect-src 'self' auralis-media: https: ws: http://localhost:5173;",
          "connect-src 'self' auralis-media: https: ws: http://localhost:5173 http://127.0.0.1:9099 http://127.0.0.1:8080 ws://127.0.0.1:8080 http://127.0.0.1:9199;",
        )
        .replace(
          "img-src 'self' data: blob: https: auralis-media:;",
          "img-src 'self' data: blob: https: auralis-media: http://127.0.0.1:9199;",
        )
        .replace(
          "frame-src 'self' https://accounts.google.com https://apis.google.com https://auralis-b8a45.firebaseapp.com https://*.firebaseapp.com;",
          "frame-src 'self' https://accounts.google.com https://apis.google.com https://auralis-b8a45.firebaseapp.com https://*.firebaseapp.com http://127.0.0.1:9099;",
        );
    },
  };
}

export default defineConfig({
  plugins: [react(), emulatorCsp()],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
