import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { lan } from './lan.ts';

export default defineConfig({
  plugins: [react(), cloudflare({ types: { generate: false } }), lan(5174)],
  // The production content policy only allows fonts served as files.
  build: { assetsInlineLimit: 0 },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
});
